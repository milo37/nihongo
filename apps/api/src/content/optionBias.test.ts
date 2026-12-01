import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  OPTION_BIAS_EXEMPT_FILE_NAMES,
  type OptionBiasItem,
  measureOptionBias,
  optionBiasFailures
} from './optionBias.js'
import { QUESTION_SET_FILE_NAMES } from './questionSetPublish.js'

const importDirectory = fileURLToPath(
  new URL('../../../../content/question-imports', import.meta.url)
)

/**
 * Edge cases: ties, whitespace (also U+3000), no passage, an empty passage,
 * a character outside the BMP (𠮷 counts as one), LISTENING (no overlap) and
 * an empty option (left out).
 */
const FIXTURE: OptionBiasItem[] = [
  {
    clientItemId: 'r-1',
    content: {
      level: 'N3',
      subject: 'READING',
      questionType: 'MEDIUM_READING',
      questionText: '何ができたか。',
      passage: '駅前に新しい図書館ができた。',
      options: [
        { clientOptionKey: 'option-1', text: '新しい図書館ができた' },
        { clientOptionKey: 'option-2', text: '駅' },
        { clientOptionKey: 'option-3', text: '公園があります' },
        { clientOptionKey: 'option-4', text: '店' }
      ],
      correctOptionKey: 'option-1'
    }
  },
  {
    clientItemId: 'r-2',
    content: {
      level: 'N3',
      subject: 'READING',
      questionType: 'MEDIUM_READING',
      questionText: 'なぜか。',
      passage: '雨が 降ったので　試合は中止になった。',
      options: [
        { clientOptionKey: 'option-1', text: '雨が降ったから' },
        { clientOptionKey: 'option-2', text: '試合 は中止' },
        { clientOptionKey: 'option-3', text: '風' },
        { clientOptionKey: 'option-4', text: '晴れていたから' }
      ],
      correctOptionKey: 'option-3'
    }
  },
  {
    clientItemId: 'r-3',
    content: {
      level: 'N3',
      subject: 'READING',
      questionType: 'MEDIUM_READING',
      questionText: 'どれか。',
      passage: null,
      options: [
        { clientOptionKey: 'option-1', text: 'あいう' },
        { clientOptionKey: 'option-2', text: 'かきく' },
        { clientOptionKey: 'option-3', text: 'さしす' },
        { clientOptionKey: 'option-4', text: 'たち' }
      ],
      correctOptionKey: 'option-4'
    }
  },
  {
    clientItemId: 'r-4',
    content: {
      level: 'N3',
      subject: 'READING',
      questionType: 'MEDIUM_READING',
      questionText: 'どれがどれか。',
      passage: '',
      options: [
        { clientOptionKey: 'option-1', text: 'どれがどれ' },
        { clientOptionKey: 'option-2', text: 'どれか' },
        { clientOptionKey: 'option-3', text: '𠮷野家です' },
        { clientOptionKey: 'option-4', text: 'あ' }
      ],
      correctOptionKey: 'option-1'
    }
  },
  {
    clientItemId: 'r-5',
    content: {
      level: 'N3',
      subject: 'READING',
      questionType: 'MEDIUM_READING',
      questionText: 'どれか。',
      passage: '今日は寒い日です。',
      options: [
        { clientOptionKey: 'option-1', text: '今日は寒い日' },
        { clientOptionKey: 'option-2', text: '寒い日です' },
        { clientOptionKey: 'option-3', text: '明日' },
        { clientOptionKey: 'option-4', text: '今日は' }
      ],
      correctOptionKey: 'option-3'
    }
  },
  {
    clientItemId: 'l-1',
    content: {
      level: 'N3',
      subject: 'LISTENING',
      questionType: 'QUICK_RESPONSE',
      questionText: '',
      passage: null,
      options: [
        { clientOptionKey: 'option-1', text: 'はい、そうです' },
        { clientOptionKey: 'option-2', text: 'いいえ' },
        { clientOptionKey: 'option-3', text: 'どうも' }
      ],
      correctOptionKey: 'option-1'
    }
  },
  {
    clientItemId: 'l-2',
    content: {
      level: 'N3',
      subject: 'LISTENING',
      questionType: 'QUICK_RESPONSE',
      questionText: '',
      passage: null,
      options: [
        { clientOptionKey: 'option-1', text: '' },
        { clientOptionKey: 'option-2', text: 'いいえ' },
        { clientOptionKey: 'option-3', text: 'どうも' }
      ],
      correctOptionKey: 'option-2'
    }
  }
]

const counts = (items: OptionBiasItem[]) =>
  [...measureOptionBias(items).values()].map((stats) => ({
    set: `${stats.level}|${stats.questionType}`,
    n: stats.n,
    L: [stats.hits.L.length, stats.total.L],
    O: [stats.hits.O.length, stats.total.O],
    S: [stats.hits.S.length, stats.total.S],
    U: [stats.hits.U.length, stats.total.U]
  }))

/** 15 questions of one set whose unique longest option is the answer `hits` times. */
const longestSet = (hits: number, size = 15): OptionBiasItem[] =>
  Array.from({ length: size }, (_, index) => ({
    clientItemId: `g-${index + 1}`,
    content: {
      level: 'N2',
      subject: 'READING',
      questionType: 'LONG_READING',
      questionText: '?',
      passage: null,
      options: [
        { clientOptionKey: 'option-1', text: 'ああああ' },
        { clientOptionKey: 'option-2', text: 'あ' },
        { clientOptionKey: 'option-3', text: 'い' },
        { clientOptionKey: 'option-4', text: 'う' }
      ],
      correctOptionKey: index < hits ? 'option-1' : 'option-2'
    }
  }))

describe('option bias (#1405)', () => {
  it('gives the values of the planning audit script (audit.py) on the fixture', () => {
    // python3 audit.py <fixture dir> → "base N3 MEDIUM_READING 5 | 1 / 2 | 2 / 3 | 2 | 3 / 4 | 1 / 1"
    // and "base N3 QUICK_RESPONSE 1 | 1 / 1 | 0 / 0 | 1 | 0 / 0 | 0 / 0"
    expect(counts(FIXTURE)).toEqual([
      {
        set: 'N3|MEDIUM_READING',
        n: 5,
        L: [1, 2],
        O: [2, 3],
        S: [3, 4],
        U: [1, 1]
      },
      {
        set: 'N3|QUICK_RESPONSE',
        n: 1,
        L: [1, 1],
        O: [0, 0],
        S: [0, 0],
        U: [0, 0]
      }
    ])
    const sets = measureOptionBias(FIXTURE)
    expect(sets.get('N3|MEDIUM_READING')?.hits).toEqual({
      L: ['r-1'],
      O: ['r-1', 'r-4'],
      S: ['r-2', 'r-3', 'r-5'],
      U: ['r-5']
    })
    expect(sets.get('N3|QUICK_RESPONSE')?.hits.L).toEqual(['l-1'])
  })

  it('fails a set above the limit with its questions, from 15 questions', () => {
    expect(optionBiasFailures(measureOptionBias(longestSet(7)))).toEqual([
      {
        level: 'N2',
        questionType: 'LONG_READING',
        measure: 'L',
        hits: 7,
        total: 15,
        clientItemIds: ['g-1', 'g-2', 'g-3', 'g-4', 'g-5', 'g-6', 'g-7']
      }
    ])
    // 6 of 15 is 40%: at the limit, not above it
    expect(optionBiasFailures(measureOptionBias(longestSet(6)))).toEqual([])
    // fewer than 15 questions are not judged
    expect(optionBiasFailures(measureOptionBias(longestSet(14, 14)))).toEqual(
      []
    )
  })

  it('exempts only files of the question set', () => {
    expect(
      OPTION_BIAS_EXEMPT_FILE_NAMES.filter(
        (name) => !(QUESTION_SET_FILE_NAMES as readonly string[]).includes(name)
      )
    ).toEqual([])
    expect(new Set(OPTION_BIAS_EXEMPT_FILE_NAMES).size).toBe(
      OPTION_BIAS_EXEMPT_FILE_NAMES.length
    )
  })

  it('passes every question-imports file not exempted', async () => {
    const items: OptionBiasItem[] = []
    for (const name of QUESTION_SET_FILE_NAMES) {
      if (OPTION_BIAS_EXEMPT_FILE_NAMES.includes(name)) continue
      const file = JSON.parse(
        await readFile(join(importDirectory, name), 'utf8')
      ) as { items: OptionBiasItem[] }
      items.push(...file.items)
    }
    expect(optionBiasFailures(measureOptionBias(items))).toEqual([])
  })
})
