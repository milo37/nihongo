import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mp3DurationMs } from './passageAudio.js'

/**
 * #1502: the listening file is made from Polly ogg_vorbis pieces (24 kHz; the
 * neural pcm is 16 kHz only, which drops the 8-12 kHz band) and encoded to
 * mp3 once. Polly's own mp3 is 48 kbps, which made the voices sound rough
 * ("치지직"), and turning it up meant a second lossy pass. ffmpeg joins the
 * pieces, brings them to the loudness below in two passes (measure, then a
 * linear gain) and writes one 64 kbps 24 kHz mono mp3 with no tag.
 */
export const LISTENING_LOUDNESS = {
  integratedLufs: -18,
  truePeakDb: -1.5,
  range: 11
} as const
export const LISTENING_MP3 = { bitrate: '64k', sampleRate: 24000 } as const

export type LoudnessMeasure = {
  readonly input_i: string
  readonly input_tp: string
  readonly input_lra: string
  readonly input_thresh: string
  readonly target_offset: string
}

const { integratedLufs, truePeakDb, range } = LISTENING_LOUDNESS
const target = `I=${integratedLufs}:TP=${truePeakDb}:LRA=${range}`

/** The ffmpeg arguments of one pass; without `measured` it only measures. */
export const listeningFfmpegArgs = (
  inputs: readonly string[],
  output: string | null,
  measured?: LoudnessMeasure
): string[] => {
  const joined = `${inputs.map((_, index) => `[${index}:a]`).join('')}concat=n=${inputs.length}:v=0:a=1`
  const loudnorm = measured
    ? `loudnorm=${target}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`
    : `loudnorm=${target}:print_format=json`
  const args = [
    '-hide_banner',
    '-nostdin',
    ...inputs.flatMap((input) => ['-i', input]),
    '-filter_complex',
    `${joined},${loudnorm},aresample=${LISTENING_MP3.sampleRate}`
  ]
  if (output === null) return [...args, '-f', 'null', '-']
  return [
    ...args,
    '-ac',
    '1',
    '-c:a',
    'libmp3lame',
    '-b:a',
    LISTENING_MP3.bitrate,
    '-write_xing',
    '0',
    '-id3v2_version',
    '0',
    '-map_metadata',
    '-1',
    '-f',
    'mp3',
    '-y',
    output
  ]
}

/** The JSON block loudnorm prints at the end of the measuring pass. */
export const parseLoudnessMeasure = (stderr: string): LoudnessMeasure => {
  const start = stderr.lastIndexOf('{')
  const end = stderr.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('ffmpeg printed no loudness.')
  const measure = JSON.parse(stderr.slice(start, end + 1)) as LoudnessMeasure
  for (const key of [
    'input_i',
    'input_tp',
    'input_lra',
    'input_thresh',
    'target_offset'
  ] as const) {
    if (!Number.isFinite(Number(measure[key]))) {
      throw new Error(`ffmpeg loudness ${key} is ${measure[key]}.`)
    }
  }
  return measure
}

/** Runs ffmpeg; resolves with what it printed (both streams). */
const ffmpeg = (args: readonly string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    const collect = (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(
        error.code === 'ENOENT'
          ? new Error('ffmpeg is required to make listening audio.')
          : error
      )
    )
    child.on('close', (code) =>
      code === 0
        ? resolve(stderr)
        : reject(new Error(`ffmpeg failed (${code}): ${stderr.slice(-500)}`))
    )
  })

/** Fails before any Polly call when ffmpeg or its mp3 encoder is missing. */
export const assertListeningEncoder = async (): Promise<void> => {
  const encoders = await ffmpeg(['-hide_banner', '-encoders'])
  if (!encoders.includes('libmp3lame')) {
    throw new Error('ffmpeg has no libmp3lame encoder.')
  }
}

export type ListeningEncoder = (
  pieces: readonly Uint8Array[]
) => Promise<{ audio: Uint8Array; durationMs: number }>

export const ffmpegListeningEncoder: ListeningEncoder = async (pieces) => {
  if (pieces.length === 0) throw new Error('No listening pieces.')
  const directory = await mkdtemp(join(tmpdir(), 'listening-audio-'))
  try {
    const inputs = await Promise.all(
      pieces.map(async (piece, index) => {
        const path = join(directory, `${index}.ogg`)
        await writeFile(path, piece)
        return path
      })
    )
    const output = join(directory, 'out.mp3')
    const measured = parseLoudnessMeasure(
      await ffmpeg(listeningFfmpegArgs(inputs, null))
    )
    await ffmpeg(listeningFfmpegArgs(inputs, output, measured))
    const audio = await readFile(output)
    return { audio, durationMs: mp3DurationMs(audio) }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
