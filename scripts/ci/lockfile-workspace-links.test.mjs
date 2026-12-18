import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { findWorkspaceCopies } from './lockfile-workspace-links.mjs'

test('finds workspace packages copied with file: in the snapshots', () => {
  const lockfile = [
    'snapshots:',
    '',
    "  '@nihongo/browser@file:packages/browser(@types/react@19.3.3)':",
    '    dependencies:',
    "      '@nihongo/contracts': file:packages/contracts",
    "  '@nihongo/browser@file:packages/browser(typescript@5.9.3)':",
    '  @nihongo/contracts@file:packages/contracts:',
    '  axios@1.21.1:'
  ].join('\n')
  assert.deepEqual(findWorkspaceCopies(lockfile), [
    '@nihongo/browser',
    '@nihongo/contracts'
  ])
})

test('workspace links and dependency lines are not copies', () => {
  const lockfile = [
    'importers:',
    '  apps/admin:',
    '    dependencies:',
    "      '@nihongo/browser':",
    '        specifier: workspace:*',
    '        version: link:../../packages/browser',
    "      '@nihongo/contracts': file:packages/contracts"
  ].join('\n')
  assert.deepEqual(findWorkspaceCopies(lockfile), [])
})

test('the committed lockfile keeps every workspace package linked', () => {
  assert.deepEqual(
    findWorkspaceCopies(readFileSync('pnpm-lock.yaml', 'utf8')),
    []
  )
})
