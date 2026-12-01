import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TokenizerBuilder } from 'lindera-wasm-nodejs-ipadic'
import { readExplanationJaFile } from './explanationJaPublish.js'
import { draftRuby, kanjiWithoutReading } from './furiganaRuby.js'
import {
  collectImportedPassages,
  parseFuriganaPassageList,
  planFuriganaPassageList
} from './furiganaPassageList.js'
import {
  FURIGANA_TEXT_LEVELS,
  collectImportedTexts,
  parseFuriganaTextList,
  planFuriganaTextList
} from './furiganaTextList.js'

/**
 * #1182: writes content/furigana/reading-passages.v1.json from the reading
 * passages of content/question-imports. A development tool: the analyzer
 * (lindera, IPADIC dictionary) is a dev dependency and this file stays out of
 * the build. Reviewed entries are never overwritten. Prints one JSON line.
 * #1413: also writes question-texts.<level>.v1.json (question text, options,
 * explanations) for each level.
 */
const GENERATOR = 'lindera-wasm-nodejs-ipadic 2.0.0 (IPADIC)'
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const importDirectory = resolve(root, 'content/question-imports')
const listFile = resolve(root, 'content/furigana/reading-passages.v1.json')
const publishedExplanationFile = resolve(
  root,
  'content/translations/explanations-ja.v1.json'
)

type Token = { surface: string; reading?: string }

const run = async (): Promise<void> => {
  const builder = new TokenizerBuilder()
  builder.setDictionary('embedded://ipadic')
  builder.setMode('normal')
  const tokenizer = builder.build()
  const draft = (text: string): string =>
    draftRuby(text, tokenizer.tokenize(text) as Token[])

  const names = (await readdir(importDirectory))
    .filter((name) => name.endsWith('.json'))
    .sort()
  const files = await Promise.all(
    names.map(async (name) =>
      JSON.parse(await readFile(resolve(importDirectory, name), 'utf8'))
    )
  )
  const current = await readFile(listFile).then(
    (bytes) => parseFuriganaPassageList(bytes),
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    }
  )
  const next = planFuriganaPassageList(
    collectImportedPassages(files),
    current,
    draft,
    GENERATOR
  )
  await writeFile(listFile, `${JSON.stringify(next, null, 2)}\n`)
  const published = await readExplanationJaFile(publishedExplanationFile)
  const imported = collectImportedTexts(
    files,
    new Map(published.items.map((item) => [item.clientItemId, item]))
  )
  const textCounts: Record<string, { texts: number; reviewed: number }> = {}
  let textKanjiWithoutReading = 0
  for (const level of FURIGANA_TEXT_LEVELS) {
    const file = resolve(
      root,
      `content/furigana/question-texts.${level.toLowerCase()}.v1.json`
    )
    const currentTexts = await readFile(file).then(
      (bytes) => parseFuriganaTextList(bytes),
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      }
    )
    const nextTexts = planFuriganaTextList(
      level,
      imported,
      currentTexts,
      draft,
      GENERATOR
    )
    await writeFile(file, `${JSON.stringify(nextTexts, null, 2)}\n`)
    textCounts[level] = {
      texts: nextTexts.texts.length,
      reviewed: nextTexts.texts.filter((entry) => entry.reviewedBy !== null)
        .length
    }
    textKanjiWithoutReading += nextTexts.texts
      .filter((entry) => entry.target !== 'EXPLANATION_KO')
      .flatMap((entry) => kanjiWithoutReading(entry.ruby)).length
  }
  const unread = next.passages.flatMap((entry) =>
    kanjiWithoutReading(entry.ruby)
  )
  process.stdout.write(
    `${JSON.stringify({
      event: 'furigana.passages.generated',
      passages: next.passages.length,
      reviewed: next.passages.filter((entry) => entry.reviewedBy !== null)
        .length,
      kanjiWithoutReading: unread.length,
      texts: textCounts,
      textKanjiWithoutReading
    })}\n`
  )
}

await run()
