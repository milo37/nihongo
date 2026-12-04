import { Prisma } from '../generated/prisma/client.js'

/**
 * #1368: the dashboard (stats and insights) shows its three subjects until
 * the listening design (contracts get-dashboard-stats, get-dashboard-insights).
 * Every dashboard query keeps only these rows, so listening questions,
 * sessions and wrong notes never reach it and the three subjects count as
 * before.
 */
export const dashboardSubjectIn = (column: string): Prisma.Sql =>
  Prisma.sql`${Prisma.raw(column)} IN (
    'VOCABULARY'::"QuestionSubject",
    'GRAMMAR'::"QuestionSubject",
    'READING'::"QuestionSubject"
  )`

/**
 * JLP-1018: insights have a row per question type, and their contract knows
 * only the reading types each level had before round 4. Until the dashboard
 * design decides how the new ones show, a reading version counts in insights
 * only with one of those pairs, so the insights look exactly as before.
 * Stats count by subject only and keep every reading version.
 */
export const dashboardInsightVersionIn = (version: string): Prisma.Sql => {
  const column = (name: string): Prisma.Sql =>
    Prisma.raw(`${version}."${name}"`)
  return Prisma.sql`(${dashboardSubjectIn(`${version}."subject"`)}
    AND (${column('subject')} <> 'READING'::"QuestionSubject"
      OR (${column('level')} IN ('N5'::"JlptLevel", 'N4'::"JlptLevel")
        AND ${column('questionType')} IN ('SHORT_READING'::"QuestionType",
          'INFO_RETRIEVAL'::"QuestionType"))
      OR (${column('level')} = 'N3'::"JlptLevel"
        AND ${column('questionType')} IN ('SHORT_READING'::"QuestionType",
          'MEDIUM_READING'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"))
      OR (${column('level')} IN ('N2'::"JlptLevel", 'N1'::"JlptLevel")
        AND ${column('questionType')} IN ('MEDIUM_READING'::"QuestionType",
          'LONG_READING'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"))))`
}
