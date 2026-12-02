import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readExplanationJaFile } from './explanationJaPublish.js'
import { OPTION_BIAS_P2_FILE_NAMES } from './questionSetPublish.js'

interface Item {
  readonly clientItemId: string
  readonly content: {
    readonly correctOptionKey: string
    readonly passage?: string | null
    readonly questionText: string
    readonly tagNames: readonly string[]
    readonly difficulty: string
    readonly explanationJa: string | null
    readonly explanationKo: string
    readonly options: ReadonlyArray<{ readonly clientOptionKey: string }>
  }
}

const importDirectory = fileURLToPath(
  new URL('../../../../content/question-imports', import.meta.url)
)
const fixFile = fileURLToPath(
  new URL(
    '../../../../content/translations/option-bias-p2.v1.json',
    import.meta.url
  )
)

const publishedFile = fileURLToPath(
  new URL(
    '../../../../content/translations/explanations-ja.v1.json',
    import.meta.url
  )
)

const readItems = async (name: string): Promise<Item[]> =>
  (
    JSON.parse(await readFile(join(importDirectory, name), 'utf8')) as {
      items: Item[]
    }
  ).items

/**
 * Per file, as on dev before the second option bias fix (#1405): the sha256 of
 * each question's id, answer key, passage, question text, tags, difficulty
 * and option keys, in order. The fix rewrites options and explanations only.
 */
const BEFORE: Readonly<Record<string, string>> = {
  'n1.add.v1.json':
    '5eb2a278e40609a356c881f5e8266e8f1246febb7351be16d650d083cef81817',
  'n1.b1.v1.json':
    '7147bebe0896fdf1d7d81f7c74650e3690bf31f0e6b9f0c60843086c5cf6f005',
  'n1.b11.v1.json':
    '490889baf834e31b2c552bbd6fb08403e16e976b97080f86966d8610df47287d',
  'n1.b13.v1.json':
    '07763f0a1c27d6bc3a8cb7f131633187b87979da09125a26858169d1d89ff3c2',
  'n2.v1.json':
    '3c49d23a956f420bf6da7663cd8ae7045acd2fca67f6c3e9be183982a6a3d21a',
  'n2.add.v1.json':
    '1587cf0570a74ed05eb4f7e1788764cf07aa94ab1d59c0f515cb997b4d865bf1',
  'n2.add2.v1.json':
    '7aff86e9025a0863e893c0ceeaf8051b42965c404ea2b4e156971dd3a900d971',
  'n2.b2.v1.json':
    '3282fd960e4400dd465302935ec489c51b637de17218dfada03538c2a4825247',
  'n2.b11.v1.json':
    'be67a963d1e58f266ccc7e60a42e28d11ff71341c3a4c884c50f2445b0a570a1',
  'n2.b13.v1.json':
    'c43dff386edcac4498f6a959339e939974d38e5e5c1b8c9b63ee25ed9d21cf5e',
  'n3.v1.json':
    '0440333217925a3024541a5301341063d429b050e34df4a4dfbf1e71cd00ce0e',
  'n3.add.v1.json':
    '1342250b9e1b00d53e0eba24fb98f3af34544294be1d9786980cf3966ed64e1b',
  'n3.add2.v1.json':
    '6406522e8cf2e455bb3c6b0f40fe6241865fa00a051b5f947982cf16425b7cac',
  'n3.b3.v1.json':
    '309d2e2f7482a5ac71930b8c9cedfc19812aaf185e475ff0cc5eb33947f24814',
  'n3.b11.v1.json':
    'fa9254438180c1036d6aaff0b9d575e2c004c9f45b4c24fce12a31a05441532d',
  'n3.b13.v1.json':
    'c19d8018ec3b4a1e4d177533f91676080375651153079071f9e4c662ed902cf2',
  'n4.v1.json':
    'fb9c0f08d1e8d4dd417aabc83deb31b4fda72a0e04a56467ec8138538e436806',
  'n4.add.v1.json':
    '91f8d4ec2c38dac716054eb0c52ee25b7a12c2d247c6a98ee02bf4d5ddc80201',
  'n4.add2.v1.json':
    'd69c34d38c79847368453a0739f2345a77b6484673aafbc8340f21d74aeda220',
  'n4.b6.v1.json':
    '1a40d5db4e7cd762bfb7f3995328ff082a2418ad29c1b786f51682c9f3c17f6d',
  'n4.b11.v1.json':
    '9efb4e1f187263ccfd7b627cb0962de4d6d3d77a070aa147794c43677dbec879',
  'n4.b13.v1.json':
    '1bd2c44bc81f6301743c40cc6f81e940fcc6ae221cd76a0fd1c0ecbd68f0b4cc',
  'n5.v1.json':
    '31dc0dabdc4c1709577446d152eaf7d41b3c2b478ca427b32e593354c8a9d6fd',
  'n5.add.v1.json':
    'd012b09f7fe30c51845ed87a167bf7300f75ac60cd5ffe6da502110c368c6d7e',
  'n5.add2.v1.json':
    '0bfd62b9b349514d6509bc8b06b395b0e55c5280d3650560038f93c3bd72e102',
  'n5.b7.v1.json':
    'c3fa8c015a378ffe0f6f713ff71a813958fb1636c5f8f33252e833de696d2046',
  'n5.b11.v1.json':
    '7b960ae7d9f73add75528e70d65d369c04b781947f608a28d3ffd6d0bce5c84f',
  'n5.b13.v1.json':
    '38410e252cab4c66034b9015d7608cbc3b81138a4290128b86307c3403ae9f75'
}

describe('#1405 second option bias fix', () => {
  it('keeps every answer, passage, question text, tag and option key', async () => {
    const after: Record<string, string> = {}
    for (const name of OPTION_BIAS_P2_FILE_NAMES) {
      const kept = (await readItems(name)).map(({ clientItemId, content }) => [
        clientItemId,
        content.correctOptionKey,
        content.passage ?? null,
        content.questionText,
        content.tagNames,
        content.difficulty,
        content.options.map((option) => option.clientOptionKey)
      ])
      after[name] = createHash('sha256')
        .update(JSON.stringify(kept))
        .digest('hex')
    }
    expect(after).toEqual(BEFORE)
  })

  it('publishes the 115 rewritten questions without erasing a published explanation', async () => {
    const run = await readExplanationJaFile(fixFile)
    const ids = run.items.map(({ clientItemId }) => clientItemId)
    expect(ids).toHaveLength(115)
    expect(new Set(ids).size).toBe(ids.length)
    const published = new Map(
      (await readExplanationJaFile(publishedFile)).items.map((item) => [
        item.clientItemId,
        item
      ])
    )
    const setItems = new Map<string, Item>()
    for (const name of OPTION_BIAS_P2_FILE_NAMES) {
      for (const item of await readItems(name)) {
        setItems.set(item.clientItemId, item)
      }
    }
    for (const item of run.items) {
      const content = setItems.get(item.clientItemId)?.content
      expect(content, item.clientItemId).toBeDefined()
      // A Japanese explanation published from explanations-ja (#976, #1239,
      // #1243) stays the published one; the set file never got it (#1417).
      expect(item.explanationJa, item.clientItemId).toBe(
        published.get(item.clientItemId)?.explanationJa ??
          content?.explanationJa ??
          null
      )
      expect(item.explanationJa, item.clientItemId).not.toBeNull()
      expect(item.explanationKo, item.clientItemId).toBe(
        published.get(item.clientItemId)?.explanationKo ??
          content?.explanationKo
      )
    }
  })
})
