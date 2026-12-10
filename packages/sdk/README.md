# @fredo/sdk (planned)

TypeScript SDK to drive Fredo from code: `robot.face('happy')`,
`robot.show({ title, mood })`, `await robot.ask(question, { detail })`,
`robot.ring({ value, label })`, `robot.list({ title, items })`,
`await robot.record()`, `robot.focus({ minutes })`.

It will talk to the robot (or to `@fredo/virtual`) over the HTTP API, and will be
exposed to agents through an MCP server. Content is sent as data; the face engine
(`@fredo/face` / firmware) decides how it looks.
