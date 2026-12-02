import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'
import { cachedStorage } from '@nihongo/browser/libs/storage'
import type { JaRuby } from '@common/components/JaText'
import { showsJapaneseExplanation } from '@common/components/Explanation'
import {
  hasGradedFurigana,
  textRuby
} from '@app/practice/session/passageFurigana'
import type { GradedFurigana } from '@app/practice/session/passageFurigana'

/**
 * #1182 solve: off by default. #1413 graded (results, review, wrong notes):
 * its own value, on by default, so turning readings off while solving does
 * not hide them when studying the answers.
 */
export type FuriganaScope = 'solve' | 'graded'

const KEYS: Record<FuriganaScope, string> = {
  solve: 'harumaru:furigana:v1',
  graded: 'harumaru:furigana-graded:v1'
}
const DEFAULTS: Record<FuriganaScope, boolean> = { solve: false, graded: true }

// Kept on this device only. Held in memory too, so a browser that blocks
// storage keeps the choice until the page reloads.
const values: Partial<Record<FuriganaScope, boolean>> = {}
const listeners = new Set<() => void>()

const read = (scope: FuriganaScope): boolean => {
  if (values[scope] === undefined) {
    const stored = cachedStorage.getItem(KEYS[scope])
    values[scope] = stored === null ? DEFAULTS[scope] : stored === '1'
  }
  return values[scope]
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const setFurigana = (
  on: boolean,
  scope: FuriganaScope = 'solve'
): void => {
  values[scope] = on
  cachedStorage.setItem(KEYS[scope], on ? '1' : '0')
  for (const listener of listeners) listener()
}

/** Whether furigana is turned on for the solve or the graded screens. */
export const useFurigana = (scope: FuriganaScope = 'solve'): boolean =>
  useSyncExternalStore(
    subscribe,
    () => read(scope),
    () => DEFAULTS[scope]
  )

/** Tests only: forget the values read from storage. */
export const resetFuriganaForTest = (): void => {
  delete values.solve
  delete values.graded
}

/**
 * furi3: after grading one switch turns on the passage and the question,
 * option and explanation readings. `isOn` is true only when those other
 * readings exist, for the wider line spacing.
 */
export const useGradedFurigana = (
  furigana: GradedFurigana | undefined,
  optionIds: readonly (string | null)[],
  explanationJa: string | null
) => {
  const { i18n } = useTranslation()
  const isFuriganaOn = useFurigana('graded')
  const hasOther = hasGradedFurigana(
    furigana,
    optionIds,
    showsJapaneseExplanation(i18n.resolvedLanguage, explanationJa)
  )
  return {
    hasOther,
    isFuriganaOn,
    isOn: hasOther && isFuriganaOn,
    ruby: (
      text: string,
      segments: readonly FuriganaSegment[] | null | undefined
    ): readonly JaRuby[] | undefined => textRuby(text, segments, isFuriganaOn)
  }
}
