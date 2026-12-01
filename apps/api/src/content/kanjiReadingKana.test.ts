import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { kanjiReadingOptionsLosingKana } from './kanjiReadingKana.js'
import { readExplanationJaFile } from './explanationJaPublish.js'
import {
  KANJI_READING_KANA_FILE_NAMES,
  QUESTION_SET_FILE_NAMES,
  readQuestionSet
} from './questionSetPublish.js'

const importDirectory = fileURLToPath(
  new URL('../../../../content/question-imports', import.meta.url)
)
const explanationsJaFile = fileURLToPath(
  new URL(
    '../../../../content/translations/explanations-ja.v1.json',
    import.meta.url
  )
)
const fixFile = fileURLToPath(
  new URL(
    '../../../../content/translations/kanji-reading-kana.v1.json',
    import.meta.url
  )
)

/** The 33 fixed questions with their answer as published before the fix. */
const ANSWERS: ReadonlyArray<readonly [string, string, string]> = [
  ['n1-a2-vocabulary-02', 'option-2', 'もっぱら'],
  ['n1-a3-vocabulary-02', 'option-4', 'たずさわって'],
  ['n1-b11-vocabulary-01', 'option-1', 'うながした'],
  ['n1-b11-vocabulary-02', 'option-4', 'いこい'],
  ['n1-b11-vocabulary-12', 'option-3', 'かせいだ'],
  ['n1-k4-vocabulary-14', 'option-3', 'ついやした'],
  ['n1-k4-vocabulary-15', 'option-4', 'もれて'],
  ['n2-b11-vocabulary-03', 'option-3', 'すすめられた'],
  ['n2-b11-vocabulary-07', 'option-3', 'めぐまれた'],
  ['n2-b11-vocabulary-11', 'option-4', 'あびた'],
  ['n2-k4-vocabulary-22', 'option-2', 'うやまって'],
  ['n2-k4-vocabulary-24', 'option-4', 'けわしい'],
  ['n3-a3-vocabulary-02', 'option-1', 'とどいた'],
  ['n3-b11-vocabulary-04', 'option-2', 'よごれた'],
  ['n3-b11-vocabulary-05', 'option-1', 'かった'],
  ['n3-b11-vocabulary-06', 'option-1', 'おして'],
  ['n3-b11-vocabulary-12', 'option-1', 'こまかく'],
  ['n3-k4-vocabulary-20', 'option-2', 'ことわった'],
  ['n3-k4-vocabulary-21', 'option-2', 'ささえて'],
  ['n3-k4-vocabulary-22', 'option-3', 'かくして'],
  ['n3-k4-vocabulary-23', 'option-1', 'まもって'],
  ['n3-k4-vocabulary-24', 'option-2', 'いのって'],
  ['n3-rw-vocabulary-01', 'option-1', 'へって'],
  ['n4-b11-vocabulary-07', 'option-3', 'おきて'],
  ['n4-b11-vocabulary-08', 'option-3', 'うって'],
  ['n4-k4-vocabulary-17', 'option-2', 'はじまります'],
  ['n4-k4-vocabulary-18', 'option-4', 'ならって'],
  ['n4-k4-vocabulary-19', 'option-2', 'かんがえて'],
  ['n5-b11-vocabulary-03', 'option-1', 'ともだち'],
  ['n5-b11-vocabulary-06', 'option-4', 'たべます'],
  ['n5-k4-vocabulary-09', 'option-4', 'のみます'],
  ['n5-k4-vocabulary-11', 'option-3', 'かきます'],
  ['n5-k4-vocabulary-12', 'option-3', 'ききました']
]

const question = (word: string, options: string[]) => ({
  questionType: 'KANJI_READING',
  questionText: `「${word}」の読み方として最もよいものはどれですか。`,
  options: options.map((text) => ({ text }))
})

describe('kanji reading options keep the shown kana (okurigana fix)', () => {
  it('refuses an option that changes or drops a shown kana', () => {
    expect(
      kanjiReadingOptionsLosingKana(
        question('専ら', ['せんら', 'もっぱら', 'もはや', 'あらかた'])
      )
    ).toEqual(['もはや', 'あらかた'])
    // A kanji run reads as at least one character.
    expect(
      kanjiReadingOptionsLosingKana(
        question('起きて', ['おきて', 'きて', 'おこきて', 'いきて'])
      )
    ).toEqual(['きて'])
    expect(
      kanjiReadingOptionsLosingKana(
        question('専ら', ['せんら', 'もっぱら', 'もっばら', 'もぱら'])
      )
    ).toEqual([])
  })

  it('leaves a word without kana and other question types alone', () => {
    expect(
      kanjiReadingOptionsLosingKana(question('学校', ['がっこう', 'がこう']))
    ).toEqual([])
    expect(
      kanjiReadingOptionsLosingKana({
        ...question('起きて', ['きて']),
        questionType: 'ORTHOGRAPHY'
      })
    ).toEqual([])
  })

  it('holds for every kanji reading question of the 50 import files', async () => {
    const files = await readQuestionSet(
      importDirectory,
      QUESTION_SET_FILE_NAMES
    )
    const items = files.flatMap((file) => file.items)
    const checked = items.filter(
      ({ content }) => content.questionType === 'KANJI_READING'
    )
    expect(checked.length).toBeGreaterThan(200)
    expect(
      items.flatMap(({ clientItemId, content }) =>
        kanjiReadingOptionsLosingKana(content).map(
          (option) => `${clientItemId} ${option}`
        )
      )
    ).toEqual([])
  })

  it('keeps each fixed question, its answer and its answer number', async () => {
    const files = await readQuestionSet(
      importDirectory,
      QUESTION_SET_FILE_NAMES
    )
    const byId = new Map(
      files
        .filter(({ name }) =>
          (KANJI_READING_KANA_FILE_NAMES as readonly string[]).includes(name)
        )
        .flatMap((file) => file.items)
        .map((item) => [item.clientItemId, item.content])
    )
    const fix = await readExplanationJaFile(fixFile)
    expect(fix.items.map(({ clientItemId }) => clientItemId)).toEqual(
      ANSWERS.map(([clientItemId]) => clientItemId)
    )
    for (const [clientItemId, correctOptionKey, correctText] of ANSWERS) {
      const content = byId.get(clientItemId)
      expect(content?.questionType).toBe('KANJI_READING')
      expect(content?.correctOptionKey).toBe(correctOptionKey)
      expect(
        content?.options.find(
          (option) => option.clientOptionKey === correctOptionKey
        )?.text
      ).toBe(correctText)
    }
    // The run's file carries the set's explanations; a Japanese explanation
    // the set does not hold is the one explanations-ja.v1.json publishes.
    const published = await readExplanationJaFile(explanationsJaFile)
    const publishedJa = new Map(
      published.items.map((item) => [item.clientItemId, item.explanationJa])
    )
    for (const item of fix.items) {
      const content = byId.get(item.clientItemId)
      expect(item.explanationKo).toBe(content?.explanationKo)
      expect(item.explanationJa).toBe(
        content?.explanationJa ?? publishedJa.get(item.clientItemId)
      )
      // Each Japanese explanation lives in exactly one of the two files.
      expect(content?.explanationJa === null).toBe(
        publishedJa.has(item.clientItemId)
      )
    }
    expect(JSON.parse(await readFile(fixFile, 'utf8')).items).toHaveLength(33)
  })
})
