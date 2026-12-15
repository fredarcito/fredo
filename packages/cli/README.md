# @fredo/cli — the `fredo` command

`fredo` starts the hub (and the simulator when no robot is connected); `fredo setup`
connects Claude Code to Fredo in every project (MCP server via `claude mcp add
--scope user`, hooks merged into `~/.claude/settings.json`); `fredo uninstall`
takes out exactly what setup added; `fredo status` reports hub, robot and Claude
Code. For now it runs from a checkout: `npm link -w @fredo/cli`.
