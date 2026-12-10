import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = new URL('../scripts/fork-release.mjs', import.meta.url)
function plan(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fork-release-plan-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cli = `#!${process.execPath}\nconst args=process.argv.slice(2), fs=require('fs');fs.appendFileSync(process.env.CALLS,JSON.stringify([require('path').basename(process.argv[1]),args])+'\\n');\n`
  writeFileSync(join(dir, 'gh'), cli + `if(args[1].endsWith('/latest'))console.log(JSON.stringify({tag_name:process.env.TAG,draft:false,prerelease:false}));else if(process.env.EXISTING==='true')console.log(JSON.stringify({id:1,draft:process.env.DRAFT==='true'}));else{console.error('HTTP 404');process.exit(1)}\n`, { mode: 0o755 })
  writeFileSync(join(dir, 'git'), cli + `if(args[0]==='merge-base'&&process.env.STALE==='true')process.exit(1);if(args[0]==='rev-parse')console.log('a'.repeat(40));if(args[0]==='ls-remote'&&process.env.OLD_TAG==='true')console.log('b'.repeat(40)+'\\trefs/tags/v0.4.9');if(args[0]==='show')console.log(process.env.CUSTOM==='true'?'repos/nehcuoh/DS-Bot/releases/latest':'repos/Fei-Craft/DS-Bot/releases/latest');\n`, { mode: 0o755 })
  const out = join(dir, 'output'), calls = join(dir, 'calls')
  writeFileSync(out, '')
  let error
  try { execFileSync(process.execPath, [script.pathname, 'plan'], { env: { ...process.env, PATH: `${dir}:/usr/bin:/bin`, GITHUB_REPOSITORY: 'nehcuoh/DS-Bot', GITHUB_OUTPUT: out, CALLS: calls, TAG: 'v0.4.9', ...options }, stdio: 'pipe' }) } catch (err) { error = String(err.stderr) }
  return { output: readFileSync(out, 'utf8'), calls: readFileSync(calls, 'utf8'), error }
}

test('release plan chooses main SHA without any publishing operation', t => {
  const result = plan(t)
  assert.equal(result.error, undefined)
  assert.match(result.output, /skip=false\nversion=0.4.9\nsha=a{40}/)
  assert.doesNotMatch(result.calls, /"push"|"create"|"upload"/)
})
test('existing release is idempotently skipped', t => {
  assert.match(plan(t, { EXISTING: 'true' }).output, /skip=true/)
})
test('unsynchronized fork fails before choosing a version', t => {
  const result = plan(t, { STALE: 'true' })
  assert.match(result.error, /has not merged latest upstream/)
  assert.equal(result.output, '')
})
test('official-origin tag cannot be force-published or moved', t => {
  const result = plan(t, { OLD_TAG: 'true', INPUT_FORCE: 'true' })
  assert.match(result.error, /not a fork-customized commit/)
  assert.doesNotMatch(result.calls, /"push"/)
})
test('force rebuild preserves customized immutable tag SHA', t => {
  const result = plan(t, { OLD_TAG: 'true', EXISTING: 'true', INPUT_FORCE: 'true', CUSTOM: 'true' })
  assert.equal(result.error, undefined)
  assert.match(result.output, /sha=b{40}/)
})
