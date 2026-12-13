import type { JlptLevel, QuestionType } from '@nihongo/contracts/common/enum'
import { validateQuestionImportRequestSchema } from '@nihongo/contracts/admin/content-operations'
import {
  type ListeningScript,
  readsOptionsAloud
} from '@nihongo/contracts/question/listening'
import {
  type ListeningAudioList,
  type ListeningVoices,
  listeningAudioKey
} from './listeningAudio.js'

/**
 * #1368: what the listening audio command makes. One mp3 per question: each
 * script line in its speaker's voice, then for a number-button question the
 * options read as 「1、…」. The pauses below are part of the sound but not of
 * the key, so changing one needs a new LISTENING_AUDIO_VERSION.
 *
 * #1502: the pause between speakers and after the scene line is longer for
 * an easier level. A break is heard about 250 ms longer than its value (the
 * voice's own trailing silence), so 1050 ms sounds like 1.3 s.
 */
export const LISTENING_PAUSES_MS = {
  /** Between two lines of the dialogue, by level. */
  turn: { N5: 1350, N4: 1250, N3: 1050, N2: 900, N1: 750 },
  /** After the opening narrator line that sets the scene, by level. */
  afterScene: { N5: 1750, N4: 1650, N3: 1450, N2: 1250, N1: 1250 },
  /** Before the closing narrator question, and before the first option. */
  aroundQuestion: 2000,
  /** Between two spoken options. */
  betweenOptions: 1000
} as const satisfies {
  turn: Record<JlptLevel, number>
  afterScene: Record<JlptLevel, number>
  aroundQuestion: number
  betweenOptions: number
}

export type ListeningSpeech = {
  /** A Polly voice id. */
  readonly voice: string
  /** What is billed and read: the line text, or 「1、」 + the option text. */
  readonly text: string
  /** Silence before this piece, in milliseconds (an SSML break). */
  readonly pauseBeforeMs: number
}

export type ListeningQuestion = {
  readonly clientItemId: string
  readonly level: JlptLevel
  readonly questionType: QuestionType
  readonly script: ListeningScript
  readonly optionTexts: readonly string[]
}

const OTHER_SPEAKER = { M: 'F', F: 'M', N: 'F' } as const

/**
 * The pieces of one question's audio, in order. A narrator first line of a
 * longer script is the scene; a narrator last line is the question. A quick
 * response answer is read by the other speaker; summary options by the
 * narrator.
 */
export const listeningSpeech = (
  question: Pick<
    ListeningQuestion,
    'level' | 'questionType' | 'script' | 'optionTexts'
  >,
  voices: ListeningVoices
): ListeningSpeech[] => {
  const { script } = question
  const last = script.length - 1
  const pieces: ListeningSpeech[] = script.map((line, index) => {
    let pauseBeforeMs = 0
    if (index > 0) {
      pauseBeforeMs = LISTENING_PAUSES_MS.turn[question.level]
      if (index === 1 && script[0]?.speaker === 'N') {
        pauseBeforeMs = LISTENING_PAUSES_MS.afterScene[question.level]
      }
      if (index === last && line.speaker === 'N') {
        pauseBeforeMs = LISTENING_PAUSES_MS.aroundQuestion
      }
    }
    return { voice: voices[line.speaker], text: line.text, pauseBeforeMs }
  })
  if (readsOptionsAloud(question.questionType)) {
    const reader =
      question.questionType === 'QUICK_RESPONSE'
        ? voices[OTHER_SPEAKER[script[last]?.speaker ?? 'N']]
        : voices.N
    question.optionTexts.forEach((text, index) => {
      pieces.push({
        voice: reader,
        text: `${index + 1}、${text}`,
        pauseBeforeMs:
          index === 0
            ? LISTENING_PAUSES_MS.aroundQuestion
            : LISTENING_PAUSES_MS.betweenOptions
      })
    })
  }
  return pieces
}

const escapeXml = (text: string): string =>
  text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')

/** One SSML request; the pause leads so it sits between two voices. */
export const listeningSsml = (piece: ListeningSpeech): string =>
  `<speak>${
    piece.pauseBeforeMs > 0 ? `<break time="${piece.pauseBeforeMs}ms"/>` : ''
  }${escapeXml(piece.text)}</speak>`

/** Polly bills the characters outside SSML tags. */
export const billedCharacters = (pieces: readonly ListeningSpeech[]): number =>
  pieces.reduce((sum, piece) => sum + Array.from(piece.text).length, 0)

/**
 * The listening questions of the import files, parsed by the import request
 * schema so the text is exactly what the API stores and keys from. The
 * options keep their file order, which is their stored order.
 */
export const collectListeningQuestions = (
  files: readonly unknown[]
): ListeningQuestion[] => {
  const questions: ListeningQuestion[] = []
  for (const file of files) {
    const request = validateQuestionImportRequestSchema.parse(file)
    for (const item of request.items) {
      const { content } = item
      if (content.subject !== 'LISTENING') continue
      if (content.script === null) {
        throw new Error(`${item.clientItemId}: listening item without script.`)
      }
      questions.push({
        clientItemId: item.clientItemId,
        level: content.level,
        questionType: content.questionType,
        script: content.script,
        optionTexts: content.options.map(({ text }) => text)
      })
    }
  }
  return questions
}

export type ListeningAudioPlanEntry = {
  readonly clientItemId: string
  readonly key: string
  readonly speech: readonly ListeningSpeech[]
  made: { key: string; durationMs: number } | null
}

/**
 * Every listening question with its key; `made` is the listed entry when
 * the current list (same engine and voices) already has that key. Two
 * questions with the same sound share one file.
 */
export const planListeningAudio = (
  questions: readonly ListeningQuestion[],
  current: ListeningAudioList | null,
  engine: string,
  voices: ListeningVoices
): ListeningAudioPlanEntry[] => {
  const sameSetup =
    current !== null &&
    current.engine === engine &&
    current.voices.M === voices.M &&
    current.voices.F === voices.F &&
    current.voices.N === voices.N
  const listed = new Map(
    (sameSetup ? current.items : []).map((item) => [item.key, item])
  )
  const seen = new Set<string>()
  const plan: ListeningAudioPlanEntry[] = []
  for (const question of questions) {
    const key = listeningAudioKey({ ...question, engine, voices })
    if (seen.has(key)) continue
    seen.add(key)
    plan.push({
      clientItemId: question.clientItemId,
      key,
      speech: listeningSpeech(question, voices),
      made: listed.get(key) ?? null
    })
  }
  return plan
}
