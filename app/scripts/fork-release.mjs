import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checksums, withDownloads } from './release-notes.mjs'

export const FORK = 'nehcuoh/DS-Bot'
export const UPSTREAM = 'Fei-Craft/DS-Bot'
export function stableVersion(raw) {
  const version = String(raw ?? '').replace(/^v/u, '')
  if (version !== version.trim() || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(version)) throw new Error('Expected a stable version such as 0.4.9')
  return version
}

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const git = (...args) => run('git', args)
function api(path, optional = false) {
  try { return JSON.parse(run('gh', ['api', path])) } catch (error) {
    if (optional && String(error.stderr).includes('HTTP 404')) return null
    throw error
  }
}
function output(values) {
  const text = Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n'
  if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required')
  writeFileSync(process.env.GITHUB_OUTPUT, text, { flag: 'a' })
}
function assertSynced() {
  git('fetch', '--no-tags', 'https://github.com/Fei-Craft/DS-Bot.git', '+refs/heads/main:refs/remotes/upstream/main', '+refs/heads/dev:refs/remotes/upstream/dev')
  git('fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main', '+refs/heads/dev:refs/remotes/origin/dev')
  for (const branch of ['main', 'dev']) {
    try { git('merge-base', '--is-ancestor', `upstream/${branch}`, `origin/${branch}`) } catch {
      throw new Error(`Fork ${branch} has not merged latest upstream ${branch}. Run upstream-sync and resolve any conflicts before releasing.`)
    }
  }
}
export function macChecksums(version, digest) {
  const name = `DS-Bot-${stableVersion(version)}-mac-arm64.zip`
  if (!/^[0-9a-f]{64}$/u.test(digest)) throw new Error('Invalid SHA-256 digest')
  // Reuse upstream checksum formatting, but omit the unuploaded unversioned alias.
  return checksums(version, { [name]: digest }).split('\n').filter(line => line.endsWith(`  ${name}`)).join('\n') + '\n'
}
function plan() {
  if (process.env.GITHUB_REPOSITORY !== FORK) throw new Error('This workflow only publishes the personal fork')
  assertSynced()
  const upstream = api(`repos/${UPSTREAM}/releases/latest`)
  if (upstream.draft || upstream.prerelease) throw new Error('Upstream latest release is not stable')
  const version = stableVersion(process.env.INPUT_VERSION || upstream.tag_name)
  const tag = `v${version}`
  const release = api(`repos/${FORK}/releases/tags/${tag}`, true)
  if (release && !release.draft && process.env.INPUT_FORCE !== 'true') {
    output({ skip: 'true', version })
    console.log(`${tag} already has a release; nothing to publish.`)
    return
  }
  const ref = git('ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`)
  let sha = git('rev-parse', 'origin/main')
  if (ref) {
    // Existing tags are immutable, including force rebuilds.
    const lines = ref.split('\n')
    sha = (lines.find(line => line.endsWith('^{}')) ?? lines[0]).split(/\s+/u)[0]
    git('fetch', '--no-tags', 'origin', sha)
    git('merge-base', '--is-ancestor', sha, 'origin/main')
    const source = git('show', `${sha}:app/src/updates.mjs`)
    if (!source.includes(`repos/${FORK}/releases/latest`)) throw new Error(`Existing ${tag} is not a fork-customized commit; refusing to move the tag or publish official-source binaries`)
  }
  output({ skip: 'false', version, sha })
}
function setVersion() {
  const version = stableVersion(process.env.BUILD_VERSION)
  for (const file of ['app/package.json', 'ds-bot/package.json']) {
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    pkg.version = version
    writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
  }
}
async function publish() {
  const version = stableVersion(process.env.BUILD_VERSION)
  const sha = process.env.BUILD_SHA
  if (!/^[0-9a-f]{40}$/u.test(sha ?? '') || git('rev-parse', 'HEAD') !== sha) throw new Error('Build commit does not match planned main commit')
  const name = `DS-Bot-${version}-mac-arm64.zip`
  const zip = join('app', 'dist-pack', name)
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(zip)) digest.update(chunk)
  const folder = 'app/fork-release'
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SHA256SUMS.txt'), macChecksums(version, digest.digest('hex')))
  const upstream = api(`repos/${UPSTREAM}/releases/tags/v${version}`, true)
  const block = `<!-- downloads -->\n## macOS arm64\n\n[${name}](https://github.com/${FORK}/releases/download/v${version}/${name}) · [SHA256SUMS.txt](https://github.com/${FORK}/releases/download/v${version}/SHA256SUMS.txt)\n<!-- /downloads -->`
  writeFileSync(join(folder, 'notes.md'), withDownloads(upstream?.body ?? `Personal fork build of v${version}.`, block))
  const tag = `v${version}`
  // Create a tag only after the complete package and checksum are ready.
  if (!git('ls-remote', 'origin', `refs/tags/${tag}`)) git('push', 'origin', `${sha}:refs/tags/${tag}`)
  const tagRefs = git('ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`).split('\n')
  const taggedSha = (tagRefs.find(line => line.endsWith('^{}')) ?? tagRefs[0]).split(/\s+/u)[0]
  if (taggedSha !== sha) throw new Error('Remote release tag does not point at the built commit; refusing to attach assets')
  let release = api(`repos/${FORK}/releases/tags/${tag}`, true)
  if (release && !release.draft && process.env.INPUT_FORCE !== 'true') throw new Error('Release appeared during build; refusing to overwrite it without force')
  if (!release) {
    run('gh', ['release', 'create', tag, '--repo', FORK, '--verify-tag', '--draft', '--title', `DS Bot ${version} (personal fork)`, '--notes-file', join(folder, 'notes.md')])
  } else if (!release.draft) {
    // Hide a forced rebuild while replacing assets so readers never see mismatched pairs.
    run('gh', ['release', 'edit', tag, '--repo', FORK, '--draft=true'])
  }
  run('gh', ['release', 'upload', tag, zip, join(folder, 'SHA256SUMS.txt'), '--repo', FORK, '--clobber'])
  run('gh', ['release', 'edit', tag, '--repo', FORK, '--draft=false', '--latest', '--notes-file', join(folder, 'notes.md')])
  console.log(`Published https://github.com/${FORK}/releases/tag/${tag}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === 'plan') plan()
    else if (process.argv[2] === 'version') setVersion()
    else if (process.argv[2] === 'publish') await publish()
    else throw new Error('Usage: fork-release.mjs plan|version|publish')
  } catch (error) {
    console.error(`fork-release: ${error.message}`)
    process.exitCode = 1
  }
}
