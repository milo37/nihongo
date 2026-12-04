import { describe, expect, it } from 'vitest'
import { md5 } from './furiganaPassageList.js'
import type { FuriganaTextList } from './furiganaTextList.js'
import {
  applyFuriganaTextLoad,
  countFuriganaTextSteps,
  planFuriganaTextLoad,
  type FuriganaTextRow
} from './furiganaTextLoad.js'

const TEXT = '駅はどこですか。'
const SEGMENTS = [{ start: 0, length: 1, reading: 'えき' }]

const list = (reviewed: boolean, texts = [TEXT]): FuriganaTextList => ({
  schemaVersion: 1,
  generator: 'test',
  level: 'N5',
  texts: texts.map((text) => ({
    subject: 'VOCABULARY',
    target: 'QUESTION_TEXT',
    textMd5: md5(text),
    ruby: text.replace('駅', '{駅|えき}'),
    reviewedBy: reviewed ? 'content' : null,
    reviewedAt: reviewed ? '2026-12-01' : null
  }))
})

const row = (
  keyId: string,
  stored: Partial<FuriganaTextRow> = {}
): FuriganaTextRow => ({
  target: 'QUESTION_TEXT',
  keyId,
  subject: 'VOCABULARY',
  textMd5: md5(TEXT),
  furiganaId: null,
  storedMd5: null,
  segments: null,
  reviewedBy: null,
  reviewedAt: null,
  ...stored
})

const loaded = {
  furiganaId: 'f-1',
  storedMd5: md5(TEXT),
  segments: SEGMENTS,
  reviewedBy: 'content',
  reviewedAt: '2026-12-01'
}

describe('#1413 question text furigana load', () => {
  it('같은 글을 가진 version마다 한 줄을 만들고, 같은 줄은 그대로 둔다', () => {
    const plan = planFuriganaTextLoad(list(true), [
      row('v-1'),
      row('v-2', loaded),
      row('v-3', { ...loaded, furiganaId: 'f-3', reviewedAt: '2026-11-30' })
    ])
    expect(plan.reviewed).toBe(1)
    expect(plan.unchanged).toBe(1)
    expect(plan.missingText).toBe(0)
    expect(plan.steps).toEqual([
      {
        kind: 'create',
        row: {
          target: 'QUESTION_TEXT',
          keyId: 'v-1',
          textMd5: md5(TEXT),
          segments: SEGMENTS,
          reviewedBy: 'content',
          reviewedAt: '2026-12-01'
        }
      },
      {
        kind: 'update',
        id: 'f-3',
        row: expect.objectContaining({ keyId: 'v-3' })
      }
    ])
  })

  it('검수가 풀리거나 파일에서 빠진 줄은 지우고, 없는 글은 센다', () => {
    const plan = planFuriganaTextLoad(list(false), [row('v-2', loaded)])
    expect(plan.steps).toEqual([{ kind: 'delete', id: 'f-1' }])
    const missing = planFuriganaTextLoad(list(true, ['本はどこですか。']), [])
    expect(missing.missingText).toBe(1)
    expect(missing.steps).toEqual([])
  })

  it('보기는 보기 id로, 문장·해설은 version id로 넣고, 행 수가 다르면 멈춘다', async () => {
    const calls: Array<[string, readonly unknown[]]> = []
    const plan = planFuriganaTextLoad(
      {
        ...list(true),
        texts: [
          ...list(true).texts,
          { ...list(true).texts[0]!, target: 'OPTION' },
          { ...list(true).texts[0]!, target: 'EXPLANATION_JA' },
          // JLP-1019: a listening dialogue takes the version key too.
          { ...list(true).texts[0]!, target: 'LISTENING_SCRIPT' }
        ]
      },
      [
        row('v-1'),
        row('o-1', { target: 'OPTION' }),
        row('v-1', { target: 'EXPLANATION_JA' }),
        row('v-2', { target: 'LISTENING_SCRIPT' })
      ]
    )
    expect(countFuriganaTextSteps(plan, 'create')).toBe(4)
    await applyFuriganaTextLoad(async (sql, values) => {
      calls.push([sql, values])
      return 1
    }, plan)
    expect(
      calls.map(([sql, values]) => [
        /"questionOptionId"/u.test(sql) ? 'option' : 'version',
        values[0],
        values[1]
      ])
    ).toEqual([
      ['version', 'QUESTION_TEXT', 'v-1'],
      ['option', 'OPTION', 'o-1'],
      ['version', 'EXPLANATION_JA', 'v-1'],
      ['version', 'LISTENING_SCRIPT', 'v-2']
    ])
    await expect(applyFuriganaTextLoad(async () => 0, plan)).rejects.toThrow(
      'FURIGANA_LOAD_RESULT_INVALID'
    )
  })
})
