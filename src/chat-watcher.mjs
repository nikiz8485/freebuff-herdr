// Follows the newest Freebuff chat log for one project and turns its log lines
// into idle/working state and session-id changes.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TURN_START_MARKERS = [
  '[message-queue] Processing next message from queue',
  '[send-message] Sending message with sdk run config',
]
const TURN_END_MARKER = '[chat-runtime] Freebuff session over'

/** The CLI's config folder: FREEBUFF_CONFIG_DIR, our override, or the default. */
export function resolveConfigDir(env = process.env) {
  const configured = env.FREEBUFF_CONFIG_DIR || env.FREEBUFF_HERDR_CONFIG_DIR
  if (configured) return path.resolve(configured)
  return path.join(os.homedir(), '.config', 'manicode')
}

/** Freebuff stores project chats under projects/<basename(cwd)>/chats. */
export function chatsDirFor(configDir, cwd = process.cwd()) {
  return path.join(configDir, 'projects', path.basename(cwd), 'chats')
}

/** Return 'working', 'idle', or null for one log.jsonl line. */
export function stateFromLogLine(line) {
  let entry
  try {
    entry = JSON.parse(line)
  } catch {
    return null
  }
  if (!entry || typeof entry !== 'object') return null
  const msg = typeof entry.msg === 'string' ? entry.msg : ''
  if (entry.data && entry.data.shouldEndTurn === true) return 'idle'
  if (msg.includes(TURN_END_MARKER)) return 'idle'
  if (TURN_START_MARKERS.some((marker) => msg.includes(marker))) return 'working'
  return null
}

function readdirSafe(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

function statSafe(file) {
  try {
    return fs.statSync(file)
  } catch {
    return null
  }
}

export class ChatWatcher {
  constructor({
    configDir,
    cwd = process.cwd(),
    startAt = Date.now(),
    intervalMs = 250,
    continueId = null,
    onState = () => {},
    onSession = () => {},
  }) {
    this.chatsDir = chatsDirFor(configDir, cwd)
    this.startAt = startAt
    this.intervalMs = intervalMs
    this.continueId = continueId
    this.onState = onState
    this.onSession = onSession
    this.currentDir = null
    this.logPath = null
    this.offset = 0
    this.remainder = ''
    this.state = null
    this.timer = null
  }

  start() {
    this.poll()
    this.timer = setInterval(() => this.poll(), this.intervalMs)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  poll() {
    const newest = this.newestLog()
    if (!this.currentDir) {
      if (this.continueId) {
        const dir = path.join(this.chatsDir, this.continueId)
        if (statSafe(dir)?.isDirectory()) {
          const log = path.join(dir, 'log.jsonl')
          this.selectChat(dir, statSafe(log)?.size ?? 0)
        }
      } else if (newest && newest.mtimeMs >= this.startAt - 1500) {
        this.selectChat(newest.dir, 0)
      }
    } else if (newest && newest.dir !== this.currentDir) {
      // A new chat appeared after this session started (for example /new).
      const fresh = this.continueId
        ? newest.mtimeMs >= this.startAt
        : newest.mtimeMs >= this.startAt - 1500
      if (fresh) this.selectChat(newest.dir, 0)
    }
    if (this.currentDir) this.readAppended()
  }

  newestLog() {
    let best = null
    for (const entry of readdirSafe(this.chatsDir)) {
      if (!entry.isDirectory()) continue
      const dir = path.join(this.chatsDir, entry.name)
      const log = path.join(dir, 'log.jsonl')
      const stat = statSafe(log)
      if (!stat) continue
      if (
        !best ||
        stat.mtimeMs > best.mtimeMs ||
        (stat.mtimeMs === best.mtimeMs && dir > best.dir)
      ) {
        best = { dir, log, mtimeMs: stat.mtimeMs }
      }
    }
    return best
  }

  selectChat(dir, offset) {
    this.currentDir = dir
    this.logPath = path.join(dir, 'log.jsonl')
    this.offset = offset
    this.remainder = ''
    this.onSession(path.basename(dir))
  }

  readAppended() {
    const stat = statSafe(this.logPath)
    if (!stat) return
    if (stat.size < this.offset) {
      this.offset = 0
      this.remainder = ''
    }
    if (stat.size === this.offset) return
    const length = stat.size - this.offset
    const buffer = Buffer.alloc(length)
    let fd
    try {
      fd = fs.openSync(this.logPath, 'r')
      fs.readSync(fd, buffer, 0, length, this.offset)
    } catch {
      return
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd)
        } catch {}
      }
    }
    this.offset = stat.size
    const text = this.remainder + buffer.toString('utf8')
    const lines = text.split(/\r?\n/)
    this.remainder = lines.pop() ?? ''
    for (const line of lines) {
      if (!line) continue
      const next = stateFromLogLine(line)
      if (!next || next === this.state) continue
      this.state = next
      this.onState(next)
    }
  }
}
