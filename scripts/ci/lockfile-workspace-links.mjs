import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// #1506/#1507: Dependabot runs `pnpm update` without honouring
// `dedupe-injected-deps=true` in .npmrc, so its lockfile turns our own
// workspace packages into `@nihongo/<name>@file:` copies. Admin then reads
// @nihongo/browser from that copy and the architecture check fails with
// dozens of ARCH005 errors far from the cause. Fail first, with the cause.
const COPY = /^ {2}'?(@nihongo\/[a-z0-9-]+)@file:/u

/** Returns the workspace packages the lockfile holds as file: copies. */
export const findWorkspaceCopies = (lockfile) => [
  ...new Set(
    lockfile
      .split('\n')
      .map((line) => COPY.exec(line)?.[1])
      .filter(Boolean)
  )
]

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.argv[2] ?? 'pnpm-lock.yaml'
  const copies = findWorkspaceCopies(readFileSync(path, 'utf8'))
  if (copies.length > 0) {
    console.error(
      `::error file=${path}::${path} holds file: copies of ${copies.join(', ')}. ` +
        'Regenerate the lockfile locally with `pnpm install` (dedupe-injected-deps) ' +
        'instead of merging a Dependabot lockfile as is.'
    )
    process.exit(1)
  }
  console.log(
    `Lockfile workspace links: ${path} keeps every @nihongo package linked.`
  )
}
