# Fredo

Use the macOS native simulator for all interactive work. Keep the browser
demo and virtual web robot off unless the user explicitly requests them.
Implement reusable UI in `firmware/components/fredo_ui` for both macOS and ESP32-S3.

For live views, reuse the local hub and the running native window. Check
`http://127.0.0.1:7777/robots` for `Fredo native LVGL`. Start missing processes
with `npm run hub` and `npm run native` respectively. Send the view through
the project's `fredo_view` MCP tool. Avoid launching a new window per request.
