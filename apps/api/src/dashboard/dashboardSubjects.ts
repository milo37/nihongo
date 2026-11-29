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
