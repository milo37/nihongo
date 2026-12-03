import { z } from 'zod'
import { hasKanji, parseRuby } from './furiganaRuby.js'
import { md5 } from './furiganaPassageList.js'

/**
 * #1413: content/furigana/question-texts.<level>.v1.json, the readings of the
 * text a learner sees after the answer: question text, options and the two
 * explanations. One entry per distinct text (level of the file, subject,
 * target and the md5 of the text); the load gives it to every question
 * version or option with that text. Like the passage list, the generator
 * writes AUTO entries and a reviewer corrects the ruby and fills reviewedBy
 * and reviewedAt. A listening question brings its explanations only; its
 * script, question text and options come with the listening script list.
 */
export const FURIGANA_TEXT_LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'] as const
const SUBJECTS = ['VOCABULARY', 'GRAMMAR', 'READING', 'LISTENING'] as const
export const FURIGANA_TEXT_TARGETS = [
  'QUESTION_TEXT',
  'OPTION',
  'EXPLANATION_JA',
  'EXPLANATION_KO'
] as const

const entrySchema = z
  .object({
    subject: z.enum(SUBJECTS),
    target: z.enum(FURIGANA_TEXT_TARGETS),
    textMd5: z.string().regex(/^[0-9a-f]{32}$/u),
    ruby: z.string().min(1),
    reviewedBy: z.string().trim().min(1).max(64).nullable(),
    reviewedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .nullable()
  })
  .strict()
  .superRefine((entry, context) => {
    if ((entry.reviewedBy === null) !== (entry.reviewedAt === null)) {
      context.addIssue({
        code: 'custom',
        message: 'reviewedBy and reviewedAt go together.'
      })
    }
    if (
      entry.subject === 'LISTENING' &&
      (entry.target === 'QUESTION_TEXT' || entry.target === 'OPTION')
    ) {
      context.addIssue({
        code: 'custom',
        message: 'A listening question text or option is in the script list.'
      })
    }
    try {
      if (md5(parseRuby(entry.ruby).text) !== entry.textMd5) {
        context.addIssue({
          code: 'custom',
          message: 'ruby text does not match textMd5.'
        })
      }
    } catch (error) {
      context.addIssue({ code: 'custom', message: String(error) })
    }
  })

const listSchema = z
  .object({
    schemaVersion: z.literal(1),
    generator: z.string().min(1),
    level: z.enum(FURIGANA_TEXT_LEVELS),
    texts: z.array(entrySchema)
  })
  .strict()

export type FuriganaTextEntry = z.infer<typeof entrySchema>
export type FuriganaTextList = z.infer<typeof listSchema>
export type FuriganaTextLevel = FuriganaTextList['level']
export type FuriganaTextTarget = FuriganaTextEntry['target']

export type ImportedText = {
  level: FuriganaTextLevel
  subject: FuriganaTextEntry['subject']
  target: FuriganaTextTarget
  text: string
}

export const textKeyOf = (entry: {
  subject: string
  target: string
  textMd5: string
}): string => `${entry.subject}/${entry.target}/${entry.textMd5}`

/** True for a parsed text list, false for a passage list. */
export const isFuriganaTextList = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'texts' in value

/** Parses the list bytes; any format error rejects the whole file. */
export const parseFuriganaTextList = (
  bytes: Uint8Array | string
): FuriganaTextList => {
  const list = listSchema.parse(
    JSON.parse(
      typeof bytes === 'string' ? bytes : Buffer.from(bytes).toString('utf8')
    )
  )
  const seen = new Set<string>()
  for (const entry of list.texts) {
    const key = textKeyOf(entry)
    if (seen.has(key)) throw new Error(`Duplicate text ${key}.`)
    seen.add(key)
  }
  return list
}

const RETIRED_SUFFIX = '.retired.v1.json'

/**
 * JLP-1006: reviewed texts that only retired versions still show live beside
 * a level's list, in question-texts.<level>.retired.v1.json. The generator
 * never writes that file, so its texts survive a rerun.
 */
export const isRetiredTextListPath = (path: string): boolean =>
  path.endsWith(RETIRED_SUFFIX)

export const retiredTextListPath = (path: string): string =>
  path.replace(/\.v1\.json$/u, RETIRED_SUFFIX)

/**
 * A level's list with its retired texts added. A load deletes every row its
 * list leaves out, so the two files always load together.
 */
export const withRetiredTexts = (
  list: FuriganaTextList,
  retired: FuriganaTextList
): FuriganaTextList => {
  if (retired.level !== list.level) {
    throw new Error(`Retired list is ${retired.level}, expected ${list.level}.`)
  }
  return parseFuriganaTextList(
    JSON.stringify({ ...list, texts: [...list.texts, ...retired.texts] })
  )
}

/** A published explanation that replaced the one of its import file. */
export interface PublishedExplanation {
  readonly explanationJa: string | null
  readonly explanationKo?: string | undefined
}

/**
 * The texts with kanji of the question import files, once each per level,
 * subject and target, in file order. An explanation published through
 * content/translations/explanations-ja.v1.json is the text learners see, so it
 * takes the place of the import file's one (#1413).
 */
export const collectImportedTexts = (
  files: readonly unknown[],
  published: ReadonlyMap<string, PublishedExplanation> = new Map()
): ImportedText[] => {
  const textSchema = z.string().nullable().optional()
  const itemSchema = z.object({
    clientItemId: z.string().optional(),
    content: z.object({
      level: z.enum(FURIGANA_TEXT_LEVELS),
      subject: z.enum(SUBJECTS),
      questionText: textSchema,
      explanationJa: textSchema,
      explanationKo: textSchema,
      options: z.array(z.object({ text: z.string() })).optional()
    })
  })
  const fileSchema = z.object({ items: z.array(itemSchema) })
  const seen = new Set<string>()
  const texts: ImportedText[] = []
  const add = (
    content: { level: FuriganaTextLevel; subject: ImportedText['subject'] },
    target: FuriganaTextTarget,
    text: string | null | undefined
  ): void => {
    if (text == null || !hasKanji(text)) return
    const key = `${content.level}/${textKeyOf({ subject: content.subject, target, textMd5: md5(text) })}`
    if (seen.has(key)) return
    seen.add(key)
    texts.push({ level: content.level, subject: content.subject, target, text })
  }
  for (const file of files) {
    for (const { clientItemId, content } of fileSchema.parse(file).items) {
      const shown =
        clientItemId === undefined ? undefined : published.get(clientItemId)
      if (content.subject !== 'LISTENING') {
        add(content, 'QUESTION_TEXT', content.questionText)
        for (const option of content.options ?? []) {
          add(content, 'OPTION', option.text)
        }
      }
      add(
        content,
        'EXPLANATION_JA',
        shown === undefined ? content.explanationJa : shown.explanationJa
      )
      add(
        content,
        'EXPLANATION_KO',
        shown?.explanationKo ?? content.explanationKo
      )
    }
  }
  return texts
}

const JAPANESE_RUN = /[ぁ-ゖァ-ヺー・㐀-䶿一-鿿豈-﫿々〆ヶ]+/gu

/**
 * A Korean explanation gets readings on its Japanese words only: each run of
 * kana and kanji is drafted on its own, the rest stays as it is.
 */
export const draftKoreanRuby = (
  text: string,
  draft: (japanese: string) => string
): string =>
  text.replace(JAPANESE_RUN, (run) => (hasKanji(run) ? draft(run) : run))

/**
 * The next list of one level: reviewed entries stay as they are; every other
 * imported text gets a fresh draft, or the ruby of a reviewed entry with the
 * same text. Unreviewed entries no import holds any more drop.
 */
export const planFuriganaTextList = (
  level: FuriganaTextLevel,
  imported: readonly ImportedText[],
  current: FuriganaTextList | null,
  draft: (text: string) => string,
  generator: string
): FuriganaTextList => {
  const reviewed = new Map(
    (current?.texts ?? [])
      .filter((entry) => entry.reviewedBy !== null)
      .map((entry) => [textKeyOf(entry), entry])
  )
  const reviewedRuby = new Map(
    [...reviewed.values()].map((entry) => [entry.textMd5, entry.ruby])
  )
  const texts: FuriganaTextEntry[] = imported
    .filter((text) => text.level === level)
    .map((text) => {
      const textMd5 = md5(text.text)
      const kept = reviewed.get(textKeyOf({ ...text, textMd5 }))
      if (kept) return kept
      return {
        subject: text.subject,
        target: text.target,
        textMd5,
        ruby:
          reviewedRuby.get(textMd5) ??
          (text.target === 'EXPLANATION_KO'
            ? draftKoreanRuby(text.text, draft)
            : draft(text.text)),
        reviewedBy: null,
        reviewedAt: null
      }
    })
  const listed = new Set(texts.map(textKeyOf))
  for (const entry of reviewed.values()) {
    if (!listed.has(textKeyOf(entry))) texts.push(entry)
  }
  return { schemaVersion: 1, generator, level, texts }
}
