# Firmware (planned)

C firmware for the Waveshare ESP32-S3-Touch-AMOLED-1.75C (466×466 round AMOLED),
rendering the face with LVGL.

The firmware reads `packages/face/spec/face.json`: every value there is plain data
(px on a 404×404 canvas, degrees, ms, hex colors, shape kinds) so it can be ported
to LVGL without parsing CSS. The 404 canvas is scaled to the 466 panel. The rules
that are not data live in `packages/face/src/compute.ts` and must be ported 1:1.
