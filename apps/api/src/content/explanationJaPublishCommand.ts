import dotenv from 'dotenv'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { createAuthRuntimePlan } from '../config/authRuntimePlan.js'
import { createDatabaseRuntime } from '../db/database.js'
import { createOperatorDatabaseClient } from '../db/operatorDatabase.js'
import { ApplicationError } from '../errors/applicationError.js'
import {
  publishExplanationJa,
  readExplanationJaFile
} from './explanationJaPublish.js'
import {
  EXPLANATION_JA_PREVIOUS_SET_FILE_NAMES,
  EXPLANATION_JA_SET_FILE_NAMES,
  KANJI_READING_KANA_FILE_NAMES,
  OPTION_BIAS_P1_FILE_NAMES,
  OPTION_BIAS_P2_FILE_NAMES,
  OPTION_BIAS_P3_FILE_NAMES,
  READING_R3_FILE_NAMES,
  QuestionSetInputError,
  readQuestionSet
} from './questionSetPublish.js'

const inputSchema = z.object({
  QUESTION_SET_DIR: z.string().min(1),
  QUESTION_SET_PREVIOUS_DIR: z.string().min(1).optional(),
  EXPLANATION_JA_FILE: z.string().min(1),
  // Which files the run reads: the Japanese explanations (#976, default),
  // the 14 files of the kanji reading kana fix (#1403) or the five reading
  // round 3 files of the option bias fix (#1405), or the 26 files of the
  // first, the 28 files of the second and the three files of the third
  // option bias fix (#1405).
  EXPLANATION_JA_FILE_GROUP: z
    .enum([
      'explanation-ja',
      'kanji-reading-kana',
      'reading-r3-bias',
      'option-bias-p1',
      'option-bias-p2',
      'option-bias-p3'
    ])
    .default('explanation-ja'),
  EXPLANATION_JA_CONFIRM: z.literal('PUBLISH_EXPLANATION_JA').optional()
})

// A fix group reads the same files now and as published before the fix.
const FIX_FILE_NAMES: Readonly<
  Record<
    z.infer<typeof inputSchema>['EXPLANATION_JA_FILE_GROUP'],
    readonly string[] | undefined
  >
> = {
  'explanation-ja': undefined,
  'kanji-reading-kana': KANJI_READING_KANA_FILE_NAMES,
  'reading-r3-bias': READING_R3_FILE_NAMES,
  'option-bias-p1': OPTION_BIAS_P1_FILE_NAMES,
  'option-bias-p2': OPTION_BIAS_P2_FILE_NAMES,
  'option-bias-p3': OPTION_BIAS_P3_FILE_NAMES
}

const write = (
  stream: NodeJS.WriteStream,
  value: Record<string, unknown>
): void => {
  stream.write(`${JSON.stringify(value)}\n`)
}

/**
 * Publishes a new version of each question in EXPLANATION_JA_FILE with its
 * Japanese explanation, as the one ACTIVE ADMIN without a login (#976). The
 * set files in QUESTION_SET_DIR locate each question; the optional
 * QUESTION_SET_PREVIOUS_DIR holds the set as it was published, for questions
 * whose text the set changed since. Without
 * EXPLANATION_JA_CONFIRM it only plans. The target is checked like the tag list load; the commands run on the
 * application login like the admin screen. Prints one JSON line with no email,
 * secret or database URL.
 */
export const runExplanationJaPublishCommand = async (
  source: NodeJS.ProcessEnv
): Promise<void> => {
  let disconnect = async (): Promise<void> => undefined
  try {
    const input = inputSchema.parse(source)
    const execute = input.EXPLANATION_JA_CONFIRM !== undefined
    const fixFiles = FIX_FILE_NAMES[input.EXPLANATION_JA_FILE_GROUP]
    const files = await readQuestionSet(
      input.QUESTION_SET_DIR,
      fixFiles ?? EXPLANATION_JA_SET_FILE_NAMES
    )
    const previousFiles =
      input.QUESTION_SET_PREVIOUS_DIR === undefined
        ? undefined
        : await readQuestionSet(
            input.QUESTION_SET_PREVIOUS_DIR,
            fixFiles ?? EXPLANATION_JA_PREVIOUS_SET_FILE_NAMES
          )
    const explanations = await readExplanationJaFile(input.EXPLANATION_JA_FILE)
    // Validates the deployment and database target only; the operator
    // client itself is never connected.
    const { environment } = createOperatorDatabaseClient(source, {
      allowStaging: true
    })
    const database = createDatabaseRuntime(
      z.string().min(1).parse(source.DATABASE_URL),
      {
        migrationProfile: createAuthRuntimePlan().migrationProfile,
        startupRole: createAuthRuntimePlan().applicationRole
      }
    )
    disconnect = database.disconnect
    await database.checkReadiness()
    const report = await publishExplanationJa({
      auditEnvironment: environment,
      client: database.client,
      execute,
      explanations,
      files,
      previousFiles
    })
    const failed = report.conflicts.length > 0 || report.failures.length > 0
    write(failed ? process.stderr : process.stdout, {
      event: failed
        ? 'explanation_ja_publish_failed'
        : execute
          ? 'explanation_ja_published'
          : 'explanation_ja_dry_run',
      environment,
      ...report
    })
    if (failed) process.exitCode = 1
  } catch (error: unknown) {
    write(process.stderr, {
      event: 'explanation_ja_publish_failed',
      code:
        error instanceof QuestionSetInputError ||
        error instanceof ApplicationError
          ? error.code
          : 'EXPLANATION_JA_PUBLISH_FAILED'
    })
    process.exitCode = 1
  } finally {
    await disconnect()
  }
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  dotenv.config({ quiet: true })
  void runExplanationJaPublishCommand(process.env)
}
