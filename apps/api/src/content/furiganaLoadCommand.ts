import dotenv from 'dotenv'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Client } from 'pg'
import { z } from 'zod'
import {
  createOperatorDatabaseClient,
  runOperatorTransaction
} from '../db/operatorDatabase.js'
import {
  FURIGANA_PASSAGE_ROWS_SQL,
  applyFuriganaLoad,
  countFuriganaSteps,
  planFuriganaLoad,
  type FuriganaPassageRow
} from './furiganaLoad.js'
import { parseFuriganaPassageList } from './furiganaPassageList.js'
import {
  isFuriganaTextList,
  isRetiredTextListPath,
  parseFuriganaTextList,
  retiredTextListPath,
  withRetiredTexts,
  type FuriganaTextList
} from './furiganaTextList.js'
import {
  FURIGANA_TEXT_ROWS_SQL,
  applyFuriganaTextLoad,
  countFuriganaTextSteps,
  planFuriganaTextLoad,
  type FuriganaTextRow
} from './furiganaTextLoad.js'

const inputSchema = z.object({
  FURIGANA_LIST_FILE: z.string().min(1),
  FURIGANA_LOAD_CONFIRM: z.literal('LOAD_FURIGANA').optional()
})

/** The file's bytes, or null when there is no such file. */
const readOptional = async (path: string): Promise<Buffer | null> => {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const write = (
  stream: NodeJS.WriteStream,
  value: Record<string, unknown>
): void => {
  stream.write(`${JSON.stringify(value)}\n`)
}

/**
 * #1413: the plan and the apply step of one level's text list (question
 * text, options, explanations).
 */
const loadTexts = async (database: Client, list: FuriganaTextList) => {
  const rows = await database.query<FuriganaTextRow>(FURIGANA_TEXT_ROWS_SQL, [
    list.level
  ])
  const plan = planFuriganaTextLoad(list, rows.rows)
  return {
    summary: {
      level: list.level,
      textCount: list.texts.length,
      reviewed: plan.reviewed,
      missingText: plan.missingText,
      created: countFuriganaTextSteps(plan, 'create'),
      updated: countFuriganaTextSteps(plan, 'update'),
      deleted: countFuriganaTextSteps(plan, 'delete'),
      unchanged: plan.unchanged
    },
    apply: () =>
      applyFuriganaTextLoad(
        async (sql, values) =>
          (await database.query(sql, [...values])).rowCount ?? 0,
        plan
      )
  }
}

/**
 * #1182: loads the reviewed passage furigana of FURIGANA_LIST_FILE into
 * "Furigana" in one transaction. Without FURIGANA_LOAD_CONFIRM it only
 * reports what would change. Prints one JSON line as the audit record.
 * #1413: a question text list (question-texts.<level>.v1.json) loads the
 * same way, one level per run.
 * JLP-1006: together with question-texts.<level>.retired.v1.json, if any.
 */
export const runFuriganaLoadCommand = async (
  source: NodeJS.ProcessEnv
): Promise<void> => {
  try {
    const input = inputSchema.parse(source)
    const execute = input.FURIGANA_LOAD_CONFIRM !== undefined
    const bytes = await readFile(input.FURIGANA_LIST_FILE)
    const isTextList = isFuriganaTextList(
      JSON.parse(Buffer.from(bytes).toString('utf8'))
    )
    // JLP-1006: alone, a retired list would delete the level's other rows.
    if (isTextList && isRetiredTextListPath(input.FURIGANA_LIST_FILE)) {
      throw new Error('Load the level list; its retired list comes with it.')
    }
    const retiredBytes = isTextList
      ? await readOptional(retiredTextListPath(input.FURIGANA_LIST_FILE))
      : null
    const texts = !isTextList
      ? null
      : retiredBytes === null
        ? parseFuriganaTextList(bytes)
        : withRetiredTexts(
            parseFuriganaTextList(bytes),
            parseFuriganaTextList(retiredBytes)
          )
    const list = texts === null ? parseFuriganaPassageList(bytes) : null
    // STAGING rehearses the PRODUCTION load, like the rush words (#1043).
    const { client, environment } = createOperatorDatabaseClient(source, {
      allowStaging: true
    })
    const event = await runOperatorTransaction<Record<string, unknown>>(
      client,
      async (database) => {
        // "Furigana" belongs to nihongo_owner, like "RushKanjiWord".
        await database.query('SET LOCAL ROLE nihongo_owner')
        await database.query(
          'SELECT "require_database_capability"($1::"AdminAuditEnvironment")',
          [environment]
        )
        await database.query(
          'LOCK TABLE "Furigana" IN SHARE ROW EXCLUSIVE MODE'
        )
        const fileSha256 = createHash('sha256').update(bytes).digest('hex')
        let summary: Record<string, unknown>
        let apply: () => Promise<void>
        if (texts !== null) {
          const load = await loadTexts(database, texts)
          const retiredSha256 =
            retiredBytes === null
              ? null
              : createHash('sha256').update(retiredBytes).digest('hex')
          summary = { environment, fileSha256, retiredSha256, ...load.summary }
          apply = load.apply
        } else {
          const passages = list ?? parseFuriganaPassageList(bytes)
          const rows = await database.query<FuriganaPassageRow>(
            FURIGANA_PASSAGE_ROWS_SQL
          )
          const plan = planFuriganaLoad(passages, rows.rows)
          summary = {
            environment,
            fileSha256,
            passageCount: passages.passages.length,
            reviewed: plan.reviewed,
            missingPassage: plan.missingPassage,
            created: countFuriganaSteps(plan, 'create'),
            updated: countFuriganaSteps(plan, 'update'),
            deleted: countFuriganaSteps(plan, 'delete'),
            unchanged: plan.unchanged
          }
          apply = () =>
            applyFuriganaLoad(
              async (sql, values) =>
                (await database.query(sql, [...values])).rowCount ?? 0,
              plan
            )
        }
        if (!execute) {
          return {
            commit: false,
            value: { event: 'furigana_list_dry_run', ...summary }
          }
        }
        await apply()
        await database.query('SET LOCAL ROLE nihongo_migration')
        return {
          commit: true,
          value: {
            event: 'furigana_list_loaded',
            ...summary,
            occurredAt: new Date().toISOString()
          }
        }
      }
    )
    write(process.stdout, event)
  } catch {
    write(process.stderr, { event: 'furigana_list_load_failed' })
    process.exitCode = 1
  }
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  dotenv.config({ quiet: true })
  void runFuriganaLoadCommand(process.env)
}
