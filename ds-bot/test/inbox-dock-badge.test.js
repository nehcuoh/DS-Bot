import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import React, { act, createElement as h, useSyncExternalStore } from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createSource } from '../src/client/sources.js'
import { watchBotCompletions } from '../src/client/bot-completions.js'
import { badgeOf, notificationRows } from '../src/client/notify.js'
import { loadClientBundle } from './stateful-react.js'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const hookOf = source => pick => useSyncExternalStore(source.subscribe, () => pick(source.getSnapshot()))

test('Dock matches actionable Inbox rows for muted, read, hidden and orphan statuses', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' })
  const win = dom.window
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  const values = {
    window: win, document: win.document, localStorage: win.localStorage,
    Element: win.Element, HTMLElement: win.HTMLElement, Node: win.Node,
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true,
  }
  const saved = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value })
  const root = createRoot(win.document.getElementById('root'))
  const badges = []
  win.dsBotApp = { setBadge: count => badges.push(count) }
  try {
    win.localStorage.setItem('ds-bot:notify', JSON.stringify({ muted: { chief: true } }))
    const code = await loadClientBundle("export { InboxPane } from './src/client/inbox.js'; export { NotificationWatcher, changeNotify } from './src/client/notification-watcher.js'")
    const module = { exports: {} }
    new Function('module', 'exports', 'require', code)(module, module.exports, id => id === 'react-dom' ? ReactDOM : React)
    const { InboxPane, NotificationWatcher, changeNotify } = module.exports
    const chief = { id: 'chief', sessionId: 'chief-part', name: 'Chief' }
    const other = { id: 'other', sessionId: 'other-part', name: 'Other' }
    const team = { ready: true, bots: [chief, other], rooms: [], byId: { chief, other }, roomsById: {}, inbox: { count: 0, items: [] } }
    const roster = createSource(team)
    const statuses = createSource(new Map([['chief-part', { completionUnread: true }]]))
    const completions = createSource({ 'chief-part': true })
    const sessions = createSource({ byId: {} })
    const props = { useRoster: hookOf(roster), useSessionStatus: hookOf(statuses), useBotCompletions: hookOf(completions), useSessions: hookOf(sessions), actions: { closeInbox() {}, openSession() {} } }
    function Page() { return h(InboxPane, { ...props, roster: props.useRoster(value => value) }) }
    const render = open => root.render(h(React.Fragment, null, h(NotificationWatcher, props), open ? h(Page) : null))
    await act(async () => render(true))
    const tab = label => [...win.document.querySelectorAll('.bt-ib-seg button')].find(node => node.textContent.startsWith(label))
    const check = (wait, replies, message) => {
      assert.equal(tab('Waiting for you').textContent, `Waiting for you${wait || ''}`, message)
      assert.equal(tab('New replies').textContent, `New replies${replies || ''}`, message)
      assert.equal(badges.at(-1), wait + replies, message)
    }
    await act(async () => tab('New replies').click())
    check(0, 0, 'muted unread has no Inbox row and no badge')
    const legacyBadge = () => badgeOf(notificationRows({ roster: roster.getSnapshot(), statuses: statuses.getSnapshot() }))
    assert.equal(legacyBadge(), 1, 'the old Dock algorithm produces a ghost for this fixture')
    assert.equal(win.document.querySelectorAll('.bt-ib-reply-row').length, 0)
    await act(async () => changeNotify({ mute: { id: 'chief', on: false } }))
    check(0, 1, 'a genuine reply returns on unmute without a session event')
    assert.equal(win.document.querySelectorAll('.bt-ib-reply-row').length, 1)
    await act(async () => completions.set({}))
    check(0, 0, 'window read boundary beats the stale raw unread flag')
    assert.equal(legacyBadge(), 1, 'the old Dock still counts the raw status')
    assert.equal(statuses.getSnapshot().get('chief-part').completionUnread, true)

    // The real completion observer suppresses a hidden exchange even on first load.
    const hiddenRoster = createSource({ ...team, exchangeTurns: { 'chief-part': [1] } })
    const hiddenSessions = createSource({ byId: { 'chief-part': { projectionValues: { turnOutline: [{ turn: 1, response: 'private exchange' }] } } } })
    const stop = watchBotCompletions({ roster: hiddenRoster, sessions: hiddenSessions, statuses, unread: completions })
    check(0, 0, 'hidden exchange is not a reply or a Dock count')
    stop()
    await act(async () => statuses.set(new Map([['chief-part', { pendingInteraction: { id: 'orphan' } }]])))
    check(0, 0, 'orphan pendingInteraction with an empty host inbox never counts')
    assert.equal(legacyBadge(), 1, 'the old Dock counts the orphan interaction')

    const cards = [
      { id: 'one', botId: 'chief', kind: 'blocked', group: 'fix', ref: 'chief', at: 1 },
      { id: 'two', botId: 'chief', kind: 'blocked', group: 'fix', ref: 'chief', at: 2 },
      { id: 'three', botId: 'other', kind: 'blocked', group: 'fix', ref: 'other', at: 3 },
    ]
    await act(async () => {
      changeNotify({ mute: { id: 'chief', on: true } })
      roster.set({ ...team, inbox: { count: 3, items: cards } })
      tab('Waiting for you').click()
    })
    check(3, 0, 'two cards in one muted conversation still count as two decisions')
    assert.equal(win.document.querySelectorAll('.bt-ib-row').length, 3)
    await act(async () => [...win.document.querySelectorAll('.bt-ib-pill')].find(node => node.textContent === 'Chief').click())
    check(2, 0, 'source filter updates both the waiting tab and Dock')
    assert.equal(win.document.querySelectorAll('.bt-ib-row').length, 2)
    await act(async () => tab('New replies').click())
    check(2, 0, 'switching tabs preserves the waiting scope')
    await act(async () => completions.set({ 'other-part': true }))
    check(2, 1, 'an unfiltered reply from another source adds to filtered waiting cards')
    assert.equal(win.document.querySelectorAll('.bt-ib-reply-row').length, 1)
    await act(async () => completions.set({}))
    await act(async () => roster.set({ ...team, inbox: { count: 1, items: [cards[2]] } }))
    check(0, 0, 'the filter holds while answered cards settle; they no longer count')
    await act(async () => new Promise(resolve => setTimeout(resolve, 1600)))
    check(1, 0, 'a depleted source filter resets to all after the settle animation')
    await act(async () => {
      roster.set({ ...team, inbox: { count: 3, items: cards } })
      tab('Waiting for you').click()
    })
    await act(async () => [...win.document.querySelectorAll('.bt-ib-pill')].find(node => node.textContent === 'Chief').click())
    check(2, 0, 'the reopened source can be selected again')
    await act(async () => render(false))
    assert.equal(badges.at(-1), 3, 'closing Inbox resets scope without remounting the watcher')
    await act(async () => roster.set(team))
    assert.equal(badges.at(-1), 0, 'the last resolved card clears the Dock')
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    win.close()
  }
})
