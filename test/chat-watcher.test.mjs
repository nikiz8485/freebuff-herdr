import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  ChatWatcher,
  chatsDirFor,
  stateFromLogLine,
} from '../src/chat-watcher.mjs'

function tempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'freebuff-herdr-'))
  const configDir = path.join(root, 'config')
  const cwd = path.join(root, 'project')
  fs.mkdirSync(cwd, { recursive: true })
  return { root, configDir, cwd }
}

const line = (obj) => JSON.stringify(obj) + '\n'

test('stateFromLogLine reads only turn start and turn end markers', () => {
  assert.equal(
    stateFromLogLine(
      line({ msg: '[message-queue] Processing next message from queue' })
    ),
    'working'
  )
  assert.equal(
    stateFromLogLine(
      line({ msg: 'End agent', data: { shouldEndTurn: true } })
    ),
    'idle'
  )
  assert.equal(stateFromLogLine(line({ msg: 'Search completed' })), null)
  assert.equal(stateFromLogLine('not json'), null)
})

test('watcher follows a new chat, state changes and partial lines', () => {
  const { configDir, cwd } = tempProject()
  const chatsDir = chatsDirFor(configDir, cwd)
  const events = []
  let session = null
  const startAt = Date.now()

  const watcher = new ChatWatcher({
    configDir,
    cwd,
    startAt,
    onSession: (id) => (session = id),
    onState: (state) => events.push(state),
  })

  watcher.poll()
  assert.equal(session, null)
  assert.deepEqual(events, [])

  const chatId = '2026-12-17T00-00-00.000Z'
  const chatDir = path.join(chatsDir, chatId)
  fs.mkdirSync(chatDir, { recursive: true })
  const log = path.join(chatDir, 'log.jsonl')

  // A line split across two polls must not be parsed twice or lost.
  fs.writeFileSync(
    log,
    '{"msg":"[message-queue] Processing next message from queue"'
  )
  watcher.poll()
  assert.equal(session, chatId)
  assert.deepEqual(events, [])

  fs.appendFileSync(log, '}\n')
  watcher.poll()
  assert.deepEqual(events, ['working'])

  fs.appendFileSync(
    log,
    line({ msg: 'End agent', data: { shouldEndTurn: true } })
  )
  watcher.poll()
  assert.deepEqual(events, ['working', 'idle'])

  // A second chat created during the session replaces the session id.
  const chatB = path.join(chatsDir, '2026-12-17T00-05-00.000Z')
  fs.mkdirSync(chatB, { recursive: true })
  fs.writeFileSync(
    path.join(chatB, 'log.jsonl'),
    line({ msg: '[send-message] Sending message with sdk run config' })
  )
  watcher.poll()
  assert.equal(session, '2026-12-17T00-05-00.000Z')
  assert.deepEqual(events, ['working', 'idle', 'working'])
})

test('watcher ignores old lines when resuming a chat with --continue', () => {
  const { configDir, cwd } = tempProject()
  const chatsDir = chatsDirFor(configDir, cwd)
  const chatId = '2026-12-16T10-00-00.000Z'
  const chatDir = path.join(chatsDir, chatId)
  fs.mkdirSync(chatDir, { recursive: true })
  const log = path.join(chatDir, 'log.jsonl')
  fs.writeFileSync(
    log,
    line({ msg: '[message-queue] Processing next message from queue' }) +
      line({ msg: 'End agent', data: { shouldEndTurn: true } })
  )
  const old = new Date(Date.now() - 60_000)
  fs.utimesSync(log, old, old)

  const events = []
  let session = null
  const watcher = new ChatWatcher({
    configDir,
    cwd,
    startAt: Date.now(),
    continueId: chatId,
    onSession: (id) => (session = id),
    onState: (state) => events.push(state),
  })
  watcher.poll()
  assert.equal(session, chatId)
  assert.deepEqual(events, [])

  fs.appendFileSync(
    log,
    line({ msg: '[message-queue] Processing next message from queue' })
  )
  watcher.poll()
  assert.deepEqual(events, ['working'])
})
