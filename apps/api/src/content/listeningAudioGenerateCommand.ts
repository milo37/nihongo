import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  questionImportDirectory,
  questionImportFileNames
} from '../../prisma/questionImportFiles.js'
import {
  type ListeningAudioList,
  type ListeningVoices,
  parseListeningAudioList
} from './listeningAudio.js'
import { s3StoredListeningAudio } from './listeningAudioGeneratorStore.js'
import {
  billedCharacters,
  collectListeningQuestions,
  planListeningAudio
} from './listeningAudioPlan.js'
import { assertListeningEncoder } from './listeningAudioEncode.js'
import { pollyListeningSynthesizer } from './listeningAudioPolly.js'

/**
 * #1368: makes the listening mp3 files for the listening questions of
 * content/question-imports that have no file for the current key. Without
 * LISTENING_AUDIO_CONFIRM=GENERATE_LISTENING_AUDIO it only reports what it
 * would make and how many characters that bills, and calls no Polly. Files
 * go to LISTENING_AUDIO_OUT/audio/listening/; the list in content/audio is
 * rewritten. With LISTENING_AUDIO_BUCKET set, a key the list does not know is
 * first looked up in that bucket and not made again when it is there. Upload
 * the files before the list reaches a release. Making needs ffmpeg with
 * libmp3lame (#1502); it is checked before the first Polly call. Prints one
 * JSON line.
 */
const VOICES: ListeningVoices = { M: 'Takumi', F: 'Kazuha', N: 'Tomoko' }
const CONFIRM = 'GENERATE_LISTENING_AUDIO'
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const listFile = resolve(root, 'content/audio/listening.audio.v1.json')

const run = async (): Promise<void> => {
  const synthesizer = pollyListeningSynthesizer()
  const files = await Promise.all(
    questionImportFileNames.map(async (name) =>
      JSON.parse(await readFile(resolve(questionImportDirectory, name), 'utf8'))
    )
  )
  const current = await readFile(listFile, 'utf8').then(
    parseListeningAudioList,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    }
  )
  const plan = planListeningAudio(
    collectListeningQuestions(files),
    current,
    synthesizer.engine,
    VOICES
  )
  const bucket = process.env.LISTENING_AUDIO_BUCKET
  if (bucket) {
    const stored = s3StoredListeningAudio(bucket)
    for (const entry of plan) {
      if (entry.made) continue
      const found = await stored(entry.key)
      if (found) entry.made = { key: entry.key, ...found }
    }
  }
  const missing = plan.filter((entry) => entry.made === null)
  const billed = missing.reduce(
    (sum, entry) => sum + billedCharacters(entry.speech),
    0
  )
  const confirmed = process.env.LISTENING_AUDIO_CONFIRM === CONFIRM
  const out = process.env.LISTENING_AUDIO_OUT
  if (confirmed && !out) throw new Error('LISTENING_AUDIO_OUT is required.')

  if (confirmed && out) {
    if (missing.length > 0) await assertListeningEncoder()
    const next: ListeningAudioList = {
      schemaVersion: 1,
      engine: synthesizer.engine,
      voices: VOICES,
      items: []
    }
    const directory = resolve(out, 'audio/listening')
    await mkdir(directory, { recursive: true })
    for (const entry of plan) {
      if (entry.made) {
        next.items.push(entry.made)
        continue
      }
      const { audio, durationMs } = await synthesizer.synthesize(entry.speech)
      await writeFile(resolve(directory, `${entry.key}.mp3`), audio)
      next.items.push({ key: entry.key, durationMs })
    }
    await writeFile(listFile, `${JSON.stringify(next, null, 2)}\n`)
  }
  process.stdout.write(
    `${JSON.stringify({
      event: confirmed
        ? 'listening_audio.generated'
        : 'listening_audio.generate_preview',
      voices: VOICES,
      questions: plan.length,
      toMake: missing.length,
      billedCharacters: billed
    })}\n`
  )
}

await run()
