import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly'
import {
  ffmpegListeningEncoder,
  type ListeningEncoder
} from './listeningAudioEncode.js'
import { type ListeningSpeech, listeningSsml } from './listeningAudioPlan.js'
import { POLLY_REGION } from './passageAudioPolly.js'

/**
 * #1368: one listening mp3 from its pieces, each piece one Polly neural
 * request in its own voice, joined in order (#1502: as ogg_vorbis 24 kHz,
 * encoded once by listeningAudioEncode). A development tool like the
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
  client = new PollyClient({ region: POLLY_REGION }),
  encode: ListeningEncoder = ffmpegListeningEncoder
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
          OutputFormat: 'ogg_vorbis',
          SampleRate: '24000'
        })
      )
      if (!response.AudioStream) throw new Error('Polly sent no data.')
      parts.push(await response.AudioStream.transformToByteArray())
    }
    return encode(parts)
  }
})
