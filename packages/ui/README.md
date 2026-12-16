# @fredo/ui (experimental)

The catalog exposes four layouts and 26 components through Fredo's MCP tools and
the `fredo://catalog` and `fredo://catalog/schema.json` resources. The same Zod
definitions validate live views and saved modules. Controls keep their state
while the view is open. Changing a toggle or a slider does not change system settings.

With the local hub and the native pet running, use `npm run demo:components`
to play 13 native gallery examples through `fredo_view`. Pass a component name
to leave one view open, e.g. `npm run demo:components -- slider`.

- Meters and controls include `progressRing`, `gauge`, `counter`, `timer`, `toggle` and `slider`.
- Charts include `barChart`, `donutChart` and `waveform`.
- Other views include `calendar`, `timeline`, `carousel`, `qrCode` and `checklist`.

See [the gallery](../../firmware/native/gallery) for complete JSON examples.
