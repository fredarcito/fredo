// Demo copy in English and Spanish. The Spanish content mirrors the prototype.
import type { ComponentProps, BrowStyle, ComponentKind, Emotion, EyeStyle, Locale, Mode, MouthMode } from '../src/index.ts';

export interface DemoStrings {
  kicker: string;
  title: string;
  intro: string;
  devWrites: string;
  styleHeading: string;
  emotionsHeading: string;
  componentsHeading: string;
  language: string;
  eyes: Record<EyeStyle, string>;
  shine: { on: string; off: string };
  head: { on: string; off: string };
  brows: Record<BrowStyle, string>;
  mouth: Record<MouthMode, string>;
  emotions: Record<Emotion, string>;
  components: Record<ComponentKind, string>;
  props: ComponentProps;
  sdk: Record<Mode, string>;
  notes: Record<Mode, string>;
}

export const strings: Record<Locale, DemoStrings> = {
  es: {
    kicker: 'Fredo · cara',
    title: 'Ojos de neón, carácter cómplice.',
    intro: 'Ojos turquesa luminosos con pupila grande, cejas en arco y una boca en cada estado. Cuando está muy feliz, ojos de estrella. Los interruptores siguen arriba por si querés comparar. Cuando está tranquilo, de vez en cuando hace una travesura. Se aplasta antes de moverse y rebota apenas. Pasá el mouse por la pantalla: mueve los ojos para mirarte.',
    devWrites: 'Lo que escribe el dev',
    styleHeading: 'Estilo: combiná hasta que te guste',
    emotionsHeading: 'Emociones',
    componentsHeading: 'Componentes',
    language: 'Idioma',
    eyes: { neon: 'Neón', glow: 'Ojos luminosos', white: 'Blanco + pupila', iris: 'Blanco + iris' },
    shine: { on: 'Con brillo', off: 'Sin brillo' },
    head: { on: 'Con cabeza', off: 'Sin cabeza' },
    brows: { none: 'Sin cejas', straight: 'Cejas rectas', arch: 'Cejas en arco' },
    mouth: { never: 'Sin boca', some: 'Boca a veces', always: 'Boca siempre' },
    emotions: {
      neutral: 'Reposo', content: 'Contento', starry: '¡Estrellas!', smug: 'Cómplice', happy: 'Feliz', playful: 'Juguetón',
      curious: 'Curioso', worried: 'Preocupado', surprised: 'Sorprendido', sleepy: 'Con sueño', angry: 'Enojado',
    },
    components: { card: 'Tarjeta', ask: 'Pregunta', ring: 'Progreso', list: 'Lista', rec: 'Grabando', focus: 'Foco' },
    props: {
      card: { title: 'Build listo', subtitle: 'lingora · main · hace 2 min' },
      ask: { label: 'Claude Code', title: '¿Aprobar?', detail: 'npm run deploy' },
      ring: { value: 0.68, label: 'tokens de hoy' },
      list: { title: 'Hoy', items: [{ time: '10:00', label: 'Daily' }, { time: '11:30', label: 'Cliente' }, { time: '15:00', label: '1:1', dim: true }] },
      rec: { elapsed: '32:14' },
      focus: { remaining: '24:59', label: 'modo foco · solo lo urgente' },
    },
    sdk: {
      neutral: "robot.face('neutral')", content: "robot.show({ title: 'Reunión guardada', mood: 'good' })",
      starry: "robot.show({ title: '¡Deploy exitoso!', mood: 'great' })", smug: "robot.face('smug')", happy: "robot.face('happy')",
      playful: "robot.face('playful')", curious: "robot.face('curious')", worried: "robot.face('worried')",
      surprised: "robot.face('surprised')", sleepy: "robot.face('sleepy')", angry: "robot.show({ title: 'CI falló', mood: 'bad' })",
      card: "robot.show({ title: 'Build listo', mood: 'good' })", ask: "await robot.ask('¿Aprobar?', { detail: cmd })",
      ring: "robot.ring({ value: 0.68, label: 'tokens de hoy' })", list: "robot.list({ title: 'Hoy', items: agenda })",
      rec: "await robot.record({ to: 'lingora' })", focus: 'robot.focus({ minutes: 25 })',
    },
    notes: {
      neutral: 'Reposo: ojos de neón bien abiertos mirando hacia arriba, cejas en arco y una sonrisita. Mira alrededor; pasá el mouse y te sigue.',
      content: 'Contento: ojos cerrados sonriendo y una sonrisa chica. Para un gracias, una tarea terminada o un saludo.',
      starry: '¡Muy feliz! Ojos de estrella un poco inclinados, sonrisa luminosa, destellos al costado y un saltito. Para los grandes logros.',
      smug: 'Cómplice: párpados pesados y relajados, mirada de costado, una ceja más alta y sonrisa torcida. Seguro y pícaro, sin ser infantil.',
      happy: 'Feliz con seguridad: ojos abiertos, cejas arriba y una sonrisa amplia, sin abrir la boca.',
      playful: 'Guiña un ojo, levanta una ceja y saca la lengua. En reposo lo hace solo, de vez en cuando.',
      curious: 'Ladea la cabeza, agranda un ojo y levanta una ceja.',
      worried: 'Preocupado: ojos grandes mirando arriba al costado, cejas levantadas, boquita torcida y engranajes girando.',
      surprised: 'Ojos enormes, cejas muy arriba y boca en "o".',
      sleepy: 'Párpados a media asta, sin brillo, la cabeza baja un poco.',
      angry: 'Cejas hacia adentro, párpados en V. Con moderación.',
      card: 'Se alegra, los dos ojos se juntan en un solo círculo de luz, se dibuja el check y el texto sube. Al salir, el círculo se vuelve a separar en dos ojos.',
      ask: 'Se pone curioso y cada ojo se vuelve un botón de luz: rojo para no, verde para sí. Se dibujan la cruz y el check y la pregunta sube. Tocá uno.',
      ring: 'Curiosea y los ojos se abren hasta volverse el anillo. El progreso se llena con luz y el número sube.',
      list: 'Los ojos suben a espiar y la lista entra de a una fila.',
      rec: 'Se sorprende, los ojos se juntan en un punto rojo que late, sube el tiempo y la onda aparece barra por barra.',
      focus: 'Le da sueño, los ojos se cierran en dos líneas tenues y el tiempo sube debajo.',
    },
  },
  en: {
    kicker: 'Fredo · face',
    title: 'Neon eyes, a knowing character.',
    intro: 'Glowing teal eyes with big pupils, arched brows and a mouth for every state. When it is really happy, star eyes. The switches above let you compare styles. When it is calm, it gets up to some mischief now and then. It squashes before moving and bounces just a little. Move the mouse over the screen: its eyes follow you.',
    devWrites: 'What the developer writes',
    styleHeading: 'Style: mix until you like it',
    emotionsHeading: 'Emotions',
    componentsHeading: 'Components',
    language: 'Language',
    eyes: { neon: 'Neon', glow: 'Glowing eyes', white: 'White + pupil', iris: 'White + iris' },
    shine: { on: 'Shine', off: 'No shine' },
    head: { on: 'Head', off: 'No head' },
    brows: { none: 'No brows', straight: 'Straight brows', arch: 'Arched brows' },
    mouth: { never: 'No mouth', some: 'Mouth sometimes', always: 'Mouth always' },
    emotions: {
      neutral: 'Resting', content: 'Content', starry: 'Starry!', smug: 'Smug', happy: 'Happy', playful: 'Playful',
      curious: 'Curious', worried: 'Worried', surprised: 'Surprised', sleepy: 'Sleepy', angry: 'Angry',
    },
    components: { card: 'Card', ask: 'Ask', ring: 'Progress', list: 'List', rec: 'Recording', focus: 'Focus' },
    props: {
      card: { title: 'Build ready', subtitle: 'lingora · main · 2 min ago' },
      ask: { label: 'Claude Code', title: 'Approve?', detail: 'npm run deploy' },
      ring: { value: 0.68, label: "today's tokens" },
      list: { title: 'Today', items: [{ time: '10:00', label: 'Daily' }, { time: '11:30', label: 'Client' }, { time: '15:00', label: '1:1', dim: true }] },
      rec: { elapsed: '32:14' },
      focus: { remaining: '24:59', label: 'focus mode · urgent only' },
    },
    sdk: {
      neutral: "robot.face('neutral')", content: "robot.show({ title: 'Meeting saved', mood: 'good' })",
      starry: "robot.show({ title: 'Deploy succeeded!', mood: 'great' })", smug: "robot.face('smug')", happy: "robot.face('happy')",
      playful: "robot.face('playful')", curious: "robot.face('curious')", worried: "robot.face('worried')",
      surprised: "robot.face('surprised')", sleepy: "robot.face('sleepy')", angry: "robot.show({ title: 'CI failed', mood: 'bad' })",
      card: "robot.show({ title: 'Build ready', mood: 'good' })", ask: "await robot.ask('Approve?', { detail: cmd })",
      ring: "robot.ring({ value: 0.68, label: \"today's tokens\" })", list: "robot.list({ title: 'Today', items: agenda })",
      rec: "await robot.record({ to: 'lingora' })", focus: 'robot.focus({ minutes: 25 })',
    },
    notes: {
      neutral: 'Resting: wide-open neon eyes looking up, arched brows and a little smile. It looks around; hover and it follows you.',
      content: 'Content: closed, smiling eyes and a small smile. For a thank-you, a finished task or a hello.',
      starry: 'Really happy! Slightly tilted star eyes, a bright smile, sparkles on the side and a little hop. For big wins.',
      smug: 'Smug: heavy, relaxed lids, a sideways look, one brow higher and a crooked smile. Confident and cheeky, never childish.',
      happy: 'Confidently happy: open eyes, raised brows and a wide closed-mouth smile.',
      playful: 'Winks, raises a brow and sticks its tongue out. It does this on its own now and then while resting.',
      curious: 'Tilts its head, widens one eye and raises a brow.',
      worried: 'Worried: big eyes looking up to the side, raised brows, a crooked little mouth and spinning gears.',
      surprised: 'Huge eyes, brows way up and an "o" mouth.',
      sleepy: 'Half-closed lids, no sparkle, head dropping a little.',
      angry: 'Brows pulled in, lids in a V. Used sparingly.',
      card: 'It cheers up, both eyes merge into a single circle of light, the check draws itself and the text rises. On exit the circle splits back into two eyes.',
      ask: 'It gets curious and each eye becomes a light button: red for no, green for yes. The cross and check draw in and the question rises. Tap one.',
      ring: 'It peeks and the eyes open up into the ring. The progress fills with light and the number rises.',
      list: 'The eyes move up to peek and the list comes in one row at a time.',
      rec: 'It is surprised, the eyes merge into a pulsing red dot, the time rises and the wave appears bar by bar.',
      focus: 'It gets sleepy, the eyes close into two faint lines and the time rises below.',
    },
  },
};
