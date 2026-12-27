Fredo's local service: HTTP API for callers and WebSocket for robots (virtual or board). Cards (`POST /show`) and questions (`POST /ask`) wait in the mailbox (`src/inbox.ts`, `GET /inbox`; cards kept in `~/.fredo/inbox.json`), which robots get whole; questions wait with no time limit, kept alive by a space every 30 s. Experimental: `POST /view`, and saved modules as JSON files in `~/.fredo/modules` (`GET/POST /modules`, `DELETE /modules/:id`; `FREDO_HOME` moves the folder).

### Talking to a robot

A robot sends what the person says as binary messages (Opus packets, mono, 60 ms each) and ends with
`{"type":"talk","state":"end"}`, or `cancel`. `src/talk.ts` passes it to `fredo-listen`, a
small program the Mac app carries (`packages/desktop/listen`, macOS 26; `FREDO_LISTEN` points to another), asks who the
person chose and shows the answer on that robot. The sound is never written down and the log has
no words. Only a robot that may answer for the person can talk for them.

Meanwhile that robot gets `working` messages: what was heard, then what the agent is doing
(only Claude Code tells: `stepOf` in `src/warm.ts`), and one with `on: false` at the end.
`{"type":"talk","state":"stop"}` drops the question.

### Away from home (EXPERIMENTAL)

`src/relay.ts`: if the person turns on "Usar fuera de casa", the hub waits for each paired board
in the relay (`packages/relay`) too, and joins what comes to the port of the local network, so
the same key and the same checks apply. The board learns the relay's address with a `relay`
message, at home. A Mac that is plugged in stays awake meanwhile. The choice is in
`~/.fredo/relay.json`; `GET` and `POST /away/settings` need the app's key.

### Fredo's voice

`src/voice.ts` reads the answer aloud on the board the person talked to, and speaks in the
call to their phone. It runs ZONOS3-Mini on this computer (Apple silicon), as a separate
program that loads while the person talks, takes some 2 GB, and closes after two minutes. The
model and its Python (1.6 GB, `src/voice-files.ts`) go to `~/.fredo/voice` when the person asks
for them in the app, and the choice to `~/.fredo/voice.json`. What he says is not what he shows:
`src/aloud.ts` puts symbols, prices, versions and English words as they sound, and
`zyphra-textnorm` the numbers. The board gets Opus packets between two `voice`
messages; `{"type":"talk","state":"hush"}` silences him. After ten seconds without an answer
he asks for a moment, once. Off, or without the voices, he only writes, and the call uses the Mac's voice.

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
This uses who the person chose and broadcasts the resulting view via Fredo MCP to all connected robots. Private data requires an agent with access to the source. Codex (`src/codex.ts`) goes with the person's own settings, permissions, connectors and ChatGPT apps; what it asks leave for, and any change an app would make, goes to the mailbox as a question, whole. Hermes goes with the tools the person gave it, and does not run by itself what it finds dangerous. Only the conversation that answers while a task is under way is limited to reading. All three keep their conversation for a day, also after the hub restarts. Codex is looked for in the PATH and then inside the ChatGPT app.

The assistant requests localized text, a catalog view or a collection. Claude Code uses structured output. Lists support up to 24 rows within the 8192-byte view budget. Drag or use the wheel to scroll, tap a row for details and tap again to return. The desktop keeps a plain answer as a fallback if the layout does not fit.

Notes and reminders (experimental, `src/notes.ts`) are kept in `~/.fredo/notes.json`. The agent that answers turns the sentence into an order, and the hub carries it out. Try it with your agent: `npm run demo:notes`, or with your own sentences: `npm run demo:notes -- "Recordame mañana a las 9 regar"`. `FREDO_AGENT=codex` asks another one.

Routines and follow-ups (experimental, `src/routines.ts`) are kept in `~/.fredo/routines.json`. The agent turns the sentence into an order; when the time comes the hub asks the same agent to do it, in a conversation that begins with the diary of the matter, and tells the person with a card only if there is news. `GET /routines` and `POST /routines/pause|resume|forget|restore|now` need the desktop app's key. Try it with your agent, on a hub of its own: `npm run demo:routines`.

Memory (experimental, `src/memory.ts`) is kept in `~/.fredo/memory.json` and is the same whoever answers. Three minutes after the last question, the agent that answers turns what the person said into a few facts and a short diary of the day. It goes along with the questions asked by voice or with the desktop app's key; `POST /assistant/question` without the key neither gets it nor teaches it.
