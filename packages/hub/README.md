Fredo's local service: HTTP API for callers and WebSocket for robots (virtual or board). Cards (`POST /show`) and questions (`POST /ask`) wait in the mailbox (`src/inbox.ts`, `GET /inbox`; cards kept in `~/.fredo/inbox.json`), which robots get whole; questions wait with no time limit, kept alive by a space every 30 s. Experimental: `POST /view`, and saved modules as JSON files in `~/.fredo/modules` (`GET/POST /modules`, `DELETE /modules/:id`; `FREDO_HOME` moves the folder).

### Talking to a robot

A robot sends what the person says as binary messages (Opus packets, mono, 60 ms each) and ends with
`{"type":"talk","state":"end"}`, or `cancel`. `src/talk.ts` passes it to `fredo-listen`, a
small program the Mac app carries (`packages/desktop/listen`, macOS 26; `FREDO_LISTEN` points to another), asks who the
person chose and shows the answer on that robot. The sound is never written down and the log has
no words. Only a robot that may answer for the person can talk for them.

### Who answers

`src/assistant.ts` keeps a list of up to 12, each a program the person already uses with
their account (`claude`, `codex` or `hermes`; `src/programs.ts`), with a model and a name.
Only from 127.0.0.1:

- `GET /assistant/agents`: the list with the state of each one and the model it is `using`,
  who is `selected`, and the `programs` there are (Hermes, once per profile).
- `POST /assistant/agents` `{assistants?, selected?}` changes the list, the choice or both.
- `GET /assistant/models?agent=hermes&profile=work`: the `models` that program offers and the
  `current` one: the one the person uses there, which answers unless they choose another here.

How much each one thinks (its effort) is also what the person set in that program; without
anything set, the program's own default for that model.

Robots get `{"type":"assistants","assistants":[{id,name,model}],"selected":id}` when they connect
and when it changes, and choose with `{"type":"assistant","id":…}` (EXPERIMENTAL).

### Direct questions

With the local hub and native simulators running, try
`npm run demo:components -- --question "Mostrame mis PRs abiertos en GitHub"`.
This uses who the person chose and broadcasts the resulting view via Fredo MCP to all connected robots. Private data requires an agent with access to the source. Codex runs isolated without shell tools.

The assistant requests localized text, a catalog view or a collection. Claude Code uses structured output. Lists support up to 24 rows within the 8192-byte view budget. Drag or use the wheel to scroll, tap a row for details and tap again to return. The desktop keeps a plain answer as a fallback if the layout does not fit.
