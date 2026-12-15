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

## Install

```sh
npm install -g usefredo
fredo setup
fredo
```

1. `npm install -g usefredo` installs the `fredo` command. On a Mac, npm also
   installs the pet (`@usefredo/pet-darwin`).
2. `fredo setup` connects Claude Code to Fredo, for all your projects. It
   registers Fredo's MCP server and adds Fredo's hooks to
   `~/.claude/settings.json`, leaving your other settings alone. Run it once.
3. `fredo` starts Fredo's local service (the hub) and opens the pet. Keep that
   terminal open: Ctrl+C, or closing the terminal, closes the hub and the pet.

Then start a new Claude Code session, so it picks up the changes.

Install it globally rather than with `npx`. `setup` saves the paths of the
installed files in Claude Code's settings, and npx keeps its files in a cache
that npm can clear at any time. To try Fredo once without installing it,
`npx usefredo` works.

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

```sh
fredo              # start the hub; with no robot, open the pet (Mac) or the browser
fredo --sim        # open the browser version, also on a Mac
fredo --no-sim     # start only the hub
fredo pet          # open only the Mac pet; it wakes up when a hub runs
fredo setup        # connect Claude Code to Fredo
fredo status       # check the hub, the robot or pet, the MCP server and the hooks
fredo uninstall    # remove what setup added
```

`usefredo` is also a command name for the same thing, so `npx usefredo setup`
works too.

## Good to know

- The hub listens only on `http://127.0.0.1:7777`, on your own computer. Set
  `FREDO_PORT` to change the port. It serves the browser version at `/robot/`.
- Fredo keeps its mailbox and settings in `~/.fredo`.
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
