import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly'
import { mp3DurationMs } from './passageAudio.js'
import { type ListeningSpeech, listeningSsml } from './listeningAudioPlan.js'
import { POLLY_REGION } from './passageAudioPolly.js'

/**
 * #1368: one listening mp3 from its pieces, each piece one Polly neural
 * request in its own voice, joined in order. A development tool like the
 * passage engine: it stays out of the build and the app server has no Polly
 * permission. No speech marks (round one has no highlight).
 */
export type ListeningSynthesizer = {
  readonly engine: string
  synthesize: (
    speech: readonly ListeningSpeech[]
  ) => Promise<{ audio: Uint8Array; durationMs: number }>
}

export const pollyListeningSynthesizer = (
  client = new PollyClient({ region: POLLY_REGION })
): ListeningSynthesizer => ({
  engine: 'polly-neural',
  synthesize: async (speech) => {
    const parts: Uint8Array[] = []
    for (const piece of speech) {
      const response = await client.send(
        new SynthesizeSpeechCommand({
          Engine: 'neural',
          VoiceId: piece.voice as never,
          LanguageCode: 'ja-JP',
          TextType: 'ssml',
          Text: listeningSsml(piece),
          OutputFormat: 'mp3'
        })
      )
      if (!response.AudioStream) throw new Error('Polly sent no data.')
      parts.push(await response.AudioStream.transformToByteArray())
    }
    return joinMp3Pieces(parts)
  }
})

/** An ID3v2 tag at the start: its whole length, footer included, or 0. */
const id3v2Length = (bytes: Uint8Array): number => {
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0
  if (bytes.length < 10) return bytes.length
  const size =
    ((bytes[6]! & 0x7f) << 21) |
    ((bytes[7]! & 0x7f) << 14) |
    ((bytes[8]! & 0x7f) << 7) |
    (bytes[9]! & 0x7f)
  const footer = bytes[5]! & 0x10 ? 10 : 0
  return Math.min(10 + size + footer, bytes.length)
}

/** An ID3v1 tag at the end: 128 bytes from "TAG", or 0. */
const id3v1Length = (bytes: Uint8Array): number => {
  const start = bytes.length - 128
  return start >= 0 &&
    bytes[start] === 0x54 &&
    bytes[start + 1] === 0x41 &&
    bytes[start + 2] === 0x47
    ? 128
    : 0
}

/**
 * Joins the mp3 pieces as audio frames only. Each Polly answer is a whole mp3
 * that may carry its own tag, so the tags are dropped and each piece is
 * measured on its own: a tag left in the middle is not a frame, and measuring
 * the joined bytes failed there (#1368, "Not an MPEG Layer III frame").
 */
export const joinMp3Pieces = (
  pieces: readonly Uint8Array[]
): { audio: Uint8Array; durationMs: number } => {
  let durationMs = 0
  const frames = pieces.map((piece) => {
    const audio = piece.subarray(
      id3v2Length(piece),
      piece.length - id3v1Length(piece)
    )
    durationMs += mp3DurationMs(audio)
    return audio
  })
  return { audio: Buffer.concat(frames), durationMs }
}
