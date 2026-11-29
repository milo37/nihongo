import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { QuestionType } from '@nihongo/contracts/common/enum'
import {
  listeningAudioKeySchema,
  type ListeningAudioRef,
  type ListeningScript,
  readsOptionsAloud
} from '@nihongo/contracts/question/listening'
import { z } from 'zod'

/**
 * #1368: one mp3 per listening question, made ahead of time from its script
 * (M, F and N each in their own voice) and, for a number-button question,
 * the options read as 「1、… 2、…」. Any change to the lines, the spoken
 * options, the voices, the engine or the version is a new file.
 */
export const LISTENING_AUDIO_VERSION = 1

export type ListeningVoices = Readonly<Record<'M' | 'F' | 'N', string>>

export const listeningAudioKey = (input: {
  readonly questionType: QuestionType
  readonly script: ListeningScript
  readonly optionTexts: readonly string[]
  readonly engine: string
  readonly voices: ListeningVoices
}): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        'listening-audio',
        LISTENING_AUDIO_VERSION,
        input.engine,
        [input.voices.M, input.voices.F, input.voices.N],
        input.script.map(({ speaker, text }) => [speaker, text]),
        readsOptionsAloud(input.questionType) ? input.optionTexts : []
      ]),
      'utf8'
    )
    .digest('hex')

const listeningAudioListSchema = z
  .object({
    schemaVersion: z.literal(1),
    engine: z.string().min(1),
    voices: z
      .object({
        M: z.string().min(1),
        F: z.string().min(1),
        N: z.string().min(1)
      })
      .strict(),
    items: z.array(
      z
        .object({
          key: listeningAudioKeySchema,
          durationMs: z.number().int().min(1)
        })
        .strict()
    )
  })
  .strict()
  .superRefine((list, context) => {
    const keys = new Set(list.items.map(({ key }) => key))
    if (keys.size !== list.items.length) {
      context.addIssue({ code: 'custom', message: 'Duplicate audio key.' })
    }
  })

export type ListeningAudioList = z.output<typeof listeningAudioListSchema>

export const parseListeningAudioList = (text: string): ListeningAudioList =>
  listeningAudioListSchema.parse(JSON.parse(text))

export type ListeningAudioLookup = {
  /** The audio made for exactly this question content, or null. */
  readonly refFor: (input: {
    readonly questionType: QuestionType
    readonly script: ListeningScript
    readonly optionTexts: readonly string[]
  }) => ListeningAudioRef | null
  /** Whether a key is one this release serves. */
  readonly has: (key: string) => boolean
}

export const createListeningAudioLookup = (
  list: ListeningAudioList | null
): ListeningAudioLookup => {
  const durations = new Map(
    (list?.items ?? []).map(({ key, durationMs }) => [key, durationMs])
  )
  return {
    refFor: (input) => {
      if (!list) return null
      const key = listeningAudioKey({
        ...input,
        engine: list.engine,
        voices: list.voices
      })
      const durationMs = durations.get(key)
      return durationMs === undefined ? null : { key, durationMs }
    },
    has: (key) => durations.has(key)
  }
}

// content/audio/listening.audio.v1.json: /app/content in the image (from
// /app/api/dist/content), the repository root from apps/api/*/content.
const LIST_FILES = [
  new URL('../../../content/audio/listening.audio.v1.json', import.meta.url),
  new URL('../../../../content/audio/listening.audio.v1.json', import.meta.url)
]

/** The first list that exists; none means no audio. A bad list throws. */
export const loadListeningAudioList = (
  files: readonly URL[] = LIST_FILES
): ListeningAudioList | null => {
  for (const file of files) {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    return parseListeningAudioList(text)
  }
  return null
}

let releaseLookup: ListeningAudioLookup | undefined

/** The release's list, read once on first use. */
export const releaseListeningAudio = (): ListeningAudioLookup => {
  releaseLookup ??= createListeningAudioLookup(loadListeningAudioList())
  return releaseLookup
}
