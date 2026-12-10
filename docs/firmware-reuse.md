# Firmware de Fredo: qué reusamos

Resultado del Paso F0. Es solo investigación, sin código. Revisado el 10 de diciembre de 2026: las versiones cambian rápido, así que confirmalas antes de fijarlas.

## Resumen

- **XiaoZhi ya soporta nuestra placa.** `78/xiaozhi-esp32` tiene la carpeta `main/boards/waveshare/esp32-s3-touch-amoled-1.75/`, que compila dos variantes: la 1.75 y la **1.75C**. Ahí están confirmados los chips y los pines.
- **Waveshare publica un BSP para la 1.75C** en el registro de componentes de Espressif: `waveshare/esp32_s3_touch_amoled_1_75c`.
- **`espressif/esp_xiaozhi` no nos sirve.** Es un cliente del chat de XiaoZhi, apunta a la nube `xiaozhi.me` y habla el protocolo de ellos, no el nuestro.
- **Propuesta (camino B):** copiar de XiaoZhi el servicio de audio, la inicialización de la placa y la descarga de OTA, que ya funcionan en esta placa; usar como dependencias los mismos componentes que usa XiaoZhi (Wi-Fi, LVGL, códecs, ESP-SR); y escribir nosotros solo lo propio: la cara, el cliente del contrato y la aplicación. Implica escribir el firmware en C++, como XiaoZhi.
- **La cara en la placa:** un script genera tablas en C a partir de `face.json`, y un port de `computeFace` corre igual en el simulador de LVGL en la Mac y en la placa.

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

- **RTC:** `CLAUDE.md` dice que la placa no tiene RTC, pero la página de la 1.75C en Waveshare lo lista como presente, y el README de la placa en XiaoZhi también lo menciona. La 1.75 común tiene un PCF85063. Hay que confirmarlo en el esquemático (página Resources de Waveshare).
- **microSD:** la 1.75C no la lista, y la 1.75 común sí la tiene. Coincide con `CLAUDE.md`.
- **Flash:** XiaoZhi usa por defecto una tabla de particiones de 16 MB (`partitions/v2/16m.csv`). Para aprovechar los 32 MB hace falta una tabla propia. Fuente: [custom-board.md][xz-custom-board].

## Qué tomamos de dónde

Medí el código de XiaoZhi (commit `aef367f`, 8 de diciembre de 2026) para ver qué se puede separar. Hay tres caminos:

| Camino | Qué es | Veredicto |
|---|---|---|
| A. Solo dependencias | Componentes del registro; la unión la escribimos nosotros | Reescribe el audio y la inicialización de la placa, que XiaoZhi ya resolvió. Va contra la regla de reusar |
| **B. Copiar módulos** | Copiar los módulos sueltos de XiaoZhi que nos sirven y escribir el resto | **Recomendado** |
| C. Fork de XiaoZhi | Tomar el proyecto entero y reemplazar lo que no sirve | Lo que habría que reemplazar (aplicación, pantalla y protocolo, unas 10.000 líneas) es justo el centro del proyecto, y cargaríamos con 146 placas, el chat y su nube |

### Camino B, módulo por módulo

| Pieza | De dónde | Cómo entra | Tamaño y acople |
|---|---|---|---|
| Servicio de audio: micrófonos → cancelación de eco → palabra de activación → Opus, y Opus → parlante, con remuestreo y colas | `main/audio/` de XiaoZhi: `audio_service`, `engines/afe_audio_engine`, `wake_words/esp_wake_word`, `codecs/box_audio_codec`, `fixed_queue` | **Copiado** (MIT) | Unas 3.000 de sus 5.500 líneas (el resto son códecs de otras placas). Bien separado: depende de la clase `AudioCodec`, de una estructura de paquete de `protocol.h` y de una sola llamada a `Board` |
| Inicialización de la placa: I2C, AXP2101, QSPI, pantalla CO5300 con su `rounder_cb`, táctil CST9217, códecs | `main/boards/waveshare/esp32-s3-touch-amoled-1.75/` (375 líneas) y `boards/common/axp2101` | **Copiado y recortado** | Sacamos lo atado a su aplicación: temporizador de ahorro, botones, herramientas MCP y la pantalla de chat |
| Descarga e instalación de OTA | Parte de `main/ota.cc` (600 líneas), sobre `esp_https_ota` | **Copiado y adaptado** | La consulta de versión la hace nuestro hub con su propio formato |
| Configuración del Wi-Fi (punto de acceso con página en 192.168.4.1) | Componente `78/esp-wifi-connect` ~4.0 | Dependencia | Cambiar nombre de la red y textos a Fredo |
| Cliente WebSocket | `78/esp-ml307` (la capa de red que usa XiaoZhi) o `espressif/esp_websocket_client` | Dependencia | Habla nuestro contrato (`packages/protocol`) |
| LVGL | `lvgl/lvgl` ~9.5 y `esp_lvgl_port` ~2.9, las mismas versiones que XiaoZhi ([manifiesto][xz-manifest]) | Dependencia | — |
| Pantalla, táctil y códecs (drivers) | `espressif/esp_lcd_co5300`, `waveshare/esp_lcd_touch_cst9217`, `espressif/esp_codec_dev` ~1.6, `espressif/esp_audio_codec` ~2.5, `espressif/esp-sr` 2.4.7 | Dependencias | — |

**Lo que no copiamos:** `application.cc` (1.480 líneas, la máquina de estados del chat), `display/` (la interfaz de chat, unas 3.800 líneas), `protocols/` (su protocolo), `mcp_server` (en Fredo el MCP vive en el hub), los recursos (`assets/`) y las otras placas.

**Lo que escribimos nosotros:** la cara en LVGL, el cliente del contrato y una aplicación chica que une todo: conectarse al hub, mostrar lo que llega, mandar toques y respuestas, grabar y avisar de la palabra de activación.

**El BSP de Waveshare** (`waveshare/esp32_s3_touch_amoled_1_75c`, [registro][ws-bsp]) queda como alternativa a la inicialización copiada. La de XiaoZhi ya está probada con audio en esta placa; el BSP no menciona audio en su página.

**Por qué no usamos `espressif/esp_xiaozhi`** ([registro][esp-xz]): es un cliente del flujo voz → LLM → voz de XiaoZhi. Su README solo documenta la conexión con `xiaozhi.me`, y pide que la aplicación provea el audio y la placa, que es justo lo que necesitamos resolver.

### Lenguaje: C++

XiaoZhi está escrito en C++, igual que `esp-wifi-connect`. Copiar sus módulos y mantenerlos en C++ sale mucho más barato que traducirlos a C, y ESP-IDF compila C++ sin problema. LVGL y los componentes de Espressif tienen API en C y se llaman igual desde C++. Propuesta: **firmware en C++**, y actualizar el stack en `CLAUDE.md`.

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
2. **Un port de `computeFace`** (`face_compute.cpp`) aplica las mismas reglas que `compute.ts`: la pupila según el párpado, sleepy, los ojos ocultos en content y starry, etc.
3. **Un test cruzado:** el script exporta los resultados de `computeFace` en TypeScript para un conjunto de estados, y un test del firmware los compara contra `face_compute.cpp`. Si alguien cambia una de las dos versiones sin la otra, el test falla.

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

Cuando la Fase 1 copie los módulos de XiaoZhi, cada archivo copiado conserva su aviso MIT y el proyecto se registra en `THIRD_PARTY_NOTICES.md`. Por ahora no se copió nada.

## Decisiones para el usuario

1. ~~Camino B y firmware en C++~~: **aprobado** el 10 de diciembre de 2026, y `CLAUDE.md` actualizado.
2. ~~Palabra de activación~~: **"Fredo"**, decidido el 10 de diciembre de 2026. Ver "Palabra de activación" abajo.
3. **RTC:** confirmar con el esquemático si la 1.75C tiene RTC, y corregir `CLAUDE.md` si hace falta.
4. **ESP-IDF 6.0.x** como versión base.

## Palabra de activación

ESP-SR ofrece dos formas de detectar una palabra, y XiaoZhi soporta las dos en el módulo de audio que copiamos:

| | WakeNet (modelo propio) | MultiNet (palabra escrita) |
|---|---|---|
| Cómo se define | Espressif entrena un modelo para la palabra | Se escribe la palabra como texto en la configuración (`CONFIG_CUSTOM_WAKE_WORD` en XiaoZhi, `wake_words/custom_wake_word.cc`) |
| Costo | Pago único a Espressif, sin licencia por equipo ni por tiempo de uso. El precio no es público: se pide a sales@espressif.com. Se entrena con voces sintéticas (TTS), con unas 500 personas grabadas por Espressif, o con 20.000 grabaciones nuestras; las dos últimas tardan de 2 a 3 semanas ([Espressif][esp-sr-wake]) | Gratis |
| Requisitos | — | ESP32-S3 con PSRAM: la placa los cumple |
| Idiomas | Lo que se entrene | Inglés y chino (sin confirmar si hay otros); "Fredo" se escribe como palabra en inglés |
| Precisión | Es el modelo dedicado: más preciso y liviano | Es un reconocedor de comandos: más falsas activaciones y más uso de memoria y CPU (sin medir) |

**Decisión: no pagar** (10 de diciembre de 2026). Opciones gratis, en orden:

1. **MultiNet con "Fredo" escrito** (arriba). Viene en el código que copiamos y no requiere entrenar nada.
2. **Tocar o levantar el robot para hablar.** Con el táctil o la IMU. Siempre disponible como respaldo, aunque haya palabra de activación.
3. **microWakeWord** ([repo][mww]), si MultiNet no alcanza. Es Apache-2.0 y entrena un modelo propio para "Fredo" con voces sintéticas (Piper), gratis. Contras: se presenta como "early release", entrenar un modelo usable "requiere mucha experimentación", y su motor en el dispositivo vive dentro de ESPHome, así que habría que extraerlo (no confirmé que exista como librería suelta de ESP-IDF).
4. **openWakeWord en el hub** ([repo][oww]): la placa manda el audio del micrófono al hub y el hub detecta la palabra. Se entrena gratis con voces sintéticas en menos de una hora. Contras: la placa transmite audio todo el tiempo y no funciona con el hub apagado. No corre en la placa: su propio FAQ dice que tarda segundos por cada trama en un ESP32-S3. Sus modelos pre-entrenados son de uso no comercial (CC BY-NC-SA 4.0); un modelo propio no tendría esa limitación, pero no confirmé la licencia de los datos de entrenamiento.

Las palabras libres de Espressif (como "Hi Lexin") no sirven: no son "Fredo".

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
[mww]: https://github.com/kahrendt/microWakeWord
[oww]: https://github.com/dscripka/openWakeWord
[lv-perf]: https://github.com/Lzw655/esp-bsp/blob/master/components/esp_lvgl_port/docs/performance.md
