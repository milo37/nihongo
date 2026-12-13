import { describe, expect, it } from 'vitest'
import {
  createListeningAudioLookup,
  listeningAudioKey,
  parseListeningAudioList
} from './listeningAudio.js'
import {
  billedCharacters,
  collectListeningQuestions,
  listeningSpeech,
  listeningSsml,
  planListeningAudio
} from './listeningAudioPlan.js'
import { pollyListeningSynthesizer } from './listeningAudioPolly.js'

const voices = { M: 'Takumi', F: 'Kazuha', N: 'Tomoko' }

const quickResponse = {
  level: 'N5',
  subject: 'LISTENING',
  questionType: 'QUICK_RESPONSE',
  difficulty: 'EASY',
  questionText: null,
  script: [
    { speaker: 'F', text: 'すみません、この いすに すわっても いいですか。' }
  ],
  explanationKo: '핵심: 「すわっても いいですか」\n허락을 묻는 말입니다.',
  explanationJa: 'ポイント：「すわっても いいですか」\nきいて います。',
  tagNames: ['listening.quick-response'],
  options: [
    { clientOptionKey: 'option-1', text: 'いいえ、すわりません。' },
    { clientOptionKey: 'option-2', text: 'はい、どうぞ。' },
    { clientOptionKey: 'option-3', text: 'はい、すわって います。' }
  ],
  correctOptionKey: 'option-2'
}

const summary = {
  ...quickResponse,
  level: 'N3',
  questionType: 'SUMMARY_COMPREHENSION',
  questionText: '女の人は何について話していますか。',
  script: [
    { speaker: 'N', text: 'ラジオで女の人が話しています。' },
    { speaker: 'F', text: '朝ごはんを食べる人が減っています。' },
    { speaker: 'N', text: '女の人は何について話していますか。' }
  ],
  tagNames: ['listening.summary'],
  options: [
    { clientOptionKey: 'option-1', text: '朝ごはんの作り方' },
    { clientOptionKey: 'option-2', text: '朝ごはんを食べる人' },
    { clientOptionKey: 'option-3', text: '夜ごはんの時間' },
    { clientOptionKey: 'option-4', text: '昼ごはんの店' }
  ]
}

const point = {
  ...summary,
  questionType: 'POINT_COMPREHENSION',
  questionText: '男の人はどうして遅れましたか。',
  script: [
    { speaker: 'N', text: '男の人と女の人が話しています。' },
    { speaker: 'M', text: '電車が止まって。' },
    { speaker: 'F', text: 'そうなんだ。' },
    { speaker: 'N', text: '男の人はどうして遅れましたか。' }
  ],
  tagNames: ['listening.point']
}

const file = (contents: readonly object[]) => ({
  items: contents.map((content, index) => ({
    clientItemId: `listening-${index + 1}`,
    content
  }))
})

describe('listening audio command (#1368)', () => {
  it('reads a quick response, then its answers in the other voice', () => {
    const [question] = collectListeningQuestions([file([quickResponse])])
    expect(listeningSpeech(question!, voices)).toEqual([
      {
        voice: 'Kazuha',
        text: quickResponse.script[0]!.text,
        pauseBeforeMs: 0
      },
      {
        voice: 'Takumi',
        text: '1、いいえ、すわりません。',
        pauseBeforeMs: 2000
      },
      { voice: 'Takumi', text: '2、はい、どうぞ。', pauseBeforeMs: 1000 },
      {
        voice: 'Takumi',
        text: '3、はい、すわって います。',
        pauseBeforeMs: 1000
      }
    ])
  })

  it('pauses after the scene and around the question, narrator reads options', () => {
    const [question] = collectListeningQuestions([file([summary])])
    expect(
      listeningSpeech(question!, voices).map(({ voice, pauseBeforeMs }) => [
        voice,
        pauseBeforeMs
      ])
    ).toEqual([
      ['Tomoko', 0],
      ['Kazuha', 1450],
      ['Tomoko', 2000],
      ['Tomoko', 2000],
      ['Tomoko', 1000],
      ['Tomoko', 1000],
      ['Tomoko', 1000]
    ])
  })

  it('does not read text options; lines in between get a short pause', () => {
    const [question] = collectListeningQuestions([file([point])])
    const speech = listeningSpeech(question!, voices)
    expect(
      speech.map(({ voice, pauseBeforeMs }) => [voice, pauseBeforeMs])
    ).toEqual([
      ['Tomoko', 0],
      ['Takumi', 1450],
      ['Kazuha', 1050],
      ['Tomoko', 2000]
    ])
    expect(speech.map(({ text }) => text)).toEqual(
      point.script.map(({ text }) => text)
    )
    expect(billedCharacters(speech)).toBe(
      point.script.reduce((sum, { text }) => sum + Array.from(text).length, 0)
    )
  })

  it('gives an easier level a longer pause between speakers (#1502)', () => {
    const pauses = (level: string) => {
      const [question] = collectListeningQuestions([
        file([{ ...point, level }])
      ])
      return listeningSpeech(question!, voices).map(
        ({ pauseBeforeMs }) => pauseBeforeMs
      )
    }
    expect(pauses('N5')).toEqual([0, 1750, 1350, 2000])
    expect(pauses('N4')).toEqual([0, 1650, 1250, 2000])
    expect(pauses('N3')).toEqual([0, 1450, 1050, 2000])
    expect(pauses('N2')).toEqual([0, 1250, 900, 2000])
    expect(pauses('N1')).toEqual([0, 1250, 750, 2000])
  })

  it('writes the pause as a leading SSML break and escapes the text', () => {
    expect(
      listeningSsml({ voice: 'Takumi', text: 'A&B<C>', pauseBeforeMs: 2000 })
    ).toBe('<speak><break time="2000ms"/>A&amp;B&lt;C&gt;</speak>')
    expect(
      listeningSsml({ voice: 'Takumi', text: 'はい', pauseBeforeMs: 0 })
    ).toBe('<speak>はい</speak>')
  })

  it('keys each question like the API and skips what the list has', () => {
    const questions = collectListeningQuestions([
      file([quickResponse, summary, point, quickResponse])
    ])
    expect(questions).toHaveLength(4)
    const plan = planListeningAudio(questions, null, 'polly-neural', voices)
    // The repeated quick response has the same sound: one file.
    expect(plan.map(({ clientItemId }) => clientItemId)).toEqual([
      'listening-1',
      'listening-2',
      'listening-3'
    ])
    const list = parseListeningAudioList(
      JSON.stringify({
        schemaVersion: 1,
        engine: 'polly-neural',
        voices,
        items: [{ key: plan[1]!.key, durationMs: 4000 }]
      })
    )
    const lookup = createListeningAudioLookup(list)
    expect(
      lookup.refFor({
        questionType: 'SUMMARY_COMPREHENSION',
        script: questions[1]!.script,
        optionTexts: questions[1]!.optionTexts
      })
    ).toEqual({ key: plan[1]!.key, durationMs: 4000 })
    expect(
      planListeningAudio(questions, list, 'polly-neural', voices).map(
        ({ made }) => made
      )
    ).toEqual([null, { key: plan[1]!.key, durationMs: 4000 }, null])
    // Another voice set means every file is new.
    const others = planListeningAudio(questions, list, 'polly-neural', {
      ...voices,
      N: 'Mizuki'
    })
    expect(others.every(({ made }) => made === null)).toBe(true)
    expect(others[1]!.key).not.toBe(plan[1]!.key)
    expect(plan[0]!.key).toBe(
      listeningAudioKey({ ...questions[0]!, engine: 'polly-neural', voices })
    )
  })

  it('skips other subjects and rejects a bad file', () => {
    expect(
      collectListeningQuestions([file([{ ...point, subject: 'READING' }])])
        .length
    ).toBe(0)
    expect(() => collectListeningQuestions([{ items: [] }])).toThrow()
  })

  it('asks Polly for ogg 24 kHz per piece in its voice and encodes once (#1502)', async () => {
    const sent: {
      VoiceId?: string
      Text?: string
      Engine?: string
      OutputFormat?: string
      SampleRate?: string
    }[] = []
    const client = {
      send: async (command: { input: (typeof sent)[number] }) => {
        sent.push(command.input)
        return {
          AudioStream: {
            transformToByteArray: async () => Buffer.from(`ogg${sent.length}`)
          }
        }
      }
    }
    const encoded: string[][] = []
    const synthesizer = pollyListeningSynthesizer(
      client as never,
      async (pieces) => {
        encoded.push(pieces.map((piece) => Buffer.from(piece).toString()))
        return { audio: Buffer.from('mp3'), durationMs: 1234 }
      }
    )
    const [question] = collectListeningQuestions([file([quickResponse])])
    const result = await synthesizer.synthesize(
      listeningSpeech(question!, voices)
    )
    expect(sent.map(({ VoiceId }) => VoiceId)).toEqual([
      'Kazuha',
      'Takumi',
      'Takumi',
      'Takumi'
    ])
    expect(
      sent.every(
        ({ Engine, OutputFormat, SampleRate }) =>
          Engine === 'neural' &&
          OutputFormat === 'ogg_vorbis' &&
          SampleRate === '24000'
      )
    ).toBe(true)
    expect(sent[1]?.Text).toBe(
      '<speak><break time="2000ms"/>1、いいえ、すわりません。</speak>'
    )
    expect(encoded).toEqual([['ogg1', 'ogg2', 'ogg3', 'ogg4']])
    expect(result).toEqual({ audio: Buffer.from('mp3'), durationMs: 1234 })
  })
})
