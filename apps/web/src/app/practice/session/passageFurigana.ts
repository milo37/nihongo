import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'
import type { PassageParagraph } from '@app/practice/session/passageParagraphs'
import type { JaRuby } from '@common/components/JaText'

/**
 * #1182: the furigana groups that fall inside one paragraph, as UTF-16
 * ranges of `paragraph.text`. Groups are counted in code points over the
 * whole passage, so they are moved by the paragraph start. A group outside
 * the paragraph, over a cut space or over the previous group is dropped,
 * so a bad group loses its reading instead of breaking the text.
 */
export const paragraphRuby = (
  paragraph: Pick<PassageParagraph, 'start' | 'text'>,
  segments: readonly FuriganaSegment[]
): readonly JaRuby[] => {
  const points = Array.from(paragraph.text)
  // UTF-16 offset of each code point, plus the end.
  const offsets = [0]
  for (const point of points) offsets.push(offsets.at(-1)! + point.length)
  const ruby: JaRuby[] = []
  let used = 0
  for (const { start, length, reading } of segments) {
    const from = start - paragraph.start
    if (from < used || from + length > points.length) continue
    ruby.push({ from: offsets[from]!, to: offsets[from + length]!, reading })
    used = from + length
  }
  return ruby
}

/**
 * furi3: readings of a graded question beyond its passage, one list per
 * text; options by option id. A text the content team has not reviewed has
 * none, and then the switch turns on the passage alone.
 */
export type GradedFurigana = {
  readonly question?: readonly FuriganaSegment[] | null
  readonly options?: Readonly<Record<string, readonly FuriganaSegment[]>>
  readonly explanationJa?: readonly FuriganaSegment[] | null
  readonly explanationKo?: readonly FuriganaSegment[] | null
}

/**
 * QA #1433: only readings on texts the screen shows count: the question, the
 * options it lists and the explanation in the screen's language.
 */
export const hasGradedFurigana = (
  furigana: GradedFurigana | undefined,
  optionIds: readonly (string | null)[],
  isJaExplanation: boolean
): boolean =>
  Boolean(
    furigana?.question?.length ||
    (isJaExplanation ? furigana?.explanationJa : furigana?.explanationKo)
      ?.length ||
    optionIds.some((id) => id && furigana?.options?.[id]?.length)
  )

/**
 * furi3: the readings over a whole text (question, option, explanation),
 * counted from its start; undefined when the switch is off or there are none.
 */
export const textRuby = (
  text: string,
  segments: readonly FuriganaSegment[] | null | undefined,
  isOn: boolean
): readonly JaRuby[] | undefined =>
  isOn && segments?.length
    ? paragraphRuby({ start: 0, text }, segments)
    : undefined

type Readings = readonly FuriganaSegment[] | null | undefined

/**
 * #1413: the graded readings as the API sends them (result, review and
 * wrong-note reads), keyed for the screens. Options without readings are left
 * out; a text without readings stays null.
 */
export const toGradedFurigana = (question: {
  readonly questionTextFurigana?: Readings
  readonly options: ReadonlyArray<{
    readonly id: string
    readonly textFurigana?: Readings
  }>
  readonly explanationJaFurigana?: Readings
  readonly explanationKoFurigana?: Readings
}): GradedFurigana => ({
  question: question.questionTextFurigana ?? null,
  options: Object.fromEntries(
    question.options.flatMap(({ id, textFurigana }) =>
      textFurigana?.length ? [[id, textFurigana]] : []
    )
  ),
  explanationJa: question.explanationJaFurigana ?? null,
  explanationKo: question.explanationKoFurigana ?? null
})
