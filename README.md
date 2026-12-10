# Fredo

Fredo is a desk robot that assists developers and knowledge workers. It runs on a
Waveshare ESP32-S3-Touch-AMOLED-1.75C (round 466×466 AMOLED). Fredo shows an
expressive face and morphs it into UI components: cards, questions with buttons,
progress, lists, recording and focus mode.

## Layout

| Path | What |
| --- | --- |
| `packages/face` | Face spec (`spec/face.json`) + TypeScript engine (compute, DOM renderer, `Face`, demo) |
| `packages/protocol` | Message contract: zod schemas, TypeScript types and JSON Schema (`schema/protocol.json`) |
| `packages/virtual` | Virtual robot in the browser (planned) |
| `packages/hub` | Local Node service: HTTP API for callers, WebSocket for robots |
| `packages/sdk` | `@fredo/sdk` TypeScript client (planned) |
| `packages/mcp` | MCP server (planned) |
| `packages/hooks` | Integrations, starting with Claude Code `PermissionRequest` (planned) |
| `firmware` | ESP32-S3 firmware in C with ESP-IDF and LVGL (planned) |
| `design` | `fredo-cara-prototipo.html` (approved prototype, open it directly) and `prototipo-cara.dc.html` (its source, with every value in `renderVals()`) |

See `docs/plan.md` for the steps and `CLAUDE.md` for how we work.

## Languages

Code, comments and docs are in English. Everything the robot or the demo shows to
people is localized: English (`en`) and Spanish (`es`).

## Commands

```sh
npm install
npm run demo         # face demo with the prototype's controls
npm test             # unit tests (vitest)
npm run typecheck
```
