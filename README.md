# Fredo

Fredo is a desk robot that assists developers and knowledge workers. It runs on a
Waveshare ESP32-S3-Touch-AMOLED-1.75C (round 466×466 AMOLED). Fredo shows an
expressive face and morphs it into UI components: cards, questions with buttons,
progress, lists, recording and focus mode.

## Layout

| Path | What |
| --- | --- |
| `packages/face` | Face spec (`face.json`) + TypeScript engine (compute, DOM renderer, `Face` class, demo) |
| `packages/sdk` | TypeScript SDK (planned) |
| `packages/virtual` | Virtual robot for development without hardware (planned) |
| `packages/hooks` | Integrations, starting with Claude Code `PermissionRequest` approvals (planned) |
| `firmware` | ESP32-S3 firmware in C with LVGL (planned) |
| `design` | Approved design prototypes (source of truth) |

## Languages

Code, comments and docs are in English. Everything the robot or the demo shows to
people is localized: English (`en`) and Spanish (`es`).

## Commands

```sh
npm install
npm run demo         # face demo with the prototype's controls
npm test             # unit tests (vitest)
npm run typecheck
npm run screenshots  # Playwright captures: prototype vs. demo
```
