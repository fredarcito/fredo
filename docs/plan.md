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
3. Hub: módulos como JSON en `~/.fredo/modules` (`GET/POST /modules`, `DELETE /modules/:id`). Sin recetas: los datos van fijos en la vista. La excepción es `source`: el hub arma la vista y la renueva cada 15 minutos. Hay tres: `weather` (el clima), `price` (el precio de una moneda en Coinbase, por ejemplo `BTC-USD`) y `usage` (lo que queda de los planes de Claude y Codex; se lo pregunta a cada programa, también cuando un agente termina).
4. Robot virtual: renderer de vistas dentro de la zona segura circular y dial (deslizar hacia arriba; los ojos se achican al centro; girar arrastrando; tocar abre desde los ojos; mantener apretado, o deslizar hacia abajo desde una app o una vista, vuelve a la cara). Estilos **provisorios** tomados de `face.json` (`packages/virtual/src/ui/tokens.ts`). Siguiendo `design/principios-ux.md` (también provisorio): arriba de una vista y en el centro del dial, Fredo queda como su cabeza en chico (solo ojos sobre la cabeza, sin brillo). Una vista puede traer un ánimo (`mood`, una emoción de la cara, o el que sale de sus `delta`), que los ojos muestran mientras la vista ya está en pantalla, y un `progress` (0..1) que se dibuja como un arco sobre el borde de la cabeza. El contenido aparece sin demora (sin escalonado ni números que cuentan), con textos de 18 px o más en el lienzo (unos 20 px en la pantalla) y peso 500 o más. Un `ring` deja libre la parte de arriba para la cabeza. Con una app abierta, deslizar de costado (o ← →) pasa a la app vecina del dial, con puntos de página abajo.
5. MCP: `fredo_view` (si la vista es inválida devuelve qué corregir), `fredo_save_module` y el catálogo como recursos (`fredo://catalog`, `fredo://catalog/schema.json`).
6. Demo: `npm run virtual` y, en otra terminal, `npm run demo:apps` (6 apps, una por tipo: Bitcoin, Clima, Agenda, Mensajes, Resumen y Música).

7. Estados del asistente (experimental): mensaje `status` (`thinking`, `listening`, `answering`, `alert`, `idle`). El hub junta a todos los agentes (aviso > escuchando > pensando; pensando y escuchando se apagan solos a los 10 min sin novedades) y el robot solo dibuja la marca sobre la cabeza; un toque borra el aviso (`seen`). `fredo.status()`, la tool `fredo_status` y el hook de Claude Code (pensando al mandar un prompt, respondiendo al terminar, aviso cuando pregunta). Demo: `npm run demo:status`. Si uno piensa más de 5 s, la placa dice quién es, en qué proyecto, qué hace y desde cuándo (`who`, `where`, `doing`); los hooks avisan cada paso con `POST /step` (`packages/hooks/src/step.ts`), sin el comando ni la dirección. Falta: en la mascota, y los pasos de Hermes y OpenClaw. Con una tarea pedida por voz en curso, otra pregunta la contesta una conversación aparte que solo lee. Falta: corregir la tarea sobre la marcha, y pedir confirmación antes de cambiar archivos por voz.
8. Buzón: tarjetas (`show`) y preguntas (`ask`) esperan en el buzón del hub en lugar de tapar la pantalla (`inbox` hub → robot; `dismiss` y `priority` robot → hub; `GET /inbox`). Las preguntas no tienen límite de tiempo (el hook de permisos espera hasta que respondas, en Fredo o en la terminal; timeout del hook: 86400 s). El robot muestra la cantidad sobre la cabeza y llama la atención como un perrito; tocar la cabeza abre el buzón y al cerrarlo vuelve lo que había. La persona marca un origen como "siempre primero". Valores visuales y tiempos **provisorios**.

Fuera de alcance: recetas, fuentes de datos, permisos, firmware y diseño final. Los botones de una vista solo reaccionan; no avisan al agente.

### Código único ✓
La cara y sus pantallas existían dos veces: en TypeScript (`packages/face` y `packages/virtual`) y en C++ (`firmware/components/fredo_ui`). Quedó solo la de C++.

1. Prueba: la interfaz de C++ compilada a WebAssembly con Emscripten (`firmware/web`), dibujada en un canvas y conectada al hub. 889 KB (345 KB comprimido), 1 a 3,5 ms por cuadro.
2. El diseño del buzón de referencia es el de C++: círculo con la cantidad sobre la cabeza, adelanto del texto con "Ver más" (panel con scroll), botones con palabras.
3. En C++: la animación de atención (`motion.attention`) y los recordatorios (`motion.attention.remind`), sin cambiar la emoción.
4. `npm run virtual` carga el WebAssembly (`packages/virtual/src/wasm`, en el repo para no necesitar Emscripten).
5. Se retiró la cara en TypeScript. `packages/face` queda con la especificación y sus tipos; los datos que lee el generador del firmware viven en `firmware/components/fredo_ui/data`.

El panel "Ver más" (`View::expand`) lo usan el buzón, el anillo, la lista y el foco.

## Fase 1 — Llega la placa

1. Grabar el firmware de ejemplo de Waveshare o de XiaoZhi para comprobar que la pantalla, el táctil, el micrófono y el parlante funcionan.
2. Base del firmware de Fredo con las piezas reusadas según `docs/firmware-reuse.md`.
3. La cara en LVGL a partir de `face.json`.
4. El cliente del contrato: la placa se conecta al hub y responde igual que el robot virtual.
5. Medir los cuadros por segundo de las transiciones y ajustar. ✓ Van a 59, el máximo de la pantalla; lo mide `npm run board -- --bench` (ver "How a frame is painted" en `firmware/README.md`).

## Fase 2 — Después
- Grabación de reuniones para Lingora (Opus en la flash). Punto de partida, a confirmar con la placa:
  - Opus a 16 kbps en mono: ~2 KB por segundo. Los dos micrófonos limpian ruido y eco, pero se guarda un solo canal.
  - Espacio: quedarían unos 18 MB libres en la flash (estimado, ver `docs/firmware-reuse.md`), unas 2,5 horas a 16 kbps (~3,5 h a 12 kbps, ~1,7 h a 24 kbps).
  - La flash es una espera, no un archivo: al terminar, el robot sube la grabación al hub y la borra.
  - Codificar ocupa casi un cuarto de un núcleo (Muse midió 4,7 ms por cada 20 ms en esta placa): medirlo junto al audio y la cara.
  - Hecho: grabar en la placa (`firmware/board/main/recorder.cpp`), con el disco compartido y la batería anotada cada 5 minutos junto a cada grabación.
  - Hecho: pasarla a la Mac con confirmación, borrarla de la placa y transcribirla (`packages/hub/src/meetings.ts`).
  - Falta: el resumen con decisiones y pendientes, verlas y buscarlas en la app de la Mac, y saber quién habló.
  - Falta medir con la batería cuánto dura grabando, y si se entiende a alguien a 2 metros.
- Hablarle a Fredo: con el botón grande apretado, y la respuesta en su pantalla ✓. También contesta con voz, si la persona quiere, y muestra qué está haciendo mientras tarda ✓. Falta: prender y apagar la voz desde el robot, la palabra de activación y levantarlo para hablar.
- Notas y recordatorios por voz. Hecho: el hub los entiende, los guarda y avisa por el buzón (`npm run demo:notes`); la placa guarda los próximos y suena sola, como una alarma. La app Notas del menú las muestra y las borra. Falta: una copia en Recordatorios de Apple.
- Rutinas y seguimientos por voz. Hecho: el hub los guarda, los hace a su hora con quien contesta y avisa si hay novedades (`npm run demo:routines`). Están en la app de la Mac y en la placa. Falta: crearlos desde la app de la Mac; que funcionen con la Mac dormida (un hub en un servidor).
- Memoria (`packages/hub/src/memory.ts`). Hecho: aprende sola y la usa quien conteste; la placa lleva una copia, con las notas, y otra computadora la recibe al emparejarla (`backup.ts`).
  - Falta la seguridad, dejada para después por decisión de la persona: la copia va **sin cifrar**, y quien tenga la placa en la mano puede leerla o emparejarla con su computadora (el código sale en la pantalla). Propuesto: que la Mac la cifre (AES-256-GCM, con `node:crypto`), con la llave en el iCloud Drive de la persona y un código de recuperación de respaldo, que se pueda mandar por email. La clave del chip (eFuse) no alcanza: es irreversible y otro programa cargado por cable podría usarla.
  - Ideas: un botón Exportar en Memoria.
- ORBIT, un juego que se maneja inclinando la placa (`npm run demo:orbit`). Hecho: el juego, las pantallas, el récord y el control, ajustado en la placa. Va a 59 cuadros por segundo en la partida y a 31 en el inicio.
- Energía: detectar la base de carga, apagar la pantalla de noche y despertar al levantarlo. El botón chico ya lo apaga y lo prende, y la pantalla se duerme sin uso; falta medir cuánto gasta dormido (la placa ya lo anota: `npm run battery`) y apagado.
- Configurador de personaje y sitio web (Next.js).
- `@fredo/react`.

## Fase 3 — Distribución

Que cualquier persona use Fredo sin configurar nada a mano: primero desarrolladores, después cualquiera. Cada paso reusa el anterior.

Principios:
- **La IA es la del usuario.** Fredo no pone ni paga un modelo propio: se conecta a la IA que la persona ya usa (Claude, ChatGPT, Cursor…). Nuestro costo queda en pasar mensajes, no en pensar.
- **Nadie edita archivos de configuración.** Cada camino detecta qué agentes hay instalados y los configura solo.
- **El hub junta a todos los agentes.** Los agentes no se hablan entre ellos: cada uno le escribe al hub, con su origen ("Claude · repvue-next"), y el buzón decide qué mostrar.
- **Sin cable para configurar.** Fredo recibe el Wi-Fi por Bluetooth y, si no hay Bluetooth, crea su propia red ("Fredo-XXXX") con una página para elegir la red de la casa. Revisar primero qué trae XiaoZhi para esto (`docs/firmware-reuse.md`). El USB queda para flashear el firmware.

### Paso D1 — Desarrolladores
Distribución para desarrolladores lista para probar localmente. `npm run pack:usefredo` genera un único paquete en `packages/cli/dist/` con el CLI, el hub, el MCP y los hooks en JavaScript, más el simulador WebAssembly servido por el hub en `/robot/`. Requiere Node 22.6 o superior. Demo desde el repo con `npm run demo:usefredo`. Se mantiene `npm link -w @fredo/cli` para desarrollo.

Después de instalar el archivo `.tgz`, `npx usefredo setup` registra el MCP de Claude Code a nivel de usuario y configura los hooks con rutas absolutas a los archivos instalados. Reconoce también los hooks anteriores en TypeScript. `npx usefredo` inicia o reutiliza el hub y, si no hay robot conectado, abre la mascota en Mac y el simulador en el navegador en los demás sistemas. `--sim` abre el simulador también en Mac y `--no-sim` no abre ninguno.

La mascota de Mac viaja en `@usefredo/pet-darwin`, una dependencia opcional de `usefredo` que npm solo instala en macOS. Es un binario universal (Apple silicon e Intel, macOS 13 o superior) con firma ad-hoc. Solo usa frameworks del sistema y no lee archivos. `npm run pack:pet` lo compila y genera el paquete, que se publica antes que `usefredo`. Para la app con instalador, firmada y notarizada, ver D2. `status` comprueba la integración y `uninstall` la quita.

Pendiente de decisión de publicación en npm. Las siguientes tareas quedan para etapas posteriores.

1. Plugin de Claude Code `fredo`: el MCP y los hooks juntos, con rutas que no dependen de este repo.
2. Ampliar `npx usefredo setup` para que instale el hub como servicio del sistema (launchd, systemd o servicio de Windows), encuentre la placa en la red (`fredo.local`) y configure el MCP en los agentes que detecta (Cursor, Windsurf, Codex, Claude Desktop).
3. Instrucciones en el servidor MCP para que el agente sepa cuándo usar Fredo sin que se lo pidan (por ejemplo, `fredo_ask` antes de algo destructivo, `fredo_show` al terminar una tarea larga).

### Paso D2 — App de escritorio
El mismo hub con instalador, para personas que no son desarrolladoras.
1. App con Tauri 2 (Rust) para Mac, Windows y Linux. Lleva adentro el hub y su propio Node, sin reescribirlo. Diseño: `design/fredo-app.html`.
2. Ícono en la barra de menú (Mac) o en la bandeja del sistema (Windows); arranca con la compu.
3. Configuración inicial: encuentra a Fredo por Bluetooth y le pasa el Wi-Fi.
4. Un interruptor por cada agente instalado (Claude Desktop, ChatGPT, Cursor, Claude Code) que escribe su configuración. Revisar las extensiones de Claude Desktop que se instalan con un clic.
5. Voz a texto local y gratis. En la Mac ya está: el modelo de Apple, que viene con macOS 26 (`packages/desktop/listen`). Para Windows, por ejemplo, whisper.cpp. Notificaciones de la PC en Windows.
6. Sin robot, el simulador en una ventana. **Prototipo nativo en macOS** disponible con `npm run pet`. La mascota flotante adapta su cuerpo al contenido y comparte la UI C++/LVGL con el ESP32-S3. Para validar la pantalla circular se usa `npm run native`. Ya viaja por npm (`@usefredo/pet-darwin`, ver D1) y adentro de la app. Falta firmarla con Developer ID y notarizarla.

**Estado (23 de diciembre de 2026):** en marcha, en `packages/desktop`. `npm run desktop` compila la app y la abre. Ya tiene el ícono en la barra, el hub adentro con su propio Node y la ventana con Robot, Mascota, Agentes, Buzón y General. En el Buzón también se responden las preguntas, con el texto completo. La primera vez (cuatro pasos) aparece si no hay un robot emparejado; `npm run desktop -- --welcome` la muestra de nuevo. El clic en el ícono de la barra abre el menú con la primera pregunta adentro.

Falta del punto 1: comprobar el permiso de red y el arranque después de reiniciar la Mac.

La mascota va adentro de la app (`Resources/pet`, el mismo binario que npm): se enciende y se configura en su sección, arranca y se cierra con la app, y puede responder. Sus ajustes y su lugar en la pantalla los guarda ella. "Conectar agentes" está oculto ahí: se hace en la sección Agentes. El paquete de npm sigue para quien usa la terminal.

Con varios robots emparejados, la ventana muestra solo uno (el conectado o el último): falta diseñar la lista.

Permiso de Red local, con firma ad-hoc en macOS 26.6:
- Sigue después de recompilar: el hub de la app llega a la red y la placa vuelve sola.
- Falta probar que siga después de reiniciar la Mac.

Decidido:
- Tauri 2 en lugar de Electron. El hub no se reescribe en Rust: va adentro con su propio Node (unos 100 MB sin comprimir).
- Ventana con Robot, Agentes, Buzón y General, más el menú de la barra. La primera vez son cuatro pasos: agentes, buscar el robot, código y listo.

Orden de trabajo:
1. **App en la Mac:** ícono en la barra, hub adentro, emparejar con código (`POST /pair`, ya existe), buzón e inicio automático. Lo primero es probar que macOS pida el permiso de Red local a nombre de Fredo y no de la terminal, y que no se pierda con cada compilación (la app no va a estar firmada).
2. **Agentes:** hecho para Claude Code, Codex, Hermes y OpenClaw (`fredo agents`). Hermes usa un plugin propio (`packages/hooks/hermes`): el permiso espera en Hermes y en Fredo, y vale la primera respuesta. OpenClaw (2026.12 o posterior), igual, con el suyo (`packages/hooks/openclaw`): usa solo su API pública y lo toma sin reiniciar. Los hooks y el MCP que conecta la app usan su propio Node, y si la app cambia de lugar los corrige al abrirse. La app le pide el `PATH` a la shell, porque Finder no lo da. Faltan Claude Desktop, ChatGPT y Cursor.
   - **Llamada:** si un agente espera 10 minutos sin respuesta (la persona escribe cuántos, de 1 a 240), el hub llama al Linphone de la persona (`packages/hub/src/watch.ts` y `call.ts`). Un comando de Claude que lleva 5 minutos deja primero una tarjeta, porque puede estar frenado por un permiso de macOS. Se activa en General. Usa `pjsua` (PJSIP), que viaja en la app de Mac como programa aparte: `prepare.mjs` lo compila desde su código, solo con lo necesario. Es GPL: antes de vender Fredo hay que revisar esa licencia. En el teléfono hace falta Linphone.
   - **Hablarle a un agente que ya trabaja:** hecho para Claude Code y Codex, y para lo que se le pidió a Fredo por voz (`packages/hub/src/tells.ts`, `packages/hooks/src/told.ts`). Falta en Hermes y OpenClaw.
   - **Mapa:** hecho en la Mac con Apple (`packages/desktop/map`, `packages/hub/src/map.ts`): un lugar, cómo llegar y los pasos. Falta el de un hub en un servidor, con OpenStreetMap (sus servidores públicos limitan el uso: con muchas personas, uno propio o de un proveedor), y confirmar que la app firmada con la cuenta de desarrollador no necesite un permiso de Apple para los mapas.
   - **Quién contesta:** hecho para Claude Code, Codex y Hermes, cada uno con el modelo que se elija (`packages/hub/src/programs.ts`). Para dos cuentas del mismo servicio, los perfiles de Hermes. Codex recuerda la conversación y usa las apps y conectores de la persona con sus mismos permisos; lo que pide permiso llega a Fredo (`packages/hub/src/codex.ts`). Falta que Hermes pregunte en Fredo antes de enviar o cambiar algo (hoy usa sus herramientas sin preguntar, y rechaza lo peligroso) y que las respuestas con gráficos o listas digan quién contestó.
3. **Windows y Linux:** instaladores generados en GitHub Actions y probados en máquinas reales. Ahí la mascota es el robot virtual en una ventana.
4. **Repartirla:** cuenta de desarrollador de Apple (unos 99 USD por año) y certificado de Windows, para que no salgan advertencias. Las actualizaciones de la app y del robot ya están hechas, y el guion para publicar también (`docs/publicar.md`): falta la cuenta, y probar con ella la firma y la notarización.

El hub ya tiene lo que pide este diseño:
- Responder, marcar como leída y priorizar por HTTP (`packages/hub/src/person.ts`). Se puede aprobar un permiso desde la computadora, con una clave que la app crea al abrirse y le pasa solo a su hub por stdin. Demo: `npm run demo:person`.
- Listar los robots emparejados (`GET /pair`) y olvidar uno solo (`DELETE /pair/<id>`).

Con la clave, un robot local que no la tiene (el del navegador, la mascota de la terminal) muestra las preguntas pero no responde: el hub ignora lo que se toque ahí. La placa emparejada sigue igual, y un hub sin clave (el de la terminal) también. La mascota que abre la app recibe la clave por stdin.

### Paso D3 — App móvil
1. Configuración por Bluetooth desde el teléfono, y Fredo funciona sin la compu.
2. Voz a texto y texto a voz del teléfono, gratis.
3. Notificaciones del teléfono en Fredo: ANCS en iPhone, directo desde la placa; en Android, la app las pasa con permiso de la persona.

### Fuera de casa (experimental)
Con otra red, Fredo y la Mac se encuentran en un servidor chico (`packages/relay`, Cloudflare) que pasa los mensajes cifrados sin poder leerlos. La Mac tiene que quedar prendida, enchufada y abierta. Hecho: el servidor, el hub, el firmware y el interruptor "Usar fuera de casa" en la app, publicado en Cloudflare y probado con la placa por internet. Falta: probarlo en la calle con la red del celular, medir el consumo y preferir el Wi-Fi de casa.

### Paso D4 — Nube (opcional)
Solo si hace falta que Fredo funcione sin compu ni teléfono cerca.
1. Hub en la nube con el mismo contrato, y la placa se conecta a un hub remoto, no solo a uno de la red local.
2. MCP remoto, para que Fredo aparezca como conector en ChatGPT y Claude.ai.
3. Integraciones con inicio de sesión (Google Calendar primero). Gmail pide una auditoría de seguridad anual paga: dejarla para después.

### Servidor (futuro, sin empezar)
Instalar el hub en un servidor para que Fredo esté siempre disponible, sin la Mac. El hub ya es Node y la placa ya se conecta desde otra red. Falta resolver:
- **Seguridad:** notas, reuniones y cuentas quedarían siempre en internet. Se diseña primero.
- **Quién contesta:** el agente se instala ahí, con su propia cuenta.
- **Voz a texto:** hoy usa la de Apple, que solo existe en la Mac.
- **Llamada al teléfono:** `pjsua` preparado para el servidor.
- **Permisos de los agentes de la Mac:** la Mac tendría que mandárselos al servidor.

Mientras tanto, lo nuevo del hub no se ata a la Mac cuando se pueda.

### Correo (futuro, sin empezar)
Leer, avisar y responder con varias cuentas (Gmail personal, iCloud, Outlook y Google del trabajo), con [Himalaya](https://github.com/pimalaya/himalaya) 3 (libre, salida en JSON) en lugar de los conectores de cada agente. Por partes:
1. **Leer y resumir,** sin poder enviar. Primero Gmail personal e iCloud, que entran con una contraseña de aplicación.
2. **Outlook y Google del trabajo.** Microsoft no acepta contraseñas: hace falta un token, con [Ortie](https://github.com/pimalaya/ortie). La del trabajo depende de lo que permita el administrador.
3. **Avisos en la placa:** una tarjeta solo por las personas o los temas que la persona elija.
4. **Responder:** se ve la cuenta de la que sale, a quién y el texto entero, y sale solo con "Aprobar".

Decidido:
- El agente no usa Himalaya: pide el correo con una orden y lo busca el hub (como `map` o `memo`).
- Un correo lo escribió otro: es un dato, no una orden. Lo resume un agente sin herramientas (`alone` en `programs.ts`), así que Hermes no resume.
- Las contraseñas van en el Llavero, nunca en un archivo.

Falta resolver, antes de poder enviar: un agente con permiso para ejecutar comandos en la Mac ("Usar tu Mac siempre") podría usar esas cuentas sin pasar por la aprobación.

### Preguntas abiertas
- **Que Fredo le pregunte a la IA por voz sin la Mac.** Con la Mac prendida ya funciona, con la sesión que la persona tiene en Claude Code, Codex o Hermes. Las suscripciones (ChatGPT Plus, Claude Pro) en general no se pueden usar desde un aparato de terceros sin una clave de API. Investigar qué proveedores dejan iniciar sesión con la suscripción, y si las acciones de Atajos y Siri de ChatGPT y Claude (o los intents de Android) se pueden llamar desde otra app en segundo plano. Hasta resolverlo, Fredo recibe y responde lo que la IA le manda, y la conversación sigue en la app de la IA.
- **iOS en segundo plano:** probar cuánto aguanta la conexión Bluetooth con la app cerrada.
