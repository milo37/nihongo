import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  ffmpegListeningEncoder,
  listeningFfmpegArgs,
  parseLoudnessMeasure
} from './listeningAudioEncode.js'
import { mp3DurationMs } from './passageAudio.js'

const measured = {
  input_i: '-24.10',
  input_tp: '-5.80',
  input_lra: '6.20',
  input_thresh: '-34.40',
  target_offset: '0.30'
}

/** A mono 16-bit WAV of a tone, so the test needs no audio encoder. */
const tone = (seconds: number, hz: number, rate = 24000): Buffer => {
  const samples = Math.round(seconds * rate)
  const data = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i += 1) {
    data.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 3000),
      i * 2
    )
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

const hasLame = (() => {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], {
    encoding: 'utf8'
  })
  return run.status === 0 && run.stdout.includes('libmp3lame')
})()

describe('listening audio encoding (#1502)', () => {
  it('measures first, then joins, sets loudness and writes one 64k mp3', () => {
    expect(listeningFfmpegArgs(['a.ogg', 'b.ogg'], null)).toEqual([
      '-hide_banner',
      '-nostdin',
      '-i',
      'a.ogg',
      '-i',
      'b.ogg',
      '-filter_complex',
      '[0:a][1:a]concat=n=2:v=0:a=1,loudnorm=I=-18:TP=-1.5:LRA=11:print_format=json,aresample=24000',
      '-f',
      'null',
      '-'
    ])
    const second = listeningFfmpegArgs(['a.ogg'], 'out.mp3', measured)
    expect(second[second.indexOf('-filter_complex') + 1]).toBe(
      '[0:a]concat=n=1:v=0:a=1,loudnorm=I=-18:TP=-1.5:LRA=11:measured_I=-24.10:measured_TP=-5.80:measured_LRA=6.20:measured_thresh=-34.40:offset=0.30:linear=true,aresample=24000'
    )
    expect(second.slice(second.indexOf('-ac'))).toEqual([
      '-ac',
      '1',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      '-write_xing',
      '0',
      '-id3v2_version',
      '0',
      '-map_metadata',
      '-1',
      '-f',
      'mp3',
      '-y',
      'out.mp3'
    ])
  })

  it('reads the loudness block ffmpeg prints last and refuses a bad one', () => {
    const stderr = `size=N/A\n[Parsed_loudnorm_1 @ 0x1] \n${JSON.stringify({ ...measured, output_i: '-18.0' }, null, 2)}\n`
    expect(parseLoudnessMeasure(stderr)).toMatchObject(measured)
    expect(() => parseLoudnessMeasure('no json here')).toThrow(
      'ffmpeg printed no loudness.'
    )
    expect(() =>
      parseLoudnessMeasure(JSON.stringify({ ...measured, input_i: '-inf' }))
    ).toThrow('ffmpeg loudness input_i is -inf.')
  })

  it.skipIf(!hasLame)(
    'makes a tagless 24 kHz 64 kbps mp3 as long as its pieces',
    async () => {
      const { audio, durationMs } = await ffmpegListeningEncoder([
        tone(1.5, 440),
        tone(2, 660)
      ])
      expect(Buffer.from(audio.subarray(0, 3)).toString('latin1')).not.toBe(
        'ID3'
      )
      // MPEG-2 Layer III, 64 kbps, 24 kHz: 0xFF 0xF3 then 0x84.
      expect([...audio.subarray(0, 3)]).toEqual([0xff, 0xf3, 0x84])
      expect(mp3DurationMs(audio)).toBe(durationMs)
      expect(durationMs).toBeGreaterThanOrEqual(3500)
      expect(durationMs).toBeLessThan(3600)
    }
  )
})
