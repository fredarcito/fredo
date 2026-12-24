Fredo's local service: HTTP API for callers and WebSocket for robots (virtual or board). Cards (`POST /show`) and questions (`POST /ask`) wait in the mailbox (`src/inbox.ts`, `GET /inbox`; cards kept in `~/.fredo/inbox.json`), which robots get whole; questions wait with no time limit, kept alive by a space every 30 s. Experimental: `POST /view`, and saved modules as JSON files in `~/.fredo/modules` (`GET/POST /modules`, `DELETE /modules/:id`; `FREDO_HOME` moves the folder).

### Talking to a robot

A robot sends what the person says as binary messages (Opus packets, mono, 60 ms each) and ends with
`{"type":"talk","state":"end"}`, or `cancel`. `src/talk.ts` passes it to `fredo-listen`, a
small program the Mac app carries (`packages/desktop/listen`, macOS 26; `FREDO_LISTEN` points to another), asks the selected
agent and shows the answer on that robot. The sound is never written down and the log has
no words. Only a robot that may answer for the person can talk for them.

### Direct questions

With the local hub and native simulators running, try
`npm run demo:components -- --question "Mostrame mis PRs abiertos en GitHub"`.
This uses the selected agent and broadcasts the resulting view via Fredo MCP to all connected robots. Private data requires an agent with access to the source. Codex runs isolated without shell tools.

The assistant requests localized text, a catalog view or a collection. Claude Code uses structured output. Lists support up to 24 rows within the 8192-byte view budget. Drag or use the wheel to scroll, tap a row for details and tap again to return. The desktop keeps a plain answer as a fallback if the layout does not fit.
