import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readExplanationJaFile } from './explanationJaPublish.js'
import { OPTION_BIAS_P3_FILE_NAMES } from './questionSetPublish.js'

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
    '../../../../content/translations/option-bias-p3.v1.json',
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
 * Per file, as on dev before the third option bias fix (#1405, 66e7a0cc): the
 * sha256 of each question's id, answer key, passage, question text, tags,
 * difficulty and option keys, in order. The fix rewrites options and
 * explanations only (sentence building: only where the pieces split).
 */
const BEFORE: Readonly<Record<string, string>> = {
  'n3.add.v1.json':
    '1342250b9e1b00d53e0eba24fb98f3af34544294be1d9786980cf3966ed64e1b',
  'n3.add2.v1.json':
    '6406522e8cf2e455bb3c6b0f40fe6241865fa00a051b5f947982cf16425b7cac',
  'n3.b5.v1.json':
    '0841a020151f052fb243dd1dd069310d8247cfdfdb11f292ebe43ac7eb60caf2'
}

describe('#1405 third option bias fix', () => {
  it('keeps every answer, passage, question text, tag and option key', async () => {
    const after: Record<string, string> = {}
    for (const name of OPTION_BIAS_P3_FILE_NAMES) {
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

  it('publishes the 8 rewritten N3 questions without erasing a published explanation', async () => {
    const run = await readExplanationJaFile(fixFile)
    const ids = run.items.map(({ clientItemId }) => clientItemId)
    expect(ids).toHaveLength(8)
    expect(new Set(ids).size).toBe(ids.length)
    const published = new Map(
      (await readExplanationJaFile(publishedFile)).items.map((item) => [
        item.clientItemId,
        item
      ])
    )
    const setItems = new Map<string, Item>()
    for (const name of OPTION_BIAS_P3_FILE_NAMES) {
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
