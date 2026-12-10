// Loads the Component class from the prototype source (design/prototipo-cara.dc.html) so
// tests can call its renderVals() directly.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PROTOTYPE_PATH = fileURLToPath(new URL('../../../design/prototipo-cara.dc.html', import.meta.url));

export interface PrototypeState {
  mode: string; squash: boolean; gx: number; gy: number; hover: boolean;
  eyeStyle: string; brows: string; mouthMode: string; shine: boolean;
}
export interface PrototypeComponent {
  state: PrototypeState;
  renderVals(): Record<string, unknown>;
}

export function loadPrototype(): new () => PrototypeComponent {
  const html = readFileSync(PROTOTYPE_PATH, 'utf8');
  const start = html.indexOf('class Component extends DCLogic');
  const end = html.indexOf('</script>', start);
  if (start < 0 || end < 0) throw new Error('Component class not found in prototype');
  const src = html.slice(start, end);
  class DCLogic {
    props: unknown; state: Record<string, unknown> = {};
    constructor(props?: unknown) { this.props = props ?? {}; }
    setState(o: Record<string, unknown>) { Object.assign(this.state, o); }
  }
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function('DCLogic', `${src}\nreturn Component;`)(DCLogic) as new () => PrototypeComponent;
}
