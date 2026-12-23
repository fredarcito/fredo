# usefredo

Fredo is a companion for your coding agents. Claude Code's permission prompts,
its questions and its "I'm done" messages show up on Fredo, and you answer them
there with a click. On a Mac, Fredo is a small floating pet on your desktop. On
Linux and Windows, it opens in a browser tab.

Fredo is also a desk robot (an ESP32-S3 with a round screen). The pet and the
browser version run the same interface as the robot. You don't need the robot
to use it.

## Requirements

- Node.js 22.6 or later, with npm.
- [Claude Code](https://docs.claude.com/en/docs/claude-code), signed in, for the
  Claude Code integration.
- For the pet: macOS 13 or later, on Apple silicon or Intel.

## Get started

### 1. Install Fredo (once)

```sh
npm install -g usefredo
```

This adds the `fredo` command to your terminal. On a Mac, npm also installs
the pet (`@usefredo/pet-darwin`).

### First launch on Mac

Run `fredo`. The pet detects Claude Code and Codex. Select the agents you want
and click **Conectar** to register their integrations. An unchecked agent keeps
its current settings. **Después** skips setup. To reopen the card, right-click
Fredo and choose **Configuración → Conectar agentes…**.
For Codex, open Terminal and run `codex`. At the Codex prompt, type `/hooks`
and press Return. Review the Fredo entries for `PermissionRequest`,
`UserPromptSubmit` and `Stop`. Trust each one. Click **Revisar** on Fredo
to check again. Start a fresh agent session after setup.

### Open the menu

Double-click Fredo to open the menu. The calendar and clock use local time.
The timer and Pomodoro keep counting while you use other apps in Fredo.
Pomodoro alternates 25-minute focus blocks with 5-minute breaks and a
15-minute break after four blocks. Press play to start each phase.
Use the gear to change resting size, opacity, eyes-only mode, connections
or the preferred assistant. Tap the eyes to return.

### Connect Claude Code from the terminal (optional)

```sh
fredo setup
```

This tells Claude Code, in all your projects, to send its prompts to Fredo. It
registers Fredo's MCP server and adds Fredo's hooks to
`~/.claude/settings.json`, leaving your other settings alone. Then start a new
Claude Code session, so it picks up the change.

### Connect Codex (optional)

Run `fredo setup --codex` for Codex alone or in addition to Claude Code.
In the Codex CLI, open `/hooks`, review and trust Fredo's
`UserPromptSubmit`, `Stop` and `PermissionRequest` entries, then start a new session.
This requires a Codex version with [permission hooks](https://developers.openai.com/codex/hooks/).
Fredo merges entries into `$CODEX_HOME/hooks.json` (default `~/.codex/hooks.json`).
It leaves your existing desktop notification command alone.
`fredo status` checks registration. Codex manages trust separately.

Both agents share the mailbox. Each permission prompt identifies its agent.
Codex waits up to 60 seconds for an answer on Fredo before falling back to
its native approval flow. If Fredo is offline the hook returns no decision.
Both agents show completion cards for turns lasting at least 30 seconds.
Run `fredo uninstall --codex` to disconnect Codex only.

### 3. Start Fredo (every time you use it)

```sh
fredo
```

This starts Fredo and opens the pet. Keep that terminal open while you work.
Ctrl+C, or closing the terminal, closes Fredo.

That's all. From now on, `fredo` is the only command you need each day.

### Try it without installing

`npx usefredo` downloads Fredo and runs it once, with nothing to install.
Use it to try Fredo, not every day: `setup` saves the paths of Fredo's files
in Claude Code's settings, and npx keeps those files in a cache that npm can
clear at any time. If that happens, Claude Code's prompts silently stop
reaching Fredo until you run setup again.

## How Fredo fits together

Fredo has three parts:

- **The hub:** a local service on your computer. Claude Code sends it
  permission prompts, questions and messages, and it keeps them in Fredo's
  mailbox. Without the hub, nothing arrives.
- **The pet:** the small window with Fredo's face. It shows what the hub has
  and lets you answer. Without a hub, it sleeps.
- **The Claude Code connection:** the settings `fredo setup` adds, so Claude
  Code sends everything to the hub.

`fredo` starts the hub and opens the pet together.

## What you get

- **Permissions.** When Claude Code asks to run a command or edit a file, the
  question opens on Fredo. Click Approve or Reject. You can also answer in the
  terminal as usual; then the question leaves Fredo. Fredo never approves or
  rejects anything on its own.
- **Questions with options.** When Claude asks you to choose, the options are
  buttons on Fredo.
- **"Done" and "I need you".** When Claude finishes a turn of 30 seconds or
  more, or needs your input, Fredo shows a card and calls for your attention.
- **The mailbox.** Questions and cards wait in Fredo's mailbox. A badge on its
  head shows how many there are. Click the head to open them, and drag sideways to move
  between them.
- **MCP tools.** Claude Code can use `fredo_show`, `fredo_ask` and the other
  `fredo_*` tools to show you something or ask you for a decision.
- **Ask Fredo** (Mac). Click the pet's face, or right-click and choose
  "Preguntarle a Fredo", and type a question. Claude Code answers on the pet,
  with your own Claude Code settings and connectors. It uses your Claude
  sign-in, never an API key. "Responder" continues the conversation. After two
  hours without questions, the next one starts a new conversation.

The pet's labels are in Spanish for now. Right-click the pet for its menu:
apps, the mailbox, settings (size and opacity at rest, and which AI answers
your questions) and "Cerrar Fredo".

To close the pet, right-click it and choose "Cerrar Fredo". The hub keeps
running, so Claude Code's prompts still reach the mailbox; `fredo pet` opens
the pet again. Ctrl+C in the terminal where `fredo` runs, or closing that
terminal, closes the hub and the pet it opened. The pet has no Dock icon, so Cmd+Q doesn't apply.

## Commands

| Command | What it does | When |
| --- | --- | --- |
| `fredo setup` | Connects Claude Code to Fredo | Once, after installing |
| `fredo` | Starts the hub and opens the pet (Mac) or the browser | Every day |
| `fredo pet` | Opens only the pet; it wakes up when a hub runs | After closing the pet, while the hub runs |
| `fredo --no-sim` | Starts only the hub | Prompts without the pet, or with the Fredo robot |
| `fredo --sim` | Starts the hub and opens Fredo in the browser, also on a Mac | To try the browser version |
| `fredo status` | Checks the hub, the pet or robot, the MCP server and the hooks | When something doesn't arrive |
| `fredo uninstall` | Removes what `fredo setup` added | Before uninstalling |

`usefredo` is another name for the same command, so `npx usefredo setup`
works too.

## Good to know

- The hub listens only on `http://127.0.0.1:7777`, on your own computer. Set
  `FREDO_PORT` to change the port. It serves the browser version at `/robot/`.
- The desk robot connects over Wi-Fi, through a separate encrypted port that
  only paired robots can use. On the robot, open **Configuración → Conexión →
  Computadora**, then run the `fredo pair` command it shows. `fredo unpair`
  forgets every robot. On a Mac, allow your terminal under **System Settings →
  Privacy & Security → Local Network**.
- Fredo keeps its mailbox, paired robots and settings in `~/.fredo`.
- If a hub is already running, `fredo` reuses it.
- If you reinstall Fredo or move it, run `fredo setup` again.
- `FREDO_LANG=en` or `FREDO_LANG=es` sets the language of Fredo's cards.
  By default it follows your system.
- If something doesn't arrive on Fredo, `fredo status` says which part is
  missing.

## Uninstall

```sh
fredo uninstall
npm uninstall -g usefredo
```

`fredo uninstall` removes the MCP server and the hooks from Claude Code. Delete
`~/.fredo` to remove Fredo's data too.

## From a checkout

To work on Fredo itself, see the repository's README. From the repository
root, `npm install` and `npm link -w @fredo/cli` put `fredo` in your terminal,
running the TypeScript sources. `npm run pack:usefredo` builds this package and
`npm run pack:pet` the Mac pet.

## License

MIT. Bundled third-party code keeps its notices in `THIRD_PARTY_NOTICES.md`.
