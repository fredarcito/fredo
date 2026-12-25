# Fredo

Fredo es un robot de escritorio que asiste a devs y trabajadores. Tiene una cara expresiva en una pantalla redonda que se transforma en componentes de UI: tarjetas, preguntas con botones, progreso, listas, grabación y modo foco. Alrededor del robot hay una plataforma: cualquier agente o herramienta (Claude Code, scripts, MCP) puede mostrarte algo en Fredo o pedirte una aprobación. La idea central: **un solo compañero que controla a todos tus agentes**.

Dominio: usefredo.com

## Regla número uno: reusar antes de construir

No escribas desde cero algo que ya existe y sirve. Antes de implementar cualquier pieza de infraestructura, buscá si ya está resuelta y proponé reusarla:

- **Firmware:** el proyecto XiaoZhi (`github.com/78/xiaozhi-esp32`, licencia MIT), que ya soporta la 1.75C. Copiamos sus módulos de audio, inicialización de la placa y OTA, y usamos como dependencias los componentes que él usa (Wi-Fi, LVGL, códecs, ESP-SR). El detalle pieza por pieza está en `docs/firmware-reuse.md`. `espressif/esp_xiaozhi` no sirve: es un cliente de la nube de XiaoZhi.
- **Gráficos en la placa:** LVGL.
- **MCP:** el SDK oficial de MCP en TypeScript.
- **Todo lo demás:** librerías conocidas y mantenidas antes que código propio.

Lo que sí es nuestro y se escribe: la cara y sus componentes, el contrato de mensajes, el servicio local, el SDK, el servidor MCP de la plataforma y los módulos.

Si copiás código de un proyecto MIT, mantené su aviso de copyright y registralo en `THIRD_PARTY_NOTICES.md`.

## Forma de trabajar

- Seguí `docs/plan.md` y hacé **solo el paso que se te pida**. No adelantes pasos ni construyas piezas de fases futuras.
- Antes de escribir código en un paso nuevo, mostrá un plan corto y esperá aprobación.
- Al terminar cada paso: tests en verde, una demo que se pueda probar con un comando y un resumen de qué quedó y qué falta. Después pará.
- Un commit por cada paso lógico.
- Si algo del diseño no está definido en `design/`, preguntá. No inventes valores visuales.

## Hardware

Waveshare **ESP32-S3-Touch-AMOLED-1.75C**:
- ESP32-S3 con Wi-Fi 2.4 GHz y BLE 5, y 32 MB de flash.
- Pantalla AMOLED redonda de 466×466 con táctil.
- IMU QMI8658, parlante integrado, dos micrófonos y gestor de energía AXP2101.
- **No tiene microSD.** El RTC está por confirmar: Waveshare lo lista para la 1.75C (ver `docs/firmware-reuse.md`).

El cuerpo es impreso en 3D, sin motores ni partes móviles. La placa es la única electrónica y se pone y saca con imanes. El robot es también la base de carga.

## Arquitectura

Todo habla **un único contrato de mensajes**: `show`, `ask`, `ring`, `list`, `record`, `focus`, `face`.

- `packages/face`: la especificación de la cara (`spec/face.json`, `moves.json`, `palettes.json`) y sus tipos. El `face.json` es la fuente de verdad visual; el firmware la convierte en tablas de C++ al compilar.
- `packages/protocol`: el contrato como esquemas zod, tipos TypeScript y JSON Schema generado (`schema/protocol.json`).
- `packages/virtual`: el robot virtual en el navegador: la interfaz del firmware compilada a WebAssembly, así que es la misma que la placa.
- `packages/hub`: el servicio local en Node. Recibe mensajes y los reparte al robot virtual o a la placa; sirve la API HTTP.
- `packages/relay`: el servidor (Cloudflare) que une a la placa con la Mac cuando están en redes distintas. Pasa bytes cifrados que no puede leer. Experimental.
- `packages/sdk`: cliente TypeScript (`robot.show()`, `robot.ask()`…), publicado como `@fredo/sdk`.
- `packages/mcp`: servidor MCP con las mismas acciones como tools (`fredo_show`, `fredo_ask`…). `ask` es bloqueante: el agente espera la respuesta en el robot.
- `packages/hooks`: integraciones listas, empezando por el hook `PermissionRequest` de Claude Code. `hermes/` es el plugin de Hermes Agent (Python, sin dependencias) y `openclaw/` el de OpenClaw (JavaScript, sin dependencias).
- `packages/pet-darwin`: la mascota de Mac para npm, un binario universal de `firmware/native` (`npm run pack:pet`). Dependencia opcional de `usefredo`; no es un workspace.
- `packages/cli`: el comando `fredo` (levantar el hub, `setup`, `uninstall`, `status`). Por ahora se usa con `npm link`.
- `firmware/`: la placa. Toda app vive en ella y, si la placa puede hacer el trabajo, funciona sin la Mac. A la Mac va solo lo que la placa no puede (pasar voz a texto, un agente); esa app igual aparece y, sin la Mac, dice que hay que conectarse.
- `web/`: sitio, documentación y configurador de personaje (más adelante).

El SDK, la API HTTP y el MCP son capas finas sobre el mismo contrato. Ninguna agrega comportamiento propio.

## Comportamiento del contrato

- **Buzón:** `show` (tarjetas) y `ask` (preguntas) viven en el buzón del hub, que el robot recibe entero (`inbox`). Una pregunta nueva (aprobar algo, dar un permiso a Claude o a otro agente) se abre sola en la pantalla, encima de lo que había, también si se estaba leyendo una tarjeta; al responderla se vuelve a lo anterior. Las tarjetas (notificaciones, un mensaje de chat) nunca toman la pantalla solas: esperan en el buzón. Un círculo con la cantidad, en la esquina de la cabeza (en la mascota de Mac, por fuera de la esquina), avisa que hay algo (naranja si hay una pregunta; en el menú, tocarlo abre el buzón y tocar los ojos vuelve a la cara) y Fredo llama la atención como un perrito, con una animación propia que no cambia la emoción (`motion.attention` en `face.json`: saltitos, mira el punto inclinando la cabeza, parpadea; el punto suelta una onda), al llegar algo y como recordatorio (`motion.attention.remind`): las preguntas cada 12 s, las tarjetas a los 20, 40 y 60 s y después cada 60 s, sin apagarse. Tocar la cabeza abre el buzón directo en el primer ítem ("Pregunta 1/3"); se pasa de ítem deslizando; al cerrar el buzón vuelve lo que había (una vista, una app).
- **Orden del buzón:** primero las preguntas (las más viejas arriba), después las tarjetas (las más nuevas arriba). Un origen marcado "siempre primero" (enlace "Priorizar" del ítem) va arriba en cada grupo. La marca la pone la persona, nunca el agente.
- **`show`:** queda en el buzón hasta que se lee (el botón "Leído" la saca). Una tarjeta del mismo origen y título reemplaza a la anterior. Como máximo 50 tarjetas y 24 h; se guardan en `~/.fredo/inbox.json`. `duration` se ignora.
- **`ask`:** espera arriba del buzón sin límite de tiempo, hasta que se responde en el robot o el emisor la retira. `timeoutMs` es opcional; al agotarse responde `{ approved: null, reason: "timeout" }`. Nunca se aprueba ni se rechaza por timeout. Con `options` (de 2 a 4) los botones son las opciones en lugar de Rechazar y Aprobar, y la respuesta trae `approved: true` y `choice` con la elegida. Sin robot conectado, el hub responde `no_robot` y el emisor decide por otro lado. Mientras espera, el hub manda espacios cada 30 s para que la conexión no se corte.
- **`cancel`:** el emisor puede retirar su `ask`; también cuando corta la conexión.
- **`ring`, `list`, `record`, `focus` y `view`:** se muestran al llegar y quedan fijos hasta el próximo mensaje o un `clear`. Mientras la persona lee el buzón, esperan y se muestran al cerrarlo.
- **Hablarle (experimental, en la placa):** la persona mantiene apretado el botón grande, habla y lo suelta. El sonido va al hub en mensajes binarios del mismo enlace y un `talk` (`end` o `cancel`) lo cierra. El hub lo pasa a texto en la Mac, sin internet (`packages/desktop/listen`), le pregunta a quien la persona eligió para contestar y la respuesta aparece solo en ese robot. Mientras llega, una luz gira por el borde y se ve lo que entendió y lo que hace el agente (los pasos, solo con Claude Code); a los 10 s se suma el tiempo y a los 30 s se puede cancelar tocando. Si la persona quiere (app de la Mac, Agentes → Voz), Fredo lee la respuesta con la voz que eligió, hecha en la Mac con Supertonic (las voces se descargan aparte), y a los 10 s sin respuesta pide un momento, una vez; un toque o un botón lo calla. La llamada usa la misma voz. El micrófono está abierto solo mientras se aprieta, y el sonido no se guarda en ningún lado. El botón chico es como el de un teléfono: un toque apaga la pantalla y otro la prende (si está hablando, lo calla); apretado dos segundos lo apaga (sueño profundo), y apretarlo de nuevo lo prende. Si se quedó sin nada de energía (recién puesta la batería), prende con el grande o con el cable.
- **Notas y recordatorios (experimental):** se piden hablando ("anotá que…", "recordame el viernes a las 3…", "qué notas tengo", "borrá la nota de…") a quien contesta. El agente solo convierte la frase en una orden (`memo` en la respuesta); el hub la cumple y las guarda en `~/.fredo/notes.json` (`packages/hub/src/notes.ts`). Mostrar y borrar lo resuelve el hub; la lista acompaña lo que la persona pregunta (ver Memoria), sin las que parecen una clave. En pantalla se ve lo que de verdad se guardó, con su día y hora; si falta la hora, Fredo la pregunta. A la hora, el recordatorio llega como pregunta con dos botones, "Posponer" (vuelve en 10 minutos) y "Leído", y sigue guardado hasta que se toca "Leído". No se repiten ("todos los lunes"). En la app de la Mac están en **Notas**, donde también se agregan y se borran (con "Deshacer"). La app **Notas** del menú (la arma el hub, `notesApp`, y solo llega a los robots de la persona) muestra los recordatorios a su hora y después las notas; tocar una la abre, con "Volver" y "Borrar".
- **Memoria (experimental):** es de Fredo, no del modelo: la misma con Claude Code, Codex o Hermes (`packages/hub/src/memory.ts`, en `~/.fredo/memory.json`). Aprende sola: a los 3 minutos sin preguntas, quien contesta convierte lo que la persona dijo en pocos datos duraderos y un diario corto del día, fuera de la conversación, y no se avisa. Aprende solo de las palabras de la persona a Fredo: nunca de una respuesta, una reunión, una página ni de lo que manda un agente. No guarda claves ni tarjetas (`secret`, además de la regla del agente), y lo íntimo (salud, dinero) solo si se lo piden. Lo que cambia reemplaza a lo anterior; el diario dura 180 días y los viejos se acortan. Con cada conversación van los datos, los últimos 7 días y las notas; lo más viejo, solo si la pregunta lo toca. Hablando: "acordate de…", "eso no es así", "olvidate de…" (`learn` en la respuesta; en pantalla se ve lo que de verdad se hizo). En la app de la Mac, **Memoria**: ver, corregir, borrar y dejar de aprender. Solo la usan la voz y quien tiene la clave de la app: otro programa que pregunte por HTTP ni la recibe ni le enseña.
- **"Llamame" (experimental):** si la persona le pide que la llame o que haga sonar su teléfono (porque no lo encuentra), el agente solo agrega `call` a la respuesta y el hub llama al Linphone configurado, nunca a otro número, aunque la llamada por esperas esté apagada. La pantalla dice lo que de verdad pasó; si no llegó al teléfono, queda una tarjeta.
- **Alarma (en la placa):** la placa guarda los próximos recordatorios y avisa sola, sin la Mac ni Wi-Fi, mientras esté encendida y con la hora puesta. Suena repetido, con la pantalla prendida, hasta tocar un botón; nada de un agente la tapa. El botón chico la pospone, y hablarle también. Si en 1 minuto nadie la toca se pospone sola; a la tercera queda en silencio en el buzón. Que se posponga sola no reinicia la espera para llamar por teléfono (`missed`); si la pospone la persona, sí. Lo que se contesta sin la Mac se le cuenta al reconectarse.
- **Grabar una reunión (en la placa):** la app Grabar guarda el sonido en la propia placa, sin Wi-Fi ni Mac, y dice antes para cuánto hay lugar. El disco (LittleFS, casi 20 MB, unas 2 h 40 min) es de todos: una grabación ocupa solo lo que dura. Mientras graba nada suena y la pantalla se apaga a los 5 s; el botón chico la prende y la apaga sin cortar, y el grande solo muestra la grabación. Una pregunta o un recordatorio sí prende la pantalla, sin sonido, hasta 30 s; abajo sigue el tiempo en rojo. Termina con "Terminar", o sola si se llena o queda 3 % de batería, y siempre conserva lo grabado. Al conectarse con la Mac se la pasa sola, sigue donde iba si se corta, y la borra de la placa recién cuando la Mac confirma que la tiene entera en su disco. La Mac guarda el audio y la transcripción en `~/.fredo/meetings` (`packages/hub/src/meetings.ts`), sin internet, y avisa con una tarjeta que no dice lo que se habló. El texto lo hace Apple o, si la persona la descarga (app de la Mac, Agentes → Transcripción, unos 2,8 GB), una transcripción más precisa que corre en la Mac: Cohere Transcribe 2 (`scribe.ts`), en `~/.fredo/scribe` o la copia que ya tenga Lingora, que solo se lee. Va en el idioma de la Mac; donde no entiende queda "[…]". En la app no se nombran modelos. La tarjeta trae "Resumir": solo si la persona lo toca, el texto (nunca el audio) va a quien le contesta, sin herramientas y fuera de su conversación, porque lo que otros dijeron es un dato y no una orden (`alone` en `programs.ts`; Hermes no puede ir sin herramientas, así que no resume). El resumen vuelve en la misma tarjeta y queda en `summary.txt`; cada pendiente con fecha llega como tarjeta con "Recordar", y ninguno se guarda solo. En la app de la Mac, **Reuniones** las muestra todas (diseño A de `design/reuniones-propuestas.html`): buscar, escuchar, leer la transcripción y el resumen, resumir, recordar un pendiente y borrar (con confirmación); son rutas del hub solo para la app, con su clave. El segundo botón de una tarjeta (`action`) es solo del hub: un agente no lo puede pedir.
- **Apps en la placa:** la placa guarda todas las apps en su disco (`apps.json`) y las muestra apenas prende, con o sin la Mac; agregarlas y quitarlas se sigue haciendo desde la Mac. Las de datos públicos (Clima, un precio) las consulta sola, al abrirlas y cada minuto mientras se miran (`firmware/components/fredo_ui/live.cpp`, que arma las mismas vistas que el hub); sin internet muestran el último dato y, pasados 20 minutos, su antigüedad ("hace 3 h"). Las que necesitan la Mac (cuota de Claude y Codex) lo dicen al abrirse. En Notas se lee y se borra sin la Mac: lo borrado se le cuenta al volver.
- **Dormir (en la placa):** sin uso, la pantalla se apaga a los 30 s con batería y a los 5 min con cable (Configuración → Pantalla). La despiertan los dos botones y una pregunta de un agente; una tarjeta no. Dormido sigue conectado y, si la computadora no está, la sigue buscando, cada vez con menos frecuencia. Solo se apaga del todo con el botón chico o con la batería casi agotada (2 %).
- **Si se cuelga (en la placa):** si el programa o la pantalla dejan de avanzar 20 s, se reinicia solo (`care.cpp`); tras tres seguidas espera 5 min, para no quedar reiniciándose sin parar. También se reinicia tras una falla. Una grabación conserva lo guardado (cada 5 s). Al ver la Mac se lo cuenta: queda una tarjeta, "Me reinicié solo", y en el registro del hub, dónde estaba el programa.
- **Sacudirlo (en la placa):** con la cara en pantalla, varias idas y vueltas fuertes seguidas lo marean (`dizzy`, con su sonido). Caminar con él no.
- **Papa caliente (en la placa):** mientras dura una ronda (de 15 a 45 s) nada toma la pantalla: no responde a los toques y lo que llega, también una pregunta, espera a que termine. Se sale con el botón chico.
- **ORBIT (en la placa):** un juego de naves. Se cambia de órbita inclinando la placa (o tocando, si se elige "Control: tocar") y un toque da un impulso que gasta energía. Una pregunta o una alarma sí lo tapa: el juego espera y vuelve con una cuenta de 3. Se pausa tocando el puntaje o con el botón chico. Dibujo: `design/fredo-orbit.png`.
- **Gestos:** en la cara, subir abre el menú y bajar abre el panel (batería, sonido, dormir, brillo y volumen). En una app, deslizar por la orilla de abajo cambia de app y subir desde ahí vuelve al menú; en el resto, deslizar de costado solo mueve lo de adentro.
- **Quién contesta:** una lista de la persona (hasta 12). Cada uno es un programa que ya usa con su cuenta (Claude Code, Codex o Hermes), con el modelo que quiera y un nombre, que titula sus respuestas. Se arma en la app de la Mac (Agentes) y se elige ahí, en la mascota o en el robot (Configuración → Quién contesta). Sin elegir nada usa el modelo y el esfuerzo que la persona tiene en ese programa, y Fredo muestra cuál es; el que se elige acá vale solo para Fredo. Si el elegido falla, Fredo lo dice: nunca le pasa la pregunta a otro.
- **Hook de Claude Code:** `null` significa sin decisión, y Claude Code tiene que preguntar en la terminal como siempre. El permiso se pide en los dos lados; si se responde en la terminal, sale del buzón.
- **Después de responder un `ask`:** el robot espera a que termine la reacción (aplastamiento + reacción, tiempos de `face.json`) antes de volver al buzón, para que se vea la respuesta.
- **Robot desconectado:** emoción sleepy con toda la cara al 50 % de opacidad, sin gaze ni travesura en reposo. Al reconectar: surprised breve y vuelta a neutral.

## Stack

- **Cara e interfaz del robot:** un solo código, en C++ con LVGL (`firmware/components/fredo_ui`). Corre en la placa y, compilado a WebAssembly con Emscripten (`firmware/web`), en el robot virtual. No hay una segunda versión en TypeScript.
- **Hub, SDK, MCP y hooks:** Node y TypeScript.
- **Web y configurador:** Next.js con React. Más adelante, un wrapper `@fredo/react` (`<Fredo />`) que monta el mismo WebAssembly en un canvas.
- **Firmware:** C++ con ESP-IDF 6.0.x y LVGL 9.5 (no Rust). C++ porque el código que copiamos de XiaoZhi está en C++.
- **Palabra de activación:** "Fredo", detectada con MultiNet de ESP-SR (la palabra se escribe como texto, gratis; XiaoZhi ya lo soporta). Sin modelos pagos; si no alcanza, microWakeWord. Tocar o levantar el robot para hablar queda siempre como respaldo.
- **General:** npm workspaces, TypeScript estricto, ESM y Vitest.

## Convenciones

- En React, cada componente va en su propia carpeta con un archivo `index` (`BestPrice/index.tsx`, no `BestPrice.tsx`).
- Botones siempre con colores planos, sin degradados ni resplandores.

## Diseño

- `design/fredo-cara-prototipo.html`: el prototipo aprobado de la cara. Abre con doble clic y tiene todos los controles. Es la referencia visual.
- `design/prototipo-cara.dc.html`: la fuente del mismo prototipo. Dentro del `<script>`, la clase `Component` y su `renderVals()` tienen todos los valores: geometría por emoción (`eyeGeo`, `lidCfg`, `browCfg`, `mouthCfg`, `faceT`), transformaciones a componentes (`comp`), estilos, tiempos y curvas. `go()` es el latido de emoción antes de cada componente, `react()` las reacciones y `componentDidMount()` la travesura en reposo.

Decisiones visuales cerradas:
- Ojos estilo neón por defecto, **sin brillo** (el brillo es una capa opcional, apagada).
- Personaje **solo ojos sobre una cabeza suave**: sin boca ni cejas (`defaults` de `face.json`: cejas `none`, boca `never`, `head` encendida). Los ojos van sobre la cabeza (`layers.head`, `design/referencia-cara-reposo.png`); arriba de una app o en el dial es la misma cabeza en chico (no cambia de forma). Las emociones se expresan con los ojos (párpados, ^^, estrellas); la lengua, las chispas y los engranajes quedan como extras para momentos puntuales. El estilo con boca y cejas sigue como opción. Referencias: `design/referencia-apps-ojos.png` y `design/principios-ux.md`.
- La boca y los ojos cerrados de "contento" toman el color de los ojos (blancos en los estilos blanco e iris).
- Ítems del buzón (`ask` y `show`), todo centrado: quién lo manda (con "1/3" si hay varios), título y un adelanto del texto de hasta tres líneas (dos si hay opciones), cortado con "…"; las líneas se miden y se cortan en espacios o después de `/`, `-` y `_`. Lo que un agente pide permiso para hacer va en un recuadro del ancho de los dos botones. De un agente se muestra el nombre ("Claude Code"), nunca el id de la sesión. Si el texto no entra, termina con "Ver más" en color y tocarlo abre el panel de `expand` (`face.json`) con el texto completo: se desplaza arrastrando (o con la rueda y las flechas) y se cierra tocándolo. Los botones están siempre: "Rechazar" y "Aprobar" en una pregunta (o sus opciones, en dos filas de dos, en cian y cortadas con "…"; una sola en su fila ocupa todo el ancho), "Leído" en una tarjeta. "Aprobar" va en color pleno: es la acción principal. "Priorizar" es opcional: un enlace chico en gris debajo ("Desfijar" si ya está marcado).
- Notas y recordatorios: el estilo A, "Reloj", de `design/notas-propuestas.html`. La hora muy grande y el borde de la pantalla como esfera, con un punto en la hora (componente `clock`; arriba, donde está la cabeza, el punto va justo debajo de ella). Al confirmar va en blanco y cian; al sonar, en amarillo, con "Posponer" y "Leído" (en color pleno). Una nota lleva su lápiz amarillo. La lista es una línea de tiempo (`row` con `rail`).
- Grabar: el estilo A, "Pulso", de `design/grabar-propuestas.html` (`pulse.cpp`). El borde de la pantalla es la voz: 60 rayas, una por segundo del minuto, de un lado de la cabeza al otro, más largas cuanto más fuerte se escucha; en rojo lo ya grabado y en blanco el segundo que corre. En el centro, el tiempo muy grande. Antes de empezar muestra para cuánto hay lugar. Al terminar, las mismas rayas son la grabación entera y se pintan de cian a medida que pasa a la Mac. Con una pregunta encima, las rayas quedan finas contra el borde.
- Todos los componentes limitan sus textos: títulos en 1 línea y textos secundarios en 2, con "…" (tarjeta, anillo, lista y foco; cada fila de la lista en 1 línea). Si algo se corta, termina con "… Ver más" en color; tocarlo abre el mismo panel con el texto completo (`expand` de cada componente en `face.json`; en la lista, el título y todas las filas). Con el panel abierto no se ve lo de abajo.
- Legibilidad primero: toda combinación de estilos tiene que funcionar en todas las emociones y componentes.
