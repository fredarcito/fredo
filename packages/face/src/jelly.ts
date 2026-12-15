// Match vertices between poses. The same eye outline bends into a sleeping
// arc, so there is never a second pair of eyelids to cross-fade.
function eyeOutline(open: number, bend = -16): string {
  const points = Array.from({ length: 64 }, (_, i) => {
    const angle = i * Math.PI / 32;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    const closedY = 50 - bend * .65 + bend * x * x + 5.4 * Math.sign(y) * Math.abs(y) ** .55;
    const px = 50 + x * (40 + 10 * open);
    const py = closedY * (1 - open) + (50 + 50 * y) * open;
    return `${px.toFixed(2)}% ${py.toFixed(2)}%`;
  });
  return `polygon(${points.join(',')})`;
}

// Same winding and vertex count as the open eye. Curve both eyes inward
// at the instant of the sneeze, with rounded ends instead of a flat slit.
function scrunch(side: number): string {
  const points = Array.from({ length: 64 }, (_, i) => {
    const angle = i * Math.PI / 32;
    const y = Math.sin(angle);
    const x = Math.cos(angle);
    const bend = 22 - 50 * (Math.hypot(y, .21) - .21);
    const px = 50 + side * bend + 9 * Math.sign(x) * Math.abs(x) ** .28;
    return `${px.toFixed(2)}% ${(50 + y * 31).toFixed(2)}%`;
  });
  return `polygon(${points.join(',')})`;
}

// Clip the visible portion of a round eye instead of drawing a black lid
// over the head. Identical point order lets every pose interpolate.
function lid(top: number, slope: number, bottom = 100): string {
  const points = Array.from({ length: 64 }, (_, i) => {
    const angle = i * Math.PI / 32;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    const limit = Math.min(bottom, Math.max(top + slope * x, 50 + 50 * y));
    const radius = Math.sqrt(Math.max(0, 1 - ((limit - 50) / 50) ** 2));
    const px = 50 + 50 * Math.sign(x) * Math.min(Math.abs(x), radius);
    return `${px.toFixed(2)}% ${limit.toFixed(2)}%`;
  });
  return `polygon(${points.join(',')})`;
}

const smile = eyeOutline(0, 21);
const awake = eyeOutline(1);
const shut = eyeOutline(0);

// Keep details mounted so both entering and leaving poses can interpolate.
export const jellyCss = `
.fredo-detail {
  position:absolute; pointer-events:none; opacity:0; transform:scale(.7,.24);
  transition:opacity 145ms ease,transform 220ms ease-in;
}
.fredo-face[data-mode=happy] .fredo-laugh,
.fredo-face:is([data-gesture=shy],[data-gesture=love],[data-gesture=kiss]) .fredo-flush,
.fredo-face[data-gesture=boo] .fredo-round {
  opacity:1; transform:scale(1);
  transition:opacity 180ms ease 115ms,transform 350ms cubic-bezier(.22,1.28,.44,1) 95ms;
}
.fredo-face [data-inactive] * {animation-play-state:paused!important}
.fredo-face [data-part=head] {transform-origin:50% 47%}
.fredo-face [data-part^=iris] {transition:opacity 180ms ease}
.fredo-face:is([data-gesture=kiss],[data-gesture=love],[data-gesture=dizzy]) [data-part^=iris] {opacity:0}
.fredo-face:is([data-mode=playful],[data-mode=smug]) [data-part=eyeR],
.fredo-face[data-mode=happy] [data-part^=eye] {clip-path:${smile}}
.fredo-face[data-mode=content] [data-part^=eye] {clip-path:${eyeOutline(0,14)}}
.fredo-face:is([data-mode=playful],[data-mode=smug]) :is([data-part=pupilR],[data-part=highlightR]),
.fredo-face:is([data-mode=happy],[data-mode=content]) :is([data-part^=pupil],[data-part^=highlight]) {
  opacity:0!important;transition:opacity 95ms ease!important
}
.fredo-face:is([data-mode=smug],[data-mode=playful],[data-mode=curious],[data-mode=angry],[data-mode=worried],[data-mode=happy]) :is([data-part^=lid],[data-part^=low]) {visibility:hidden}
.fredo-face[data-mode=smug] [data-part=eyeL] {clip-path:${lid(19,5)}}
.fredo-face[data-mode=curious] [data-part=eyeL] {clip-path:${lid(28,7)}}
.fredo-face:is([data-mode=angry],[data-mode=worried]) [data-part^=pupil] {scale:.83}
.fredo-face[data-mode=angry] [data-part=eyeL] {clip-path:${lid(41,19)}}
.fredo-face[data-mode=angry] [data-part=eyeR] {clip-path:${lid(41,-19)}}
.fredo-face[data-mode=worried] [data-part=eyeL] {clip-path:${lid(35,-15)}}
.fredo-face[data-mode=worried] [data-part=eyeR] {clip-path:${lid(35,15)}}
.fredo-face[data-mode=starry] [data-part=stars] {
  transition:opacity 170ms ease 105ms,transform 410ms cubic-bezier(.23,1.3,.41,1) 85ms!important
}
.fredo-face[data-mode=starry] [data-part^=eye] {transition:opacity 105ms ease,transform 160ms ease!important}
.fredo-face:is([data-mode=playful],[data-mode=smug]) [data-part=mouth] {opacity:1!important;z-index:1;rotate:-9deg}
.fredo-face [data-part=tongue] {rotate:-22deg;box-shadow:inset 0 5px 7px #ad234f88}
.fredo-face:not([data-mode=playful]) [data-part=tongue] {transition:transform 190ms ease-in,opacity 160ms ease!important}
.fredo-face [data-part=tongue]::after {
  content:"";position:absolute;left:48%;width:2px;height:50%;background:#c42e5766
}
.fredo-laugh {
  left:173px;top:229px;width:58px;height:33px;border-radius:12px 12px 35px 35px;
  background:radial-gradient(ellipse 19px 14px at 50% 100%,#ff9b99,#fa5474 95%,#000511);
}
.fredo-face[data-gesture] [data-part=mouth] {opacity:0!important}
.fredo-face[data-gesture] [data-part^=pupil] {animation:none!important;transform:none!important}
.fredo-face [data-part^=pupil]::after,.fredo-face [data-part^=pupil]::before {
  content:"";position:absolute;inset:0;opacity:0;border-radius:50%;transition:opacity 240ms ease;
}
.fredo-face [data-part^=pupil]::before {
  background:#ff477f;clip-path:polygon(50% 94%,13% 61%,4% 49%,1% 36%,3% 22%,10% 12%,21% 7%,32% 7%,42% 11%,50% 20%,58% 11%,68% 7%,79% 7%,90% 12%,97% 22%,99% 36%,96% 49%,87% 61%);
}
.fredo-face [data-part^=pupil]::after {
  background:repeating-radial-gradient(circle at 43% 48%,#03102c 0 5px,#89ffff 6px 10px);
}
.fredo-face:is([data-gesture=love],[data-gesture=kiss]) [data-part^=pupil]::before,
.fredo-face[data-gesture=dizzy] [data-part^=pupil]::after {opacity:1}
.fredo-face:is([data-gesture=love],[data-gesture=kiss]) [data-part^=pupil] {scale:1.22}
.fredo-face[data-gesture=dizzy] [data-part^=pupil] {scale:1.24}
.fredo-flush {
  left:87px;top:234px;width:49px;height:19px;border-radius:50%;
  background:#ff618acc;box-shadow:181px 0 #ff618acc;filter:blur(7px)
}
[data-gesture=shy] [data-part^=pupil] {translate:7px 10px}
.fredo-heart,.fredo-yawn {
  position:absolute;opacity:0;pointer-events:none;transition:opacity 160ms ease;
}
.fredo-yawn {left:172px;top:216px;width:60px;height:50px;transform-origin:50% 25%;filter:drop-shadow(0 2px 3px #4199d04d)}
.fredo-heart {left:172px;top:226px;width:60px;height:55px;filter:drop-shadow(0 2px 5px #ed346755)}
@media (prefers-reduced-motion:reduce) {
  [data-gesture=yawn] .fredo-yawn,
  [data-gesture=kiss] .fredo-heart.first {opacity:1}
  .fredo-face[data-gesture=yawn] [data-part^=eye] {clip-path:${shut}}
  [data-gesture=yawn] [data-part^=pupil] {opacity:0!important}
  [data-gesture=kiss] .fredo-heart.first {translate:0 20px;scale:.65}
}
.fredo-round {
  left:181px;top:242px;width:42px;height:42px;border-radius:50%;
  background:radial-gradient(ellipse 17px 14px at 50% 100%,#ff667f 90%,#010519);
  box-shadow:0 1px 4px #36b7d7
}
[data-gesture=boo] [data-part^=eye] {scale:1.045}
[data-gesture=boo] [data-part^=pupil] {scale:.52}
.fredo-face[data-gesture=boo] .fredo-round {transition-delay:800ms}

[data-gesture=sneeze] [data-part=eyeL] {--squint:${scrunch(1)}}
[data-gesture=sneeze] [data-part=eyeR] {--squint:${scrunch(-1)}}
@media (prefers-reduced-motion:reduce) {
  .fredo-face[data-gesture=sneeze] [data-part^=eye] {clip-path:var(--squint)}
  [data-gesture=sneeze] [data-part^=pupil] {opacity:0!important}
  [data-gesture=sneeze] .fredo-yawn {opacity:1;scale:.74 .62}
}
.fredo-face:where([data-emotion]) [data-part^=eye] {clip-path:${awake}}

.fredo-arch {
  position:absolute;left:212px;top:109px;width:76px;height:29px;opacity:0;
  transform:translateY(10px);transition:transform 300ms ease,opacity 180ms ease
}
[data-gesture=suspicious] .fredo-arch {
  opacity:1;transform:translateY(-6px) rotate(-6deg);transition-delay:235ms
}
[data-gesture=suspicious] [data-part^=brow] {opacity:0!important}
[data-gesture=suspicious] [data-part^=pupil] {translate:-12px 6px;transform:none!important}
.fredo-face[data-gesture=suspicious] [data-part=eyeL] {clip-path:${lid(33,-5)}}
.fredo-face[data-gesture=suspicious] [data-part=eyeR] {clip-path:${lid(9,3)}}
[data-gesture=peek] [data-part^=pupil] {translate:-14px -11px;transform:none!important}
@media (prefers-reduced-motion:no-preference) {
  .fredo-face[data-gesture=suspicious] [data-part^=pupil] {animation:fredo-check 2.4s ease-in-out both!important}
  .fredo-face[data-gesture=peek] [data-part^=pupil] {animation:fredo-seek 2.4s ease-in-out both!important}
  .fredo-face[data-mode=starry] [data-part=stars] polygon {
    transform-origin:center;transform-box:fill-box;animation:fredo-twinkle 2.6s ease-in-out infinite
  }
  .fredo-face[data-mode=starry] [data-part=stars] polygon:last-child {animation-delay:.21s}
  .fredo-lean {transition:transform 450ms cubic-bezier(.2,.74,.28,1)}
  .fredo-face[data-mode=neutral] .fredo-glint {animation:fredo-glint 4.3s ease-in-out infinite}
  .fredo-breath {animation:fredo-breathe 4.3s ease-in-out infinite}
  .fredo-face[data-mode=neutral]:not([data-gesture]):not([data-sleep]) [data-part^=eye] {
    mask:linear-gradient(black,black) center / 100% 100% no-repeat;
    animation:fredo-softblink 5.3s ease-in-out infinite
  }
  .fredo-face[data-mode=playful] [data-part=tongue] {animation:fredo-blep 1.05s ease-in-out .25s}
  [data-gesture=dizzy] [data-part^=pupil]::after {animation:fredo-spin .62s linear infinite}
  [data-gesture=kiss] .fredo-heart {animation:fredo-fly 1.12s ease-in-out .81s both}
  [data-gesture=kiss] .fredo-heart.second {animation-delay:1.74s;--side:-1}
  .fredo-face[data-gesture=kiss] [data-part^=eye] {animation:fredo-squeeze 3.2s ease-in-out both}
  .fredo-face[data-gesture=kiss] [data-part^=pupil] {animation:fredo-kiss-pupils 3.2s ease-in-out both!important}
  .fredo-face[data-gesture=boo] [data-part^=eye] {animation:fredo-boo-eyes 2.4s ease-in-out both}
  .fredo-face[data-gesture=boo] [data-part^=pupil] {animation:fredo-boo-pupils 2.4s ease-in-out both!important}
  .fredo-face[data-gesture=yawn] [data-part^=eye] {animation:fredo-drift 3.7s ease-in-out both}
  .fredo-face[data-gesture=yawn] [data-part^=pupil] {animation:fredo-yawn-pupils 3.7s ease-in-out both!important}
  [data-gesture=yawn] .fredo-flush {animation:fredo-warm 3.7s ease-in-out both;transform:scale(1)}
  [data-gesture=yawn] .fredo-yawn {animation:fredo-yawn 3.7s ease-in-out both}
  .fredo-face[data-gesture=sneeze] [data-part^=eye] {animation:fredo-sneeze-eyes 2.4s ease-in-out both}
  .fredo-face[data-gesture=sneeze] [data-part^=pupil] {animation:fredo-sneeze-pupils 2.4s ease-in-out both!important}
  [data-gesture=sneeze] .fredo-yawn {animation:fredo-achoo 2.4s ease-in-out both}
  [data-gesture=sneeze] .fredo-flush {animation:fredo-warm 2.4s ease-in-out both;transform:scale(1)}
}
/* The first two nods recover less each time. Hold the last pose until wake. */
.fredo-face[data-mode=neutral]:is([data-sleep=doze],[data-sleep=asleep]) [data-part^=eye] {
  clip-path:${shut}
}
.fredo-face:is([data-sleep=doze],[data-sleep=asleep]) [data-part^=pupil] {
  visibility:hidden
}
.fredo-face:is([data-sleep=doze],[data-sleep=asleep]) .fredo-lean {
  transform:translate(-3px,15px) rotate(-7deg) scale(.975)!important;
  transition:transform 5.9s ease-in-out
}
.fredo-face[data-mode=neutral][data-sleep=asleep] .fredo-glint {animation:none;opacity:.45}
@media (prefers-reduced-motion:no-preference) {
  .fredo-face[data-sleep=doze] [data-part^=eye] {animation:fredo-heavy-eyes 6s ease-in-out both}
  .fredo-face[data-sleep=doze] [data-part^=pupil] {
    visibility:visible;animation:fredo-sleep-pupils 6s ease-in-out both!important
  }
  .fredo-face[data-sleep=asleep] [data-part^=eye] {animation:fredo-dream 4.3s ease-in-out infinite}
}
@keyframes fredo-heavy-eyes {
  0% {clip-path:${awake}}
  17%,46%,78%,100% {clip-path:${shut}}
  27% {clip-path:${eyeOutline(.68)}}
  57% {clip-path:${eyeOutline(.4)}}
}
@keyframes fredo-sleep-pupils {
  0%,6%,26%,33%,57%,61% {opacity:1}
  14%,20%,42%,51%,72%,100% {opacity:0}
}
@keyframes fredo-dream {50% {filter:brightness(.72)}}
@keyframes fredo-check {
  0%,100% {translate:0 0}
  11%,44% {translate:-10px 7px}
  53%,83% {translate:10px 7px}
}
@keyframes fredo-seek {
  0%,100% {translate:0 0}
  12%,42% {translate:-11px -9px}
  51%,64% {translate:5px -10px}
  75% {translate:-8px 0}
}
@keyframes fredo-twinkle {
  0%,46%,100% {transform:rotate(0) scale(1);filter:brightness(1)}
  18% {transform:rotate(7deg) scale(1.08);filter:brightness(1.26)}
  32% {transform:rotate(-2deg) scale(.98);filter:brightness(1.05)}
}
@keyframes fredo-glint {0%,100% {opacity:.7} 48% {opacity:1}}
@keyframes fredo-breathe {46% {translate:0 -4px;scale:1.009}}
@keyframes fredo-softblink {0%,68%,73%,100% {mask-size:100% 100%} 70% {mask-size:100% 0%}}
@keyframes fredo-blep {25% {scale:1 1.16;rotate:-30deg} 53% {scale:1 .95;rotate:-16deg} 78% {rotate:-26deg}}
@keyframes fredo-spin {to {rotate:360deg}}
@keyframes fredo-squeeze {
  0%,18%,42%,48%,72%,100% {clip-path:${awake}}
  25%,34%,55%,64% {clip-path:${smile}}
}
@keyframes fredo-kiss-pupils {
  0%,18%,41%,48%,71%,100% {opacity:1}
  23%,35%,53%,65% {opacity:0}
}
@keyframes fredo-boo-eyes {
  0%,84%,100% {scale:1;clip-path:${awake}}
  29% {scale:.95;clip-path:${eyeOutline(.61)}}
  43%,63% {scale:1.045;clip-path:${awake}}
}
@keyframes fredo-boo-pupils {
  0%,29%,85%,100% {scale:1}
  43%,63% {scale:.52}
}
@keyframes fredo-fly {
  0% {transform:translate(0,8px) scale(.08);opacity:0}
  20% {transform:translate(0,0) scale(.68);opacity:1}
  45% {transform:translate(calc(var(--side,1) * 63px),12px) scale(.92) rotate(7deg)}
  70% {opacity:1;transform:translate(calc(var(--side,1) * 126px),-13px) scale(1.05)}
  100% {transform:translate(calc(var(--side,1) * 147px),-88px) scale(1.15) rotate(-12deg);opacity:0}
}
@keyframes fredo-drift {
  0%,100% {clip-path:${awake}}
  12% {clip-path:${eyeOutline(.76)}}
  24%,73%,89% {clip-path:${shut}}
  84% {clip-path:${eyeOutline(.6)}}
}
@keyframes fredo-yawn-pupils {
  0%,12%,83%,84%,98%,100% {opacity:1}
  21%,76%,88%,90% {opacity:0}
}
@keyframes fredo-warm {0%,16%,84%,100% {opacity:0} 46%,61% {opacity:.46}}
@keyframes fredo-yawn {
  0%,17%,79%,100% {opacity:0;scale:.36 .07}
  29% {opacity:1;scale:.76 .85}
  47% {opacity:1;scale:1.16 1.86}
  60% {opacity:1;scale:1.12 1.78}
  71% {opacity:1;scale:.78 .44}
}
@keyframes fredo-sneeze-eyes {
  0%,27%,100% {clip-path:${awake};scale:1}
  17% {clip-path:${eyeOutline(.66)}}
  44% {clip-path:${eyeOutline(.6)}}
  51%,62% {clip-path:var(--squint);scale:1}
  71% {clip-path:${awake};scale:1.045}
  84% {clip-path:${awake};scale:1}
}
@keyframes fredo-sneeze-pupils {
  0%,27%,100% {opacity:1;translate:0 0;scale:1}
  17%,42% {opacity:1;translate:0 -7px;scale:.9}
  49%,64% {opacity:0;scale:.52}
  71%,81% {opacity:1;translate:0 1px;scale:.68}
}
@keyframes fredo-achoo {
  0%,8%,27%,98%,100% {opacity:0;scale:.22 .06;translate:0 18px}
  17% {opacity:1;scale:.36 .43;translate:0 16px}
  44% {opacity:1;scale:.5 .68;translate:0 12px}
  50% {opacity:1;scale:.43 .43;translate:0 9px}
  57% {opacity:1;scale:1.1 .96;translate:0 0}
  63% {opacity:1;scale:.84 .51;translate:0 5px}
  72%,81% {opacity:1;scale:.32 .4;translate:0 22px}
}
`;
