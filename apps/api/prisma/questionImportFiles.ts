import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// #633: admin import request files are the question source of truth. Each
// file is one validateQuestionImport request body (at most 100 items) that the
// admin import screen accepts. JLP-816: the files are the 500 rewritten
// questions, two per level (v1 50 + add 50), copied from the reviewed planning
// files as is. #1081: a third file per level (add2 50) makes 750. #1043: a
// kanji reading file per level (27/28/28/27/28) makes 888. #1239: N1 reading
// supplement B1 (45 questions on 30 passages) makes 933; N2 B2 (45 on 30)
// makes 978; N3 reading B3 (45 on 30) and N2 grammar B4 (60) make 1083;
// N3 grammar B5 (60) makes 1143; N4 reading B6 (45 on 30) makes 1188;
// N5 reading B7 (45 on 30) makes 1233; N1 grammar B8 (60) makes 1293;
// N4 grammar B9 (60) makes 1353; N5 grammar B10 (60) makes 1413;
// vocabulary B11 (62 per level, N5 to N1) makes 1723. #1364: N1 reading
// round two B13 (45 questions on 30 passages) makes 1768; N2 B13 (45 on 30)
// makes 1813; N3 B13 (45 on 30) makes 1858; N4 B13 (45 on 30) makes
// 1903; N5 B13 (45 on 30) makes 1948. Reading round three R3 (45 questions
// on 30 passages per level, N1 to N5) makes 2173. #1368: listening round one
// (N1 50, N2 50, N3 38, N4 20, N5 20) makes 2351. JLP-1005: grammar and
// vocabulary round four G4 (N5 38, N4 25, N3 25, N2 31, N1 20) makes 2490.
// JLP-1004: reading round four R4 (N5 20, N4 24, N3 24, N2 28, N1 28) makes 2614.
export const questionImportDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../content/question-imports'
)

export const questionImportFileNames = [
  'n5.v1.json',
  'n4.v1.json',
  'n3.v1.json',
  'n2.v1.json',
  'n1.v1.json',
  'n5.add.v1.json',
  'n4.add.v1.json',
  'n3.add.v1.json',
  'n2.add.v1.json',
  'n1.add.v1.json',
  'n5.add2.v1.json',
  'n4.add2.v1.json',
  'n3.add2.v1.json',
  'n2.add2.v1.json',
  'n1.add2.v1.json',
  'n5.kanji.v1.json',
  'n4.kanji.v1.json',
  'n3.kanji.v1.json',
  'n2.kanji.v1.json',
  'n1.kanji.v1.json',
  'n1.b1.v1.json',
  'n2.b2.v1.json',
  'n3.b3.v1.json',
  'n2.b4.v1.json',
  'n3.b5.v1.json',
  'n4.b6.v1.json',
  'n5.b7.v1.json',
  'n1.b8.v1.json',
  'n4.b9.v1.json',
  'n5.b10.v1.json',
  'n5.b11.v1.json',
  'n4.b11.v1.json',
  'n3.b11.v1.json',
  'n2.b11.v1.json',
  'n1.b11.v1.json',
  'n1.b13.v1.json',
  'n2.b13.v1.json',
  'n3.b13.v1.json',
  'n4.b13.v1.json',
  'n5.b13.v1.json',
  'n1.r3.v1.json',
  'n2.r3.v1.json',
  'n3.r3.v1.json',
  'n4.r3.v1.json',
  'n5.r3.v1.json',
  'n1.listening.v1.json',
  'n2.listening.v1.json',
  'n3.listening.v1.json',
  'n4.listening.v1.json',
  'n5.listening.v1.json',
  'n5.g4.v1.json',
  'n4.g4.v1.json',
  'n3.g4.v1.json',
  'n2.g4.v1.json',
  'n1.g4.v1.json',
  'n5.r4.v1.json',
  'n4.r4.v1.json',
  'n3.r4.v1.json',
  'n2.r4.v1.json',
  'n1.r4.v1.json'
] as const
