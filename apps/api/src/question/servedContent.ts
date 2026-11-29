import {
  questionSubjectSchema,
  questionTypeSchema,
  type QuestionSubject,
  type QuestionType
} from '@nihongo/contracts/common/enum'

/**
 * #1368: the database knows the listening subject and its types before the
 * learner contracts do. The existing reading, study, wrong note, bookmark and
 * admin paths serve only the subjects and types the contracts name; a row
 * outside them is a server fault, never sent on. No listening row exists
 * until the listening import, which widens the contracts with these paths.
 */
export class UnservedContentError extends Error {
  override readonly name = 'UnservedContentError'
}

export const servedSubject = (subject: string): QuestionSubject => {
  const parsed = questionSubjectSchema.safeParse(subject)
  if (!parsed.success) throw new UnservedContentError('Unserved subject.')
  return parsed.data
}

export const servedQuestionType = (questionType: string): QuestionType => {
  const parsed = questionTypeSchema.safeParse(questionType)
  if (!parsed.success) throw new UnservedContentError('Unserved question type.')
  return parsed.data
}
