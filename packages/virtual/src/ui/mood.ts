// Fredo's mood for a view (EXPERIMENTAL, provisional rule): the agent's choice,
// or one read from the view: a change up → happy, down → worried.

import type { Emotion } from '@fredo/face';
import type { ViewLike } from './render.ts';

export function viewMood(view: ViewLike, mood?: Emotion): Emotion {
  if (mood) return mood;
  let up = false;
  let down = false;
  for (const el of Object.values(view.elements)) {
    if (el.type !== 'delta') continue;
    const v = el.props?.value;
    if (typeof v !== 'number') continue;
    if (v > 0) up = true;
    if (v < 0) down = true;
  }
  if (down) return 'worried';
  if (up) return 'happy';
  return 'neutral';
}
