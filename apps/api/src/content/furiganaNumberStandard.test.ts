import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  fixNumberCounters,
  groupKanjiCounters,
  parseRuby
} from './furiganaRuby.js'
import { listeningAudioKey } from './listeningAudio.js'

const furiganaDirectory = new URL(
  '../../../../content/furigana/',
  import.meta.url
)
const audioFile = new URL(
  '../../../../content/audio/reading-passages.audio.v1.json',
  import.meta.url
)

type Entry = {
  textMd5: string
  ruby: string
  subject?: string
  target?: string
}

// #1523: every list keeps numbers with counters in the content standard. A
// passage with read-aloud audio keeps the readings its recording was made
// from (the audio key holds them). Listening audio is made from the plain
// text, so listening scripts and options follow the standard too.
describe('furigana number standard (#1523)', () => {
  const recordedPassages = new Set(
    (
      JSON.parse(readFileSync(audioFile, 'utf8')) as {
        passages: { textMd5: string }[]
      }
    ).passages.map((entry) => entry.textMd5)
  )
  const lists = readdirSync(furiganaDirectory)
    .filter((name) => name.endsWith('.v1.json') && !name.includes('retired'))
    .sort()

  it.each(lists)('%s writes numbers with counters by the standard', (name) => {
    const list = JSON.parse(
      readFileSync(new URL(name, furiganaDirectory), 'utf8')
    ) as { texts?: Entry[]; passages?: Entry[] }
    const passages = list.passages !== undefined
    const off = (list.passages ?? list.texts ?? [])
      .filter((entry) => !passages || !recordedPassages.has(entry.textMd5))
      .filter(
        (entry) =>
          groupKanjiCounters(fixNumberCounters(entry.ruby)) !== entry.ruby
      )
      .map((entry) => entry.textMd5)
    expect(off).toEqual([])
  })

  it('a listening audio key does not change with the readings', () => {
    const before = '9{時|じ}に{三|さん}{十|じゅう}{分|ぶん}'
    const after = '9{時|くじ}に{三十分|さんじゅっぷん}'
    const text = parseRuby(after).text
    // Each line carries its readings beside it, as the furigana list does:
    // the key must read the speaker and the text only.
    const key = (ruby?: string) =>
      listeningAudioKey({
        questionType: 'QUICK_RESPONSE',
        script: [{ speaker: 'M', text, ...(ruby ? { ruby } : {}) }] as never,
        optionTexts: [text],
        engine: 'polly-neural',
        voices: { M: 'Takumi', F: 'Kazuha', N: 'Tomoko' }
      })
    expect(parseRuby(before).text).toBe(text)
    expect(key(before)).toBe(key())
    expect(key(after)).toBe(key())
  })
})
