# Plan de Fredo

Cada paso termina con una demo que se puede probar y una pausa para revisar. No se empieza el siguiente sin aprobación.

## Fase 0 — Sin la placa

### Paso 1 — La cara (`packages/face`) ✓
Sacar la cara del prototipo sin perder nada del trabajo de animación.

1. Armar el monorepo con npm workspaces y las carpetas vacías de cada paquete, cada una con un README de una línea que diga qué va ahí.
2. `spec/face.json`: la especificación completa, **solo con datos y sin CSS**, porque también la lee el firmware. Números en px sobre un lienzo de 404×404, grados, ms y colores en hex. Las formas van como tipos (por ejemplo `mouth.kind: "smile" | "frown" | "bar" | "o" | "crescent"`). Incluye:
   - las 11 emociones: neutral, content, starry, smug, happy, playful, curious, worried, surprised, sleepy, angry
   - los 6 componentes: card, ask, ring, list, rec, focus, con su latido
   - los estilos (neon, glow, white, iris; cejas; boca; brillo)
   - la motion y los defaults
   **Mostrá el esquema antes de completarlo.**
3. `src/compute.ts`: `computeFace(spec, state, props)`, una función pura que es un port fiel de `renderVals()`, incluidas las reglas que no son datos (por ejemplo, dónde va la pupila según el párpado).
4. `src/dom.ts` y `src/face.ts`: el renderer y la clase `Face` con `show(mode, props)`, `react()`, `setStyle()`, `gaze()`, la travesura en reposo y `onAnswer` para los botones de ask. El contenido de los componentes llega por props.
5. `demo/`: la cara con los mismos controles del prototipo, levantada con `npm run demo`.
6. Verificación: tests con Vitest (todas las emociones y componentes en los 4 estilos, sin `undefined` ni `NaN`) y revisión visual de la demo contra `design/fredo-cara-prototipo.html`.

### Paso 2 — Contrato y robot virtual ✓
1. Definir el contrato (`show`, `ask`, `ring`, `list`, `record`, `focus`, `face`, más `clear` y `cancel`) como tipos TypeScript y JSON Schema en `packages/protocol`. Las reglas de comportamiento están en `CLAUDE.md`, "Comportamiento del contrato".
2. `packages/hub`: servicio local en Node con WebSocket hacia los robots y API HTTP (por ejemplo, `POST /show`, y `POST /ask` que espera la respuesta).
3. `packages/virtual`: la cara de `packages/face` conectada al hub.
4. Demo: un `curl` muestra una tarjeta en el robot virtual, y un `ask` devuelve ✓ o ✗ (`npm run virtual`).

### Paso 3 — SDK, MCP y Claude Code ✓
1. `packages/sdk`: `@fredo/sdk`, un cliente fino del hub.
2. `packages/mcp`: servidor MCP con el SDK oficial, con una tool por acción del contrato.
3. `packages/hooks`: el hook `PermissionRequest` de Claude Code, que pregunta en Fredo y responde según lo que toques.
4. Demo: Claude Code pide un permiso real y se aprueba desde el robot virtual.

Resultado: probado con Claude Code real. Si se responde en la terminal, un segundo hook (`withdraw.ts`, en `PostToolUse`, `PostToolUseFailure`, `Stop` y `UserPromptSubmit`) retira la pregunta de Fredo, porque Claude Code no corta el hook de permiso.

### Paso F0 — Investigación del firmware (solo investigar, sin construir) ✓
Se puede hacer en paralelo con los pasos 1 a 3. El resultado es un documento, no código.

1. Revisar el componente `espressif/esp_xiaozhi`, el repo `78/xiaozhi-esp32` y los ejemplos de Waveshare para la ESP32-S3-Touch-AMOLED-1.75C.
2. Confirmar si alguno ya soporta la 1.75C. Si no, ver qué tan cerca está la 1.8 y qué habría que cambiar.
3. Escribir `docs/firmware-reuse.md` con:
   - qué pieza tomamos de dónde: soporte de la placa, audio y Opus, cancelación de eco, palabra de activación (ESP-SR), configuración del Wi-Fi, OTA, cliente WebSocket y MCP del dispositivo
   - si cada pieza entra como dependencia o como código copiado
   - qué hay que adaptar
   - las obligaciones de licencia
4. Proponer cómo correr la cara en el simulador de LVGL en la compu, leyendo `face.json` (por ejemplo, generando tablas en C con un script).

Resultado: `docs/firmware-reuse.md`. Se aprobó copiar de XiaoZhi el audio, la inicialización de la placa y la OTA (camino B), con el firmware en C++, y la palabra de activación "Fredo" con MultiNet, sin pagar.

**No** escribas drivers, audio ni red desde cero. Si algo no se puede reusar, documentá por qué y preguntá.

### Experimento — Vistas y módulos (antes de la Fase 2) ✓
Acotado: no es la Fase 2. Un agente arma una vista con un catálogo, la guarda como módulo y el módulo queda como app en un dial.

1. `packages/ui`: catálogo mínimo sobre json-render (esquemas zod). Layouts `stack`, `center`, `ring` y `list`; componentes `title`, `label`, `text`, `number`, `delta`, `sparkline`, `tag`, `buttons`, `icon` y `monogram`. Sin imágenes. Tipos de apps: `row` (ícono o monograma, título, subtítulo, un valor o un cambio a la derecha y un punto de no leído; va dentro de `list`, con 3 filas como máximo), `panel` (un título y hasta 3 viñetas), `sparkline` con área (`fill`) y último punto (`dot`), y botones con ícono (hasta 3 si son solo íconos). Íconos de Lucide por nombre (`"cloud-rain"`).
2. Contrato: `view` (caller → robot) y `modules` (hub → robot), marcados como experimentales. Una vista queda fija hasta el próximo mensaje, un `clear` o mantener apretado.
3. Hub: módulos como JSON en `~/.fredo/modules` (`GET/POST /modules`, `DELETE /modules/:id`). Sin recetas: los datos van fijos en la vista.
4. Robot virtual: renderer de vistas dentro de la zona segura circular y dial (deslizar hacia arriba; los ojos se achican al centro; girar arrastrando; tocar abre desde los ojos; mantener apretado, o deslizar hacia abajo desde una app o una vista, vuelve a la cara). Estilos **provisorios** tomados de `face.json` (`packages/virtual/src/ui/tokens.ts`). Siguiendo `design/principios-ux.md` (también provisorio): arriba de una vista y en el centro del dial, Fredo queda como su cabeza en chico (solo ojos sobre la cabeza, sin brillo). Una vista puede traer un ánimo (`mood`, una emoción de la cara, o el que sale de sus `delta`), que los ojos muestran mientras la vista ya está en pantalla, y un `progress` (0..1) que se dibuja como un arco sobre el borde de la cabeza. El contenido aparece sin demora (sin escalonado ni números que cuentan), con textos de 18 px o más en el lienzo (unos 20 px en la pantalla) y peso 500 o más. Un `ring` deja libre la parte de arriba para la cabeza. Con una app abierta, deslizar de costado (o ← →) pasa a la app vecina del dial, con puntos de página abajo.
5. MCP: `fredo_view` (si la vista es inválida devuelve qué corregir), `fredo_save_module` y el catálogo como recursos (`fredo://catalog`, `fredo://catalog/schema.json`).
6. Demo: `npm run virtual` y, en otra terminal, `npm run demo:apps` (6 apps, una por tipo: Bitcoin, Clima, Agenda, Mensajes, Resumen y Música).

7. Estados del asistente (experimental): mensaje `status` (`thinking`, `listening`, `answering`, `alert`, `idle`). El hub junta a todos los agentes (aviso > escuchando > pensando; pensando y escuchando se apagan solos a los 10 min sin novedades) y el robot solo dibuja la marca sobre la cabeza; un toque borra el aviso (`seen`). `fredo.status()`, la tool `fredo_status` y el hook de Claude Code (pensando al mandar un prompt, respondiendo al terminar, aviso cuando pregunta). Demo: `npm run demo:status`.
8. Buzón: tarjetas (`show`) y preguntas (`ask`) esperan en el buzón del hub en lugar de tapar la pantalla (`inbox` hub → robot; `dismiss` y `priority` robot → hub; `GET /inbox`). Las preguntas no tienen límite de tiempo (el hook de permisos espera hasta que respondas, en Fredo o en la terminal; timeout del hook: 86400 s). El robot muestra la cantidad sobre la cabeza y llama la atención como un perrito; tocar la cabeza abre el buzón y al cerrarlo vuelve lo que había. La persona marca un origen como "siempre primero". Valores visuales y tiempos **provisorios**.

Fuera de alcance: recetas, fuentes de datos, permisos, firmware y diseño final. Los botones de una vista solo reaccionan; no avisan al agente.

## Fase 1 — Llega la placa

1. Grabar el firmware de ejemplo de Waveshare o de XiaoZhi para comprobar que la pantalla, el táctil, el micrófono y el parlante funcionan.
2. Base del firmware de Fredo con las piezas reusadas según `docs/firmware-reuse.md`.
3. La cara en LVGL a partir de `face.json`.
4. El cliente del contrato: la placa se conecta al hub y responde igual que el robot virtual.
5. Medir los cuadros por segundo de las transiciones y ajustar.

## Fase 2 — Después
- Grabación de reuniones para Lingora (Opus en la flash). Punto de partida, a confirmar con la placa:
  - Opus a 16 kbps en mono: ~2 KB por segundo. Los dos micrófonos limpian ruido y eco, pero se guarda un solo canal.
  - Espacio: quedarían unos 18 MB libres en la flash (estimado, ver `docs/firmware-reuse.md`), unas 2,5 horas a 16 kbps (~3,5 h a 12 kbps, ~1,7 h a 24 kbps).
  - La flash es una espera, no un archivo: al terminar, el robot sube la grabación al hub y la borra.
  - Codificar ocupa casi un cuarto de un núcleo (Muse midió 4,7 ms por cada 20 ms en esta placa): medirlo junto al audio y la cara.
- Energía: detectar la base de carga, apagar la pantalla de noche y despertar al levantarlo.
- Configurador de personaje y sitio web (Next.js).
- `@fredo/react`.
