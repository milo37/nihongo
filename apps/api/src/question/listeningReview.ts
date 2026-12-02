import {
  listeningScriptSchema,
  type ListeningAudioRef,
  type ListeningScript
} from '@nihongo/contracts/question/listening'
import type { QuestionType } from '@nihongo/contracts/common/enum'
import { releaseListeningAudio } from '../content/listeningAudio.js'

/**
 * #1368: after the answer (result, finished retry, wrong note detail) a
 * listening question brings its script and audio; other questions bring
 * neither field.
 */
export const listeningReview = (
  questionType: QuestionType,
  script: unknown,
  options: ReadonlyArray<{ readonly text: string }>
): {
  listeningScript?: ListeningScript
  listeningAudio?: ListeningAudioRef | null
} => {
  if (script === null) return {}
  const listeningScript = listeningScriptSchema.parse(script)
  return {
    listeningScript,
    listeningAudio: releaseListeningAudio().refFor({
      questionType,
      script: listeningScript,
      optionTexts: options.map(({ text }) => text)
    })
  }
}
