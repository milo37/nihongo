import { readFileSync } from 'node:fs'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  questionImportDirectory,
  questionImportFileNames
} from '../../prisma/questionImportFiles.js'
import {
  EXPLANATION_JA_PREVIOUS_SET_FILE_NAMES,
  EXPLANATION_JA_SET_FILE_NAMES,
  KANJI_READING_KANA_FILE_NAMES,
  OPTION_BIAS_P1_FILE_NAMES,
  OPTION_BIAS_P2_FILE_NAMES,
  OPTION_BIAS_P3_FILE_NAMES,
  QUESTION_SET_FILE_GROUPS,
  QUESTION_SET_FILE_NAMES,
  QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES,
  READING_R3_FILE_NAMES,
  readQuestionSet
} from './questionSetPublish.js'

const directories: string[] = []
const copySet = async (
  names: readonly string[] = QUESTION_SET_FILE_NAMES
): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'question-set-'))
  directories.push(directory)
  for (const name of names)
    await copyFile(join(questionImportDirectory, name), join(directory, name))
  return directory
}

// The host scripts fetch the set files by name; each `for file in … ; do`
// loop is one list. The API reads the same names, so the two must match (#1364).
const hostScriptFileLists = (name: string): string[][] =>
  [
    ...readFileSync(
      resolve(
        dirname(fileURLToPath(import.meta.url)),
        '../../../../infra/aws/files',
        name
      ),
      'utf8'
    ).matchAll(/^for file in ([^;]+); do$/gmu)
  ].map(([, names = '']) => names.split(/[\s\\]+/u).filter(Boolean))

afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true })
})

describe('question set files (JLP-828)', () => {
  it('names the same 55 files as the question import source', () => {
    expect(QUESTION_SET_FILE_NAMES).toEqual(questionImportFileNames)
  })

  it('names the same files as the host scripts fetch (#1364)', () => {
    expect(hostScriptFileLists('question-set-publish.sh')).toEqual([
      [...QUESTION_SET_FILE_NAMES]
    ])
    expect(hostScriptFileLists('explanation-ja-publish.sh').flat()).toEqual([
      ...EXPLANATION_JA_SET_FILE_NAMES
    ])
    expect(hostScriptFileLists('explanation-ja-publish.sh')[0]).toEqual([
      ...EXPLANATION_JA_PREVIOUS_SET_FILE_NAMES
    ])
    expect(hostScriptFileLists('kanji-reading-kana-publish.sh')).toEqual([
      [...KANJI_READING_KANA_FILE_NAMES]
    ])
    expect(hostScriptFileLists('reading-r3-bias-publish.sh')).toEqual([
      [...READING_R3_FILE_NAMES]
    ])
    expect(hostScriptFileLists('option-bias-p1-publish.sh')).toEqual([
      [...OPTION_BIAS_P1_FILE_NAMES]
    ])
    expect(hostScriptFileLists('option-bias-p2-publish.sh')).toEqual([
      [...OPTION_BIAS_P2_FILE_NAMES]
    ])
    expect(hostScriptFileLists('option-bias-p3-publish.sh')).toEqual([
      [...OPTION_BIAS_P3_FILE_NAMES]
    ])
  })

  it('reads the 2490 questions with a SHA-256 per file', async () => {
    const files = await readQuestionSet(await copySet())
    expect(files.map(({ name }) => name)).toEqual(QUESTION_SET_FILE_NAMES)
    expect(files.reduce((total, file) => total + file.items.length, 0)).toBe(
      2490
    )
    for (const file of files) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('reads the set without the five listening files (JLP-1001)', async () => {
    expect(QUESTION_SET_FILE_GROUPS['without-listening']).toBe(
      QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES
    )
    expect(QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES).toEqual(
      QUESTION_SET_FILE_NAMES.filter(
        (name) =>
          ![
            'n1.listening.v1.json',
            'n2.listening.v1.json',
            'n3.listening.v1.json',
            'n4.listening.v1.json',
            'n5.listening.v1.json'
          ].includes(name)
      )
    )
    expect(QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES).toHaveLength(50)
    const files = await readQuestionSet(
      await copySet(QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES),
      QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES
    )
    expect(files.map(({ name }) => name)).toEqual(
      QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES
    )
    expect(files.reduce((total, file) => total + file.items.length, 0)).toBe(
      2312
    )
    for (const file of files)
      for (const item of file.items)
        expect(item.content.subject).not.toBe('LISTENING')
    // A directory still holding the listening files is refused, and so is
    // the whole set read without them.
    await expect(
      readQuestionSet(
        await copySet(),
        QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES
      )
    ).rejects.toMatchObject({ code: 'QUESTION_SET_FILES_INVALID' })
    await expect(
      readQuestionSet(await copySet(QUESTION_SET_WITHOUT_LISTENING_FILE_NAMES))
    ).rejects.toMatchObject({ code: 'QUESTION_SET_FILES_INVALID' })
  })

  it('reads the 28 files of the Japanese explanation set (#1081, #1243, #1239)', async () => {
    const files = await readQuestionSet(
      await copySet(EXPLANATION_JA_SET_FILE_NAMES),
      EXPLANATION_JA_SET_FILE_NAMES
    )
    expect(files.map(({ name }) => name)).toEqual(EXPLANATION_JA_SET_FILE_NAMES)
    expect(files.reduce((total, file) => total + file.items.length, 0)).toBe(
      1293
    )
    // B9 and later came with their Japanese explanations and need no fix.
    for (const file of files)
      expect(file.name).toMatch(/^n[1-5]\.(v1|add|add2|kanji|b[1-8])\./u)
    const previous = await readQuestionSet(
      await copySet(EXPLANATION_JA_PREVIOUS_SET_FILE_NAMES),
      EXPLANATION_JA_PREVIOUS_SET_FILE_NAMES
    )
    expect(previous.reduce((total, file) => total + file.items.length, 0)).toBe(
      500
    )
    await expect(readQuestionSet(await copySet())).resolves.toHaveLength(55)
    await expect(
      readQuestionSet(await copySet(), EXPLANATION_JA_SET_FILE_NAMES)
    ).rejects.toMatchObject({ code: 'QUESTION_SET_FILES_INVALID' })
  })

  it('refuses a missing or an extra file', async () => {
    const missing = await copySet()
    await rm(join(missing, 'n1.add.v1.json'))
    await expect(readQuestionSet(missing)).rejects.toMatchObject({
      code: 'QUESTION_SET_FILES_INVALID'
    })
    const extra = await copySet()
    await writeFile(join(extra, 'notes.txt'), 'x')
    await expect(readQuestionSet(extra)).rejects.toMatchObject({
      code: 'QUESTION_SET_FILES_INVALID'
    })
  })

  it('refuses a file that is not an import request', async () => {
    const directory = await copySet()
    await writeFile(join(directory, 'n5.v1.json'), '{"items":[]}')
    await expect(readQuestionSet(directory)).rejects.toMatchObject({
      code: 'QUESTION_SET_FILE_INVALID'
    })
  })
})
