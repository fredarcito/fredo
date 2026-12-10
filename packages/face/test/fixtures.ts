import type { AnyComponentProps, FaceState, FaceStyle, Mode } from '../src/types.ts';
import { BROW_STYLES, COMPONENTS, EMOTIONS, EYE_STYLES, MOUTH_MODES } from '../src/types.ts';

export const ALL_MODES: Mode[] = [...EMOTIONS, ...COMPONENTS];

/** Sample content for every component (Spanish). */
export const SAMPLE_PROPS: AnyComponentProps = {
  card: { title: 'Build listo', subtitle: 'lingora · main · hace 2 min' },
  ask: { label: 'CLAUDE CODE', title: '¿Aprobar?', detail: 'npm run deploy' },
  ring: { value: 0.68, label: 'tokens de hoy' },
  list: {
    title: 'Hoy',
    items: [
      { time: '10:00', label: 'Daily' },
      { time: '11:30', label: 'Cliente' },
      { time: '15:00', label: '1:1', dim: true },
    ],
  },
  rec: { elapsed: '32:14' },
  focus: { remaining: '24:59', label: 'modo foco · solo lo urgente' },
};

export function* allStyles(): Generator<FaceStyle> {
  for (const eyes of EYE_STYLES)
    for (const brows of BROW_STYLES)
      for (const mouth of MOUTH_MODES)
        for (const shine of [false, true]) for (const head of [false, true]) yield { eyes, brows, mouth, shine, head };
}

export function state(mode: Mode, style: FaceStyle, extra: Partial<FaceState> = {}): FaceState {
  return { mode, squash: false, gaze: null, style, locale: 'es', ...extra };
}
