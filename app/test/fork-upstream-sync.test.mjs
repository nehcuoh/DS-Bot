import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = new URL('../../scripts/fork-upstream-sync.sh', import.meta.url).pathname
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fork-sync-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  const origin = join(root, 'fork.git'), upstream = join(root, 'upstream'), work = join(root, 'work')
  mkdirSync(upstream)
  git(upstream, 'init', '-b', 'main')
  git(upstream, 'config', 'user.name', 'Test')
  git(upstream, 'config', 'user.email', 'test@example.invalid')
  writeFileSync(join(upstream, 'shared.txt'), 'base\n')
  for (const dir of ['ds-bot/src/shared', 'link']) mkdirSync(join(upstream, dir), { recursive: true })
  for (const file of ['ds-bot/client.js', 'ds-bot/link.js', 'ds-bot/src/shared/release-notes-generated.js']) writeFileSync(join(upstream, file), '// generated\n')
  git(upstream, 'add', '.')
  git(upstream, 'commit', '-m', 'base')
  git(upstream, 'branch', 'dev')
  git(root, 'clone', '--bare', upstream, origin)
  git(root, 'clone', origin, work)
  git(work, 'remote', 'add', 'upstream', upstream)
  git(work, 'config', 'user.name', 'Test')
  git(work, 'config', 'user.email', 'test@example.invalid')
  const bin = join(root, 'bin')
  mkdirSync(bin)
  for (const name of ['npm', 'node']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const summary = join(root, 'summary')
  const run = () => spawnSync('bash', [script], { cwd: work, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, GITHUB_STEP_SUMMARY: summary } })
  return { root, origin, upstream, work, git, run, summary }
}

test('upstream sync skips both already-contained branches', t => {
  const f = fixture(t)
  assert.equal(f.run().status, 0)
  assert.equal((readFileSync(f.summary, 'utf8').match(/Already synchronized/g) ?? []).length, 2)
})
test('upstream sync aborts a conflicting branch and still normally pushes independent line', t => {
  const f = fixture(t)
  f.git(f.work, 'checkout', 'dev')
  writeFileSync(join(f.work, 'shared.txt'), 'personal dev\n')
  f.git(f.work, 'commit', '-am', 'personal')
  f.git(f.work, 'push', 'origin', 'dev')
  const beforeDev = f.git(f.work, 'rev-parse', 'dev')
  f.git(f.upstream, 'checkout', 'dev')
  writeFileSync(join(f.upstream, 'shared.txt'), 'upstream dev\n')
  f.git(f.upstream, 'commit', '-am', 'upstream conflict')
  f.git(f.upstream, 'checkout', 'main')
  writeFileSync(join(f.upstream, 'main-only.txt'), 'new main\n')
  f.git(f.upstream, 'add', '.')
  f.git(f.upstream, 'commit', '-m', 'upstream main')
  const result = f.run()
  assert.equal(result.status, 1, result.stderr)
  assert.match(readFileSync(f.summary, 'utf8'), /dev — merge failed[\s\S]*shared.txt/)
  assert.equal(f.git(f.origin, 'rev-parse', 'dev'), beforeDev)
  assert.equal(f.git(f.origin, 'rev-parse', 'main'), f.git(f.upstream, 'rev-parse', 'main'))
  assert.equal(spawnSync('git', ['rev-parse', '--verify', 'MERGE_HEAD'], { cwd: f.work }).status, 128)
})
