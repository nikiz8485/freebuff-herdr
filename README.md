# freebuff-herdr

Run the official Freebuff CLI inside [Herdr](https://herdr.dev) and show its state in the
Herdr sidebar. The wrapper reports `working` and `idle`, keeps the Freebuff chat id for
`--continue`, and clears the pane when Freebuff exits.

Zero dependencies, Node.js ≥ 18. Not affiliated with Freebuff or Herdr.

## Why

Herdr has a public API for agents to report their state and resume command. Freebuff does
not use it yet, so a Freebuff pane looks like a plain terminal:

- no `idle` / `working` state in the Herdr agent list,
- no notifications when a turn finishes,
- `herdr agent wait --state idle` cannot wait on Freebuff,
- a Herdr server restart does not restore the Freebuff chat.

This wrapper fills that gap without changes to Freebuff or Herdr. Related Freebuff request:
[Issue #1883](https://github.com/CodebuffAI/freebuff/issues/1883).

## Install

```bash
git clone https://github.com/nikiz8485/freebuff-herdr.git
cd freebuff-herdr
npm link            # puts freebuff-herdr on PATH
```

Or run it directly with `node /path/to/freebuff-herdr/src/cli.mjs`.

## Use inside Herdr

Start the wrapper instead of `freebuff` in a Herdr pane:

```bash
freebuff-herdr
```

All arguments are passed to Freebuff:

```bash
freebuff-herdr --continue 2026-12-17T07-19-55.920Z
freebuff-herdr --cwd ~/project
```

Check what Herdr sees:

```bash
herdr pane get "$HERDR_PANE_ID"
herdr agent list
```

Outside a Herdr pane (`HERDR_ENV` is not `1`) the wrapper only starts Freebuff. It sends
nothing to Herdr.

For Freebuff's own help use `freebuff --help` or `freebuff-herdr --herdr-help`.

## What is reported

The wrapper reads the newest chat log in
`<config>/projects/<basename(cwd)>/chats/<chat-id>/log.jsonl`:

| Freebuff log event | Herdr state |
| --- | --- |
| A queued or sent message starts a turn | `working` |
| `End agent` line with `shouldEndTurn: true`, or the session ended | `idle` |
| First chat folder found, or a new chat (`/new`) | `idle` with session id (or the current state) |

Every report includes the resume command:

```bash
freebuff-herdr --continue <chat-id> [other freebuff arguments]
```

The first word is the plain command `freebuff-herdr` on your PATH, so Herdr can restore
the chat after a server restart. If you run the wrapper another way, set
`FREEBUFF_HERDR_RESUME_COMMAND` to the command name Herdr must run.

When Freebuff exits, the wrapper sends `pane release-agent`. It is fire-and-forget: Herdr
calls have a short timeout, failures are ignored, and `--seq` rises with every report.

## Which Freebuff binary

By default the wrapper starts the binary already downloaded by the Freebuff launcher
(`<config>/freebuff` or `freebuff.exe`). This also skips the npm launcher's start-up update
check. If no downloaded binary exists, it starts `freebuff` from your PATH.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `FREEBUFF_HERDR_BIN` | config binary, else `freebuff` | Freebuff binary to run |
| `FREEBUFF_HERDR_CONFIG_DIR` | `FREEBUFF_CONFIG_DIR` or `~/.config/manicode` | Freebuff config folder to read logs from |
| `FREEBUFF_HERDR_RESUME_COMMAND` | `freebuff-herdr` | Command name in the Herdr restore command |
| `FREEBUFF_HERDR_POLL_MS` | `250` | Chat log poll interval in milliseconds |

Herdr's own variables (`HERDR_ENV`, `HERDR_PANE_ID`, `HERDR_BIN_PATH`) are set by Herdr.

## Limitations

- `blocked` is not reported yet. Freebuff does not write its pending question or approval
  UI to the chat log, so the wrapper cannot tell it from a running turn.
- The wrapper follows the newest chat folder of the current project. If `--continue`
  points to a chat in another project folder, the session id is still reported, but state
  changes are only found in the current project's logs.
- On Windows, set `FREEBUFF_HERDR_BIN` to `freebuff.exe` if no downloaded binary exists
  in the config folder.

## Test

```bash
npm test
```

Tested on Linux with Node 22 using a fake Herdr binary and a fake Freebuff CLI. A real
Herdr pane was not available during development.

## Related projects

| Repository | Topic |
| --- | --- |
| [freebuff-ai-bridge](https://github.com/nikiz8485/freebuff-ai-bridge) | MCP bridge from Freebuff to other AIs |
| [freebuff-doctor](https://github.com/nikiz8485/freebuff-doctor) | Check and repair Freebuff MCP configs |
| [freebuff-skills](https://github.com/nikiz8485/freebuff-skills) | List, check and flatten Freebuff skills |
| [freebuff-auto-mode](https://github.com/nikiz8485/freebuff-auto-mode) | Rule engine plus AI reviewer for risky actions |
| [freebuff-clean](https://github.com/nikiz8485/freebuff-clean) | Keeps terminal queries out of the shell prompt |
| [freebuff-acp](https://github.com/nikiz8485/freebuff-acp) | Agent Client Protocol (ACP) server for Freebuff |
| **freebuff-herdr** (this one) | Herdr state and session reporting for Freebuff |
| [freebuff-sandbox](https://github.com/nikiz8485/freebuff-sandbox) | Isolated project copy for risky Freebuff experiments |

## License

MIT – see [LICENSE](LICENSE).
