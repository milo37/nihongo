/**
 * Answer-option bias check for content/question-imports (#1405).
 *
 * The measures are those of the planning audit script (option-bias/audit.py),
 * one question at a time:
 * - L: the longest option (whitespace removed, counted in code points) is
 *   unique and is the answer.
 * - O: the option sharing the most 3-character pieces with the passage (or
 *   the question text when there is no passage; nothing for LISTENING) is
 *   unique, shares at least one piece, and is the answer.
 * - S and U watch the opposite trick: the unique shortest option, and the
 *   unique least-overlapping option (only when some option overlaps).
 * A question with an empty option text is left out.
 *
 * A set is one level × question type. A measure is judged only when at least
 * 15 questions of the set have a unique longest (shortest, ...) option.
 */

export interface OptionBiasContent {
  readonly level: string
  readonly subject: string
  readonly questionType: string
  readonly questionText: string | null
  readonly passage?: string | null
  readonly options: ReadonlyArray<{
    readonly clientOptionKey: string
    readonly text?: string | null
  }>
  readonly correctOptionKey: string
}

export interface OptionBiasItem {
  readonly clientItemId: string
  readonly content: OptionBiasContent
}

export type OptionBiasMeasure = 'L' | 'O' | 'S' | 'U'

/** The highest share of answers each measure may pick in a judged set. */
export const OPTION_BIAS_LIMITS: Readonly<Record<OptionBiasMeasure, number>> = {
  L: 0.4,
  O: 0.5,
  S: 0.4,
  U: 0.4
}

/** A measure is judged only from this many questions of the set. */
export const OPTION_BIAS_MIN_QUESTIONS = 15

/**
 * Files measured before the fix (#1405). They are left out of the check while
 * their questions are rewritten; take a file off this list once it is fixed.
 * An empty list checks every file.
 */
export const OPTION_BIAS_EXEMPT_FILE_NAMES: readonly string[] = [
  'n5.v1.json',
  'n4.v1.json',
  'n3.v1.json',
  'n2.v1.json',
  'n1.v1.json',
  'n5.add.v1.json',
  'n4.add.v1.json',
  'n3.add.v1.json',
  'n2.add.v1.json',
  'n1.add.v1.json',
  'n5.add2.v1.json',
  'n4.add2.v1.json',
  'n3.add2.v1.json',
  'n2.add2.v1.json',
  'n1.add2.v1.json',
  'n5.kanji.v1.json',
  'n4.kanji.v1.json',
  'n3.kanji.v1.json',
  'n2.kanji.v1.json',
  'n1.kanji.v1.json',
  'n1.b1.v1.json',
  'n2.b2.v1.json',
  'n3.b3.v1.json',
  'n2.b4.v1.json',
  'n3.b5.v1.json',
  'n4.b6.v1.json',
  'n5.b7.v1.json',
  'n1.b8.v1.json',
  'n4.b9.v1.json',
  'n5.b10.v1.json',
  'n5.b11.v1.json',
  'n4.b11.v1.json',
  'n3.b11.v1.json',
  'n2.b11.v1.json',
  'n1.b11.v1.json',
  'n1.b13.v1.json',
  'n2.b13.v1.json',
  'n3.b13.v1.json',
  'n4.b13.v1.json',
  'n5.b13.v1.json',
  'n1.r3.v1.json',
  'n2.r3.v1.json',
  'n3.r3.v1.json',
  'n4.r3.v1.json',
  'n5.r3.v1.json',
  'n1.listening.v1.json',
  'n2.listening.v1.json',
  'n3.listening.v1.json',
  'n4.listening.v1.json',
  'n5.listening.v1.json'
]

export interface OptionBiasSetStats {
  readonly level: string
  readonly questionType: string
  /** Questions measured (all options have text). */
  n: number
  /** Per measure: questions with a unique option, and those where it is the answer. */
  readonly total: Record<OptionBiasMeasure, number>
  readonly hits: Record<OptionBiasMeasure, string[]>
}

export interface OptionBiasFailure {
  readonly level: string
  readonly questionType: string
  readonly measure: OptionBiasMeasure
  readonly hits: number
  readonly total: number
  readonly clientItemIds: readonly string[]
}

const stripSpace = (text: string): string[] => [...text.replace(/\s/gu, '')]

const grams = (text: string): Set<string> => {
  const chars = stripSpace(text)
  const pieces = new Set<string>()
  for (let i = 0; i + 3 <= chars.length; i += 1) {
    pieces.add(chars.slice(i, i + 3).join(''))
  }
  return pieces
}

/** The index of the value when it occurs once, otherwise -1. */
const uniqueIndex = (values: readonly number[], value: number): number =>
  values.indexOf(value) === values.lastIndexOf(value)
    ? values.indexOf(value)
    : -1

const emptyMeasures = <T>(make: () => T): Record<OptionBiasMeasure, T> => ({
  L: make(),
  O: make(),
  S: make(),
  U: make()
})

/** Measures each set (level × question type) of the given questions. */
export const measureOptionBias = (
  items: Iterable<OptionBiasItem>
): Map<string, OptionBiasSetStats> => {
  const sets = new Map<string, OptionBiasSetStats>()
  for (const { clientItemId, content } of items) {
    const texts = content.options.map((option) => option.text ?? '')
    if (texts.some((text) => text === '')) continue
    const answer = content.options.findIndex(
      (option) => option.clientOptionKey === content.correctOptionKey
    )
    const key = `${content.level}|${content.questionType}`
    let stats = sets.get(key)
    if (stats === undefined) {
      stats = {
        level: content.level,
        questionType: content.questionType,
        n: 0,
        total: emptyMeasures(() => 0),
        hits: emptyMeasures((): string[] => [])
      }
      sets.set(key, stats)
    }
    stats.n += 1

    const lengths = texts.map((text) => stripSpace(text).length)
    const source = grams(
      content.subject === 'LISTENING'
        ? ''
        : (content.passage ?? '') + (content.questionText ?? '')
    )
    const overlaps = texts.map(
      (text) => [...grams(text)].filter((piece) => source.has(piece)).length
    )
    const mostOverlap = Math.max(...overlaps)
    const unique: Record<OptionBiasMeasure, number> = {
      L: uniqueIndex(lengths, Math.max(...lengths)),
      O: mostOverlap > 0 ? uniqueIndex(overlaps, mostOverlap) : -1,
      S: uniqueIndex(lengths, Math.min(...lengths)),
      U: mostOverlap > 0 ? uniqueIndex(overlaps, Math.min(...overlaps)) : -1
    }
    for (const measure of ['L', 'O', 'S', 'U'] as const) {
      if (unique[measure] < 0) continue
      stats.total[measure] += 1
      if (unique[measure] === answer) stats.hits[measure].push(clientItemId)
    }
  }
  return sets
}

/** The judged measures above their limit, with the questions they pick. */
export const optionBiasFailures = (
  sets: ReadonlyMap<string, OptionBiasSetStats>
): OptionBiasFailure[] => {
  const failures: OptionBiasFailure[] = []
  for (const stats of sets.values()) {
    for (const measure of ['L', 'O', 'S', 'U'] as const) {
      const total = stats.total[measure]
      const hits = stats.hits[measure]
      if (total < OPTION_BIAS_MIN_QUESTIONS) continue
      if (hits.length / total <= OPTION_BIAS_LIMITS[measure]) continue
      failures.push({
        level: stats.level,
        questionType: stats.questionType,
        measure,
        hits: hits.length,
        total,
        clientItemIds: hits
      })
    }
  }
  return failures
}
