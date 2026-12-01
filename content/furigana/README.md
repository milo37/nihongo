# Furigana (#1182)

`reading-passages.v1.json` holds one entry per reading passage: its level,
subject, the md5 of its text (the `ReadingPassage` key) and the text as ruby,
for example `{駅|えき}の{前|まえ}に`.

- Regenerate: `pnpm --filter @nihongo/api content:generate-furigana`. Entries
  with `reviewedBy` are never overwritten.
- Review: correct the readings inside `{…|…}` in place, then fill
  `reviewedBy` and `reviewedAt` (`YYYY-MM-DD`). Do not change the text outside
  the braces; the file check compares it with the import files.
- Load: `FURIGANA_LIST_FILE=… pnpm --filter @nihongo/api content:load-furigana`
  reports what would change; with `FURIGANA_LOAD_CONFIRM=LOAD_FURIGANA` it
  writes the reviewed entries as REVIEWED rows in one transaction. Rows whose
  entry left the file or is no longer reviewed are deleted.
- Learners see reviewed readings only, and only while the passage text is the
  text they were made for.

## Question text, options and explanations (#1413)

`question-texts.<level>.v1.json` (one file per level) holds the readings
shown after the answer: on the result, the finished retry and the wrong note
detail, never while solving. One entry per distinct text: `subject`,
`target` (`QUESTION_TEXT`, `OPTION`, `EXPLANATION_JA`, `EXPLANATION_KO`),
the md5 of the text and the ruby. Only texts with kanji are listed. A Korean
explanation has readings on its Japanese words only; a listening question
lists its explanations only (its script, question text and options come with
the listening script list).

- The same generator writes these files; review them the same way.
- Load one level per run with the same command:
  `FURIGANA_LIST_FILE=content/furigana/question-texts.n5.v1.json …`. Every
  question version or option of that level with the entry's text gets the
  row; rows of that level whose entry left the file or is no longer reviewed
  are deleted. Passage rows are not touched.

## Source of the automatic readings

The first readings come from the morphological analyzer
[Lindera](https://github.com/lindera/lindera-wasm) (`lindera-wasm-nodejs-ipadic`,
MIT) with the IPADIC dictionary. The analyzer and its dictionary are a
development dependency only: neither is copied into this repository or into
the runtime image. IPADIC is Copyright 2000, 2001, 2002, 2003 Nara Institute
of Science and Technology, All Rights Reserved; its license is
[COPYING](https://github.com/taku910/mecab/blob/master/mecab-ipadic/COPYING).
