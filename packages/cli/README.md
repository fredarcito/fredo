# usefredo

Run Fredo's local hub and the same C++ interface as the device, compiled to
WebAssembly. Requires Node.js 22.6 or later with npm. Claude Code's `claude`
command is required for the Claude integration.

## From a release

Before npm publication, install the supplied archive in a project with
`npm install ./usefredo-0.1.0.tgz`. Run these commands from that project.
After publication, npx can fetch the package directly.

```sh
npx usefredo setup       # register Claude Code's MCP server and hooks
npx usefredo             # start the hub; with no robot, open the pet (Mac) or the simulator
npx usefredo --sim       # open the browser simulator, also on a Mac
npx usefredo --no-sim    # start only the hub
npx usefredo pet         # open the Mac pet
npx usefredo status      # check the hub, robots, MCP and hooks
npx usefredo uninstall   # remove Fredo's Claude Code integration
```

On macOS, npm also installs `@fredo/pet-darwin`: Fredo's floating pet, the
same interface as the device in a native window (macOS 13 or later). Ctrl+C
closes the pet together with the hub this command started.

The hub listens on `http://127.0.0.1:7777`. It serves the simulator at
`/robot/` and its WebSocket at `/ws`. Set `FREDO_PORT` to change the port.
Keep the terminal open. Ctrl+C stops a hub started by this command. If the
hub is already running, the CLI reuses it.

`setup` registers the stdio MCP server via `claude mcp add --scope user`
and merges hooks into `~/.claude/settings.json`. Start a new Claude Code
session afterward. The entries use absolute paths to the installed JavaScript.
If you move the installation or clear npx's cache, repeat setup.
Running setup again replaces earlier Fredo hooks, including checkout paths.
Uninstall removes the integration and leaves the npm package and Fredo data
in place.

## From a checkout

From the repository root, run `npm install` and `npm link -w @fredo/cli`.
Use `fredo` in place of `npx usefredo`. The linked CLI runs the TypeScript
sources. Build fresh simulator assets with `npm run build -w @fredo/virtual`
after changing the web client.

- `npm run demo:usefredo` builds and starts the distributable CLI.
- `npm run pack:usefredo` builds the browser assets, bundles the Node entry
  points with esbuild and creates `packages/cli/dist/usefredo-<version>.tgz`.
  The generated package contains all runtime code and third-party notices.
  The workspace keeps its development name `@fredo/cli`.

## License

MIT. Bundled third-party code keeps its notices in `THIRD_PARTY_NOTICES.md`.
