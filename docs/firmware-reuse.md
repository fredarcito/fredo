# Firmware de Fredo: qué reusamos

Resultado del Paso F0. Es solo investigación, sin código. Revisado el 10 de diciembre de 2026: las versiones cambian rápido, así que confirmalas antes de fijarlas.

## Resumen

- **XiaoZhi ya soporta nuestra placa.** `78/xiaozhi-esp32` tiene la carpeta `main/boards/waveshare/esp32-s3-touch-amoled-1.75/`, que compila dos variantes: la 1.75 y la **1.75C**. Ahí están confirmados los chips y los pines.
- **Waveshare publica un BSP para la 1.75C** en el registro de componentes de Espressif: `waveshare/esp32_s3_touch_amoled_1_75c`.
- **`espressif/esp_xiaozhi` no nos sirve.** Es un cliente del chat de XiaoZhi, apunta a la nube `xiaozhi.me` y habla el protocolo de ellos, no el nuestro.
- **Propuesta:** armar el firmware con componentes de Espressif y de Waveshare como dependencias, y usar XiaoZhi como referencia de pines, inicialización y flujos (Wi-Fi, OTA y audio). Solo copiaríamos código puntual, con su aviso MIT.
- **La cara en la placa:** un script genera tablas en C a partir de `face.json`, y un port en C de `computeFace` corre igual en el simulador de LVGL en la Mac y en la placa.

## La placa: chips confirmados

| Pieza | Chip | Fuente |
|---|---|---|
| MCU | ESP32-S3R8, 8 MB de PSRAM | [docs de Waveshare 1.75C][ws-175c] |
| Flash | 32 MB | [docs de Waveshare 1.75C][ws-175c] |
| Pantalla | CO5300, AMOLED 466×466 por QSPI | [clase de la placa en XiaoZhi][xz-board-cc] |
| Táctil | CST9217 por I2C | [clase de la placa en XiaoZhi][xz-board-cc] |
| Energía | AXP2101 (I2C 0x34) | [clase de la placa en XiaoZhi][xz-board-cc] |
| Audio de salida | ES8311 y amplificador en GPIO46 | [config.h en XiaoZhi][xz-config-h] |
| Micrófonos | ES7210, dos micrófonos | [config.h en XiaoZhi][xz-config-h] |
| IMU | QMI8658 | [docs de Waveshare 1.75C][ws-175c] |

Pines de la 1.75C según XiaoZhi: I2C en SDA 15 y SCL 14; I2S con BCLK 9, WS 45, DIN 10 y DOUT 8; MCLK en GPIO16; reset del táctil en GPIO2. La 1.75 común usa GPIO42 y GPIO40 para esos dos últimos. El expansor TCA9554 solo se inicializa en la 1.75 común. Fuente: [config.h][xz-config-h].

### Contradicciones con `CLAUDE.md` que hay que revisar

- **RTC:** `CLAUDE.md` dice que la placa no tiene RTC, pero la página de la 1.75C en Waveshare lo lista como presente. La 1.75 común tiene un PCF85063. Hay que confirmarlo en el esquemático (página Resources de Waveshare).
- **microSD:** la 1.75C no la lista, y la 1.75 común sí la tiene. Coincide con `CLAUDE.md`.
- **Flash:** XiaoZhi usa por defecto una tabla de particiones de 16 MB (`partitions/v2/16m.csv`). Para aprovechar los 32 MB hace falta una tabla propia. Fuente: [custom-board.md][xz-custom-board].

## Qué tomamos de dónde

| Pieza | De dónde | Cómo entra | Qué adaptar |
|---|---|---|---|
| Soporte de la placa (pantalla, táctil, energía) | BSP `waveshare/esp32_s3_touch_amoled_1_75c` ([registro][ws-bsp]), con `espressif/esp_lcd_co5300` y `waveshare/esp_lcd_touch_cst9217` | Dependencia | Verificar que el BSP de la 1.75C trae los pines de arriba; si no, tomarlos del `config.h` de XiaoZhi |
| LVGL y su integración | `lvgl/lvgl` ~9.5 y `espressif/esp_lvgl_port` ~2.9, las mismas versiones que XiaoZhi ([manifiesto][xz-manifest]) | Dependencia | Tamaño de buffers y el `rounder_cb` del CO5300 (ver "Riesgos") |
| Audio (códecs) | `espressif/esp_codec_dev` ~1.6 | Dependencia | Inicialización de ES8311 + ES7210 como en `BoxAudioCodec` de XiaoZhi |
| Opus | `espressif/esp_audio_codec` ~2.5 | Dependencia | XiaoZhi usa 16 kHz mono y tramas de 60 ms ([websocket.md][xz-ws]); arrancamos con eso |
| Cancelación de eco y palabra de activación | `espressif/esp-sr` 2.4.x (AFE y WakeNet) | Dependencia | XiaoZhi hace el AEC en la placa (`CONFIG_USE_DEVICE_AEC=y` en la 1.75C). Falta elegir la palabra de activación (ver "Licencias") |
| Configuración del Wi-Fi | `78/esp-wifi-connect` ~4.0: punto de acceso `Xiaozhi-xxxxxx` con página en 192.168.4.1 | Dependencia | Cambiar el nombre de la red y los textos a Fredo |
| OTA | `esp_https_ota` de ESP-IDF, con el flujo de XiaoZhi como referencia: la placa consulta una URL y la respuesta trae la versión, la URL del firmware y la del WebSocket ([ota.md][xz-ota]) | ESP-IDF, y el flujo copiado o reescrito | La URL apunta al hub |
| Cliente WebSocket | `espressif/esp_websocket_client` | Dependencia | Habla nuestro contrato (`packages/protocol`), no el de XiaoZhi |
| MCP en la placa | No hace falta | — | En Fredo el MCP vive en el hub (`packages/mcp`); la placa solo habla el contrato |

**Por qué no usamos XiaoZhi entero como dependencia:** es una aplicación monolítica (`main/` con `boards/`, `audio/`, `protocols/` y `display/`), no un componente. Su protocolo y su flujo de activación están pensados para su nube. Lo que nos sirve son las piezas que ellos mismos toman del registro (las de la tabla) y su conocimiento de la placa.

**Por qué no usamos `espressif/esp_xiaozhi`** ([registro][esp-xz]): es un cliente del flujo voz → LLM → voz de XiaoZhi. Su README solo documenta la conexión con `xiaozhi.me` y no explica cómo apuntarlo a otro servidor. Además pide que la aplicación provea el audio y la placa, que es justo lo que necesitamos resolver.

### Versión de ESP-IDF

| Proyecto | Pide |
|---|---|
| XiaoZhi | ≥ 6.0.1; recomienda la rama `release/v6.1` ([README][xz]) |
| Ejemplos de Waveshare | validados en v5.5.5 y v6.0.2 ([repo][ws-repo]) |
| `esp_xiaozhi` | ≥ 5.5 |

Propuesta: **ESP-IDF 6.0.x**, la versión que XiaoZhi soporta y Waveshare validó. Pasar a 6.1 cuando Waveshare la valide.

## La cara en LVGL

### Simulador en la Mac
- Usar el puerto oficial de LVGL para PC con SDL2 y CMake: [`lv_port_pc_vscode`][lv-pc] ([guía para macOS][lv-macos]).
- La ventana simula la pantalla redonda de 466×466, con el mismo `lv_conf.h` que la placa.
- El código de la cara no incluye nada de ESP-IDF. Una capa fina resuelve pantalla, táctil y reloj en cada plataforma, así que el mismo código compila en el simulador y como componente de ESP-IDF.

### Cómo llega `face.json` a C
1. **Un script en Node** (`packages/face/scripts/gen-c.ts`) lee `face.json` y genera `face_spec.h` y `face_spec.c`: tablas constantes con la geometría por emoción, los componentes, los colores y los tiempos. La placa no necesita parsear JSON en tiempo de ejecución.
2. **Un port en C de `computeFace`** (`face_compute.c`) aplica las mismas reglas que `compute.ts`: la pupila según el párpado, sleepy, los ojos ocultos en content y starry, etc.
3. **Un test cruzado:** el script exporta los resultados de `computeFace` en TypeScript para un conjunto de estados, y un test en C los compara contra `face_compute.c`. Si alguien cambia una de las dos versiones sin la otra, el test falla.

Así `face.json` sigue siendo la única fuente de verdad. El XML de LVGL no sirve para esto: en la 9.5 salió de LVGL libre y ahora vive en LVGL Pro, con otra licencia ([changelog 9.5][lv-changelog]).

### Cada parte de la cara en LVGL 9.5

| Parte | En LVGL | Riesgo |
|---|---|---|
| Ojos, pupilas, cejas y barras | `lv_obj` con radio, animado con `lv_anim` | Bajo |
| Curva de resorte `cubic-bezier(.34,1.28,.64,1)` | `lv_anim_path_custom_bezier3` con los mismos cuatro valores; el `1.28` da el rebote | Bajo; confirmar la firma en `lv_anim.h` |
| Degradado de los ojos (neón) | `lv_grad` en el estilo | Medio: cuesta CPU. Si no alcanza, color plano |
| Brillo (capa opcional) | Sombra de la 9.5 o un sprite pre-renderizado | Medio-alto: una sombra animada en 466×466 es cara. Está apagada por defecto |
| Párpados que tapan el ojo | Hijo recortado por el ojo, o un canvas | Medio: no confirmé la API de máscaras de la v9 |
| Bocas curvas, estrellas, engranajes y chispas | `lv_vector` (ThorVG) o imágenes pre-renderizadas | Medio: hay reportes de que ThorVG no compila bien en ESP-IDF ([foro][lv-thorvg]) |
| Anillo de progreso | `lv_arc` | Bajo |
| Textos con "…" y "Ver más" | `lv_label` con `LV_LABEL_LONG_DOT`, fuentes convertidas con `lv_font_conv` | Bajo; las fuentes ocupan flash según tamaños y caracteres |
| Parpadeo, pulso y latido | `lv_anim` con repetición | Bajo |

## Riesgos y cosas a medir con la placa

- **Cuadros por segundo:** no encontré mediciones confiables para esta pantalla. Hay que medirlo (es el paso 5 de la Fase 1).
- **Buffers:** según las pruebas de Espressif, un buffer de menos del 10 % de la pantalla rinde mal y más del 25 % no suma. Rinden mejor en RAM interna que en PSRAM ([esp_lvgl_port][lv-perf]). Arrancar con un buffer parcial en RAM interna.
- **Alineación del CO5300:** los ejemplos usan un `rounder_cb` que alinea las áreas a coordenadas pares. No lo confirmé en la hoja del chip; copiarlo del ejemplo de Waveshare.
- **Ejemplos de Waveshare:** el repo de ejemplos es de la 1.75 común, no de la 1.75C, y tiene issues abiertos (por ejemplo, el demo de LVGL se cuelga, [#6][ws-issues]). Para pines, confiar en el `config.h` de XiaoZhi y en el BSP de la 1.75C.

## Licencias

| Pieza | Licencia | Obligación |
|---|---|---|
| XiaoZhi (`78/xiaozhi-esp32`) | MIT, "Copyright (c) 2025 Shenzhen Xinzhi Future Technology Co., Ltd." y "Copyright (c) 2025 Project Contributors" ([LICENSE][xz-license]) | Si copiamos código, mantener el aviso y registrarlo en `THIRD_PARTY_NOTICES.md` |
| Ejemplos de Waveshare (1.75) | Apache-2.0 | Aviso y registro de cambios si copiamos código |
| BSP de la 1.75C | No figura en la página del registro | Confirmar antes de publicar |
| Componentes de Espressif y LVGL | Apache-2.0 y MIT | Avisos en `THIRD_PARTY_NOTICES.md` |
| Modelos de palabra de activación (ESP-SR) | Algunos modelos son de uso comercial libre; una palabra propia tiene un costo único ([Espressif][esp-sr-wake]) | Confirmar con Espressif antes de vender |
| Fuentes (Space Grotesk, Inter, JetBrains Mono) | SIL Open Font License 1.1 (de memoria, sin verificar en esta investigación) | Incluir la licencia de cada fuente |
| `78/xiaozhi-fonts` y los componentes de emojis de XiaoZhi | No confirmada | No los necesitamos: la cara es nuestra |

Por ahora no copiamos código de nadie, así que `THIRD_PARTY_NOTICES.md` no cambia.

## Decisiones para el usuario

1. **¿C o C++?** `CLAUDE.md` dice "C con ESP-IDF". XiaoZhi y `esp-wifi-connect` están en C++. Propuesta: nuestro código en C, y aceptar componentes de terceros en C++ como dependencias. ESP-IDF los mezcla sin problema.
2. **¿Qué palabra de activación?** Una de las que ESP-SR trae libres, o una propia ("Fredo"), que tiene costo.
3. **RTC:** confirmar con el esquemático si la 1.75C tiene RTC, y corregir `CLAUDE.md` si hace falta.
4. **ESP-IDF 6.0.x** como versión base.

## Lo que no pude confirmar

La firma exacta de las funciones de curvas y de las líneas de tiempo de animación en LVGL; la API de máscaras de la v9; si el CO5300 exige áreas pares; DMA desde PSRAM por QSPI; los cuadros por segundo reales; la licencia del BSP de la 1.75C y de los activos de XiaoZhi; el RTC de la 1.75C.

[ws-175c]: https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.75C
[ws-bsp]: https://components.espressif.com/components/waveshare/esp32_s3_touch_amoled_1_75c
[ws-repo]: https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75
[ws-issues]: https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75/issues
[xz]: https://github.com/78/xiaozhi-esp32
[xz-board-cc]: https://github.com/78/xiaozhi-esp32/blob/main/main/boards/waveshare/esp32-s3-touch-amoled-1.75/esp32-s3-touch-amoled-1.75.cc
[xz-config-h]: https://github.com/78/xiaozhi-esp32/blob/main/main/boards/waveshare/esp32-s3-touch-amoled-1.75/config.h
[xz-custom-board]: https://github.com/78/xiaozhi-esp32/blob/main/docs/custom-board.md
[xz-manifest]: https://github.com/78/xiaozhi-esp32/blob/main/main/idf_component.yml
[xz-ws]: https://github.com/78/xiaozhi-esp32/blob/main/docs/websocket.md
[xz-ota]: https://github.com/78/xiaozhi-esp32/blob/main/docs/ota.md
[xz-license]: https://github.com/78/xiaozhi-esp32/blob/main/LICENSE
[esp-xz]: https://components.espressif.com/components/espressif/esp_xiaozhi
[esp-sr-wake]: https://docs.espressif.com/projects/esp-sr/en/latest/esp32/wake_word_engine/ESP_Wake_Words_Customization.html
[lv-pc]: https://github.com/lvgl/lv_port_pc_vscode
[lv-macos]: https://lvgl.io/docs/open/integration/pc/macos.mdx
[lv-changelog]: https://lvgl.io/docs/open/9.5/CHANGELOG
[lv-thorvg]: https://forum.lvgl.io/t/lvgl-build-with-vector-graphic-support/14544
[lv-perf]: https://github.com/Lzw655/esp-bsp/blob/master/components/esp_lvgl_port/docs/performance.md
