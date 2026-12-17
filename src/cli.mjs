#!/usr/bin/env node
// freebuff-herdr: run the official freebuff CLI and report its state to Herdr.
// Outside a Herdr pane it simply runs freebuff and changes nothing.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ChatWatcher, resolveConfigDir } from './chat-watcher.mjs'
import { HerdrReporter } from './herdr.mjs'

const HELP = `freebuff-herdr - run Freebuff inside Herdr with idle/working reports

Usage:
  freebuff-herdr [freebuff arguments...]

Examples:
  freebuff-herdr
  freebuff-herdr --continue 2026-12-17T07-19-55.920Z

Environment:
  FREEBUFF_HERDR_BIN              Freebuff binary (default: config binary, else \`freebuff\`)
  FREEBUFF_HERDR_CONFIG_DIR       Freebuff config folder (default: FREEBUFF_CONFIG_DIR or ~/.config/manicode)
  FREEBUFF_HERDR_RESUME_COMMAND   Command Herdr runs after restore (default: freebuff-herdr)
  FREEBUFF_HERDR_POLL_MS          Chat log poll interval in ms (default: 250)

Inside Herdr the wrapper reads HERDR_ENV, HERDR_PANE_ID and HERDR_BIN_PATH.
Outside Herdr it only starts freebuff. For Freebuff's own help run:
  freebuff --help
`

function parseContinue(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--continue') continue
    const value = args[i + 1]
    return value && !value.startsWith('-') ? value : null
  }
  return null
}

function stripContinue(args) {
  const out = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--continue') {
      out.push(args[i])
      continue
    }
    const value = args[i + 1]
    if (value && !value.startsWith('-')) i++
  }
  return out
}

function parseCwd(args, fallback = process.cwd()) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--cwd' && args[i + 1]) return path.resolve(args[i + 1])
    if (args[i].startsWith('--cwd=')) {
      return path.resolve(args[i].slice('--cwd='.length))
    }
  }
  return fallback
}

function configBinary(configDir) {
  const name = process.platform === 'win32' ? 'freebuff.exe' : 'freebuff'
  const candidate = path.join(configDir, name)
  try {
    const stat = fs.statSync(candidate)
    if (stat.isFile() && stat.size > 0) return candidate
  } catch {}
  return null
}

function resolveBinary(env, configDir) {
  if (env.FREEBUFF_HERDR_BIN) return env.FREEBUFF_HERDR_BIN
  return configBinary(configDir) || 'freebuff'
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes('--herdr-help')) {
    process.stdout.write(HELP)
    return
  }

  const configDir = resolveConfigDir(env)
  const binary = resolveBinary(env, configDir)
  const resumeCommand = env.FREEBUFF_HERDR_RESUME_COMMAND || 'freebuff-herdr'
  const continueId = parseContinue(argv)
  const resumeExtraArgs = stripContinue(argv)
  const pollMs = Number(env.FREEBUFF_HERDR_POLL_MS) || 250

  const reporter = new HerdrReporter({ env })
  let lastSession = continueId
  let lastState = null

  const report = (state) => {
    const sessionId = lastSession
    return reporter.report(state, {
      sessionId,
      resumeCommand: sessionId ? resumeCommand : undefined,
      resumeArgs: sessionId
        ? ['--continue', sessionId, ...resumeExtraArgs]
        : undefined,
    })
  }

  let watcher = null
  let spawnFailed = false
  let child
  try {
    child = spawn(binary, argv, {
      stdio: 'inherit',
      env,
      windowsHide: true,
    })
  } catch (error) {
    process.stderr.write(
      `freebuff-herdr: cannot start ${binary}: ${error.message}\n`
    )
    await reporter.release()
    process.exitCode = 127
    return
  }

  child.once('error', async (error) => {
    spawnFailed = true
    process.stderr.write(
      `freebuff-herdr: cannot start ${binary}: ${error.message}\n` +
        `Set FREEBUFF_HERDR_BIN to the freebuff binary.\n`
    )
    watcher?.stop()
    await reporter.release()
    process.exitCode = 127
  })

  if (reporter.enabled) report('working')

  watcher = new ChatWatcher({
    configDir,
    cwd: parseCwd(argv),
    continueId,
    intervalMs: pollMs,
    onSession(sessionId) {
      lastSession = sessionId
      report(lastState ?? 'idle')
    },
    onState(state) {
      lastState = state
      report(state)
    },
  })
  watcher.start()

  const forward = (signal) => {
    if (!child.killed && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill(signal)
      } catch {}
    }
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  const handlers = new Map()
  for (const signal of signals) {
    const handler = () => forward(signal)
    handlers.set(signal, handler)
    process.on(signal, handler)
  }

  child.once('exit', async (code, signal) => {
    watcher?.stop()
    for (const [sig, handler] of handlers) process.off(sig, handler)
    if (spawnFailed) return
    await reporter.release()
    if (signal) process.kill(process.pid, signal)
    else process.exitCode = code ?? 0
  })
}

function isEntryPoint() {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return (
      fs.realpathSync(entry) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    )
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  await main()
}
