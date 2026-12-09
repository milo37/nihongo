import type { ListeningScript } from '@nihongo/contracts/question/listening'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  questionImportDirectory,
  questionImportFileNames
} from '../../prisma/questionImportFiles.js'
import {
  createListeningAudioLookup,
  listeningAudioKey,
  loadListeningAudioList,
  parseListeningAudioList
} from './listeningAudio.js'
import { collectListeningQuestions } from './listeningAudioPlan.js'

const voices = { M: 'Takumi', F: 'Kazuha', N: 'Tomoko' }
const script: ListeningScript = [
  { speaker: 'F', text: 'すみません、この いすに すわっても いいですか。' }
]
const optionTexts = [
  'はい、どうぞ。',
  'いいえ、すわりません。',
  'はい、すわって います。'
]
const base: Parameters<typeof listeningAudioKey>[0] = {
  questionType: 'QUICK_RESPONSE',
  script,
  optionTexts,
  engine: 'polly-neural',
  voices
}

describe('listening audio (#1368)', () => {
  it('makes a new key when what is spoken changes', () => {
    const key = listeningAudioKey(base)
    expect(key).toMatch(/^[0-9a-f]{64}$/u)
    expect(listeningAudioKey({ ...base })).toBe(key)
    for (const changed of [
      {
        ...base,
        script: [{ speaker: 'M' as const, text: script[0]?.text ?? '' }]
      },
      { ...base, optionTexts: [...optionTexts].reverse() },
      { ...base, voices: { ...voices, F: 'Mizuki' } },
      { ...base, engine: 'other' }
    ]) {
      expect(listeningAudioKey(changed)).not.toBe(key)
    }
    // A text-option question does not read its options aloud.
    const point = { ...base, questionType: 'POINT_COMPREHENSION' as const }
    expect(listeningAudioKey({ ...point, optionTexts: ['x'] })).toBe(
      listeningAudioKey(point)
    )
  })

  it('finds only listed audio and serves only listed keys', () => {
    const key = listeningAudioKey(base)
    const lookup = createListeningAudioLookup(
      parseListeningAudioList(
        JSON.stringify({
          schemaVersion: 1,
          engine: 'polly-neural',
          voices,
          items: [{ key, durationMs: 3200 }]
        })
      )
    )
    expect(lookup.refFor(base)).toEqual({ key, durationMs: 3200 })
    expect(lookup.refFor({ ...base, optionTexts: ['x', 'y', 'z'] })).toBeNull()
    expect(lookup.has(key)).toBe(true)
    expect(lookup.has('c'.repeat(64))).toBe(false)
    expect(createListeningAudioLookup(null).refFor(base)).toBeNull()
  })

  it('reads the release list: one file per question, made on STAGING', async () => {
    const { loadListeningAudioList } = await import('./listeningAudio.js')
    const items = loadListeningAudioList()?.items ?? []
    expect(items.length).toBeGreaterThan(0)
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length)
    for (const item of items) {
      expect(item.key).toMatch(/^[0-9a-f]{64}$/u)
      expect(item.durationMs).toBeGreaterThan(0)
    }
    expect(() =>
      parseListeningAudioList(
        JSON.stringify({
          schemaVersion: 1,
          engine: 'e',
          voices,
          items: [
            { key: 'a'.repeat(64), durationMs: 1 },
            { key: 'a'.repeat(64), durationMs: 2 }
          ]
        })
      )
    ).toThrow()
  })

  // QA #1498: the list and the listening questions match one to one, so no
  // question goes without audio and no audio is left over.
  it('has audio for every listening question in the import files and no more', () => {
    const list = loadListeningAudioList()
    expect(list).not.toBeNull()
    const readFile = (name: string): unknown =>
      JSON.parse(readFileSync(resolve(questionImportDirectory, name), 'utf8'))
    const allFiles = readdirSync(questionImportDirectory).filter((name) =>
      name.endsWith('.json')
    )
    const filesWithListening = allFiles.filter(
      (name) => collectListeningQuestions([readFile(name)]).length > 0
    )
    // The generator reads the import file list; none may be left out of it.
    expect(
      filesWithListening.filter(
        (name) => !(questionImportFileNames as readonly string[]).includes(name)
      )
    ).toEqual([])

    const questions = collectListeningQuestions(
      filesWithListening.map(readFile)
    )
    expect(questions.length).toBeGreaterThan(0)
    const keys = questions.map((question) =>
      listeningAudioKey({
        ...question,
        engine: list!.engine,
        voices: list!.voices
      })
    )
    const listed = new Set(list!.items.map(({ key }) => key))
    const missing = questions
      .filter((_, index) => !listed.has(keys[index]!))
      .map(({ clientItemId }) => clientItemId)
    expect(missing).toEqual([])
    const asked = new Set(keys)
    expect(list!.items.filter(({ key }) => !asked.has(key))).toEqual([])
    expect(list!.items).toHaveLength(asked.size)

    const lookup = createListeningAudioLookup(list)
    expect(
      questions.every((question) => lookup.refFor(question) !== null)
    ).toBe(true)
  })
})
