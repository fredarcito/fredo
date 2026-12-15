import palettes from '../spec/palettes.json' with { type: 'json' };

export const tones = new Map(Object.entries(palettes.expressions));

// A single palette per expression keeps the rim, eyes and specular marks
// consistent. Use the same colors for the two stages following a yawn.
export const paletteCss = Object.entries(palettes.tones).map(([tone, p]) =>
  `.fredo-face[data-tone="${tone}"] {--rim:${p.rim};--light:${p.light};--top:${p.top};--core:${p.core};--base:${p.base}}`
).join('\n') + `
.fredo-face [data-part=head] stop {transition:stop-color 360ms ease}
.fredo-face [data-part=head] path[stroke] {transition:stroke 330ms ease}
.fredo-face[data-tone] [data-part=head] {--glint-glow:var(--rim)}
.fredo-face[data-tone] [data-part=head] stop {stop-color:var(--core)}
.fredo-face[data-tone] [data-part=head] stop:first-child {stop-color:var(--top)}
.fredo-face[data-tone] [data-part=head] stop:last-child {stop-color:var(--base)}
.fredo-face[data-tone] [data-part=head] path[stroke] {stroke:var(--rim)}
.fredo-face[data-tone] [data-part=head] path.fredo-glint {stroke:var(--light)}
.fredo-face[data-tone] [data-part^=brow] {border-color:var(--light)!important;filter:none!important}
.fredo-face[data-tone] [data-part=bezel] {background:var(--rim)!important}
.fredo-face [data-part^=eye]::before {
  content:"";position:absolute;inset:0;opacity:0;pointer-events:none;
  background:radial-gradient(ellipse at 48% 40%,#fff 0%,#ffffffcc 26%,transparent 74%),#00dafa;
  transition:opacity 250ms ease,background-color 310ms ease;
}
.fredo-face[data-neon][data-tone] [data-part^=eye]::before {opacity:1;background-color:var(--rim)}
.fredo-face[data-tone=rose] [data-part^=pupil]::before {background:#ef245d}
.fredo-face[data-tone] [data-part=mouth] {filter:none!important;border-color:var(--light)!important}
`;
