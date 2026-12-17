import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const cli = path.join(here, '..', 'src', 'cli.mjs')

const posixOnly = process.platform === 'win32' ? test.skip : test

function writeExecutable(file, content) {
  fs.writeFileSync(file, content, { mode: 0o755 })
}

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'freebuff-herdr-cli-'))
  const configDir = path.join(root, 'config')
  const projectDir = path.join(root, 'project')
  const callsFile = path.join(root, 'herdr-calls.log')
  fs.mkdirSync(projectDir, { recursive: true })

  const fakeHerdr = path.join(root, 'fake-herdr.sh')
  writeExecutable(
    fakeHerdr,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "$HERDR_TEST_CALLS"\n`
  )

  const fakeFreebuff = path.join(root, 'fake-freebuff.mjs')
  writeExecutable(
    fakeFreebuff,
    `#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
const configDir = process.env.FREEBUFF_CONFIG_DIR
const chatId = '2026-12-17T00-00-00.000Z'
const chatDir = path.join(configDir, 'projects', path.basename(process.cwd()), 'chats', chatId)
fs.mkdirSync(chatDir, { recursive: true })
const log = path.join(chatDir, 'log.jsonl')
fs.appendFileSync(log, JSON.stringify({ msg: '[message-queue] Processing next message from queue' }) + '\\n')
await new Promise((resolve) => setTimeout(resolve, 250))
fs.appendFileSync(log, JSON.stringify({ msg: 'End agent', data: { shouldEndTurn: true } }) + '\\n')
process.stdout.write('fake freebuff done\\n')
`
  )

  return { root, configDir, projectDir, callsFile, fakeHerdr, fakeFreebuff }
}

function runWrapper(args, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.once('error', reject)
    child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }))
  })
}

posixOnly('reports working, idle, session resume and release inside Herdr', async () => {
  const { root, configDir, projectDir, callsFile, fakeHerdr, fakeFreebuff } =
    setup()
  const env = {
    ...process.env,
    HERDR_ENV: '1',
    HERDR_PANE_ID: 'pane-1',
    HERDR_BIN_PATH: fakeHerdr,
    HERDR_TEST_CALLS: callsFile,
    FREEBUFF_HERDR_BIN: fakeFreebuff,
    FREEBUFF_CONFIG_DIR: configDir,
    FREEBUFF_HERDR_POLL_MS: '40',
  }
  delete env.FREEBUFF_HERDR_CONFIG_DIR

  const result = await runWrapper([], env, projectDir)
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stdout, /fake freebuff done/)

  const calls = fs.readFileSync(callsFile, 'utf8').trim().split('\n')
  const chatId = '2026-12-17T00-00-00.000Z'

  assert.ok(
    calls.some((call) =>
      /^pane report-agent pane-1 --source freebuff --agent freebuff --state working --seq \d+$/.test(
        call
      )
    ),
    calls.join('\n')
  )
  const idle = calls.find((call) =>
    call.includes('--state idle') && call.includes(`--agent-session-id ${chatId}`)
  )
  assert.ok(idle, calls.join('\n'))
  assert.match(
    idle,
    new RegExp(`-- ${'freebuff-herdr'} --continue ${chatId}$`)
  )
  assert.ok(
    calls.some((call) =>
      /^pane release-agent pane-1 --source freebuff --agent freebuff --seq \d+$/.test(
        call
      )
    ),
    calls.join('\n')
  )

  const seqs = calls
    .map((call) => /--seq (\d+)/.exec(call)?.[1])
    .filter(Boolean)
    .map(Number)
  for (let i = 1; i < seqs.length; i++) {
    assert.ok(seqs[i] > seqs[i - 1], `seq must increase: ${seqs.join(', ')}`)
  }
  fs.rmSync(root, { recursive: true, force: true })
})

posixOnly('does nothing extra outside Herdr', async () => {
  const { root, configDir, projectDir, callsFile, fakeFreebuff } = setup()
  const env = {
    ...process.env,
    FREEBUFF_HERDR_BIN: fakeFreebuff,
    FREEBUFF_CONFIG_DIR: configDir,
  }
  delete env.HERDR_ENV
  delete env.HERDR_PANE_ID
  delete env.HERDR_BIN_PATH
  delete env.HERDR_TEST_CALLS
  delete env.FREEBUFF_HERDR_CONFIG_DIR

  const result = await runWrapper([], env, projectDir)
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stdout, /fake freebuff done/)
  assert.equal(fs.existsSync(callsFile), false)
  fs.rmSync(root, { recursive: true, force: true })
})

posixOnly('--herdr-help prints usage and does not start freebuff', async () => {
  const { root, projectDir } = setup()
  const env = { ...process.env, FREEBUFF_HERDR_BIN: '/nonexistent/freebuff' }
  const result = await runWrapper(['--herdr-help'], env, projectDir)
  assert.equal(result.code, 0)
  assert.match(result.stdout, /freebuff-herdr/)
  fs.rmSync(root, { recursive: true, force: true })
})
