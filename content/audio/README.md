# Passage read-aloud audio (#1183)

`reading-passages.audio.v1.json` lists the read-aloud files made for reading
passages: the md5 of the passage text, the file key and the playing time.
The files are `audio/passages/<key>.mp3` and `audio/passages/<key>.marks.json`
(word and sentence timings; positions count code points of the passage, like
passage furigana). The key is a hash of the text, the reviewed readings, the
engine, the voice and the generator version, so any change makes a new file
and an unchanged passage is never made twice.

- Only passages whose furigana is reviewed (`content/furigana`) get audio. The
  reviewed readings go to the engine as yomigana so kanji are read as written.
- Preview: `pnpm --filter @nihongo/api content:generate-passage-audio` prints
  how many files are missing and how many characters making them bills.
- Make: with `PASSAGE_AUDIO_CONFIRM=GENERATE_PASSAGE_AUDIO` and
  `PASSAGE_AUDIO_OUT=<dir>` it calls Amazon Polly (neural, Takumi,
  ap-northeast-1), writes the missing files under `<dir>/audio/passages/` and
  rewrites the list. With `PASSAGE_AUDIO_BUCKET=<bucket>` a key the list
  does not know is looked up there first (HEAD on the mp3, then the timings;
  403 or 404 means not made) and not made again. Polly is always called in
  ap-northeast-1; the bucket uses `AWS_REGION`. Upload the files before the
  list goes into a release.
  Only the role that makes audio may call `polly:SynthesizeSpeech`.
- The engine is one function (`PassageSynthesizer`); another engine replaces
  `passageAudioPolly.ts` and everything is made again.
- The API reads this list from the image (`/app/content/audio`) and sends
  `passageAudio: { key, durationMs }` with a study question only when the key
  of its passage text and the readings it sends is listed; otherwise `null`.
  An empty list means no listen button anywhere.

# Listening audio (#1368)

`listening.audio.v1.json` lists the mp3 made for listening questions: the
key and the playing time. A file is `audio/listening/<key>.mp3` in the same
private bucket, served only through the API to a signed-in member
(`GET /api/v1/listening-audio/<key>.mp3`), never through CloudFront. The key
is a hash of the question type, the script lines, the options read aloud (quick
response and summary only), the engine, the three voices and the version, so
any change makes a new file.

- One file per question: each script line in its speaker's voice (M Takumi,
  F Kazuha, N Tomoko; Polly neural), then for a number-button question the
  options read as 「1、…」 (a quick response by the other speaker, a summary by
  the narrator). Pauses (#1502, version 2): between speakers and after the
  opening scene line they depend on the level (`LISTENING_PAUSES_MS`, heard
  about N5 1.6 s / 2.0 s down to N1 1.0 s / 1.5 s); 2 s before the closing
  question and before the first option, 1 s between options. A pause change
  needs a new `LISTENING_AUDIO_VERSION`.
- Sound (#1502): each piece comes from Polly as ogg_vorbis 24 kHz; ffmpeg
  joins them, sets the loudness (-18 LUFS, true peak -1.5 dB, two passes) and
  writes one mp3, 64 kbps 24 kHz mono, with no tag. Making needs ffmpeg with
  libmp3lame; the command checks it before the first Polly call.
- Preview: `pnpm --filter @nihongo/api content:generate-listening-audio`
  reads the listening items of `content/question-imports` and prints how many
  files are missing and how many characters making them bills.
- Make: with `LISTENING_AUDIO_CONFIRM=GENERATE_LISTENING_AUDIO` and
  `LISTENING_AUDIO_OUT=<dir>` it writes the missing files under
  `<dir>/audio/listening/` and rewrites the list; with
  `LISTENING_AUDIO_BUCKET=<bucket>` a key already in the bucket is not made
  again. Upload the files before the list goes into a release (workflow
  `Listening audio`).
