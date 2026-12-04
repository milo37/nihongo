import type {
  JlptLevel,
  QuestionSubject,
  StudyMode
} from '@nihongo/browser/common/types/domain'
import {
  getDefaultMemberCount,
  getMemberCountChoices,
  getMemberCountLimit
} from '@nihongo/contracts/study/member-counts'

// Practice setup choices and the URL parsers that fall back to their defaults.
export const levels: JlptLevel[] = ['N5', 'N4', 'N3', 'N2', 'N1']
// #1368 v7: listening is shown too; guests see it locked (members only).
export const subjects: QuestionSubject[] = [
  'VOCABULARY',
  'GRAMMAR',
  'READING',
  'LISTENING'
]
// Random or the wrong answers due for review (subtract table 3). Bookmarks
// start from the bookmark screen. For guests DAILY_REVIEW is locked.
// Listening stays closed until its launch, even where the server already lists
// it (audio and published questions): the cell says 「공개 예정」 and a tap does
// nothing for members and guests alike. Open it by setting this to true.
export const isListeningReleased = false
export const modes: readonly StudyMode[] = ['RANDOM', 'DAILY_REVIEW']

/** Level when the URL names none and there is no target or last level. */
export const FALLBACK_LEVEL: JlptLevel = 'N5'
export const FALLBACK_SUBJECT: QuestionSubject = 'VOCABULARY'
// #1244: the set sizes per subject live in contracts, shared with the server.
export { getDefaultMemberCount, getMemberCountChoices }

/** A size that is not offered for the subject: an old reading 20 becomes 10. */
export const fitMemberCount = (
  subject: QuestionSubject,
  count: number
): number => {
  if (getMemberCountChoices(subject).includes(count)) return count
  const limit = getMemberCountLimit(subject)
  return count > limit ? limit : getDefaultMemberCount(subject)
}

/** The URL level, else the default (target level, last level or N5). */
export const getInitialLevel = (
  value: string | null,
  defaultLevel: JlptLevel = FALLBACK_LEVEL
): JlptLevel => {
  return levels.includes(value as JlptLevel)
    ? (value as JlptLevel)
    : defaultLevel
}

export const getInitialSubject = (
  value: string | null,
  defaultSubject: QuestionSubject = FALLBACK_SUBJECT
): QuestionSubject => {
  return subjects.includes(value as QuestionSubject)
    ? (value as QuestionSubject)
    : defaultSubject
}

export const getRequestedMode = (value: string | null): StudyMode => {
  return modes.find((item) => item === value) ?? 'RANDOM'
}
