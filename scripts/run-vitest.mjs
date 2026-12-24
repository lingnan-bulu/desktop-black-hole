// Runs Vitest inside Electron's bundled Node so better-sqlite3 (built for the Electron ABI)
// works without rebuilding between unit tests and E2E.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const vitestBin = path.join(root, 'node_modules', 'vitest', 'vitest.mjs')
const args = process.argv.slice(2)
if (!args.includes('--watch')) args.unshift('run')
const result = spawnSync(electron, [vitestBin, ...args], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
if (result.error) {
  console.error(result.error)
  process.exit(1)
}
process.exit(result.status ?? 1)
