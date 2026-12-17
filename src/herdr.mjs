// Herdr pane reporting for a wrapped Freebuff CLI process.
// API: https://herdr.dev/tui/docs/add-herdr-support/

import { spawn } from 'node:child_process'

export const SOURCE = 'freebuff'
export const AGENT = 'freebuff'

/** Read the Herdr environment. Returns null outside a Herdr pane. */
export function herdrContext(env = process.env) {
  if (env.HERDR_ENV !== '1') return null
  const paneId = env.HERDR_PANE_ID
  const binPath = env.HERDR_BIN_PATH
  if (!paneId || !binPath) return null
  return { paneId, binPath }
}

export class HerdrReporter {
  constructor({
    env = process.env,
    spawnImpl = spawn,
    timeoutMs = 2000,
    now = () => Date.now(),
  } = {}) {
    this.context = herdrContext(env)
    this.env = env
    this.spawnImpl = spawnImpl
    this.timeoutMs = timeoutMs
    this.now = now
    this.lastSeq = 0
    this.queue = []
    this.running = false
  }

  get enabled() {
    return this.context !== null
  }

  nextSeq() {
    const next = Math.max(this.now(), this.lastSeq + 1)
    this.lastSeq = next
    return next
  }

  /**
   * Report state and, when known, the session resume command.
   * Fire-and-forget: while one report runs, only the newest pending state
   * report is kept. Release commands are never dropped.
   */
  report(state, { sessionId, resumeCommand, resumeArgs = [], message } = {}) {
    if (!this.enabled) return Promise.resolve()
    const args = [
      'pane',
      'report-agent',
      this.context.paneId,
      '--source',
      SOURCE,
      '--agent',
      AGENT,
      '--state',
      state,
      '--seq',
      String(this.nextSeq()),
    ]
    if (message) args.push('--message', message)
    if (sessionId) {
      args.push('--agent-session-id', sessionId)
      if (resumeCommand) {
        args.push('--', resumeCommand, ...resumeArgs)
      }
    }
    return this.enqueue(args, true)
  }

  /** Clear the agent from the pane when the wrapper really exits. */
  release() {
    if (!this.enabled) return Promise.resolve()
    const args = [
      'pane',
      'release-agent',
      this.context.paneId,
      '--source',
      SOURCE,
      '--agent',
      AGENT,
      '--seq',
      String(this.nextSeq()),
    ]
    return this.enqueue(args, false)
  }

  enqueue(args, replaceable) {
    return new Promise((resolve) => {
      const last = this.queue[this.queue.length - 1]
      if (replaceable && last && last.replaceable) {
        last.resolve()
        this.queue.pop()
      }
      this.queue.push({ args, resolve, replaceable })
      this.pump()
    })
  }

  pump() {
    if (this.running || this.queue.length === 0) return
    this.running = true
    const item = this.queue.shift()
    let settled = false
    let timer
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      item.resolve()
      this.running = false
      this.pump()
    }
    let child
    try {
      child = this.spawnImpl(this.context.binPath, item.args, {
        env: this.env,
        stdio: 'ignore',
        windowsHide: true,
      })
    } catch {
      done()
      return
    }
    timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {}
      done()
    }, this.timeoutMs)
    timer.unref?.()
    child.once?.('error', done)
    child.once?.('close', done)
    child.once?.('exit', done)
  }
}
