# Fredo

Fredo is a desk robot that assists developers and knowledge workers. It runs on a
Waveshare ESP32-S3-Touch-AMOLED-1.75C (round 466×466 AMOLED). Fredo shows an
expressive face and morphs it into UI components: cards, questions with buttons,
progress, lists, recording and focus mode.

## Install

With Node.js 22.6+ and npm, first install Fredo, then run it:

```sh
npm install -g usefredo   # 1. install the fredo command (once)
fredo setup               # 2. connect Claude Code to Fredo (once)
fredo                     # 3. start Fredo and open the pet (every time)
```

Start a new Claude Code session after setup. On a Mac, npm also installs
Fredo's floating pet (`@usefredo/pet-darwin`). Keep the terminal open; Ctrl+C,
or closing it, closes Fredo. The [usefredo README](packages/cli/README.md)
covers what you get, every command and how to uninstall.

## Native device UI

Run `npm run native` on macOS after installing the [build tools](firmware/README.md).
Develop the device UI in `firmware/components/fredo_ui` so the Mac simulator and
ESP32-S3 build use the same C++ code. The web robot remains a reference and hub client.

## Layout

| Path | What |
| --- | --- |
| `packages/face` | Face spec (`spec/face.json`, `moves.json`, `palettes.json`) and its types |
| `packages/protocol` | Message contract: zod schemas, TypeScript types and JSON Schema (`schema/protocol.json`) |
| `packages/virtual` | Virtual robot: the board's UI compiled to WebAssembly, in a browser tab, driven by the hub |
| `packages/hub` | Local Node service: HTTP API for callers, WebSocket for robots |
| `packages/sdk` | `@fredo/sdk`: thin TypeScript client of the hub |
| `packages/mcp` | MCP server (stdio): `fredo_show`, `fredo_ask`… Registered for this repo in `.mcp.json` |
| `packages/hooks` | Integrations: the Claude Code `PermissionRequest` hook |
| `packages/cli` | The `fredo` command: starts the hub and connects Claude Code |
| `packages/pet-darwin` | The Mac pet for npm: a universal build of `firmware/native` (`npm run pack:pet`) |
| `firmware` | ESP32-S3 firmware in C with ESP-IDF and LVGL (planned) |
| `design` | `fredo-cara-prototipo.html` (approved prototype, open it directly) and `prototipo-cara.dc.html` (its source, with every value in `renderVals()`) |

See `docs/plan.md` for the steps and `CLAUDE.md` for how we work.

## Languages

Code, comments and docs are in English. Everything the robot or the demo shows to
people is localized: English (`en`) and Spanish (`es`).

## Commands

```sh
npm install
npm run demo:usefredo # build and run the distribution locally
npm run pack:usefredo # create packages/cli/dist/usefredo-<version>.tgz
npm run pack:pet     # build the Mac pet and create packages/pet-darwin/usefredo-pet-darwin-<version>.tgz
npm run pet          # the Mac pet, from this checkout
npm run virtual      # development hub (http://127.0.0.1:7777) + virtual robot (http://localhost:5174)
npm run hub          # hub only
npm test             # unit tests (vitest)
npm run typecheck
```

## The `fredo` command

`npm link -w @fredo/cli` once puts `fredo` in your terminal, pointing at this checkout:

```sh
fredo            # hub; with no robot connected, the pet (Mac) or the browser simulator opens
fredo --sim      # the browser simulator, also on a Mac
fredo --no-sim   # hub only
fredo pet        # the Mac pet
fredo setup      # Claude Code in every project: Fredo's MCP server and hooks
fredo status     # hub, robot, and whether Claude Code is set up
fredo uninstall  # takes out exactly what setup added
```

`setup` registers the MCP server with `claude mcp add --scope user` and adds the
hooks to `~/.claude/settings.json` with absolute paths, leaving your other
settings alone. It also takes the hooks out of this repo's
`.claude/settings.local.json`, so they do not fire twice here. Run it again if
you move the checkout.

## Try the virtual robot

Run `npm run demo:usefredo` with no robot connected to open Fredo in a browser. The virtual robot is the
board's own UI (`firmware/components/fredo_ui`) compiled to WebAssembly, so it
looks and behaves like the board. Then, from another terminal:

```sh
H='content-type: application/json'
curl -X POST localhost:7777/show  -H "$H" -d '{"title":"Build listo","subtitle":"main · hace 2 min"}'  # to the mailbox
curl -X POST localhost:7777/ask   -H "$H" -d '{"label":"CLAUDE CODE","title":"¿Aprobar?","detail":"npm run deploy"}'
# → waits in Fredo's mailbox until you answer: {"id":"…","approved":true}
curl -X POST localhost:7777/ring  -H "$H" -d '{"value":0.68,"label":"tokens de hoy"}'
curl -X POST localhost:7777/list  -H "$H" -d '{"title":"Hoy","items":[{"time":"10:00","label":"Daily"},{"time":"12:30","label":"Almuerzo","dim":true}]}'
curl -X POST localhost:7777/record -H "$H" -d '{"action":"start"}'
curl -X POST localhost:7777/focus -H "$H" -d '{"seconds":1500,"label":"Deep work"}'
curl -X POST localhost:7777/face  -H "$H" -d '{"emotion":"happy","back":"neutral"}'
curl -X POST localhost:7777/clear -H "$H" -d '{}'
curl -X POST localhost:7777/cancel -H "$H" -d '{"id":"<ask id>"}'
```

Cards and questions go to Fredo's mailbox: a dot on the head shows something is
waiting and Fredo calls for your attention; tap the head (or press `i`) to open the
first item, use the arrow keys to move between items, and Escape to close it.
"Priorizar" puts its source "always first". `curl localhost:7777/inbox` lists it.

The HTTP API only listens on 127.0.0.1 and has no authentication, except for what only
the person may do: `POST /answer`, `/dismiss` and `/priority` need the key that the desktop
app gives its own hub, and do not exist in any other hub (`npm run demo:person`).
`GET /pair` lists the paired robots and `DELETE /pair/<id>` forgets one. A board comes in
through its own encrypted port (7778), open only while pairing or once one is
paired: see `firmware/README.md`. Message shapes:
`packages/protocol` (`schema/protocol.json`). Behavior rules: `CLAUDE.md`,
"Comportamiento del contrato". Open the robot with `?hub=ws://…/ws` to use another hub.

## Use Claude Code and Codex together

Run `fredo setup` for Claude Code and `fredo setup --codex` for Codex.
Review the three Fredo entries in the Codex CLI with `/hooks` before starting
new sessions. See the [CLI guide](packages/cli/README.md#connect-codex-optional).
With the hub and robot running, `npm run demo:agents` replays two completion
cards and two permission requests. The demo only prints the decisions locally.

## Approve Claude Code permissions on Fredo

The `PermissionRequest` hook (`packages/hooks`) puts the question at the top of
Fredo's mailbox and answers Claude Code with allow or deny. It waits with no time
limit, so you can answer when you come back. With no answer, the hub down or no
robot it prints nothing, so Claude Code asks in the terminal as usual: it never
approves or denies by itself.

If you answer in the terminal instead, Claude Code keeps going but leaves the
hook waiting, so a second hook (`withdraw.ts`) takes the question off Fredo: on
`PostToolUse` / `PostToolUseFailure` (the tool ran, so you approved it) and on
`Stop` / `UserPromptSubmit` (the turn is over, e.g. you denied it). It runs in the
background (`async`) and never affects Claude Code.

A third hook (`notify.ts`) tells you on Fredo when Claude needs you:
- **Claude is done** (`Stop`): a card with the project and Claude's answer (2 lines;
  "See more" opens the rest). Only for turns of 30 s or more, timed from
  `UserPromptSubmit`: for shorter ones you were likely watching
  (`FREDO_NOTIFY_MIN_MS` changes it).
- **Claude has a question** (`Notification`, `elicitation_dialog` and
  `agent_needs_input`). Permission prompts have their own hook; the 60 s idle
  reminder and subagents are left out on purpose.

`fredo setup` registers all three for every project. To do it by hand, add this
to `~/.claude/settings.json`, with the absolute path of your checkout:

```json
{
  "hooks": {
    "PermissionRequest": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/permission-request.ts",
            "timeout": 86400
          }
        ]
      }
    ],
    "PostToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/withdraw.ts", "async": true, "timeout": 10 }] }],
    "PostToolUseFailure": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/withdraw.ts", "async": true, "timeout": 10 }] }],
    "Stop": [{ "hooks": [
      { "type": "command", "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/withdraw.ts", "async": true, "timeout": 10 },
      { "type": "command", "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/notify.ts", "async": true, "timeout": 10 }
    ] }],
    "UserPromptSubmit": [{ "hooks": [
      { "type": "command", "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/withdraw.ts", "async": true, "timeout": 10 },
      { "type": "command", "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/notify.ts", "async": true, "timeout": 10 }
    ] }],
    "Notification": [{ "matcher": "elicitation_dialog|agent_needs_input", "hooks": [{ "type": "command", "command": "node --experimental-strip-types --no-warnings /path/to/fredo/packages/hooks/src/notify.ts", "async": true, "timeout": 10 }] }]
  }
}
```

The hook timeout is in seconds (86400 = a day): long enough to answer when you come
back. `FREDO_ASK_TIMEOUT_MS` sets a limit if you want one. `FREDO_LANG=en|es` picks the language (default: `LANG`).

## MCP

`.mcp.json` registers the Fredo MCP server for this repo (`fredo_show`,
`fredo_ask`…). Elsewhere: `claude mcp add fredo -- node --experimental-strip-types
--no-warnings /path/to/fredo/packages/mcp/src/main.ts`. `fredo_ask` waits 110 s by
default, under Claude Code's 2-minute threshold for moving MCP calls to the background.

## License

MIT, see `LICENSE`. Code and assets from other projects are listed in
`THIRD_PARTY_NOTICES.md`.
