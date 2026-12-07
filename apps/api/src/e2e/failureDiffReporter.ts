import { writeFileSync } from 'node:fs'
import type { Reporter, TestCase, Vitest } from 'vitest/node'

/**
 * The JSON reporter keeps only the error stack of a failed test, not the
 * expected/received difference. This reporter writes each failed test's
 * difference beside the JSON report (`<outputFile>.diff.json`), unmasked; the
 * runner masks it with summarizeFailureDiff before printing and removes the
 * file.
 */
export const failureDiffFileOf = (outputFile: string): string =>
  `${outputFile}.diff.json`

export interface FailureDiff {
  readonly test: string
  readonly diff: string
}

export default class FailureDiffReporter implements Reporter {
  private file: string | undefined
  private readonly diffs: FailureDiff[] = []

  onInit(vitest: Vitest): void {
    const outputFile = vitest.config.outputFile
    this.file =
      typeof outputFile === 'string' ? failureDiffFileOf(outputFile) : undefined
  }

  onTestCaseResult(testCase: TestCase): void {
    const result = testCase.result()
    if (result.state !== 'failed') return
    for (const error of result.errors ?? []) {
      if (typeof error.diff === 'string' && error.diff.length > 0)
        this.diffs.push({ test: testCase.fullName, diff: error.diff })
    }
  }

  onTestRunEnd(): void {
    if (this.file)
      writeFileSync(this.file, JSON.stringify(this.diffs), { mode: 0o600 })
  }
}
