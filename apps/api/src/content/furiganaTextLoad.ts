import type { FuriganaSegment } from './furiganaRuby.js'
import { parseRuby } from './furiganaRuby.js'
import type { FuriganaExecute } from './furiganaLoad.js'
import {
  textKeyOf,
  type FuriganaTextList,
  type FuriganaTextTarget
} from './furiganaTextList.js'

/**
 * #1413: loads the reviewed entries of one level's text list into "Furigana"
 * as REVIEWED rows: one row for every question version (question text,
 * explanations, JLP-1019 listening dialogue) or option of that level whose text is the entry's text, so
 * every version that kept the text keeps its readings. The file is the whole
 * list of its level: a row of that level whose text left the file or is no
 * longer reviewed is deleted. Passage rows are not touched.
 */
export interface FuriganaTextRow {
  readonly target: FuriganaTextTarget
  /** The question version id, or the option id for OPTION. */
  readonly keyId: string
  readonly subject: string
  readonly textMd5: string
  readonly furiganaId: string | null
  readonly storedMd5: string | null
  readonly segments: unknown
  readonly reviewedBy: string | null
  /** YYYY-MM-DD (UTC) */
  readonly reviewedAt: string | null
}

export interface FuriganaTextLoad {
  readonly target: FuriganaTextTarget
  readonly keyId: string
  readonly textMd5: string
  readonly segments: readonly FuriganaSegment[]
  readonly reviewedBy: string
  readonly reviewedAt: string
}

export type FuriganaTextLoadStep =
  | { readonly kind: 'create'; readonly row: FuriganaTextLoad }
  | {
      readonly kind: 'update'
      readonly id: string
      readonly row: FuriganaTextLoad
    }
  | { readonly kind: 'delete'; readonly id: string }

export interface FuriganaTextLoadPlan {
  readonly steps: readonly FuriganaTextLoadStep[]
  readonly unchanged: number
  readonly reviewed: number
  /** Reviewed entries whose text no question of this database has. */
  readonly missingText: number
}

const sameSegments = (
  stored: unknown,
  segments: readonly FuriganaSegment[]
): boolean =>
  Array.isArray(stored) &&
  stored.length === segments.length &&
  segments.every((segment, index) => {
    const row = stored[index] as Partial<FuriganaSegment> | undefined
    return (
      row?.start === segment.start &&
      row.length === segment.length &&
      row.reading === segment.reading
    )
  })

export const planFuriganaTextLoad = (
  list: FuriganaTextList,
  rows: readonly FuriganaTextRow[]
): FuriganaTextLoadPlan => {
  const byKey = new Map<string, FuriganaTextRow[]>()
  for (const row of rows) {
    const key = textKeyOf(row)
    byKey.set(key, [...(byKey.get(key) ?? []), row])
  }
  const reviewed = list.texts.filter((entry) => entry.reviewedBy !== null)
  const wanted = new Set<string>()
  const deletes: FuriganaTextLoadStep[] = []
  const loads: FuriganaTextLoadStep[] = []
  let unchanged = 0
  let missingText = 0
  for (const entry of reviewed) {
    const matches = byKey.get(textKeyOf(entry)) ?? []
    if (matches.length === 0) {
      missingText += 1
      continue
    }
    const segments = parseRuby(entry.ruby).segments
    for (const row of matches) {
      wanted.add(`${row.target}/${row.keyId}`)
      const load: FuriganaTextLoad = {
        target: row.target,
        keyId: row.keyId,
        textMd5: row.textMd5,
        segments,
        reviewedBy: entry.reviewedBy ?? '',
        reviewedAt: entry.reviewedAt ?? ''
      }
      if (row.furiganaId === null) loads.push({ kind: 'create', row: load })
      else if (
        row.storedMd5 === row.textMd5 &&
        sameSegments(row.segments, segments) &&
        row.reviewedBy === load.reviewedBy &&
        row.reviewedAt === load.reviewedAt
      )
        unchanged += 1
      else loads.push({ kind: 'update', id: row.furiganaId, row: load })
    }
  }
  for (const row of rows) {
    if (row.furiganaId !== null && !wanted.has(`${row.target}/${row.keyId}`)) {
      deletes.push({ kind: 'delete', id: row.furiganaId })
    }
  }
  return {
    steps: [...deletes, ...loads],
    unchanged,
    reviewed: reviewed.length,
    missingText
  }
}

const furiganaColumns = `furigana."id"::text AS "furiganaId",
    furigana."textMd5" AS "storedMd5", furigana."segments",
    furigana."reviewedBy",
    to_char(furigana."reviewedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD')
      AS "reviewedAt"`

const versionText = (
  target: FuriganaTextTarget,
  text: string,
  where: string
): string =>
  `SELECT '${target}' AS "target", version."id"::text AS "keyId",
    version."subject"::text AS "subject",
    md5(${text}) AS "textMd5", ${furiganaColumns}
  FROM "QuestionVersion" AS version
  LEFT JOIN "Furigana" AS furigana
    ON furigana."questionVersionId" = version."id"
    AND furigana."target" = '${target}'
  WHERE version."level" = $1::"JlptLevel"
    AND ${where}`

const versionColumn = (target: FuriganaTextTarget, column: string): string =>
  versionText(target, `version."${column}"`, `version."${column}" IS NOT NULL`)

/**
 * JLP-1019: a listening dialogue's text, as listeningScriptText makes it: the
 * "text" of every line in order, joined with a line break.
 */
export const listeningScriptTextSql = (script: string): string =>
  `(SELECT string_agg(line."value" ->> 'text', E'\\n'
      ORDER BY line."ordinality")
    FROM jsonb_array_elements(${script})
      WITH ORDINALITY AS line("value", "ordinality"))`

/**
 * Every question text, explanation and option of one level ($1) with its
 * furigana row, if any.
 */
export const FURIGANA_TEXT_ROWS_SQL = `${versionColumn('QUESTION_TEXT', 'questionText')}
  UNION ALL ${versionColumn('EXPLANATION_JA', 'explanationJa')}
  UNION ALL ${versionColumn('EXPLANATION_KO', 'explanationKo')}
  UNION ALL ${versionText(
    'LISTENING_SCRIPT',
    listeningScriptTextSql('version."listeningScript"'),
    'version."listeningScript" IS NOT NULL'
  )}
  UNION ALL SELECT 'OPTION' AS "target", question_option."id"::text AS "keyId",
    version."subject"::text AS "subject",
    md5(question_option."text") AS "textMd5", ${furiganaColumns}
  FROM "QuestionOption" AS question_option
  JOIN "QuestionVersion" AS version
    ON version."id" = question_option."questionVersionId"
  LEFT JOIN "Furigana" AS furigana
    ON furigana."questionOptionId" = question_option."id"
  WHERE version."level" = $1::"JlptLevel"
  ORDER BY "target", "keyId"`

const DELETE_SQL = `DELETE FROM "Furigana" WHERE "id" = $1::uuid
    AND "target" <> 'PASSAGE'`

const UPDATE_SQL = `UPDATE "Furigana" SET "textMd5" = $2, "segments" = $3::jsonb,
    "origin" = 'REVIEWED', "reviewedBy" = $4,
    "reviewedAt" = ($5::date)::timestamp AT TIME ZONE 'UTC',
    "updatedAt" = clock_timestamp()
  WHERE "id" = $1::uuid AND "target" <> 'PASSAGE'`

const INSERT_VERSION_SQL = `INSERT INTO "Furigana" ("target",
    "questionVersionId", "textMd5", "segments", "origin", "reviewedBy",
    "reviewedAt")
  VALUES ($1::"FuriganaTarget", $2::uuid, $3, $4::jsonb, 'REVIEWED', $5,
    ($6::date)::timestamp AT TIME ZONE 'UTC')`

const INSERT_OPTION_SQL = `INSERT INTO "Furigana" ("target",
    "questionOptionId", "textMd5", "segments", "origin", "reviewedBy",
    "reviewedAt")
  VALUES ($1::"FuriganaTarget", $2::uuid, $3, $4::jsonb, 'REVIEWED', $5,
    ($6::date)::timestamp AT TIME ZONE 'UTC')`

/** Applies a plan's steps in order; any step that misses its row throws. */
export const applyFuriganaTextLoad = async (
  execute: FuriganaExecute,
  plan: FuriganaTextLoadPlan
): Promise<void> => {
  for (const step of plan.steps) {
    let sql: string
    let values: unknown[]
    if (step.kind === 'delete') {
      sql = DELETE_SQL
      values = [step.id]
    } else {
      const { row } = step
      const written = [
        row.textMd5,
        JSON.stringify(row.segments),
        row.reviewedBy,
        row.reviewedAt
      ]
      if (step.kind === 'update') {
        sql = UPDATE_SQL
        values = [step.id, ...written]
      } else {
        sql = row.target === 'OPTION' ? INSERT_OPTION_SQL : INSERT_VERSION_SQL
        values = [row.target, row.keyId, ...written]
      }
    }
    if ((await execute(sql, values)) !== 1) {
      throw new Error('FURIGANA_LOAD_RESULT_INVALID')
    }
  }
}

export const countFuriganaTextSteps = (
  plan: FuriganaTextLoadPlan,
  kind: FuriganaTextLoadStep['kind']
): number => plan.steps.filter((step) => step.kind === kind).length
