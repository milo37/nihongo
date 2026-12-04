import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { md5 } from './furiganaPassageList.js'
import { listeningAudioKey } from './listeningAudio.js'
import {
  collectImportedTexts,
  draftKoreanRuby,
  isRetiredTextListPath,
  listeningScriptText,
  parseFuriganaTextList,
  planFuriganaTextList,
  retiredTextListPath,
  withRetiredTexts,
  type FuriganaTextEntry
} from './furiganaTextList.js'

// A stand-in analyzer: every kanji reads as one of a fixed few.
const READINGS: Record<string, string> = { 駅: 'えき', 前: 'まえ', 本: 'ほん' }
const draft = (text: string): string =>
  text.replace(/[駅前本]/gu, (char) => `{${char}|${READINGS[char]}}`)

const item = (content: Record<string, unknown>) => ({
  content: {
    level: 'N5',
    subject: 'VOCABULARY',
    questionText: '駅はどこですか。',
    explanationJa: null,
    explanationKo: '駅은 えき로 읽습니다.',
    options: [{ text: 'えき' }, { text: '本' }, { text: '本' }],
    ...content
  }
})

const entry = (
  target: FuriganaTextEntry['target'],
  ruby: string,
  text: string,
  reviewed = false
): FuriganaTextEntry => ({
  subject: 'VOCABULARY',
  target,
  textMd5: md5(text),
  ruby,
  reviewedBy: reviewed ? 'content' : null,
  reviewedAt: reviewed ? '2026-12-01' : null
})

describe('#1413 question text furigana list', () => {
  it('글자마다 한 번, 한자가 있는 글만, 청해도 문제·보기·해설을 모은다', () => {
    const texts = collectImportedTexts([
      {
        items: [
          item({}),
          item({ explanationJa: '駅の前です。' }),
          item({
            subject: 'LISTENING',
            questionText: '駅で何をしますか。',
            explanationKo: '本을 삽니다.'
          }),
          item({ level: 'N4' })
        ]
      }
    ])
    expect(
      texts.map(({ level, subject, target, text }) => [
        level,
        subject,
        target,
        text
      ])
    ).toEqual([
      ['N5', 'VOCABULARY', 'QUESTION_TEXT', '駅はどこですか。'],
      ['N5', 'VOCABULARY', 'OPTION', '本'],
      ['N5', 'VOCABULARY', 'EXPLANATION_KO', '駅은 えき로 읽습니다.'],
      ['N5', 'VOCABULARY', 'EXPLANATION_JA', '駅の前です。'],
      ['N5', 'LISTENING', 'QUESTION_TEXT', '駅で何をしますか。'],
      ['N5', 'LISTENING', 'OPTION', '本'],
      ['N5', 'LISTENING', 'EXPLANATION_KO', '本을 삽니다.'],
      ['N4', 'VOCABULARY', 'QUESTION_TEXT', '駅はどこですか。'],
      ['N4', 'VOCABULARY', 'OPTION', '本'],
      ['N4', 'VOCABULARY', 'EXPLANATION_KO', '駅은 えき로 읽습니다.']
    ])
  })

  it('explanations-ja로 공개된 해설은 문제 파일 해설 대신 그 글을 모은다', () => {
    const texts = collectImportedTexts(
      [
        {
          items: [
            { clientItemId: 'q-1', ...item({ explanationJa: '駅の前。' }) },
            { clientItemId: 'q-2', ...item({ explanationJa: '本の前。' }) },
            { clientItemId: 'q-3', ...item({ explanationJa: '前の駅。' }) }
          ]
        }
      ],
      new Map([
        ['q-1', { explanationJa: '駅の前です。', explanationKo: '本은 ほん.' }],
        ['q-3', { explanationJa: null }]
      ])
    )
    expect(
      texts
        .filter(({ target }) => target.startsWith('EXPLANATION'))
        .map(({ target, text }) => [target, text])
    ).toEqual([
      ['EXPLANATION_JA', '駅の前です。'],
      ['EXPLANATION_KO', '本은 ほん.'],
      ['EXPLANATION_JA', '本の前。'],
      ['EXPLANATION_KO', '駅은 えき로 읽습니다.']
    ])
  })

  it('한국어 해설은 일본어 덩어리만 읽기를 단다', () => {
    expect(draftKoreanRuby('핵심: 駅前 = えきまえ(역 앞)', draft)).toBe(
      '핵심: {駅|えき}{前|まえ} = えきまえ(역 앞)'
    )
  })

  it('검수본은 그대로 두고, 같은 글의 검수 읽기를 다시 쓰고, 급수 밖은 뺀다', () => {
    const imported = collectImportedTexts([
      { items: [item({}), item({ level: 'N4' })] }
    ])
    const kept = entry(
      'QUESTION_TEXT',
      '{駅|えき}はどこですか。',
      '駅はどこですか。',
      true
    )
    const stale = entry('OPTION', '{前|まえ}', '前')
    const next = planFuriganaTextList(
      'N5',
      imported,
      {
        schemaVersion: 1,
        generator: 'old',
        level: 'N5',
        texts: [kept, stale]
      },
      draft,
      'test'
    )
    expect(next.level).toBe('N5')
    expect(next.generator).toBe('test')
    expect(next.texts).toEqual([
      kept,
      entry('OPTION', '{本|ほん}', '本'),
      entry(
        'EXPLANATION_KO',
        '{駅|えき}은 えき로 읽습니다.',
        '駅은 えき로 읽습니다.'
      )
    ])
    // The written list reads back.
    expect(parseFuriganaTextList(JSON.stringify(next))).toEqual(next)
  })

  it('글자 불일치·중복·검수 표시 짝을 거부하고, 청해 보기는 받는다', () => {
    const list = (texts: unknown[]) =>
      JSON.stringify({ schemaVersion: 1, generator: 't', level: 'N5', texts })
    const good = entry('OPTION', '{本|ほん}', '本')
    expect(() => parseFuriganaTextList(list([good]))).not.toThrow()
    expect(() =>
      parseFuriganaTextList(list([{ ...good, ruby: '{前|まえ}' }]))
    ).toThrow()
    expect(() => parseFuriganaTextList(list([good, good]))).toThrow(
      /Duplicate/u
    )
    expect(() =>
      parseFuriganaTextList(list([{ ...good, subject: 'LISTENING' }]))
    ).not.toThrow()
    expect(() =>
      parseFuriganaTextList(list([{ ...good, reviewedBy: 'content' }]))
    ).toThrow()
  })
})

describe('JLP-1006 retired version texts', () => {
  const list = (level: 'N5' | 'N4', texts: FuriganaTextEntry[]) => ({
    schemaVersion: 1 as const,
    generator: 't',
    level,
    texts
  })
  const current = entry('OPTION', '{本|ほん}', '本', true)
  const retired = entry('OPTION', '{駅|えき}', '駅', true)

  it('급수 파일 옆의 퇴역 파일 경로를 알아본다', () => {
    const path = 'content/furigana/question-texts.n5.v1.json'
    expect(retiredTextListPath(path)).toBe(
      'content/furigana/question-texts.n5.retired.v1.json'
    )
    expect(isRetiredTextListPath(path)).toBe(false)
    expect(isRetiredTextListPath(retiredTextListPath(path))).toBe(true)
  })

  it('퇴역 글을 더하고, 같은 글이나 다른 급수는 거부한다', () => {
    expect(
      withRetiredTexts(list('N5', [current]), list('N5', [retired])).texts
    ).toEqual([current, retired])
    expect(() =>
      withRetiredTexts(list('N5', [current]), list('N5', [current]))
    ).toThrow(/Duplicate/u)
    expect(() =>
      withRetiredTexts(list('N5', [current]), list('N4', [retired]))
    ).toThrow(/N4/u)
  })

  it('저장소의 퇴역 파일은 모두 검수본이고 급수 파일과 겹치지 않는다', async () => {
    const directory = fileURLToPath(
      new URL('../../../../content/furigana/', import.meta.url)
    )
    const names = (await readdir(directory)).filter(isRetiredTextListPath)
    for (const name of names) {
      const extra = parseFuriganaTextList(await readFile(join(directory, name)))
      expect(extra.texts.every((text) => text.reviewedBy !== null)).toBe(true)
      const main = parseFuriganaTextList(
        await readFile(
          join(directory, name.replace('.retired.v1.json', '.v1.json'))
        )
      )
      expect(() => withRetiredTexts(main, extra)).not.toThrow()
    }
  })
})

describe('JLP-1019 listening dialogue readings', () => {
  const script = [
    { speaker: 'F', text: '駅はどこですか。' },
    { speaker: 'M', text: 'あそこです。' },
    { speaker: 'F', text: '本屋の前ですね。' }
  ]

  it('대화는 줄을 줄바꿈으로 이은 글 하나로 모으고, 줄마다 따로 초안을 만든다', () => {
    const imported = collectImportedTexts([
      { items: [item({ subject: 'LISTENING', script })] },
      // No kanji in the dialogue: nothing to read.
      {
        items: [
          item({
            subject: 'LISTENING',
            script: [{ speaker: 'N', text: 'はい。' }]
          })
        ]
      }
    ]).filter(({ target }) => target === 'LISTENING_SCRIPT')
    expect(imported).toEqual([
      {
        level: 'N5',
        subject: 'LISTENING',
        target: 'LISTENING_SCRIPT',
        text: '駅はどこですか。\nあそこです。\n本屋の前ですね。'
      }
    ])
    const lines: string[] = []
    const next = planFuriganaTextList(
      'N5',
      imported,
      null,
      (text) => {
        lines.push(text)
        return draft(text)
      },
      'test'
    )
    expect(lines).toEqual(script.map(({ text }) => text))
    expect(next.texts).toEqual([
      {
        ...entry(
          'LISTENING_SCRIPT',
          '{駅|えき}はどこですか。\nあそこです。\n{本|ほん}屋の{前|まえ}ですね。',
          listeningScriptText(script)
        ),
        subject: 'LISTENING'
      }
    ])
    expect(parseFuriganaTextList(JSON.stringify(next))).toEqual(next)
  })

  it('저장소의 대화 읽기는 청해 문제의 대화 글자로 만들었고, 음성 키는 읽기와 상관없다', async () => {
    const root = new URL('../../../../content/', import.meta.url)
    const imports = await readdir(
      fileURLToPath(new URL('question-imports/', root))
    )
    const scripts = new Map<
      string,
      {
        level: string
        script: typeof script
        questionType: string
        options: { text: string }[]
      }
    >()
    for (const name of imports.filter((file) => file.endsWith('.json'))) {
      const file = JSON.parse(
        await readFile(
          fileURLToPath(new URL(`question-imports/${name}`, root)),
          'utf8'
        )
      ) as {
        items: Array<{
          content: {
            level: string
            questionType: string
            script?: typeof script | null
            options: { text: string }[]
          }
        }>
      }
      for (const { content } of file.items) {
        if (!content.script) continue
        scripts.set(
          `${content.level}/${md5(listeningScriptText(content.script))}`,
          {
            level: content.level,
            script: content.script,
            questionType: content.questionType,
            options: content.options
          }
        )
      }
    }
    let dialogues = 0
    for (const level of ['n5', 'n4', 'n3', 'n2', 'n1']) {
      const list = parseFuriganaTextList(
        await readFile(
          fileURLToPath(
            new URL(`furigana/question-texts.${level}.v1.json`, root)
          )
        )
      )
      for (const text of list.texts.filter(
        ({ target }) => target === 'LISTENING_SCRIPT'
      )) {
        dialogues += 1
        const source = scripts.get(`${list.level}/${text.textMd5}`)
        expect(source, text.textMd5).toBeDefined()
        // One ruby line per dialogue line.
        expect(text.ruby.split('\n')).toHaveLength(source!.script.length)
        // The audio key reads each line's speaker and text only: the same
        // lines with their readings beside them make the same key.
        const key = {
          questionType: source!.questionType as 'QUICK_RESPONSE',
          optionTexts: source!.options.map(({ text: option }) => option),
          engine: 'polly-neural',
          voices: { M: 'Takumi', F: 'Kazuha', N: 'Tomoko' }
        }
        const rubyLines = text.ruby.split('\n')
        expect(
          listeningAudioKey({
            ...key,
            script: source!.script.map((line, index) => ({
              ...line,
              ruby: rubyLines[index]
            })) as never
          })
        ).toBe(listeningAudioKey({ ...key, script: source!.script as never }))
      }
    }
    expect(dialogues).toBe(156)
  })
})
