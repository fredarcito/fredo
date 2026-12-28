# Principios de UX para las apps de Fredo

Fuente: la guía de ProtoPie sobre UX de smartwatches
(https://www.protopie.io/blog/ultimate-guide-to-smartwatch-ux), adaptada a Fredo.
Referencia visual: `referencia-apps-ojos.png`.

Fredo no es un reloj: se mira desde el escritorio, a unos 50–70 cm, más lejos
que un reloj en la muñeca. Por eso la legibilidad pesa todavía más.

## Principios

1. **Se entiende de un vistazo.** Un dato principal por vista, legible en 2 s.
   Si mirar el teléfono o la compu es más simple, la vista sobra.
2. **Poco esfuerzo.** Cada acción con la menor cantidad de pasos y gestos.
   Solo lo esencial de cada app.
3. **Gestos predecibles.** Hacia arriba abre el dial, hacia abajo vuelve a la
   cara, tocar abre. Nunca un gesto que haga lo contrario de lo que se espera.
4. **Navegación poco profunda.** Cara → dial → app: nada de apps dentro de apps.
   Para moverse entre apps, de costado (páginas), no hacia adentro.
5. **Letras legibles.** Nada chico ni fino. Mínimos provisorios: 20 px para
   textos secundarios y 24 px para el texto normal en la pantalla de 466
   (18 y 21 en el lienzo de 404), con peso 500 o más. Hay que probarlos en la placa.
6. **El color ordena.** El color marca jerarquía y estado (bien, mal, info),
   junto con la forma; nunca solo el color.
7. **Pocas animaciones.** El contenido aparece enseguida; no se espera a una
   animación para leer un dato. La vida está en los ojos de Fredo, no en el
   contenido.
8. **Avisos que se cierran con un gesto.** Claros, sin datos sensibles en pantalla.
9. **Imágenes chicas.** Pocas y livianas: el hub las convierte antes de mandarlas.
10. **Fredo muestra poco; la compu, el resto.** Lo que no entra va a "Ver más"
    o se abre en la compu.
11. **Sin vibración.** La placa no vibra: los avisos se marcan con reacciones
    de la cara y, más adelante, sonido.

## El personaje: ojos sobre una cabeza suave

Fredo es solo ojos: sin boca, cejas ni rubor (`defaults` de `face.json`:
cejas `none`, boca `never`; el estilo con boca y cejas sigue disponible como
opción). En reposo, los ojos van sobre una cabeza suave
(`referencia-cara-reposo.png`, `layers.head`): un cuadrado muy redondeado con
los lados apenas hundidos, relleno oscuro con un degradé suave y un borde
fino, sin brillo. Arriba de una app o en el dial es la misma cabeza en chico:
no cambia de forma, para que siempre sea el mismo Fredo. La lengua, las chispas y los engranajes quedan como extras
para momentos puntuales (la lengua asoma en playful). Las emociones se leen en los ojos:
párpados, ^^ (sin la sonrisita de abajo), estrellas, engranajes. Ajustes para
leerse sin boca: happy cierra los ojos (^^, igual que content por ahora),
surprised abre mucho los ojos con pupilas normales, y worried inclina los
párpados hacia afuera (al revés que angry); los engranajes quedan para un
futuro; "pensando" usa la cara `curious` con un signo "?".

## La cabeza chica

Los ojos y la cabeza son la identidad de Fredo en todas las apps:

- Al abrir una app o una vista, la cabeza se achica arriba (o al centro del
  dial) y los ojos miran el contenido. Antes era un círculo de ojos, como en
  `referencia-apps-ojos.png`; se cambió por la cabeza chica porque el cambio
  de forma no aportaba y vacío (con ^^) se veía raro.
- Su borde fino también informa: un arco de progreso que lo recorre desde
  arriba (`progress` en una vista).
- Los ojos siguen mostrando el ánimo de la vista.

## Colores

Paleta viva sin brillo: ojos en cian saturado (`#22D3EE` en el tono medio),
íconos y acentos "info" en el mismo cian. Todo lo demás casi negro, para que
resalten los ojos y para aprovechar el OLED:

- Fondo exterior: negro puro (`#000000`), con los píxeles apagados.
- Centro de la pantalla: apenas más claro que el negro (`#05080B`), sin que
  se note como un círculo.
- Cabeza: grafito casi negro (`#0E141B` → `#0B1016`), no azulada.
- Borde de la cabeza: muy sutil (`#17232D` al 60 %), solo para insinuar la forma.

## Tipos de apps (provisorio)

Una app es una sola pantalla con un dato principal. Los tipos que ya hay:

- **Valor:** ícono, etiqueta, número grande, cambio y gráfico con área (Bitcoin, Clima).
- **Filas:** hasta 3 filas con ícono o monograma, título y subtítulo, un valor o
  un cambio a la derecha y un punto cian de "no leído" (Agenda, Mensajes, Mercados).
- **Panel:** un título y hasta 3 viñetas de una línea (Resumen, avisos).
- **Controles:** título, detalle y hasta 3 botones redondos de ícono (Música).

Las superficies son negras con el borde tenue de la cabeza. Con una app
abierta, deslizar por la orilla de abajo, siguiendo el borde, pasa a la app
vecina (como la barra del iPhone); subir desde ahí
achica la app bajo el dedo y vuelve al menú. La marca una curva gris corta (22° a 189 del
centro, `#4A6677`), que al deslizar se aclara y sigue al dedo. En el resto de la pantalla, deslizar de costado
solo mueve lo de adentro: una barra, una página, un mensaje. Las barras se
agarran también tocando un poco al lado.

## Estados del asistente (provisorio)

La cabeza muestra en qué anda el agente, sin tapar la pantalla: igual en
reposo, arriba de una app y en el dial. Detrás de un componente (pregunta,
tarjeta) el estado espera y vuelve cuando el componente se va.

- **Pensando:** los primeros 5 segundos, sin texto. Cara pensativa (`curious`) y los engranajes (`layers.gears`) girando dentro de la cabeza, arriba a la derecha (en la mascota, el número del buzón va afuera de la esquina, así no se tapan); aparecen creciendo y giran sin parar, en sentidos opuestos. Los ojos los miran y parpadean lento (`motion.thinking` de `face.json`). La pantalla vuelve a la cara mientras espera. **Si la persona le habló a Fredo**, además: una luz cian gira por el borde (una vuelta cada 1,8 s) y debajo de la cabeza va lo que entendió, entre comillas y en celeste, y después lo que hace el agente ("Buscando en internet"). A los 10 s se suma el tiempo; a los 30 s van el paso, el proyecto y cuánto lleva, y "Tocá para cancelar".
  **Si un agente trabaja en la computadora** más de 5 segundos, debajo de la cabeza va quién es y en qué proyecto ("Claude Code · fredo", en celeste, con "+1" si hay otro), qué hace ("Corriendo las pruebas"; entre pasos, "Pensando la respuesta") y, desde el minuto, cuánto lleva. A los 2 minutos sin noticias dice "Sin novedades hace 2 min". Nunca el comando ni la dirección: pueden llevar una clave. Sobre una app o el menú no hay texto. En la mascota todavía no: su ventana es solo la cabeza.
- **Escuchando:** un aro de luz por todo el borde, liso en silencio, que ondea con la voz de la persona (dos líneas, la de atrás más oscura). Fredo inclina apenas la cabeza, la mira, levanta una ceja y asiente despacio cuando hace una pausa. Arriba de una app y en la mascota siguen las tres barritas a cada lado.
- **Respondiendo:** ojos ^^ un momento y vuelta al reposo (`happy`, como una reacción).
- **Aviso:** un punto cian arriba a la derecha que late (`recBlink`). Un toque lo borra.

Todo en cian, sin brillo. Con varios agentes se ve uno solo: aviso, después
escuchando, después pensando.

## Buzón (provisorio)

Nada tapa lo que estás mirando: las tarjetas y las preguntas esperan en un buzón
y Fredo te avisa como un perrito.

- **Cuántos hay:** un círculo cian con el número, donde va el punto de aviso; late
  mientras espera una pregunta. Solo se ve con la cabeza a la vista.
- **Llamar la atención:** una animación propia, siempre igual y sin cambiar la
  emoción (`motion.attention` en `face.json`): dos saltitos que se aplastan al
  caer, mira el número con la cabeza inclinada hacia él, vuelve a mirarte con un
  doble parpadeo, y el número late con la onda `ripple`. Dura unos 1,5 s. Se
  repite cada 12 s mientras espera una pregunta; con tarjetas, a los 20 s, 40 s y
  después cada 60 s (se espacia, nunca se apaga). Nunca detrás de un componente,
  con el buzón abierto ni desconectado; con "reducir movimiento" solo late el
  número. Los valores son provisorios.
- **El buzón:** una lista de 3 filas por página (deslizar de costado para más),
  con un ícono (pregunta, campana, o estrella si el origen va "siempre primero"),
  el título, el origen y hace cuánto. Las preguntas llevan el punto de no leído.
- **Gestos:** tocar la cabeza (o la tecla `i`) abre; tocar una fila abre el ítem;
  mantener apretada una fila marca su origen "siempre primero"; deslizar hacia
  abajo, mantener apretado afuera de las filas o Escape cierra.

Todos estos valores son provisorios: no están en un diseño todavía.

Pendiente de decidir: el tamaño final de la cabeza, de las letras y de las
marcas de estado, probado en la placa.

## Escribirle a Fredo (Mac)

El compositor es la misma vista compartida: el título "Preguntale a Fredo" y
una píldora oscura (el tono `track` de las vistas, con un borde fino del cian de
la cabeza). La Mac solo escribe encima: texto claro, sugerencia en gris y cursor
cian, sin bordes ni fondos nativos. Al enviar, vuelve a la cara pensando, y la
respuesta llega como tarjeta con "Ver más" para el texto completo.
