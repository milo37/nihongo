import { LISTENING_AUDIO_PATH_PREFIX } from '@nihongo/contracts/question/listening'
import {
  passageAudioMarksSchema,
  type PassageAudioMarks
} from '@nihongo/contracts/question/passage-audio'

/** #1368: a listening dialogue, served to signed-in members only. */
export const listeningAudioUrl = (key: string): string =>
  `${LISTENING_AUDIO_PATH_PREFIX}${encodeURIComponent(key)}.mp3`

// Same site as the app (#1219), so no other origin is allowed in.
export const passageAudioUrl = (key: string): string =>
  `/audio/passages/${encodeURIComponent(key)}.mp3`

export const fetchPassageAudioMarks = async (
  key: string,
  signal: AbortSignal
): Promise<PassageAudioMarks> => {
  const response = await fetch(
    `/audio/passages/${encodeURIComponent(key)}.marks.json`,
    { signal }
  )
  if (!response.ok) throw new Error(`Passage marks ${response.status}`)
  return passageAudioMarksSchema.parse(await response.json())
}
