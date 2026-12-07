import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TestCase, Vitest } from 'vitest/node'
import { runApiIntegrationManifestVitestFile } from './apiIntegrationExecution.js'
import FailureDiffReporter, {
  failureDiffFileOf
} from './failureDiffReporter.js'
import {
  FAILURE_DIFF_MAX_LINES,
  summarizeFailureDiff
} from './failureSummary.js'

const environment = {
  DATABASE_URL:
    'postgresql://nihongo:ci_only_password@127.0.0.1:5432/nihongo_test?schema=s1',
  BETTER_AUTH_SECRET: 'fake-auth-value-1234567890',
  NODE_ENV: 'test'
}

// The shape vitest prints for a failed toMatchObject on a publish report.
const reportDiff = [
  '\u001b[32m- Expected\u001b[39m',
  '\u001b[31m+ Received\u001b[39m',
  '',
  '  {',
  '-   "approved": 2480,',
  '+   "approved": 2479,',
  '    "execute": true,',
  '-   "failures": [],',
  '+   "failures": [',
  '+     {',
  '+       "questionVersionId": "0468c832-f5de-42b5-82be-6a9a511a3098",',
  '+       "result": "VERSION_CONFLICT",',
  '+       "stage": "APPROVAL",',
  '+     },',
  '+   ],',
  '  }'
].join('\n')

describe('masked failure difference (flaky integration diagnosis)', () => {
  it('keeps the values that differed and drops colours and blank lines', () => {
    const lines = summarizeFailureDiff(reportDiff, environment)
    expect(lines).toContain('-   "approved": 2480,')
    expect(lines).toContain('+   "approved": 2479,')
    expect(lines).toContain('+       "result": "VERSION_CONFLICT",')
    expect(lines).toContain(
      '+       "questionVersionId": "0468c832-f5de-42b5-82be-6a9a511a3098",'
    )
    expect(lines.join('\n')).not.toContain('\u001b')
    expect(lines).not.toContain('')
  })

  it('masks every line like the summary line', () => {
    const lines = summarizeFailureDiff(
      [
        `+   "url": "${environment.DATABASE_URL}",`,
        '+   "password": "hunter2-pass",',
        `+   "note": "before${environment.BETTER_AUTH_SECRET}after",`,
        '+   "email": "someone@example.com",',
        '+   "authorization": "Bearer abc.def.ghi",'
      ].join('\n'),
      environment
    ).join('\n')
    for (const secret of [
      'ci_only_password',
      'hunter2-pass',
      'fake-auth-value',
      'someone@example.com',
      'abc.def.ghi'
    ])
      expect(lines).not.toContain(secret)
  })

  it('masks an environment value that spans lines, whole and line by line', () => {
    const multiLine = {
      ...environment,
      PRIVATE_BLOCK: 'qaLine1SECRETpart11\nqaLine2SECRETpart99'
    }
    const whole = summarizeFailureDiff(
      `+   "a": before${multiLine.PRIVATE_BLOCK}after,`,
      multiLine
    ).join('\n')
    // vitest prints a multi-line string with each line on its own diff line.
    const split = summarizeFailureDiff(
      ['+   "a": "qaLine1SECRETpart11', '+ qaLine2SECRETpart99",'].join('\n'),
      multiLine
    ).join('\n')
    for (const output of [whole, split]) {
      expect(output).not.toContain('qaLine1SECRETpart11')
      expect(output).not.toContain('qaLine2SECRETpart99')
    }
  })

  it('masks an environment value printed JSON-escaped', () => {
    const quoted = { ...environment, QUOTED_VALUE: 'ab"cd\\efghij' }
    const escaped = JSON.stringify(quoted.QUOTED_VALUE).slice(1, -1)
    expect(escaped).toBe('ab\\"cd\\\\efghij')
    const output = summarizeFailureDiff(
      `+   "value": "${escaped}",`,
      quoted
    ).join('\n')
    expect(output).not.toContain('efghij')
    expect(output).toContain('<env>')
  })

  it(`keeps at most ${FAILURE_DIFF_MAX_LINES} lines`, () => {
    const lines = summarizeFailureDiff(
      Array.from({ length: 100 }, (_, index) => `+ line ${index}`).join('\n'),
      environment
    )
    expect(lines).toHaveLength(FAILURE_DIFF_MAX_LINES + 1)
    expect(lines.at(-1)).toBe('…')
    expect(summarizeFailureDiff(undefined, environment)).toEqual([])
  })

  it('writes each failed test difference beside the JSON report', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'failure-diff-'))
    try {
      const outputFile = path.join(directory, 'report.json')
      const reporter = new FailureDiffReporter()
      reporter.onInit({ config: { outputFile } } as unknown as Vitest)
      const testCase = (state: string, diff?: string) =>
        ({
          fullName: `suite > ${state}`,
          result: () => ({
            state,
            errors: diff === undefined ? [] : [{ message: 'x', diff }]
          })
        }) as unknown as TestCase
      reporter.onTestCaseResult(testCase('passed', 'ignored'))
      reporter.onTestCaseResult(testCase('failed', reportDiff))
      reporter.onTestCaseResult(testCase('failed'))
      reporter.onTestRunEnd()
      expect(
        JSON.parse(await readFile(failureDiffFileOf(outputFile), 'utf8'))
      ).toEqual([{ test: 'suite > failed', diff: reportDiff }])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('attaches the masked difference to the failure and removes both files', async () => {
    let output = ''
    let reporterArgument: string | undefined
    const failure = await runApiIntegrationManifestVitestFile({
      testFile: 'src/content/questionSetPublish.integration.test.ts',
      environment: {
        ...environment,
        API_INTEGRATION_FIXTURE_DATABASE_URL: environment.DATABASE_URL,
        TEST_APP_FIXTURE_DATABASE_URL: environment.DATABASE_URL
      },
      runCommand: async (_command, args) => {
        output = args
          .find((arg) => arg.startsWith('--outputFile='))!
          .slice('--outputFile='.length)
        reporterArgument = args.find((arg) =>
          arg.endsWith('failureDiffReporter.ts')
        )
        await writeFile(
          output,
          JSON.stringify({
            numTotalTests: 1,
            numFailedTests: 1,
            testResults: [
              {
                assertionResults: [
                  {
                    fullName: 'publishes the set',
                    status: 'failed',
                    failureMessages: [
                      'AssertionError: expected { …(13) } to match object { …(5) }'
                    ]
                  }
                ]
              }
            ]
          })
        )
        await writeFile(
          failureDiffFileOf(output),
          JSON.stringify([
            {
              test: 'suite > publishes the set',
              diff: `${reportDiff}\n+   "dsn": "${environment.DATABASE_URL}",`
            }
          ])
        )
        throw new Error('primary failure')
      }
    }).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(reporterArgument).toMatch(/^--reporter=.*failureDiffReporter\.ts$/u)
    expect(failure).toBeInstanceOf(Error)
    const details = (failure as { failureDetails?: unknown }).failureDetails
    expect(details).toEqual([
      {
        test: 'suite > publishes the set',
        lines: expect.arrayContaining(['+   "approved": 2479,'])
      }
    ])
    expect(JSON.stringify(details)).not.toContain('ci_only_password')
    await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(failureDiffFileOf(output))).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })
})
