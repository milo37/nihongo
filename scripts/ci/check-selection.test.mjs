import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { prepareBrowserArtifacts } from '../../apps/api/src/e2e/browserArtifactPreparation.ts'
import { runBrowserSuites } from '../runBrowser.ts'

import {
  apiIntegrationShardGroups,
  changesBrowserInstallStep,
  changesBrowserToolchain,
  classifyChangedFiles,
  qualityCommands,
  readSelection,
  selectChecks
} from './check-selection.mjs'

const sha = (character) => character.repeat(40)
const pullRequestEvent = (overrides = {}) => ({
  action: 'synchronize',
  pull_request: {
    base: { ref: 'dev', sha: sha('a') },
    head: { sha: sha('b') }
  },
  ...overrides
})

test('title/body-only edits select no product checks', () => {
  for (const changes of [
    { title: { from: 'old' } },
    { body: { from: 'old' } },
    { title: { from: 'old' }, body: { from: 'old' } }
  ]) {
    const selection = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent({ action: 'edited', changes }),
      changedFiles: ['apps/web/src/main.tsx']
    })
    assert.equal(selection.mode, 'metadata')
    assert.equal(selection.code, false)
  }
})

test('mixed, malformed and noncanonical edits classify product impact', () => {
  for (const changes of [
    { title: { from: 'old' }, labels: { from: [] } },
    { title: { from: 'old', unexpected: true } },
    { body: { from: 'old' }, title: { from: 'old' } }
  ]) {
    const selection = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent({ action: 'edited', changes }),
      changedFiles: ['apps/web/src/main.tsx']
    })
    assert.equal(selection.mode, 'pull_request')
    assert.equal(selection.web, true)
  }
})

test('base edits still classify changed files', () => {
  const selection = selectChecks({
    eventName: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: pullRequestEvent({
      action: 'edited',
      changes: { base: { ref: { from: 'main' }, sha: { from: sha('c') } } }
    }),
    changedFiles: ['apps/web/src/main.tsx']
  })
  assert.equal(selection.mode, 'pull_request')
  assert.equal(selection.web, true)
})

test('migration changes select operations inventory tests and the portable smoke', () => {
  const file =
    'apps/api/prisma/migrations/20261104120000_user_report_erasure_redaction/migration.sql'
  const selection = selectChecks({
    eventName: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: pullRequestEvent({
      pull_request: {
        base: { ref: 'dev', sha: sha('a') },
        head: { sha: sha('b') }
      }
    }),
    changedFiles: [file]
  })
  assert.equal(selection.code, true)
  assert.equal(selection.api, true)
  assert.equal(selection.database, true)
  assert.equal(selection.portable, true)
  assert.equal(selection.performance, true)
  assert.equal(selection.browser, false)
  assert.equal(
    classifyChangedFiles(['apps/api/prisma/schema.prisma']).portable,
    false
  )
})

test('agent tooling, PR templates and scanner config select no checks', () => {
  const selection = classifyChangedFiles([
    '.claude/agents/devops-engineer.md',
    '.claude/hooks/check-gh-format.mjs',
    '.claude/settings.json',
    '.claude/skills/graph',
    '.codex/agents/frontend-engineer.toml',
    '.codex/config.toml',
    '.cursor/rules/03-api-guidelines.mdc',
    '.agents/skills/graph/agents/openai.yaml',
    '.github/pull_request_template.md',
    '.github/ISSUE_TEMPLATE/1-task.yml',
    '.github/dependabot.yml',
    '.gitleaks.toml'
  ])
  assert.equal(selection.code, false)
  assert.equal(selection.browser, false)
  assert.equal(selection.portable, false)
  assert.equal(classifyChangedFiles(['.github/workflows/ci.yml']).code, true)
  // Local actions run inside workflows: same checks as a workflow change.
  const action = classifyChangedFiles(['.github/actions/ssm-deploy/action.yml'])
  assert.equal(action.code, true)
  assert.equal(action.portable, true)
})

test('unclassified and unsafe paths fail closed', () => {
  assert.throws(
    () => classifyChangedFiles(['unknown-area/file.json']),
    /CI_CLASSIFICATION_UNCLASSIFIED_PATH/u
  )
  for (const file of ['.codexrc.toml', 'tools/.cursor/rules.mdc']) {
    assert.throws(
      () => classifyChangedFiles([file]),
      /CI_CLASSIFICATION_UNCLASSIFIED_PATH/u
    )
  }
  assert.throws(
    () => classifyChangedFiles(['apps/web/../api/package.json']),
    /CI_CLASSIFICATION_INVALID_PATH/u
  )
})

test('shared and cross-boundary auth/storage/submission changes get FE and BE regression', () => {
  for (const file of [
    'packages/contracts/src/auth/session.ts',
    'apps/web/src/libs/storage.ts',
    'apps/api/src/study/submissionService.ts'
  ]) {
    const selection = classifyChangedFiles([file])
    assert.equal(selection.web, true, file)
    assert.equal(selection.api, true, file)
    assert.equal(selection.browser, true, file)
    assert.equal(selection.database, true, file)
  }
})

test('audit, database performance and portable checks are impact selected', () => {
  const lock = classifyChangedFiles(['pnpm-lock.yaml'])
  assert.equal(lock.audit, true)
  assert.equal(lock.portable, true)

  const installHooks = classifyChangedFiles(['.pnpmfile.cjs'])
  assert.equal(installHooks.audit, true)
  assert.equal(installHooks.portable, true)
  assert.equal(installHooks.api, true)

  const database = classifyChangedFiles([
    'apps/api/prisma/migrations/20260101000000_example/migration.sql'
  ])
  assert.equal(database.performance, true)
  assert.equal(database.audit, false)

  const web = classifyChangedFiles(['apps/web/src/app/home/page.tsx'])
  assert.equal(web.performance, false)
  assert.equal(web.audit, false)
  assert.equal(web.portable, false)
})

test('release candidates select audit, performance and portable verification', () => {
  for (const input of [
    {
      eventName: 'push',
      ref: 'refs/tags/v1.2.3',
      event: {},
      changedFiles: []
    },
    {
      eventName: 'pull_request',
      ref: 'refs/pull/2/merge',
      event: pullRequestEvent({
        pull_request: {
          base: { ref: 'main', sha: sha('a') },
          head: { sha: sha('b') }
        }
      }),
      changedFiles: ['README.md']
    }
  ]) {
    const selection = selectChecks(input)
    assert.equal(selection.candidate, true)
    assert.equal(selection.audit, true)
    assert.equal(selection.performance, true)
    assert.equal(selection.portable, true)
    assert.equal(selection.browser, true)
  }
})

const namedWorkflowStep = (source, name) => {
  const marker = `      - name: ${name}\n`
  const start = source.indexOf(marker)
  assert.notEqual(start, -1, name)
  const next = source.indexOf('\n      - name:', start + marker.length)
  return source.slice(start, next === -1 ? source.length : next)
}

const workflowStepEnvironment = (step) => {
  const lines = step.split('\n')
  const start = lines.indexOf('        env:')
  assert.notEqual(start, -1, 'step env')
  const environment = new Map()
  for (const line of lines.slice(start + 1)) {
    const match = /^ {10}([A-Z][A-Z0-9_]*): (.+)$/u.exec(line)
    if (!match) break
    assert.equal(environment.has(match[1]), false, match[1])
    environment.set(match[1], match[2])
  }
  return environment
}

const ciWorkflow = () =>
  readFileSync(
    path.resolve(import.meta.dirname, '../../.github/workflows/ci.yml'),
    'utf8'
  )

const workflowJob = (workflow, name) => {
  const source = workflow.split(`\n  ${name}:\n`)[1]
  assert.ok(source, name)
  return source.split(/\n {2}[a-z0-9_]+:\n/u)[0]
}

const stepScript = (job, name) => {
  const step = namedWorkflowStep(job, name)
  const script = step
    .split('        run: |\n')[1]
    ?.split('\n')
    .filter((line) => line.startsWith('          '))
    .map((line) => line.slice(10))
    .join('\n')
  assert.ok(script, name)
  return script
}

const assertGate = (script, env, expected) => {
  const result = spawnSync('bash', ['-e', '-c', script], {
    env: { ...process.env, ...env },
    encoding: 'utf8'
  })
  assert.equal(result.status, expected, JSON.stringify(env))
}

test('quality and regression start from the same plan in isolated jobs', () => {
  const workflow = ciWorkflow()
  const plan = workflowJob(workflow, 'plan')
  const build = workflowJob(workflow, 'build')
  const unit = workflowJob(workflow, 'unit')
  const integration = workflowJob(workflow, 'integration')
  const regression = workflowJob(workflow, 'regression')
  const gate = workflowJob(workflow, 'acceptance')
  const portableRun = workflowJob(workflow, 'portable')
  const portable = workflowJob(workflow, 'release_smoke')
  assert.equal(
    workflow.split('run: node scripts/ci/check-selection.mjs plan').length - 1,
    1
  )
  assert.match(plan, /fetch-depth: 0/u)
  assert.doesNotMatch(plan, /pnpm install|cache:|services:|needs:/u)
  for (const job of [build, unit, integration, regression, portableRun]) {
    assert.match(job, /^ {4}needs: plan$/mu)
    assert.match(job, /uses: actions\/checkout@[0-9a-f]{40} # v4\./u)
    assert.match(job, /ref: \$\{\{ github\.sha \}\}/u)
    assert.match(job, /persist-credentials: false/u)
    assert.match(job, /run: pnpm install --frozen-lockfile/u)
    assert.doesNotMatch(job, /needs\.build|continue-on-error/u)
  }
  for (const job of [build, unit, integration, regression]) {
    assert.match(
      job,
      /CI_SELECTION: \$\{\{ needs\.plan\.outputs\.selection \}\}/u
    )
  }
  for (const job of [build, unit, regression]) {
    assert.match(job, /fetch-depth: 0/u)
  }
  for (const job of [integration, portableRun]) {
    assert.doesNotMatch(job, /fetch-depth/u)
  }
  assert.match(build, /if: \$\{\{ always\(\)/u)
  assert.match(build, /run: test "\$PLAN_RESULT" = success/u)
  assert.doesNotMatch(
    build + plan + gate + portable + portableRun,
    /services:/u
  )
  for (const job of [integration, regression]) {
    assert.match(job, /postgres:18\.4-alpine@sha256:/u)
  }
  assert.match(
    integration,
    /^ {4}if: \$\{\{ needs\.plan\.outputs\.api == 'true' \}\}$/mu
  )
  assert.match(integration, /part: \[database, api-1, api-2, api-3\]/u)
  assert.match(integration, /fail-fast: false/u)
  assert.match(
    namedWorkflowStep(integration, 'API and database integration'),
    /run: node scripts\/ci\/check-selection\.mjs quality integration-\$\{\{ matrix\.part \}\}/u
  )
  assert.match(
    regression,
    /^ {4}if: \$\{\{ needs\.plan\.outputs\.browser == 'true' \|\| needs\.plan\.outputs\.performance == 'true' \}\}$/mu
  )
  assert.match(
    portableRun,
    /^ {4}if: \$\{\{ needs\.plan\.outputs\.portable == 'true' \}\}$/mu
  )
  assert.equal(workflow.split('run: pnpm run test:portable\n').length - 1, 1)
  assert.match(gate, /needs: \[plan, build, unit, integration, regression\]/u)
  assert.match(
    unit,
    /^ {4}if: \$\{\{ needs\.plan\.outputs\.code == 'true' \}\}$/mu
  )
  assert.ok(
    unit.indexOf('quality packages\n') < unit.indexOf('quality unit\n') &&
      unit.includes(
        'run: node scripts/ci/check-selection.mjs quality packages\n'
      )
  )
  assert.equal(
    unit.split('run: node scripts/ci/check-selection.mjs quality unit\n')
      .length - 1,
    1
  )
  assert.match(portable, /needs: \[plan, build, portable\]/u)
  for (const job of [gate, portable]) {
    assert.match(job, /if: \$\{\{ always\(\)/u)
    assert.match(job, /PLAN_RESULT: \$\{\{ needs\.plan\.result \}\}/u)
    assert.match(job, /BUILD_RESULT: \$\{\{ needs\.build\.result \}\}/u)
    assert.match(job, /test "\$PLAN_RESULT" = success/u)
    assert.match(job, /test "\$BUILD_RESULT" = success/u)
  }
  for (const group of ['static', 'typecheck', 'audit', 'build', 'bundle']) {
    assert.equal(
      build.split(`run: node scripts/ci/check-selection.mjs quality ${group}\n`)
        .length - 1,
      1
    )
  }
  for (const [name, id, flag, command] of [
    [
      'Database and API performance',
      'database_performance',
      'performance',
      'node scripts/ci/check-selection.mjs quality performance'
    ],
    [
      'Real browser acceptance',
      'real_browser',
      'browser',
      'pnpm run test:browser:real'
    ],
    [
      'Mock browser acceptance',
      'mock_browser',
      'browser_mock',
      'pnpm run test:browser:mock'
    ]
  ]) {
    const step = namedWorkflowStep(regression, name)
    assert.ok(step.includes(`id: ${id}`))
    assert.ok(step.includes(`if: \${{ needs.plan.outputs.${flag} == 'true' }}`))
    assert.equal(workflow.split(`run: ${command}\n`).length - 1, 1)
  }
  const install = namedWorkflowStep(regression, 'Install Playwright Chromium')
  assert.ok(install.includes("if: ${{ needs.plan.outputs.browser == 'true' }}"))
  assert.ok(install.includes('Acquire::Retries'))
  assert.ok(install.includes('for attempt in 1 2 3; do'))
  assert.ok(install.includes('timeout-minutes: 30'))
  // #1328: apt (not dpkg -i) orders the cached files against the runner image,
  // and a failed cached install falls back to the online install.
  assert.ok(
    install.includes(
      'sudo apt-get install -y --no-install-recommends "${cached_debs[@]}"'
    )
  )
  assert.ok(!install.includes('dpkg -i'))
  assert.ok(install.includes('install_args="--with-deps chromium"'))
  for (const name of [
    'Playwright system package key',
    'Restore Playwright system packages',
    'Save Playwright system packages'
  ]) {
    assert.ok(
      namedWorkflowStep(regression, name).includes(
        "needs.plan.outputs.browser == 'true'"
      )
    )
  }
})

test('real browser summaries are isolated, verified before upload and cleaned on failure', () => {
  const job = workflowJob(ciWorkflow(), 'regression')
  const names = [
    'Initialize unique safe Playwright evidence',
    'Real browser acceptance',
    'Verify safe Playwright evidence',
    'Upload safe Playwright evidence',
    'Clean browser evidence',
    'Verify selected regression acceptance'
  ]
  const positions = names.map((name) => {
    namedWorkflowStep(job, name)
    return job.indexOf(`      - name: ${name}\n`)
  })
  assert.deepEqual(
    positions,
    positions.toSorted((left, right) => left - right)
  )
  assert.ok(
    job.includes(
      'PLAYWRIGHT_EVIDENCE_DIR: test-results/browser-evidence/playwright-${{ github.run_id }}-${{ github.run_attempt }}'
    )
  )
  const initialize = namedWorkflowStep(job, names[0])
  assert.match(initialize, /id: playwright_initialize/u)
  assert.ok(
    initialize.includes("if: ${{ needs.plan.outputs.browser == 'true' }}")
  )
  const verify = namedWorkflowStep(job, names[2])
  assert.match(verify, /id: playwright_evidence/u)
  assert.ok(
    verify.includes(
      "if: ${{ !cancelled() && steps.playwright_initialize.outcome == 'success' }}"
    )
  )
  assert.match(verify, /node scripts\/security\/security-evidence\.mjs verify/u)
  assert.match(verify, /--directory "\$PLAYWRIGHT_EVIDENCE_DIR"/u)
  assert.match(verify, /--profile playwright/u)
  assert.match(
    verify,
    /--required admin-dashboard-real,accessibility-real,journey-real\s*$/u
  )
  const cleanup = namedWorkflowStep(job, names[4])
  assert.ok(
    cleanup.includes(
      "if: ${{ always() && needs.plan.outputs.browser == 'true' }}"
    )
  )

  const root = mkdtempSync(path.join(tmpdir(), 'ci-browser-evidence-'))
  const evidence = 'test-results/browser-evidence/playwright-fixture-1'
  const env = {
    ...process.env,
    GITHUB_RUN_ID: 'fixture',
    GITHUB_RUN_ATTEMPT: '1',
    PLAYWRIGHT_EVIDENCE_DIR: evidence
  }
  const run = (name, overrides = {}) =>
    spawnSync('bash', ['-e', '-c', stepScript(job, name)], {
      cwd: root,
      env: { ...env, ...overrides },
      encoding: 'utf8'
    })
  try {
    assert.equal(run(names[0]).status, 0)
    writeFileSync(path.join(root, evidence, 'owned.json'), '{}')
    assert.equal(run(names[0]).status, 1, 'stale evidence must be rejected')
    for (const directory of [
      'test-results/playwright-raw',
      'test-results/playwright-accessibility-real'
    ]) {
      mkdirSync(path.join(root, directory), { recursive: true })
      writeFileSync(path.join(root, directory, 'owned.txt'), 'fixture')
    }
    assert.equal(
      run(names[4], { PLAYWRIGHT_EVIDENCE_DIR: 'unrelated' }).status,
      1
    )
    assert.equal(existsSync(path.join(root, evidence, 'owned.json')), true)
    assert.equal(run(names[4]).status, 0)
    for (const directory of [
      evidence,
      'test-results/playwright-raw',
      'test-results/playwright-accessibility-real'
    ]) {
      assert.equal(existsSync(path.join(root, directory)), false)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Mock browser summaries use their own verified directory, upload and cleanup', () => {
  const job = workflowJob(ciWorkflow(), 'regression')
  const names = [
    'Clean browser evidence',
    'Initialize unique safe Mock Playwright evidence',
    'Mock browser acceptance',
    'Verify safe Mock Playwright evidence',
    'Upload safe Mock Playwright evidence',
    'Clean Mock browser evidence',
    'Verify selected regression acceptance'
  ]
  const positions = names.map((name) => {
    namedWorkflowStep(job, name)
    return job.indexOf(`      - name: ${name}\n`)
  })
  assert.deepEqual(
    positions,
    positions.toSorted((left, right) => left - right)
  )
  assert.ok(
    job.includes(
      'PLAYWRIGHT_MOCK_EVIDENCE_DIR: test-results/browser-evidence/playwright-mock-${{ github.run_id }}-${{ github.run_attempt }}'
    )
  )
  assert.ok(
    namedWorkflowStep(job, names[2]).includes(
      'PLAYWRIGHT_EVIDENCE_DIR: ${{ env.PLAYWRIGHT_MOCK_EVIDENCE_DIR }}'
    )
  )
  const verify = namedWorkflowStep(job, names[3])
  assert.ok(
    verify.includes(
      "if: ${{ !cancelled() && steps.mock_playwright_initialize.outcome == 'success' }}"
    )
  )
  assert.match(verify, /--directory "\$PLAYWRIGHT_MOCK_EVIDENCE_DIR"/u)
  assert.match(
    verify,
    /--required admin-dashboard-mock,accessibility-mock,journey-mock\s*$/u
  )
  const upload = namedWorkflowStep(job, names[4])
  assert.ok(
    upload.includes(
      "if: ${{ steps.mock_playwright_evidence.outcome == 'success' && steps.mock_browser.outcome == 'success' }}"
    )
  )
  assert.ok(upload.includes('path: ${{ env.PLAYWRIGHT_MOCK_EVIDENCE_DIR }}/'))
  assert.ok(
    namedWorkflowStep(job, names[5]).includes(
      "if: ${{ always() && needs.plan.outputs.browser_mock == 'true' }}"
    )
  )

  const root = mkdtempSync(path.join(tmpdir(), 'ci-mock-browser-evidence-'))
  const evidence = 'test-results/browser-evidence/playwright-mock-fixture-1'
  const env = {
    ...process.env,
    GITHUB_RUN_ID: 'fixture',
    GITHUB_RUN_ATTEMPT: '1',
    PLAYWRIGHT_MOCK_EVIDENCE_DIR: evidence
  }
  const run = (name, overrides = {}) =>
    spawnSync('bash', ['-e', '-c', stepScript(job, name)], {
      cwd: root,
      env: { ...env, ...overrides },
      encoding: 'utf8'
    })
  try {
    assert.equal(run(names[1]).status, 0)
    assert.equal(run(names[1]).status, 1, 'stale evidence must be rejected')
    mkdirSync(path.join(root, 'test-results/playwright-raw'), {
      recursive: true
    })
    assert.equal(
      run(names[5], { PLAYWRIGHT_MOCK_EVIDENCE_DIR: 'unrelated' }).status,
      1
    )
    assert.equal(existsSync(path.join(root, evidence)), true)
    assert.equal(run(names[5]).status, 0)
    assert.equal(existsSync(path.join(root, evidence)), false)
    assert.equal(
      existsSync(path.join(root, 'test-results/playwright-raw')),
      false
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('regression gate rejects failure, cancellation and unexpected skips for every selected suite', () => {
  const job = workflowJob(ciWorkflow(), 'regression')
  const step = namedWorkflowStep(job, 'Verify selected regression acceptance')
  assert.ok(step.includes('if: ${{ always() }}'))
  const environment = workflowStepEnvironment(step)
  for (const [key, expression] of Object.entries({
    PLAN_RESULT: 'needs.plan.result',
    JOB_RESULT: 'job.status',
    PERFORMANCE_SELECTED: 'needs.plan.outputs.performance',
    PERFORMANCE_OUTCOME: 'steps.database_performance.outcome',
    BROWSER_SELECTED: 'needs.plan.outputs.browser',
    REAL_OUTCOME: 'steps.real_browser.outcome',
    EVIDENCE_INITIALIZE_OUTCOME: 'steps.playwright_initialize.outcome',
    EVIDENCE_OUTCOME: 'steps.playwright_evidence.outcome',
    MOCK_SELECTED: 'needs.plan.outputs.browser_mock',
    MOCK_OUTCOME: 'steps.mock_browser.outcome',
    MOCK_EVIDENCE_INITIALIZE_OUTCOME:
      'steps.mock_playwright_initialize.outcome',
    MOCK_EVIDENCE_OUTCOME: 'steps.mock_playwright_evidence.outcome'
  }))
    assert.equal(environment.get(key), `\${{ ${expression} }}`)
  const script = stepScript(job, 'Verify selected regression acceptance')
  for (const performance of [false, true])
    for (const [browser, mock] of [
      [false, false],
      [true, false],
      [true, true]
    ]) {
      const env = {
        PLAN_RESULT: 'success',
        JOB_RESULT: 'success',
        PERFORMANCE_SELECTED: String(performance),
        PERFORMANCE_OUTCOME: performance ? 'success' : 'skipped',
        BROWSER_SELECTED: String(browser),
        REAL_OUTCOME: browser ? 'success' : 'skipped',
        EVIDENCE_INITIALIZE_OUTCOME: browser ? 'success' : 'skipped',
        EVIDENCE_OUTCOME: browser ? 'success' : 'skipped',
        MOCK_SELECTED: String(mock),
        MOCK_OUTCOME: mock ? 'success' : 'skipped',
        MOCK_EVIDENCE_INITIALIZE_OUTCOME: mock ? 'success' : 'skipped',
        MOCK_EVIDENCE_OUTCOME: mock ? 'success' : 'skipped'
      }
      assertGate(script, env, 0)
      for (const key of [
        'PLAN_RESULT',
        'JOB_RESULT',
        'PERFORMANCE_OUTCOME',
        'REAL_OUTCOME',
        'EVIDENCE_INITIALIZE_OUTCOME',
        'EVIDENCE_OUTCOME',
        'MOCK_OUTCOME',
        'MOCK_EVIDENCE_INITIALIZE_OUTCOME',
        'MOCK_EVIDENCE_OUTCOME'
      ]) {
        for (const result of [
          'success',
          'failure',
          'cancelled',
          'skipped',
          ''
        ]) {
          if (result !== env[key])
            assertGate(script, { ...env, [key]: result }, 1)
        }
      }
      for (const key of [
        'PERFORMANCE_SELECTED',
        'BROWSER_SELECTED',
        'MOCK_SELECTED'
      ]) {
        assertGate(script, { ...env, [key]: '' }, 1)
      }
    }
})

test('protected aggregate accepts only successful dependencies and intentionally skipped regression', () => {
  const job = workflowJob(ciWorkflow(), 'acceptance')
  const step = namedWorkflowStep(
    job,
    'Require successful selected regression and build'
  )
  const environment = workflowStepEnvironment(step)
  for (const [key, expression] of Object.entries({
    PLAN_RESULT: 'needs.plan.result',
    BUILD_RESULT: 'needs.build.result',
    UNIT_RESULT: 'needs.unit.result',
    CODE_SELECTED: 'needs.plan.outputs.code',
    INTEGRATION_RESULT: 'needs.integration.result',
    REGRESSION_RESULT: 'needs.regression.result',
    API_SELECTED: 'needs.plan.outputs.api',
    PERFORMANCE_SELECTED: 'needs.plan.outputs.performance',
    BROWSER_SELECTED: 'needs.plan.outputs.browser'
  }))
    assert.equal(environment.get(key), `\${{ ${expression} }}`)
  const script = stepScript(
    job,
    'Require successful selected regression and build'
  )
  for (const api of [false, true])
    for (const performance of [false, true])
      for (const browser of [false, true]) {
        const env = {
          PLAN_RESULT: 'success',
          BUILD_RESULT: 'success',
          API_SELECTED: String(api),
          PERFORMANCE_SELECTED: String(performance),
          BROWSER_SELECTED: String(browser),
          CODE_SELECTED: 'true',
          UNIT_RESULT: 'success',
          INTEGRATION_RESULT: api ? 'success' : 'skipped',
          REGRESSION_RESULT: performance || browser ? 'success' : 'skipped'
        }
        assertGate(script, env, 0)
        for (const key of [
          'PLAN_RESULT',
          'BUILD_RESULT',
          'UNIT_RESULT',
          'INTEGRATION_RESULT',
          'REGRESSION_RESULT'
        ]) {
          for (const result of [
            'success',
            'failure',
            'cancelled',
            'skipped',
            ''
          ]) {
            if (result !== env[key])
              assertGate(script, { ...env, [key]: result }, 1)
          }
        }
        for (const key of [
          'CODE_SELECTED',
          'API_SELECTED',
          'PERFORMANCE_SELECTED',
          'BROWSER_SELECTED'
        ]) {
          assertGate(script, { ...env, [key]: '' }, 1)
        }
        const docsOnly = {
          ...env,
          CODE_SELECTED: 'false',
          UNIT_RESULT: 'skipped'
        }
        assertGate(script, docsOnly, 0)
        assertGate(script, { ...docsOnly, UNIT_RESULT: 'success' }, 1)
      }
})

test('protected branch pushes always run core regression but keep expensive extras related', () => {
  const selection = selectChecks({
    eventName: 'push',
    ref: 'refs/heads/main',
    event: {},
    changedFiles: ['README.md']
  })
  assert.equal(selection.mode, 'integration')
  assert.equal(selection.web, true)
  assert.equal(selection.api, true)
  assert.equal(selection.browser, true)
  assert.equal(selection.performance, false)
  assert.equal(selection.audit, false)
  assert.equal(selection.portable, false)
})

test('dev pull requests keep affected checks while omitting browser execution', () => {
  for (const file of [
    'apps/api/src/db/readiness.ts',
    '.github/workflows/ci.yml',
    'README.md'
  ]) {
    const expected = classifyChangedFiles([file])
    expected.browser = false
    const actual = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent(),
      changedFiles: [file]
    })
    assert.deepEqual(actual, expected, file)
  }
})

test('dev pull requests run Real and Mock browser execution for screen and user-journey paths', () => {
  for (const file of [
    'apps/web/src/main.tsx',
    'apps/web/e2e/dashboard.spec.ts',
    'apps/admin/src/main.tsx',
    'packages/contracts/src/index.ts',
    'apps/api/src/study/submissionService.ts'
  ]) {
    const selection = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent(),
      changedFiles: ['README.md', file]
    })
    assert.deepEqual(
      selection,
      {
        ...classifyChangedFiles(['README.md', file]),
        browser: true,
        browser_mock: true
      },
      file
    )
  }
})

test('dev pull requests select browser execution for the browser runtime paths', () => {
  for (const file of [
    'playwright.config.ts',
    'scripts/security/browser-evidence-reporter.mjs'
  ]) {
    const selection = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent(),
      changedFiles: ['README.md', file]
    })
    assert.deepEqual(selection, {
      ...classifyChangedFiles(['README.md', file]),
      browser: true
    })
  }
})

test('dev pull requests select real browser execution for the accessibility database contract', () => {
  for (const file of [
    'scripts/accessibility-database-contract.mjs',
    'scripts/accessibility-database-contract.test.mjs'
  ]) {
    const selection = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent(),
      changedFiles: [file]
    })
    assert.equal(selection.browser, true, file)
    assert.equal(selection.browser_mock, false, file)
  }
})

test('browser tool version lines in the root manifest or lockfile are recognized', () => {
  for (const line of [
    '-    "@playwright/test": "^1.62.1",',
    '+    "@axe-core/playwright": "4.14.1",',
    "+  '@playwright/test@1.65.1':",
    "-  '@axe-core/playwright@4.13.0(playwright-core@1.62.1)':",
    '+  playwright@1.65.1:',
    '+  playwright-core@1.65.1: {}',
    '+  axe-core@4.14.1: {}',
    '+      playwright: 1.65.1'
  ]) {
    assert.equal(changesBrowserToolchain(`@@ -1 +1 @@\n${line}\n`), true, line)
  }
  for (const diff of [
    '+++ b/package.json\n--- a/package.json\n',
    '+  eslint-plugin-playwright@2.2.0:\n',
    "+  '@vitejs/plugin-react@6.3.0':\n",
    '+    "vite": "^8.3.8",\n',
    '   playwright@1.62.1:\n',
    '+        specifier: ^1.65.1\n',
    ''
  ]) {
    assert.equal(changesBrowserToolchain(diff), false, diff)
  }
})

test('dev pull requests select both browser suites when the browser tool versions change', () => {
  const changedFiles = ['package.json', 'pnpm-lock.yaml']
  const changed = selectChecks({
    eventName: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: pullRequestEvent(),
    changedFiles,
    browserToolchainChanged: true
  })
  assert.equal(changed.browser, true)
  assert.equal(changed.browser_mock, true)
  const unchanged = selectChecks({
    eventName: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: pullRequestEvent(),
    changedFiles
  })
  assert.equal(unchanged.browser, false)
  assert.equal(unchanged.browser_mock, false)
})

test('pull request selection reads browser tool versions from the manifest diff', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nihongo-selection-'))
  try {
    const eventPath = path.join(directory, 'event.json')
    writeFileSync(eventPath, JSON.stringify(pullRequestEvent()))
    const env = {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_REF: 'refs/pull/1/merge',
      GITHUB_SHA: sha('c')
    }
    const select = (manifestDiff) => {
      const manifestCalls = []
      const selection = readSelection(env, (command, args) => {
        assert.equal(command, 'git')
        if (args.includes('--name-only')) {
          return 'package.json\0pnpm-lock.yaml\0'
        }
        if (args.includes('-U0')) {
          manifestCalls.push(args)
          return manifestDiff
        }
        return ''
      })
      return { selection, manifestCalls }
    }
    const toolchain = select('+    "@playwright/test": "^1.65.1",\n')
    assert.equal(toolchain.selection.browser, true)
    assert.equal(toolchain.selection.browser_mock, true)
    assert.deepEqual(toolchain.manifestCalls, [
      [
        'diff',
        '--no-renames',
        '-U0',
        `${sha('a')}...${sha('b')}`,
        '--',
        'package.json',
        'pnpm-lock.yaml'
      ]
    ])
    const other = select('+    "vite": "^8.3.8",\n')
    assert.equal(other.selection.browser, false)
    assert.equal(other.selection.browser_mock, false)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('browser install step changes are recognised in the workflow diff', () => {
  for (const line of [
    '-            if [ "${#cached_debs[@]}" -gt 0 ]; then sudo dpkg -i "${cached_debs[@]}"; fi',
    '+          install_args="--with-deps chromium"',
    '+            if pnpm exec playwright install $install_args; then',
    '-      - name: Install Playwright Chromium',
    '+          path: ~/.cache/playwright-debs'
  ]) {
    assert.equal(
      changesBrowserInstallStep(`@@ -1 +1 @@\n${line}\n`),
      true,
      line
    )
  }
  for (const diff of [
    '+++ b/.github/workflows/ci.yml\n--- a/.github/workflows/ci.yml\n',
    '+        run: pnpm run test:unit\n',
    '   if pnpm exec playwright install $install_args; then\n',
    ''
  ]) {
    assert.equal(changesBrowserInstallStep(diff), false, diff)
  }
})

test('pull request selection turns on both browser suites when the workflow browser install changes', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nihongo-selection-'))
  try {
    const eventPath = path.join(directory, 'event.json')
    writeFileSync(eventPath, JSON.stringify(pullRequestEvent()))
    const env = {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_REF: 'refs/pull/1/merge',
      GITHUB_SHA: sha('c')
    }
    const select = (workflowDiff) => {
      const diffCalls = []
      const selection = readSelection(env, (command, args) => {
        assert.equal(command, 'git')
        if (args.includes('--name-only')) return '.github/workflows/ci.yml\0'
        if (args.includes('-U0')) {
          diffCalls.push(args.at(-1))
          return workflowDiff
        }
        return ''
      })
      return { selection, diffCalls }
    }
    const install = select('+          install_args="--with-deps chromium"\n')
    assert.equal(install.selection.browser, true)
    assert.equal(install.selection.browser_mock, true)
    assert.deepEqual(install.diffCalls, ['.github/workflows/ci.yml'])
    const other = select('+        run: pnpm run test:unit\n')
    assert.equal(other.selection.browser, false)
    assert.equal(other.selection.browser_mock, false)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('dev pull requests add Mock browser execution for injected fault paths but not runtime-only paths', () => {
  for (const file of [
    'apps/web/e2e/accessibility.spec.ts',
    'apps/web/src/test/accessibilityBrowserMockControl.ts'
  ]) {
    const selection = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent(),
      changedFiles: [file]
    })
    assert.equal(selection.browser, true, file)
    assert.equal(selection.browser_mock, true, file)
  }
  for (const file of [
    'playwright.config.ts',
    'scripts/accessibility-database-contract.mjs'
  ]) {
    const selection = selectChecks({
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      event: pullRequestEvent(),
      changedFiles: [file]
    })
    assert.equal(selection.browser_mock, false, file)
  }
})

test('main and dev pushes and main pull requests never add Mock browser execution', () => {
  const changedFiles = ['apps/web/e2e/accessibility.spec.ts']
  const mainPullRequest = selectChecks({
    eventName: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: pullRequestEvent({
      pull_request: {
        base: { ref: 'main', sha: sha('a') },
        head: { sha: sha('b') }
      }
    }),
    changedFiles
  })
  assert.equal(mainPullRequest.browser, true)
  assert.equal(mainPullRequest.browser_mock, true)
  for (const [ref, browser] of [
    ['refs/heads/main', true],
    ['refs/heads/dev', false]
  ]) {
    const selection = selectChecks({
      eventName: 'push',
      ref,
      event: {},
      changedFiles
    })
    assert.equal(selection.browser, browser, ref)
    assert.equal(selection.browser_mock, false, ref)
  }
  assert.equal(
    selectChecks({ eventName: 'workflow_dispatch', changedFiles }).browser_mock,
    false
  )
})

test('dev push retains core checks but does not select browser execution', () => {
  const input = {
    eventName: 'push',
    event: {},
    changedFiles: ['apps/web/src/main.tsx']
  }
  const main = selectChecks({ ...input, ref: 'refs/heads/main' })
  const dev = selectChecks({ ...input, ref: 'refs/heads/dev' })
  assert.equal(main.browser, true)
  assert.deepEqual(dev, { ...main, browser: false })
})

test('main pull requests require browser checks even for documentation changes', () => {
  const actual = selectChecks({
    eventName: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: pullRequestEvent({
      pull_request: {
        base: { ref: 'main', sha: sha('a') },
        head: { sha: sha('b') }
      }
    }),
    changedFiles: ['README.md']
  })
  assert.equal(actual.browser, true)
  assert.equal(actual.api, true)
  assert.equal(actual.code, true)
  assert.equal(actual.candidate, true)
})

test('comparison failures are errors, never successful fallback selections', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nihongo-selection-'))
  const eventPath = path.join(directory, 'event.json')
  writeFileSync(eventPath, JSON.stringify(pullRequestEvent()))
  assert.throws(
    () =>
      readSelection(
        {
          GITHUB_EVENT_NAME: 'pull_request',
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_REF: 'refs/pull/1/merge',
          GITHUB_SHA: sha('c')
        },
        () => {
          throw new Error('git unavailable')
        }
      ),
    /CI_CLASSIFICATION_COMPARISON_FAILED/u
  )
})

test('parallel integration parts run exactly the root API regression chain', () => {
  const selection = classifyChangedFiles(['apps/api/src/auth/session.ts'])
  const chain = JSON.parse(
    readFileSync(
      path.resolve(import.meta.dirname, '../../package.json'),
      'utf8'
    )
  )
    .scripts['test:api-regression'].split(' && ')
    .map((command) => command.replace(/^pnpm /u, '').split(' '))
  const apiParts = Object.keys(apiIntegrationShardGroups).map((part) =>
    qualityCommands(selection, `integration-${part}`)
  )
  const partition = [
    '--filter',
    '@nihongo/api',
    'exec',
    'tsx',
    '../../scripts/ci/api-shard-partition.mjs'
  ]
  const shardRuns = []
  const rest = [...qualityCommands(selection, 'integration-database')]
  for (const commands of apiParts) {
    assert.deepEqual(commands[0], partition)
    for (const command of commands.slice(1)) {
      const last = command.at(-1)
      if (last.startsWith('--shards=')) {
        shardRuns.push(last.slice('--shards='.length).split(','))
        rest.push(command.slice(0, -1))
      } else rest.push(command)
    }
  }
  const sorted = (commands) =>
    [...commands]
      .map((command) => command.join(' '))
      .filter((command, index, all) => all.indexOf(command) === index)
      .sort()
  assert.deepEqual(sorted(rest), sorted(chain))
  assert.deepEqual(shardRuns, Object.values(apiIntegrationShardGroups))
  assert.equal(new Set(shardRuns.flat()).size, shardRuns.flat().length)
  assert.deepEqual(qualityCommands(selection, 'integration-database'), [
    ['run', 'test:database']
  ])
  assert.throws(
    () => qualityCommands(selection, 'integration-api'),
    /CI_QUALITY_GROUP_INVALID/u
  )
})

test('API shard partition script rejects drifted matrix groups', () => {
  const root = path.resolve(import.meta.dirname, '../..')
  const run = (source) =>
    spawnSync(
      'pnpm',
      ['--filter', '@nihongo/api', 'exec', 'tsx', '--eval', source],
      { cwd: root, encoding: 'utf8' }
    )
  const check = (groups) => `
    import { getApiIntegrationEntriesByOwner } from './src/e2e/apiIntegrationManifest.ts'
    import { assertApiIntegrationShardPartition } from './src/e2e/apiIntegrationShardSelection.ts'
    const all = [...new Set(getApiIntegrationEntriesByOwner('shard').map(({ shard }) => shard))]
    assertApiIntegrationShardPartition(all, ${JSON.stringify(groups)})
  `
  const groups = Object.values(apiIntegrationShardGroups)
  assert.equal(run(check(groups)).status, 0)
  assert.notEqual(run(check(groups.slice(1))).status, 0)
  assert.notEqual(run(check([...groups, [groups[0][0]]])).status, 0)
  const script = spawnSync(
    'pnpm',
    [
      '--filter',
      '@nihongo/api',
      'exec',
      'tsx',
      '../../scripts/ci/api-shard-partition.mjs'
    ],
    { cwd: root, encoding: 'utf8' }
  )
  assert.equal(script.status, 0, script.stderr)
})

test('release smoke gate requires the build and a selected portable smoke', () => {
  const job = workflowJob(ciWorkflow(), 'release_smoke')
  const name = 'Require successful build and selected portable smoke'
  const environment = workflowStepEnvironment(namedWorkflowStep(job, name))
  for (const [key, expression] of Object.entries({
    PLAN_RESULT: 'needs.plan.result',
    BUILD_RESULT: 'needs.build.result',
    PORTABLE_RESULT: 'needs.portable.result',
    PORTABLE_SELECTED: 'needs.plan.outputs.portable'
  }))
    assert.equal(environment.get(key), `\${{ ${expression} }}`)
  const script = stepScript(job, name)
  for (const selected of [true, false]) {
    const env = {
      PLAN_RESULT: 'success',
      BUILD_RESULT: 'success',
      PORTABLE_SELECTED: String(selected),
      PORTABLE_RESULT: selected ? 'success' : 'skipped'
    }
    assertGate(script, env, 0)
    for (const key of ['PLAN_RESULT', 'BUILD_RESULT', 'PORTABLE_RESULT']) {
      for (const result of ['success', 'failure', 'cancelled', 'skipped', '']) {
        if (result !== env[key])
          assertGate(script, { ...env, [key]: result }, 1)
      }
    }
    assertGate(script, { ...env, PORTABLE_SELECTED: '' }, 1)
  }
})

test('quality groups call semantic commands without phase-number aliases', () => {
  const selection = classifyChangedFiles(['apps/api/src/auth/session.ts'])
  const commands = [
    ...qualityCommands(selection, 'static'),
    ...qualityCommands(selection, 'unit'),
    ...qualityCommands(selection, 'integration'),
    ...qualityCommands(selection, 'performance')
  ]
  assert.doesNotMatch(JSON.stringify(commands), /(?:^|:)phase\d/iu)
  assert.ok(commands.some((command) => command.includes('test:api-regression')))
  assert.ok(
    commands.some((command) => command.includes('test:database-performance'))
  )
  assert.ok(
    qualityCommands(selection, 'unit').some((command) =>
      command.includes('test:request-ledger')
    )
  )
  const adminBuild = qualityCommands(
    classifyChangedFiles(['apps/admin/src/main.tsx']),
    'build'
  )
  assert.ok(
    adminBuild.some((command) => command.includes('@nihongo/web')) &&
      adminBuild.some((command) => command.includes('@nihongo/admin'))
  )
  const webUnit = JSON.stringify(
    qualityCommands(
      classifyChangedFiles(['apps/web/src/components/Button.tsx']),
      'unit'
    )
  )
  assert.doesNotMatch(webUnit, /scripts\/(?:content|operations)/u)
  assert.match(
    JSON.stringify(
      qualityCommands(classifyChangedFiles(['Dockerfile']), 'unit')
    ),
    /scripts\/operations/u
  )
})

test('standalone runners use supported workspace build commands', () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const rootScripts = JSON.parse(
    readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')
  ).scripts
  assert.equal(rootScripts['build:contracts'], undefined)
  assert.equal(rootScripts['build:domain'], undefined)
  for (const packageName of ['contracts', 'domain']) {
    const packageScripts = JSON.parse(
      readFileSync(
        path.join(repositoryRoot, `packages/${packageName}/package.json`),
        'utf8'
      )
    ).scripts
    assert.equal(typeof packageScripts.build, 'string', packageName)
  }

  const directBuild = (packageName) =>
    new RegExp(
      String.raw`\[\s*'--filter',\s*'${packageName}',\s*'run',\s*'build'\s*\]`,
      'u'
    )
  for (const file of [
    'apps/api/src/e2e/runDatabaseIntegration.ts',
    'apps/api/src/e2e/runAdminApiIntegration.ts',
    'apps/api/src/e2e/runAdminBrowser.ts',
    'scripts/runJourneyBrowser.ts'
  ]) {
    const source = readFileSync(path.join(repositoryRoot, file), 'utf8')
    assert.doesNotMatch(source, /'build:(?:contracts|domain)'/u, file)
    if (
      file.endsWith('runDatabaseIntegration.ts') ||
      file.endsWith('runAdminApiIntegration.ts')
    ) {
      assert.match(source, /await prepareBrowserArtifacts\(/u, file)
    } else {
      assert.match(source, directBuild('@nihongo/contracts'), file)
      assert.match(source, directBuild('@nihongo/domain'), file)
    }
  }
  const shared = readFileSync(
    path.join(repositoryRoot, 'apps/api/src/e2e/browserArtifactPreparation.ts'),
    'utf8'
  )
  assert.match(shared, directBuild('@nihongo/contracts'))
  assert.match(shared, directBuild('@nihongo/domain'))
})

test('workflow and command budgets preserve the three protected contexts', () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const normal = readFileSync(
    path.join(repositoryRoot, '.github/workflows/ci.yml'),
    'utf8'
  )
  const jobs = (source) =>
    [...source.matchAll(/^ {2}([a-zA-Z0-9_]+):\n(?= {4}name:)/gmu)].map(
      (match) => match[1]
    )
  const steps = (source) => source.match(/^ {6}- name:/gmu) ?? []

  assert.deepEqual(jobs(normal), [
    'plan',
    'build',
    'unit',
    'integration',
    'regression',
    'acceptance',
    'portable',
    'release_smoke'
  ])
  // 55: the plan job's lockfile workspace-link check (#1506/#1507).
  assert.equal(steps(normal).length, 55)
  for (const name of [
    'Quality and production build',
    'Browser and regression acceptance',
    'Portable release smoke'
  ]) {
    assert.equal(normal.split(name).length - 1, 1)
  }
  assert.doesNotMatch(normal, /phase ?[0-9]/iu)
  assert.doesNotMatch(normal, /previous-results|download-artifact/u)
  assert.equal(
    normal.match(/uses: actions\/upload-artifact@[0-9a-f]{40} # v4\./gu)
      ?.length,
    3
  )
  assert.doesNotMatch(normal, /run:\s+[^\n]*phase[0-9]/iu)
  assert.doesNotMatch(normal, /github\.event\.action == 'edited'/u)
  assert.doesNotMatch(
    normal,
    /!github\.event\.changes\.base.*github\.event\.changes\.title/u
  )

  const packageFiles = [
    'package.json',
    'apps/web/package.json',
    'apps/admin/package.json',
    'apps/api/package.json',
    'packages/browser/package.json',
    'packages/contracts/package.json',
    'packages/domain/package.json'
  ]
  for (const file of packageFiles) {
    const scripts = Object.keys(
      JSON.parse(readFileSync(path.join(repositoryRoot, file), 'utf8'))
        .scripts ?? {}
    )
    assert.equal(
      scripts.some((script) => /phase[0-9]/iu.test(script)),
      false,
      file
    )
  }
  const rootScripts = Object.keys(
    JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'))
      .scripts
  )
  assert.ok(rootScripts.length <= 60)
})

test('production bundles validate the commit stamped by their reused build', () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const normal = readFileSync(
    path.join(repositoryRoot, '.github/workflows/ci.yml'),
    'utf8'
  )
  const normalBuild = namedWorkflowStep(normal, 'Production build')
  const normalBundle = namedWorkflowStep(normal, 'Production bundle budget')
  assert.equal(
    workflowStepEnvironment(normalBuild).get('VITE_RELEASE_ID'),
    '${{ github.sha }}'
  )
  assert.match(normalBuild, /^ {8}run: .* quality build$/mu)
  assert.match(normalBundle, /^ {8}run: .* quality bundle$/mu)
  assert.doesNotMatch(normalBundle, /(?:quality|run) build/u)
})

test('browser preparation reuses only unchanged same-job inputs and outputs', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'nihongo-browser-prep-'))
  const put = (name, value) => {
    const target = path.join(root, name)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, value)
  }
  const inputs = [
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.npmrc',
    'package.json',
    'packages/contracts/package.json',
    'packages/contracts/tsconfig.json',
    'packages/contracts/tsconfig.build.json',
    'packages/contracts/src/index.ts',
    'packages/domain/package.json',
    'packages/domain/tsconfig.json',
    'packages/domain/tsconfig.build.json',
    'packages/domain/src/index.ts',
    'apps/api/package.json',
    'apps/api/prisma.config.ts',
    'apps/api/prisma/schema.prisma'
  ]
  for (const input of inputs) put(input, input)
  const environment = {
    CI: 'true',
    GITHUB_RUN_ID: '1',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_JOB: 'e2e',
    GITHUB_SHA: 'a'.repeat(40),
    RUNNER_TEMP: root
  }
  const calls = []
  const run = async (_command, args) => {
    calls.push(args)
    const output =
      args[1] === '@nihongo/contracts'
        ? 'packages/contracts/dist/index.js'
        : args[1] === '@nihongo/domain'
          ? 'packages/domain/dist/index.js'
          : 'apps/api/src/generated/prisma/client.js'
    put(output, output)
  }
  try {
    const signal = new AbortController().signal
    await prepareBrowserArtifacts('real', signal, run, root, environment)
    assert.equal(calls.length, 3)
    await prepareBrowserArtifacts('real', signal, run, root, environment)
    await prepareBrowserArtifacts('mock', signal, run, root, environment)
    assert.equal(calls.length, 3)
    put('packages/contracts/dist/index.js', 'tampered')
    await prepareBrowserArtifacts('real', signal, run, root, environment)
    assert.equal(calls.length, 6)
    put('pnpm-lock.yaml', 'changed')
    await prepareBrowserArtifacts('real', signal, run, root, environment)
    assert.equal(calls.length, 9)
    await prepareBrowserArtifacts('real', signal, run, root, {
      ...environment,
      GITHUB_RUN_ATTEMPT: '2'
    })
    assert.equal(calls.length, 12)
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})

const expectedBrowserCalls = (mode) => [
  {
    args: [
      '--filter',
      '@nihongo/api',
      'exec',
      'tsx',
      '../../scripts/runBrowser.ts',
      mode
    ],
    dashboardAcceptance: null
  }
]

const runBrowserScript = (script, fail = '') => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nihongo-browser-stub-'))
  const logPath = path.join(directory, 'calls.jsonl')
  const stubPath = path.join(directory, 'pnpm')
  writeFileSync(logPath, '')
  writeFileSync(
    stubPath,
    `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
appendFileSync(
  process.env.BROWSER_STUB_LOG,
  JSON.stringify({
    args,
    dashboardAcceptance: process.env.DASHBOARD_BROWSER_ACCEPTANCE ?? null
  }) + '\\n'
)
if (
  process.env.BROWSER_STUB_FAIL &&
  args.some((argument) => argument.includes(process.env.BROWSER_STUB_FAIL))
) {
  process.exit(17)
}
`
  )
  chmodSync(stubPath, 0o755)

  try {
    const result = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        BROWSER_STUB_FAIL: fail,
        BROWSER_STUB_LOG: logPath,
        PATH: `${directory}${path.delimiter}${process.env.PATH ?? ''}`
      }
    })
    const log = readFileSync(logPath, 'utf8').trim()
    return {
      calls: log ? log.split('\n').map((line) => JSON.parse(line)) : [],
      status: result.status,
      stderr: result.stderr
    }
  } finally {
    rmSync(directory, { force: true, recursive: true })
  }
}

const assertBrowserScript = (script, mode) => {
  const result = runBrowserScript(script)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.calls, expectedBrowserCalls(mode))
  return result.calls
}

const assertWorkflowBrowserAliases = (source) => {
  const runs = source.split('\n').flatMap((line) => {
    const match = /^\s+run:\s+(.+?)\s*$/u.exec(line)
    return match ? [match[1]] : []
  })
  assert.equal(
    runs.filter((run) => run === 'pnpm run test:browser:real').length,
    1
  )
  assert.equal(
    runs.filter((run) => run === 'pnpm run test:browser:mock').length,
    1
  )
}

const findExecutableDeclaration = (source, declaration) => {
  let depth = 0
  let quote = ''
  let escaped = false
  let lineComment = false
  let blockComment = false
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    const next = source[index + 1]
    if (lineComment) {
      if (character === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      if (character === '*' && next === '/') {
        blockComment = false
        index += 1
      }
      continue
    }
    if (quote) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === quote) quote = ''
      continue
    }
    if (character === '/' && next === '/') {
      lineComment = true
      index += 1
      continue
    }
    if (character === '/' && next === '*') {
      blockComment = true
      index += 1
      continue
    }
    if (["'", '"', '`'].includes(character)) {
      quote = character
      continue
    }
    if (depth === 0 && source.startsWith(declaration, index)) return index
    if (character === '{') depth += 1
    if (character === '}') depth -= 1
  }
  return -1
}

const extractArrowBody = (source, declaration) => {
  const start = findExecutableDeclaration(source, declaration)
  assert.notEqual(start, -1, declaration)
  const arrow = source.indexOf('=>', start)
  const bodyStart = source.indexOf('{', arrow)
  assert.ok(arrow > start && bodyStart > arrow, declaration)

  let depth = 0
  let quote = ''
  let escaped = false
  let lineComment = false
  let blockComment = false
  for (let index = bodyStart; index < source.length; index += 1) {
    const character = source[index]
    const next = source[index + 1]
    if (lineComment) {
      if (character === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      if (character === '*' && next === '/') {
        blockComment = false
        index += 1
      }
      continue
    }
    if (quote) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === quote) quote = ''
      continue
    }
    if (character === '/' && next === '/') {
      lineComment = true
      index += 1
      continue
    }
    if (character === '/' && next === '*') {
      blockComment = true
      index += 1
      continue
    }
    if (["'", '"', '`'].includes(character)) {
      quote = character
      continue
    }
    if (character === '{') depth += 1
    if (character === '}' && --depth === 0) {
      return source.slice(bodyStart + 1, index)
    }
  }
  assert.fail(`${declaration}: unterminated body`)
}

const assertPlaywrightSelection = async (source, mode, suite, modeVariable) => {
  const body = extractArrowBody(source, 'const runPlaywright = async (')
  const invoke = runInNewContext(
    `(async (
      runCommand,
      browserMode,
      webOrigin,
      extraEnvironment,
      signal,
      playwrightArguments
    ) => {${body}})`,
    { process: { env: {} } }
  )
  const calls = []
  await invoke(
    (command, args, environment) => {
      calls.push(JSON.parse(JSON.stringify({ command, args, environment })))
    },
    mode,
    'http://browser.example.test',
    {},
    undefined,
    []
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'pnpm')
  assert.deepEqual(calls[0].args, [
    'exec',
    'playwright',
    'test',
    '--config',
    'playwright.config.ts',
    suite,
    ...(modeVariable === 'ACCESSIBILITY_BROWSER_MODE' && mode === 'mock'
      ? [
          '--grep',
          'guest routes pass KO/JA axe|learner routes pass KO/JA axe|color normalization regression'
        ]
      : [])
  ])
  assert.equal(calls[0].environment[modeVariable], mode)
}

test('accessibility mock starts only a local mock web server', async () => {
  const source = readFileSync(
    path.resolve(import.meta.dirname, '../runAccessibilityBrowser.ts'),
    'utf8'
  )
  const body = extractArrowBody(source, 'export const runMockBrowser = async (')
  const calls = []
  const run = runInNewContext(
    `(async (runCommand, reserveLoopbackPort, spawnOwned, waitForHttp, runPlaywright, signal) => {${body}})`,
    { process: { env: {} }, playwrightArguments: [] }
  )
  await run(
    async (command, args, environment) =>
      calls.push({ type: 'command', command, args, environment }),
    async () => 1234,
    (label, command, args, environment) => {
      calls.push({ type: 'server', label, command, args, environment })
      return {}
    },
    async (url) => calls.push({ type: 'ready', url }),
    async (mode, url) => calls.push({ type: 'playwright', mode, url }),
    new AbortController().signal
  )
  const normalized = JSON.parse(JSON.stringify(calls))
  assert.deepEqual(
    normalized
      .filter(({ type }) => type === 'server')
      .map(({ label }) => label),
    ['accessibility-mock-web']
  )
  assert.equal(
    normalized.find(({ type }) => type === 'server').environment
      .NIHONGO_API_PROXY_TARGET,
    'http://127.0.0.1:0'
  )
  assert.deepEqual(
    normalized
      .filter(({ type }) => type === 'playwright')
      .map(({ mode }) => mode),
    ['mock']
  )
  assert.equal(
    normalized.some(
      ({ command, args }) =>
        command === 'pnpm' && args?.some((arg) => /api|prisma|seed/iu.test(arg))
    ),
    false
  )
  const faultRun = normalized.find(
    ({ type, args }) =>
      type === 'command' && args?.includes('apps/web/e2e/journeys.spec.ts')
  )
  assert.ok(faultRun)
  assert.equal(faultRun.environment.JOURNEY_BROWSER_MODE, 'mock')
  assert.equal(faultRun.args.includes('--grep'), false)
  const dashboardRun = normalized.find(
    ({ type, args }) =>
      type === 'command' && args?.includes('apps/web/e2e/dashboard.spec.ts')
  )
  assert.ok(dashboardRun)
  assert.equal(dashboardRun.environment.DASHBOARD_BROWSER_MODE, 'mock')
  assert.equal(dashboardRun.args.includes('--grep'), false)
})

test('API integration uses shared job preparation and seed avoids regeneration', async () => {
  const root = path.resolve(import.meta.dirname, '../..')
  const api = readFileSync(
    path.join(root, 'apps/api/src/e2e/runAdminApiIntegration.ts'),
    'utf8'
  )
  const database = readFileSync(
    path.join(root, 'apps/api/src/e2e/runDatabaseIntegration.ts'),
    'utf8'
  )
  const invoke = runInNewContext(
    `(async (abortSignal, environment, prepared, run, prepareBrowserArtifacts) => {${extractArrowBody(api, 'export const prepareIntegrationArtifacts = async (')}})`,
    { repositoryRoot: root }
  )
  const calls = []
  await invoke(
    new AbortController().signal,
    {},
    false,
    () => calls.push('individual'),
    async (mode) => calls.push(mode)
  )
  assert.deepEqual(calls, ['real'])
  assert.match(database, /await prepareBrowserArtifacts\(/u)
  assert.match(
    database,
    /const seedCommand = \[[\s\S]*?'exec',[\s\S]*?'tsx',[\s\S]*?'prisma\/seed\.ts'/u
  )
})

const assertAdminPlaywrightSelection = async (source, mode) => {
  const selectSpecs = runInNewContext(
    `(browserMode, dashboardAcceptance) => {${extractArrowBody(
      source,
      'export const selectBrowserSpecs = ('
    )}}`
  )
  const invoke = runInNewContext(
    `(async (
      runCommand,
      selectBrowserSpecs,
      createBrowserPlaywrightEnvironment,
      browserMode,
      webOrigin,
      extraEnvironment,
      playwrightArguments,
      includeDashboard
    ) => {${extractArrowBody(source, 'const runPlaywright = async (')}})`,
    { process: { env: {} } }
  )
  const selectionCalls = []
  const commandCalls = []
  await invoke(
    (command, args, environment) => {
      commandCalls.push(
        JSON.parse(JSON.stringify({ command, args, environment }))
      )
    },
    (browserMode, dashboardAcceptance) => {
      selectionCalls.push([browserMode, dashboardAcceptance])
      return selectSpecs(browserMode, dashboardAcceptance)
    },
    (browserMode, webOrigin, extraEnvironment) => ({
      browserMode,
      extraEnvironment,
      webOrigin
    }),
    mode,
    'http://browser.example.test',
    { FIXTURE: 'present' },
    [],
    true
  )
  const suites =
    mode === 'real'
      ? ['apps/web/e2e/admin-cms.spec.ts', 'apps/web/e2e/dashboard.spec.ts']
      : ['apps/web/e2e/dashboard.spec.ts']
  assert.deepEqual(selectionCalls, [[mode, true]])
  assert.deepEqual(commandCalls, [
    {
      args: [
        'exec',
        'playwright',
        'test',
        '--config',
        'playwright.config.ts',
        ...suites
      ],
      command: 'pnpm',
      environment: {
        browserMode: mode,
        extraEnvironment: { FIXTURE: 'present' },
        webOrigin: 'http://browser.example.test'
      }
    }
  ])
}

const executableTokens = (source) => {
  const tokens = []
  let newlineBefore = false
  for (let index = 0; index < source.length;) {
    const character = source[index]
    const next = source[index + 1]
    if (/\s/u.test(character)) {
      if (character === '\n') newlineBefore = true
      index += 1
      continue
    }
    if (character === '/' && next === '/') {
      const end = source.indexOf('\n', index + 2)
      if (end === -1) break
      newlineBefore = true
      index = end + 1
      continue
    }
    if (character === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2)
      assert.notEqual(end, -1, 'unterminated block comment')
      if (source.slice(index, end + 2).includes('\n')) newlineBefore = true
      index = end + 2
      continue
    }

    const start = index
    if (["'", '"', '`'].includes(character)) {
      const quote = character
      index += 1
      let escaped = false
      while (index < source.length) {
        const value = source[index]
        if (escaped) escaped = false
        else if (value === '\\') escaped = true
        else if (value === quote) {
          index += 1
          break
        }
        index += 1
      }
      tokens.push({ newlineBefore, start, value: 'value' })
      newlineBefore = false
      continue
    }
    if (/[\p{L}_$]/u.test(character)) {
      index += 1
      while (/[\p{L}\p{N}_$]/u.test(source[index] ?? '')) index += 1
      tokens.push({
        newlineBefore,
        start,
        value: source.slice(start, index)
      })
      newlineBefore = false
      continue
    }
    if (/\d/u.test(character)) {
      index += 1
      while (/[\d._]/u.test(source[index] ?? '')) index += 1
      tokens.push({ newlineBefore, start, value: 'value' })
      newlineBefore = false
      continue
    }

    const operator = [
      '>>>=',
      '<<=',
      '>>=',
      '===',
      '!==',
      '>>>',
      '**=',
      '&&=',
      '||=',
      '??=',
      '...',
      '=>',
      '==',
      '!=',
      '<=',
      '>=',
      '&&',
      '||',
      '??',
      '?.',
      '++',
      '--',
      '**',
      '+=',
      '-=',
      '*=',
      '/=',
      '%=',
      '&=',
      '|=',
      '^=',
      '<<',
      '>>'
    ].find((candidate) => source.startsWith(candidate, index))
    const value = operator ?? character
    tokens.push({ newlineBefore, start, value })
    newlineBefore = false
    index += value.length
  }
  return tokens
}

const findDirectExecutableCall = (source, call) => {
  const cannotEndExpression = new Set([
    '=>',
    '(',
    '[',
    '{',
    ',',
    '...',
    '.',
    '?.',
    '?',
    ':',
    '=',
    '+=',
    '-=',
    '*=',
    '/=',
    '%=',
    '**=',
    '&=',
    '|=',
    '^=',
    '&&=',
    '||=',
    '??=',
    '<<=',
    '>>=',
    '>>>=',
    '+',
    '-',
    '*',
    '/',
    '%',
    '**',
    '&',
    '|',
    '^',
    '&&',
    '||',
    '??',
    '==',
    '!=',
    '===',
    '!==',
    '<',
    '>',
    '<=',
    '>=',
    '<<',
    '>>',
    '>>>',
    '!',
    '~',
    '++',
    '--',
    'await',
    'abstract',
    'as',
    'delete',
    'extends',
    'in',
    'infer',
    'instanceof',
    'keyof',
    'new',
    'readonly',
    'satisfies',
    'typeof',
    'unique',
    'void',
    'yield'
  ])
  const continuesExpression = new Set([
    '(',
    '[',
    ',',
    '.',
    '?.',
    '?',
    ':',
    '=',
    '+=',
    '-=',
    '*=',
    '/=',
    '%=',
    '**=',
    '&=',
    '|=',
    '^=',
    '&&=',
    '||=',
    '??=',
    '<<=',
    '>>=',
    '>>>=',
    '+',
    '-',
    '*',
    '/',
    '%',
    '**',
    '&',
    '|',
    '^',
    '&&',
    '||',
    '??',
    '==',
    '!=',
    '===',
    '!==',
    '<',
    '>',
    '<=',
    '>=',
    '<<',
    '>>',
    '>>>',
    '!',
    'as',
    'extends',
    'in',
    'instanceof',
    'satisfies'
  ])
  let braceDepth = 0
  let parenthesisDepth = 0
  let bracketDepth = 0
  let conciseArrow = false
  let parenthesisOwner = ''
  let terminated = false
  let beforePrevious = ''
  let previous = ''
  for (const token of executableTokens(source)) {
    const topLevel =
      braceDepth === 0 && parenthesisDepth === 0 && bracketDepth === 0
    if (
      topLevel &&
      conciseArrow &&
      token.newlineBefore &&
      !cannotEndExpression.has(previous) &&
      !continuesExpression.has(token.value)
    ) {
      conciseArrow = false
    }
    if (
      topLevel &&
      !conciseArrow &&
      !terminated &&
      source.startsWith(call, token.start)
    ) {
      return token.start
    }
    if (topLevel && token.value === '=>') conciseArrow = true
    const controlledExit =
      (previous === ')' &&
        ['for', 'if', 'while', 'with'].includes(parenthesisOwner)) ||
      (['do', 'else'].includes(previous) &&
        !['.', '?.'].includes(beforePrevious))
    if (
      topLevel &&
      !conciseArrow &&
      !controlledExit &&
      ['return', 'throw'].includes(token.value) &&
      !['.', '?.'].includes(previous)
    ) {
      terminated = true
    }
    if (topLevel && token.value === '(') {
      parenthesisOwner =
        ['for', 'if', 'while', 'with'].includes(previous) &&
        !['.', '?.'].includes(beforePrevious)
          ? previous
          : ''
    }
    if (token.value === '{') braceDepth += 1
    else if (token.value === '}') braceDepth -= 1
    else if (token.value === '(') parenthesisDepth += 1
    else if (token.value === ')') parenthesisDepth -= 1
    else if (token.value === '[') bracketDepth += 1
    else if (token.value === ']') bracketDepth -= 1
    else if (topLevel && token.value === ';') conciseArrow = false
    beforePrevious = previous
    previous = token.value
  }
  return -1
}

const assertExecutableCall = (source, declaration, call) => {
  assert.notEqual(
    findDirectExecutableCall(extractArrowBody(source, declaration), call),
    -1,
    `${declaration} -> ${call}`
  )
}

const assertBrowserRunnerCallGraph = ({ admin, accessibility, journey }) => {
  for (const [declaration, call] of [
    ['export const runMock = async (', "await runPlaywright('mock',"],
    ['export const runReal = async (', "await runPlaywright('real',"],
    ['const run = async (', 'await runMock()'],
    ['const run = async (', 'await runReal()']
  ]) {
    assertExecutableCall(admin, declaration, call)
  }
  assertExecutableCall(
    accessibility,
    'const runBrowser = async (',
    'await runPlaywright('
  )
  assertExecutableCall(
    accessibility,
    'const run = async (',
    'await runBrowser(mode)'
  )
  for (const [declaration, call] of [
    ['const runMock = async (', "await runPlaywright('mock',"],
    ['const runReal = async (', "await runPlaywright('real',"],
    ['const run = async (', 'await runMock()'],
    ['const run = async (', 'await runReal()']
  ]) {
    assertExecutableCall(journey, declaration, call)
  }
}

const assertLiveRunnerSelections = async (repositoryRoot, calls, mode) => {
  assert.deepEqual(calls, expectedBrowserCalls(mode))
  const runnerPaths = [
    path.join(repositoryRoot, 'apps/api/src/e2e/runAdminBrowser.ts'),
    path.join(repositoryRoot, 'scripts/runAccessibilityBrowser.ts'),
    path.join(repositoryRoot, 'scripts/runJourneyBrowser.ts')
  ]
  const common = readFileSync(
    path.join(repositoryRoot, 'scripts/runBrowser.ts'),
    'utf8'
  )
  const mappingMatch =
    /const realWorkerModules = (\{[\s\S]*?\}) as const/u.exec(common)
  assert.ok(mappingMatch, 'real worker mapping is missing')
  const mapping = JSON.parse(
    JSON.stringify(runInNewContext(`(${mappingMatch[1]})`))
  )
  assert.deepEqual(mapping, {
    admin: '../apps/api/src/e2e/runAdminBrowser.js',
    accessibility: './runAccessibilityBrowser.js',
    journey: './runJourneyBrowser.js'
  })
  assertExecutableCall(
    common,
    'const runWorker = async (',
    'await worker.execute()'
  )
  if (mode === 'real') {
    const { calls: runnerCalls, error } =
      runIsolatedBrowserScenario('suite-failure')
    assert.equal(error, 'fixture failure')
    assert.deepEqual(
      runnerCalls
        .filter(({ args }) => args[4] === '--suite')
        .map(({ args }) => args[5]),
      ['admin', 'accessibility']
    )
  }

  const sources = {
    admin: readFileSync(runnerPaths[0], 'utf8'),
    accessibility: readFileSync(runnerPaths[1], 'utf8'),
    journey: readFileSync(runnerPaths[2], 'utf8')
  }
  assertBrowserRunnerCallGraph(sources)
  await assertAdminPlaywrightSelection(sources.admin, mode)
  await assertPlaywrightSelection(
    sources.accessibility,
    mode,
    'apps/web/e2e/accessibility.spec.ts',
    'ACCESSIBILITY_BROWSER_MODE'
  )
  await assertPlaywrightSelection(
    sources.journey,
    mode,
    'apps/web/e2e/journeys.spec.ts',
    'JOURNEY_BROWSER_MODE'
  )
}

const withoutOnce = (source, fragment) => {
  const start = source.indexOf(fragment)
  assert.notEqual(start, -1, fragment)
  assert.equal(source.indexOf(fragment, start + fragment.length), -1, fragment)
  return source.slice(0, start) + source.slice(start + fragment.length)
}

const replaceOnce = (source, fragment, replacement) => {
  const start = source.indexOf(fragment)
  assert.notEqual(start, -1, fragment)
  assert.equal(source.indexOf(fragment, start + fragment.length), -1, fragment)
  return (
    source.slice(0, start) + replacement + source.slice(start + fragment.length)
  )
}

test('protected browser aliases execute every retained acceptance suite', async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const workflow = readFileSync(
    path.join(repositoryRoot, '.github/workflows/ci.yml'),
    'utf8'
  )
  const scripts = JSON.parse(
    readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')
  ).scripts
  assertWorkflowBrowserAliases(workflow)

  for (const mode of ['real', 'mock']) {
    const calls = assertBrowserScript(scripts[`test:browser:${mode}`], mode)
    await assertLiveRunnerSelections(repositoryRoot, calls, mode)
  }

  const failure = runBrowserScript(
    scripts['test:browser:real'],
    'runBrowser.ts'
  )
  assert.equal(failure.status, 17)
  assert.deepEqual(failure.calls, expectedBrowserCalls('real'))
})

test('browser reachability rejects quoted, commented and dead edges', async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const workflow = readFileSync(
    path.join(repositoryRoot, '.github/workflows/ci.yml'),
    'utf8'
  )
  const scripts = JSON.parse(
    readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')
  ).scripts
  assert.throws(() =>
    assertWorkflowBrowserAliases(
      workflow.replace(
        'run: pnpm run test:browser:real',
        '# run: pnpm run test:browser:real'
      )
    )
  )
  assert.throws(() =>
    assertWorkflowBrowserAliases(
      workflow.replace(
        'run: pnpm run test:browser:real',
        'run: pnpm run test:browser:real\n      - name: Unexpected mock\n        run: pnpm run test:browser:mock'
      )
    )
  )
  assert.throws(() =>
    assertWorkflowBrowserAliases(
      workflow.replace(
        'run: pnpm run test:browser:mock',
        '# run: pnpm run test:browser:mock'
      )
    )
  )

  const real = scripts['test:browser:real']
  const call =
    'pnpm --filter @nihongo/api exec tsx ../../scripts/runBrowser.ts real'
  assert.throws(() =>
    assertBrowserScript(`printf "%s" "${call}" >/dev/null`, 'real')
  )
  assert.throws(() => assertBrowserScript(`# ${call}\ntrue`, 'real'))
  assert.throws(() =>
    assertBrowserScript(real.replace('runBrowser.ts', 'deadBrowser.ts'), 'real')
  )

  const accessibilitySource = readFileSync(
    path.join(repositoryRoot, 'scripts/runAccessibilityBrowser.ts'),
    'utf8'
  )
  await assert.rejects(() =>
    assertPlaywrightSelection(
      accessibilitySource.replace(
        "'apps/web/e2e/accessibility.spec.ts'",
        "'apps/web/e2e/dead.spec.ts' /* apps/web/e2e/accessibility.spec.ts */"
      ),
      'real',
      'apps/web/e2e/accessibility.spec.ts',
      'ACCESSIBILITY_BROWSER_MODE'
    )
  )
})

test('browser reachability rejects deleted or unreachable live calls', async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const sources = {
    admin: readFileSync(
      path.join(repositoryRoot, 'apps/api/src/e2e/runAdminBrowser.ts'),
      'utf8'
    ),
    accessibility: readFileSync(
      path.join(repositoryRoot, 'scripts/runAccessibilityBrowser.ts'),
      'utf8'
    ),
    journey: readFileSync(
      path.join(repositoryRoot, 'scripts/runJourneyBrowser.ts'),
      'utf8'
    )
  }

  await assert.rejects(() =>
    assertAdminPlaywrightSelection(
      withoutOnce(
        sources.admin,
        '  const browserSpecs = selectBrowserSpecs(browserMode, includeDashboard)\n'
      ),
      'real'
    )
  )

  for (const [sourceName, fragment] of [
    ['admin', "  await runPlaywright('mock', webOrigin)\n"],
    [
      'admin',
      `  await runPlaywright('real', publicOrigin, {
    ADMIN_BROWSER_CONTROL_SECRET: controlSecret,
    ADMIN_BROWSER_CONTROL_URL: controlOrigin,
    ADMIN_BROWSER_FIXTURE: JSON.stringify(created.fixture),
    DASHBOARD_BROWSER_FIXTURE: JSON.stringify(created.fixture)
  })
`
    ],
    [
      'accessibility',
      `  await runPlaywright(
    browserMode,
    webOrigin,
    { ACCESSIBILITY_BROWSER_FIXTURE: JSON.stringify(created.fixture) },
    adminSignal
  )
`
    ],
    ['journey', "  await runPlaywright('mock', webOrigin)\n"],
    ['journey', "  await runPlaywright('real', webOrigin)\n"]
  ]) {
    assert.throws(
      () =>
        assertBrowserRunnerCallGraph({
          ...sources,
          [sourceName]: withoutOnce(sources[sourceName], fragment)
        }),
      `${sourceName}: ${fragment}`
    )
  }

  for (const [sourceName, fragment] of [
    ['admin', 'await runMock()'],
    ['admin', 'await runReal()'],
    ['accessibility', 'await runBrowser(mode)'],
    ['journey', 'await runMock()'],
    ['journey', 'await runReal()']
  ]) {
    assert.throws(
      () =>
        assertBrowserRunnerCallGraph({
          ...sources,
          [sourceName]: withoutOnce(sources[sourceName], fragment)
        }),
      `${sourceName}: ${fragment}`
    )
  }

  const dispatcher = `  if (mode === 'mock') await runMock()
  else await runReal()
`
  for (const [sourceName, fragment, replacement] of [
    [
      'journey',
      "  await runPlaywright('mock', webOrigin)\n",
      "  return\n  await runPlaywright('mock', webOrigin)\n"
    ],
    [
      'accessibility',
      '  await runPlaywright(\n',
      "  throw new Error('unreachable')\n  await runPlaywright(\n"
    ],
    [
      'journey',
      "  await runPlaywright('real', webOrigin)\n",
      "  object.if()\n  return\n  await runPlaywright('real', webOrigin)\n"
    ],
    [
      'admin',
      "  await runPlaywright('mock', webOrigin)\n",
      "  object.else\n  throw new Error('unreachable')\n  await runPlaywright('mock', webOrigin)\n"
    ],
    [
      'admin',
      dispatcher,
      `  return
${dispatcher}`
    ],
    [
      'accessibility',
      '  await runBrowser(mode)\n',
      "  throw new Error('unreachable')\n  await runBrowser(mode)\n"
    ]
  ]) {
    assert.throws(
      () =>
        assertBrowserRunnerCallGraph({
          ...sources,
          [sourceName]: replaceOnce(sources[sourceName], fragment, replacement)
        }),
      `${sourceName}: ${fragment}`
    )
  }
})

test('browser reachability rejects expression-bodied dead runner closures', () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const sources = {
    admin: readFileSync(
      path.join(repositoryRoot, 'apps/api/src/e2e/runAdminBrowser.ts'),
      'utf8'
    ),
    accessibility: readFileSync(
      path.join(repositoryRoot, 'scripts/runAccessibilityBrowser.ts'),
      'utf8'
    ),
    journey: readFileSync(
      path.join(repositoryRoot, 'scripts/runJourneyBrowser.ts'),
      'utf8'
    )
  }

  for (const [sourceName, fragment, replacement] of [
    [
      'admin',
      "  await runPlaywright('mock', webOrigin)\n",
      `  let target: unknown
  const dead = async () =>
    target
    = await runPlaywright('mock', webOrigin)
`
    ],
    [
      'admin',
      `  await runPlaywright('real', publicOrigin, {
    ADMIN_BROWSER_CONTROL_SECRET: controlSecret,
    ADMIN_BROWSER_CONTROL_URL: controlOrigin,
    ADMIN_BROWSER_FIXTURE: JSON.stringify(created.fixture),
    DASHBOARD_BROWSER_FIXTURE: JSON.stringify(created.fixture)
  })
`,
      `  let target: unknown
  const dead = async () =>
    target as
    keyof
    typeof globalThis &&
    await runPlaywright('real', publicOrigin, {
      ADMIN_BROWSER_CONTROL_SECRET: controlSecret,
      ADMIN_BROWSER_CONTROL_URL: controlOrigin,
      ADMIN_BROWSER_FIXTURE: JSON.stringify(created.fixture),
      DASHBOARD_BROWSER_FIXTURE: JSON.stringify(created.fixture)
    })
`
    ],
    [
      'accessibility',
      `  await runPlaywright(
    browserMode,
    webOrigin,
    { ACCESSIBILITY_BROWSER_FIXTURE: JSON.stringify(created.fixture) },
    adminSignal
  )
`,
      `  const dead = async () =>
    await runPlaywright(
      browserMode,
      webOrigin,
      { ACCESSIBILITY_BROWSER_FIXTURE: JSON.stringify(created.fixture) },
      adminSignal
    )
`
    ],
    [
      'journey',
      "  await runPlaywright('mock', webOrigin)\n",
      `  const dead = async () =>
    true &&
    await runPlaywright('mock', webOrigin)
`
    ],
    [
      'journey',
      "  await runPlaywright('real', webOrigin)\n",
      `  const dead = async () =>
    !
    await runPlaywright('real', webOrigin)
`
    ]
  ]) {
    assert.throws(
      () =>
        assertBrowserRunnerCallGraph({
          ...sources,
          [sourceName]: replaceOnce(sources[sourceName], fragment, replacement)
        }),
      `${sourceName}: ${fragment}`
    )
  }

  const conditional = `  if (mode === 'mock') await runMock()
  else await runReal()
`
  for (const sourceName of ['admin', 'journey']) {
    for (const replacement of [
      `  const deadMock = async () => await runMock()
  if (mode === 'mock') await Promise.resolve()
  else await runReal()
`,
      `  const deadReal = async () => await runReal()
  if (mode === 'mock') await runMock()
  else await Promise.resolve()
`
    ]) {
      assert.throws(() =>
        assertBrowserRunnerCallGraph({
          ...sources,
          [sourceName]: replaceOnce(
            sources[sourceName],
            conditional,
            replacement
          )
        })
      )
    }
  }

  assert.throws(() =>
    assertBrowserRunnerCallGraph({
      ...sources,
      accessibility: replaceOnce(
        sources.accessibility,
        '  await runBrowser(mode)\n',
        `  const dead = async () =>
    true
      ? await runBrowser(mode)
      : undefined
`
      )
    })
  )
})

const createDriver = ({ fail, cleanupFail } = {}) => {
  const calls = []
  const driver = {
    prepare: async (mode) => calls.push(`prepare:${mode}`),
    openSuite: async (suite) => {
      calls.push(`open:${suite}`)
      return {
        run: async () => {
          calls.push(`run:${suite}`)
          if (suite === fail) throw new Error('suite failed')
        },
        cleanup: async () => {
          calls.push(`cleanup:${suite}`)
          if (suite === cleanupFail) throw new Error('cleanup failed')
        }
      }
    }
  }
  return { calls, driver }
}

test('real prepares once and cleans each isolated suite before opening the next', async () => {
  const { calls, driver } = createDriver()
  await runBrowserSuites('real', driver, new AbortController().signal)
  assert.deepEqual(calls, [
    'prepare:real',
    'open:admin',
    'run:admin',
    'cleanup:admin',
    'open:accessibility',
    'run:accessibility',
    'cleanup:accessibility',
    'open:journey',
    'run:journey',
    'cleanup:journey'
  ])
})

test('mock runs only the mock states suite', async () => {
  const { calls, driver } = createDriver()
  await runBrowserSuites('mock', driver, new AbortController().signal)
  assert.deepEqual(calls, [
    'prepare:mock',
    'open:mock-states',
    'run:mock-states',
    'cleanup:mock-states'
  ])
})

test('intermediate failure cleans its resources and prevents later suites', async () => {
  const { calls, driver } = createDriver({ fail: 'accessibility' })
  await assert.rejects(
    runBrowserSuites('real', driver, new AbortController().signal),
    /suite failed/u
  )
  assert.equal(calls.at(-1), 'cleanup:accessibility')
  assert.equal(calls.includes('open:journey'), false)
})

test('retains both the suite and cleanup failures', async () => {
  const { driver } = createDriver({ fail: 'admin', cleanupFail: 'admin' })
  await assert.rejects(
    runBrowserSuites('real', driver, new AbortController().signal),
    (error) => error instanceof AggregateError && error.errors.length === 2
  )
})

test('cancellation after suite start cleans resources and stops the chain', async () => {
  const controller = new AbortController()
  const { calls, driver } = createDriver()
  const open = driver.openSuite
  driver.openSuite = async (suite) => {
    const resources = await open(suite)
    return { ...resources, run: async () => controller.abort() }
  }
  await assert.rejects(runBrowserSuites('real', driver, controller.signal))
  assert.equal(calls.at(-1), 'cleanup:admin')
  assert.equal(calls.includes('open:accessibility'), false)
})

test('rejects an invalid mode before preparation', async () => {
  const { calls, driver } = createDriver()
  await assert.rejects(
    runBrowserSuites('invalid', driver, new AbortController().signal),
    /accepts real or mock/u
  )
  assert.deepEqual(calls, [])
})

test('propagates even an undefined thrown value after cleanup', async () => {
  const { calls, driver } = createDriver()
  const open = driver.openSuite
  driver.openSuite = async (suite) => ({
    ...(await open(suite)),
    run: async () => {
      throw undefined
    }
  })
  let rejected = false
  try {
    await runBrowserSuites('real', driver, new AbortController().signal)
  } catch {
    rejected = true
  }
  assert.equal(rejected, true)
  assert.equal(calls.at(-1), 'cleanup:admin')
  assert.equal(calls.includes('open:accessibility'), false)
})

test('a preparation failure never opens a fixture', async () => {
  const { calls, driver } = createDriver()
  driver.prepare = async () => {
    calls.push('prepare-failed')
    throw new Error('prepare failed')
  }
  await assert.rejects(
    runBrowserSuites('real', driver, new AbortController().signal),
    /prepare failed/u
  )
  assert.deepEqual(calls, ['prepare-failed'])
})

const runIsolatedBrowserScenario = (scenario) => {
  const root = mkdtempSync(path.join(tmpdir(), 'nihongo-browser-job-'))
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const put = (name, content) => {
    const target = path.join(root, name)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  const inputs = [
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.npmrc',
    'package.json',
    'packages/contracts/package.json',
    'packages/contracts/tsconfig.json',
    'packages/contracts/tsconfig.build.json',
    'packages/contracts/src/index.ts',
    'packages/domain/package.json',
    'packages/domain/tsconfig.json',
    'packages/domain/tsconfig.build.json',
    'packages/domain/src/index.ts',
    'apps/api/package.json',
    'apps/api/prisma.config.ts',
    'apps/api/prisma/schema.prisma'
  ]
  for (const input of inputs) {
    put(
      input,
      input === 'apps/api/package.json'
        ? '{"type":"module"}'
        : input.endsWith('package.json')
          ? '{"private":true}'
          : input
    )
  }
  for (const file of [
    'scripts/runBrowser.ts',
    'apps/api/src/e2e/browserArtifactPreparation.ts'
  ]) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    copyFileSync(path.join(repositoryRoot, file), target)
  }
  put(
    'scenario.mjs',
    `
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { runBrowserMode } from './scripts/runBrowser.ts'
import { prepareBrowserArtifacts } from './apps/api/src/e2e/browserArtifactPreparation.ts'
const root = process.cwd()
const calls = []
const runCommand = async (command, args, env) => {
  calls.push({ command, args, prepared: env.JLP541_BROWSER_ARTIFACTS_PREPARED ?? null })
  if (process.argv[2] === 'failure') throw new Error('build failed')
  if (process.argv[2] === 'suite-failure' && args[4] === '--suite' && args[5] === 'accessibility') throw new Error('fixture failure')
  const output = args[1] === '@nihongo/contracts' ? 'packages/contracts/dist/index.js'
    : args[1] === '@nihongo/domain' ? 'packages/domain/dist/index.js'
    : args[1] === '@nihongo/api' ? 'apps/api/src/generated/prisma/client.js' : undefined
  if (output) {
    mkdirSync(path.dirname(path.join(root, output)), { recursive: true })
    writeFileSync(path.join(root, output), output)
  }
}
const adapter = { runCommand, runMockBrowser: async () => { throw Error('unexpected mock') }, cleanup: async () => {} }
delete process.env.JLP541_BROWSER_ARTIFACTS_PREPARED
let preparation = []
if (process.argv[2] === 'preprepared') {
  await prepareBrowserArtifacts('real', new AbortController().signal, runCommand, root, process.env)
  preparation = calls.splice(0)
}
let error = null
try {
  await runBrowserMode('real', new AbortController().signal, [], {
    loadBrowserAdapter: async () => adapter, resolveTsx: () => 'test-loader'
  })
} catch (caught) {
  error = caught instanceof Error ? caught.message : 'unknown failure'
}
process.stdout.write(JSON.stringify({ preparation, calls, error }))
`
  )
  try {
    const result = spawnSync(process.execPath, ['scenario.mjs', scenario], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        CI: 'true',
        GITHUB_RUN_ID: '309',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_JOB: 'quality',
        GITHUB_SHA: 'a'.repeat(40),
        RUNNER_TEMP: root
      }
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
}

const assertThreeWorkers = (calls) => {
  assert.deepEqual(
    calls.map(({ args }) => args[5]),
    ['admin', 'accessibility', 'journey']
  )
  assert.equal(
    calls.every(
      ({ command, args }) =>
        command === process.execPath && args[4] === '--suite'
    ),
    true
  )
  assert.equal(
    calls.every(({ prepared }) => prepared === '1'),
    true
  )
}

test('standalone real prepares artifacts once and starts three separate workers', () => {
  const { preparation, calls, error } = runIsolatedBrowserScenario('standalone')
  assert.equal(error, null)
  assert.deepEqual(preparation, [])
  assert.equal(calls.length, 6)
  assert.deepEqual(
    calls.slice(0, 3).map(({ args }) => args.at(-1)),
    ['build', 'build', 'db:generate']
  )
  assert.equal(
    calls.slice(0, 3).every(({ prepared }) => prepared === null),
    true
  )
  assertThreeWorkers(calls.slice(3))
})

test('pre-prepared real job reuses manifest and starts three separate workers', () => {
  const { preparation, calls, error } =
    runIsolatedBrowserScenario('preprepared')
  assert.equal(error, null)
  assert.deepEqual(
    preparation.map(({ args }) => args.at(-1)),
    ['build', 'build', 'db:generate']
  )
  assert.equal(calls.length, 3)
  assertThreeWorkers(calls)
})

test('a failed artifact build cannot start a fixture', () => {
  const { preparation, calls, error } = runIsolatedBrowserScenario('failure')
  assert.deepEqual(preparation, [])
  assert.equal(error, 'build failed')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, [
    '--filter',
    '@nihongo/contracts',
    'run',
    'build'
  ])
})

test('a cancelled mock build stops its owned child and returns SIGTERM status', async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, '../..')
  const temp = mkdtempSync(path.join(tmpdir(), 'nihongo-browser-cancel-'))
  const ready = path.join(temp, 'ready')
  const stopped = path.join(temp, 'stopped')
  const fakePnpm = path.join(temp, 'pnpm')
  writeFileSync(
    fakePnpm,
    `#!/usr/bin/env node
const fs = require('node:fs')
process.once('SIGTERM', () => { fs.writeFileSync(process.env.MOCK_STOPPED_FILE, 'stopped'); process.exit(0) })
fs.writeFileSync(process.env.MOCK_READY_FILE, 'ready')
setInterval(() => {}, 1000)
`
  )
  chmodSync(fakePnpm, 0o755)
  const loader = createRequire(
    path.join(repositoryRoot, 'apps/api/package.json')
  ).resolve('tsx')
  const child = spawn(
    process.execPath,
    [
      '--import',
      loader,
      path.join(repositoryRoot, 'scripts/runBrowser.ts'),
      'mock'
    ],
    {
      cwd: repositoryRoot,
      env: {
        ...process.env,
        MOCK_READY_FILE: ready,
        MOCK_STOPPED_FILE: stopped,
        RUNNER_TEMP: temp,
        PATH: `${temp}${path.delimiter}${process.env.PATH ?? ''}`
      },
      stdio: ['ignore', 'ignore', 'pipe']
    }
  )
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString()
  })
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => resolve({ code, signal }))
  })
  try {
    const deadline = Date.now() + 10_000
    while (
      !existsSync(ready) &&
      child.exitCode === null &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.equal(existsSync(ready), true, stderr)
    child.kill('SIGTERM')
    assert.deepEqual(await closed, { code: 143, signal: null })
    assert.equal(existsSync(stopped), true, stderr)
    assert.doesNotMatch(stderr, /did not stop|cleanup failed/iu)
  } finally {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGTERM')
    rmSync(temp, { recursive: true, force: true })
  }
})
