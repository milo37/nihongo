import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readExplanationJaFile } from './explanationJaPublish.js'
import { READING_R3_FILE_NAMES } from './questionSetPublish.js'

interface Item {
  readonly clientItemId: string
  readonly content: {
    readonly correctOptionKey: string
    readonly passage: string | null
    readonly questionText: string
    readonly explanationJa: string | null
    readonly explanationKo: string
  }
}

const readItems = async (name: string): Promise<Item[]> =>
  (
    JSON.parse(await readFile(join(importDirectory, name), 'utf8')) as {
      items: Item[]
    }
  ).items

const importDirectory = fileURLToPath(
  new URL('../../../../content/question-imports', import.meta.url)
)
const fixFile = fileURLToPath(
  new URL(
    '../../../../content/translations/reading-r3-bias.v1.json',
    import.meta.url
  )
)

/**
 * Per file, as on dev before the option bias fix (#1405): the answer option
 * number of each question in order, and the sha256 of the ids, passages and
 * question texts.
 */
const BEFORE: Readonly<Record<string, readonly [string, string]>> = {
  'n1.r3.v1.json': [
    '423114411313344241211242112343342222233334141',
    '745a30c2e9ab0ce3d11195ff97968b5b027f9591c3657ff4bfde2d04270af4c3'
  ],
  'n2.r3.v1.json': [
    '213231341334322241441134233421243224341111142',
    'b517e017ae5f101ba0654e34fdddddcac0e0be300710c28e1bbcbdfd43a0f960'
  ],
  'n3.r3.v1.json': [
    '144313412114241124233132113342243231214242334',
    '06ad4b0044753772404364941f47dbeaf67e1c6a4db817663bc398834c014da1'
  ],
  'n4.r3.v1.json': [
    '441241121344231242134144312132324332221113334',
    'fd4bdfaffd93a5d44d8d4dda686604d6c4a3f9cd54772537b4e14a2b590c318d'
  ],
  'n5.r3.v1.json': [
    '131443314314243334312343232242111122112144422',
    '5e8be4cc12813c263347bfe76a7722f3f3200dd648aaeab4ae736a19338c4536'
  ]
}

describe('reading round 3 option bias fix (#1405)', () => {
  it('keeps every answer number, passage and question text', async () => {
    for (const name of READING_R3_FILE_NAMES) {
      const items = await readItems(name)
      expect(
        items.map(({ content }) => content.correctOptionKey.at(-1)).join('')
      ).toBe(BEFORE[name]?.[0])
      expect(
        createHash('sha256')
          .update(
            JSON.stringify(
              items.map(({ clientItemId, content }) => [
                clientItemId,
                content.passage,
                content.questionText
              ])
            )
          )
          .digest('hex')
      ).toBe(BEFORE[name]?.[1])
    }
  })

  it('runs the 137 rewritten questions (89 + 48) with the explanations of the set', async () => {
    const fix = await readExplanationJaFile(fixFile)
    expect(fix.items).toHaveLength(137)
    const items = new Map<string, Item['content']>()
    for (const name of READING_R3_FILE_NAMES) {
      for (const { clientItemId, content } of await readItems(name))
        items.set(clientItemId, content)
    }
    for (const { clientItemId, explanationJa, explanationKo } of fix.items) {
      expect(items.get(clientItemId), clientItemId).toMatchObject({
        explanationJa,
        explanationKo
      })
    }
    expect(
      new Set(fix.items.map(({ clientItemId }) => clientItemId)).size
    ).toBe(137)
  })
})
