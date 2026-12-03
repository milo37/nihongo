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

/**
 * QA #1452: a list row's readings. A kanji reading question asks the
 * reading of the word in 「」, and the question screen shows no reading
 * before the answer, so the row leaves that word bare; a 「 cut by the …
 * runs to the end.
 */
export const listRuby = (
  text: string,
  segments: readonly FuriganaSegment[] | null | undefined,
  isOn: boolean,
  questionType: string
): readonly JaRuby[] | undefined => {
  const ruby = textRuby(text, segments, isOn)
  if (questionType !== 'KANJI_READING' || !ruby) return ruby
  const asked = [...text.matchAll(/「[^」]*」?/g)]
  const kept = ruby.filter(
    (group) =>
      !asked.some(
        (match) =>
          group.from < match.index + match[0].length && group.to > match.index
      )
  )
  return kept.length ? kept : undefined
}
