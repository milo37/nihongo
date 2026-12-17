import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fixNumberCounters, groupKanjiCounters } from './furiganaRuby.js'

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
// recorded text (a passage with read-aloud audio, a listening script, option
// or question) keeps the readings its recording was made from.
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
      .filter((entry) =>
        passages
          ? !recordedPassages.has(entry.textMd5)
          : entry.subject !== 'LISTENING' ||
            (entry.target ?? '').startsWith('EXPLANATION')
      )
      .filter(
        (entry) =>
          groupKanjiCounters(fixNumberCounters(entry.ruby)) !== entry.ruby
      )
      .map((entry) => entry.textMd5)
    expect(off).toEqual([])
  })
})
