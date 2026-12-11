import assert from 'node:assert/strict'
import { test } from 'node:test'
import { INITIAL_BOT_COMPLETIONS, watchBotCompletions } from '../src/client/bot-completions.js'
import { createSource } from '../src/client/sources.js'
import { createTeamStore } from '../src/client/team-core/store.js'
import { selectTrayBots } from '../src/client/tray-status.js'

test('first completion reconciliation publishes a ready empty snapshot and preserves raw status', () => {
  const store = createTeamStore({ storage: { getItem: () => null, setItem() {} } })
  const unread = store.botCompletions
  assert.equal(unread.getSnapshot(), INITIAL_BOT_COMPLETIONS)
  const roster = createSource({ bots: [{ id: 'one', name: 'One', sessionId: 'part' }] })
  const sessions = createSource({ byId: { part: { retainedBy: { mainView: 1 } } } })
  const statuses = createSource(new Map([['part', { completionUnread: true }]]))
  const raw = statuses.getSnapshot()
  let updates = 0
  const off = unread.subscribe(() => { updates += 1 })
  const stop = watchBotCompletions({ roster, sessions, statuses, unread })
  assert.notEqual(unread.getSnapshot(), INITIAL_BOT_COMPLETIONS, 'first sync publishes readiness even with no unread replies')
  assert.deepEqual(unread.getSnapshot(), {})
  assert.equal(updates, 1)
  assert.equal(selectTrayBots({ roster: roster.getSnapshot(), statuses: raw, completions: unread.getSnapshot() })[0].state, 'idle')
  assert.equal(statuses.getSnapshot(), raw, 'readonly DSH source is untouched')
  sessions.set({ byId: { part: { retainedBy: { mainView: 1 } } } })
  assert.equal(updates, 1, 'steady empty snapshots do not emit redundant updates')
  stop()
  off()
})
