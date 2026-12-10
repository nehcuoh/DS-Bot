import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stableVersion, macChecksums } from '../scripts/fork-release.mjs'
import { parseSha256Sums } from '../src/mac-updater.mjs'
import { RELEASES_URL, LATEST_RELEASE_API_URL, RELEASE_PAGE } from '../src/updates.mjs'

test('personal fork update sources never point at upstream', () => {
  assert.equal(RELEASES_URL, 'https://api.github.com/repos/nehcuoh/DS-Bot/releases?per_page=100')
  assert.equal(LATEST_RELEASE_API_URL, 'https://api.github.com/repos/nehcuoh/DS-Bot/releases/latest')
  assert.equal(RELEASE_PAGE, 'https://github.com/nehcuoh/DS-Bot/releases/latest')
})

test('release version rejects prereleases and unsafe shell/ref values', () => {
  assert.equal(stableVersion('v0.4.9'), '0.4.9')
  for (const raw of ['0.4.9-alpha.1', '0.4', '01.4.9', '1.2.3;echo bad', '../main', '', '1.2.3\n']) {
    assert.throws(() => stableVersion(raw))
  }
})

test('fork checksum reuses updater-compatible format for only uploaded versioned zip', () => {
  const digest = 'a'.repeat(64)
  const sums = macChecksums('0.4.9', digest)
  assert.equal(sums, `${digest}  DS-Bot-0.4.9-mac-arm64.zip\n`)
  assert.deepEqual([...parseSha256Sums(sums)], [['DS-Bot-0.4.9-mac-arm64.zip', digest]])
  assert.throws(() => macChecksums('0.4.9', 'bad'))
})
