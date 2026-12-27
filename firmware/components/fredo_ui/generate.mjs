// Build-time conversion only. Neither JS nor SVG parsing runs on the device.
import { lightingTables } from './lighting.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { headPath } from '../../../packages/face/src/head.ts';
import face from '../../../packages/face/spec/face.json' with { type: 'json' };
import palettes from '../../../packages/face/spec/palettes.json' with { type: 'json' };
import moves from '../../../packages/face/spec/moves.json' with { type: 'json' };
import { iconNode } from '../../../packages/ui/src/icons.ts';
import { moduleIcons, wayIcons } from './data/module-icons.ts';
import { rimCubics } from './data/rim-path.ts';
import { appAccent } from './data/app-colors.ts';
import { appArt, otherDiscs, artScale } from './data/app-art.mjs';

const out = process.argv[2];
const retina = process.argv.includes('--retina');
// The Mac pet: its 303 pt window (404 view units × .75, pet.mm) at 2× for Retina.
const displaySize = retina ? 606 : face.canvas.targetSize;
// Icon masks: 48 px on the device, 72 px on the pet; rendered at 4× or 3× and averaged.
const iconSize = retina ? 72 : 48, iconSamples = retina ? 3 : 4, iconRender = iconSize * iconSamples;
const root = fileURLToPath(new URL('../../../', import.meta.url));
mkdirSync(out, { recursive: true });
const hex = color => color.replace('#', '0x');
const str = JSON.stringify;
const lines = [execFileSync(process.execPath, [root+'firmware/motion/generate.mjs'], {encoding:'utf8'}), 'namespace fredo {'];
const head = face.layers.head;
const outline = headPath(head, 120, -Math.PI/2).slice(1,-2).split(' L');
lines.push(lightingTables(outline, !retina));
lines.push('constexpr Point outline[] = {'+outline.map(pair => '{'+pair.split(' ').map(n=>n+'f')+'}')+'};');
// Match the face's clockwise vertices, with extra samples at the narrow waist.
const rim = [];
for (const [i, curve] of rimCubics.entries()) {
  const steps = [25, 5, 5, 25][i];
  for (let j = i ? 1 : 0; j <= steps; j++) {
    const t = j / steps, u = 1 - t;
    const coord = axis => u**3 * curve[axis] + 3*u*u*t * curve[axis+2] +
      3*u*t*t * curve[axis+4] + t**3 * curve[axis+6];
    rim.push('{' + coord(0).toFixed(4) + 'f,' + (coord(1)-202).toFixed(4) + 'f}');
  }
}
for (let i = 1; i < 60; i++) {
  const a = i * Math.PI / 60;
  rim.push('{' + (48 - 77*Math.sin(a)).toFixed(4) + 'f,' + (134*Math.cos(a)).toFixed(4) + 'f}');
}
lines.push('constexpr Point rimOutline[120] = {' + rim.join(',') + '};');
lines.push('constexpr int displaySize = '+displaySize+';');
// The mailbox's call for attention (motion.attention): hops that squash on
// landing (motion.squash), a tilted look at the badge, blinks, the badge's
// ripple and the reminders. Squash scale → Pose.stretch (scale_y = 1 + s/100).
{
  const a = face.motion.attention, ripple = face.motion.keyframes[a.badge.keyframes];
  const end = ripple.at(-1), start = ripple[0], f = n => Number(n).toFixed(3)+'f';
  lines.push('constexpr struct { int hops; float hopPx; int hopMs; float lookX, lookY; int lookMs; float tiltDeg;',
    '  int blinks, blinkMs, blinkGapMs, badgeMs; float rippleScale, rippleOpacity, squash;',
    '  int remindAskMs, remindCardMs[3]; } attention = {'+[a.hops,f(a.hopPx),a.hopMs,f(a.look[0]),f(a.look[1]),
    a.lookMs,f(a.tiltDeg),a.blinks,a.blinkMs,a.blinkGapMs,a.badge.ms,f(end.scale),f(start.opacity),
    f((face.motion.squash.scale[1]-1)*100),a.remind.askMs,'{'+a.remind.cardMs.slice(0,3)+'}']+'};');
}
// Thinking (motion.thinking): the curious face, the turning gears, a look at them and a slow blink.
{
  const t = face.motion.thinking, f = n => Number(n).toFixed(3)+'f';
  const g = t.gears, layer = face.layers.gears, hex = c => '0x' + c.slice(1).toLowerCase();
  lines.push('constexpr struct { float lookX, lookY; int blinkEveryMs, blinkMs; const char *emotion;',
    '  float x, y, size; int inMs; uint32_t color, hole; } thinking = {'+
    [f(t.look[0]),f(t.look[1]),t.blinkEveryMs,t.blinkMs,JSON.stringify(t.emotion),f(g.at[0]),f(g.at[1]),
     f(g.size),g.inMs,hex(layer.color),hex(layer.holeColor)]+'};');
  // Each gear (layers.gears): its outline around its own center, its center from
  // the middle of the 72-unit box, its hole and one turn's time (negative: reverse).
  const box = layer.size / 2;
  const gears = layer.gears.map(gear => {
    const [x, y] = gear.center, turn = face.motion.keyframes[gear.animation.keyframes].at(-1).rotate;
    const pts = gear.polygon.map(([a, b]) => '{'+f(a-x)+','+f(b-y)+'}');
    return '{'+[f(x-box),f(y-box),f(gear.hole),Math.sign(turn)*gear.animation.ms,gear.polygon.length]+',{'+pts+'}}';
  });
  const most = Math.max(...layer.gears.map(gear => gear.polygon.length));
  lines.push('struct ThinkingGear { float x, y, hole; int turnMs, n; Point pts['+most+']; };',
    'constexpr ThinkingGear thinkingGears[] = {'+gears.join(',')+'};');
}
const stars = face.layers.stars.polygons.map((poly, i) => {
  const { x, y, w, h } = face.emotions.starry.eyes[i];
  return '{' + poly.map(([a,b])=>'{'+[(a-x-w/2)/40,(b-y-h/2)/40].map(v=>v.toFixed(4)+'f')+'}') + '}';
});
lines.push('constexpr Point stars[2][10] = {'+stars+'};');
// Sample the original quadratic glint once on the build host.
// Store distance in sixteenths of a design unit; no runtime blur or extra canvas.
const glint = [];
for (let y = 47; y < 115; y++) {
  for (let x = 250; x < 326; x++) {
    let d2 = Infinity;
    for (let i = 0; i <= 96; i++) {
      const t = i/96, u = 1-t;
      const dx = x - (267*u*u + 2*292*u*t + 303*t*t);
      const dy = y - (67*u*u + 2*60*u*t + 81*t*t);
      d2 = Math.min(d2, dx*dx + dy*dy);
    }
    glint.push(Math.min(255, Math.round(Math.sqrt(d2)*16)));
  }
}
lines.push('constexpr uint8_t glintDistance[68][76] = {' +
  Array.from({length:68}, (_,i) => '{'+glint.slice(i*76,i*76+76).join(',')+'}').join(',') + '};');
const names = ['neutral', ...Object.keys(moves)];
lines.push('enum class Mood { '+names.join(',')+' };');
// Life at rest (motion.idle): a random wait in everyMs, then a weighted move.
{
  const idle = face.motion.idle, picks = Object.entries(idle.moves);
  const [microMin, microMax] = idle.microEveryMs;
  if (!(microMin > 0 && microMax >= microMin && microMax < idle.everyMs[0]))
    throw new Error('motion.idle: invalid microEveryMs');
  for (const [name] of picks) if (!moves[name]) throw new Error('motion.idle: unknown move '+name);
  if (!names.includes(idle.back)) throw new Error('motion.idle: unknown back '+idle.back);
  lines.push('constexpr struct { uint32_t minMs, maxMs, microMin, microMax; int count; Mood moves['+picks.length+']; int weights['+picks.length+']; Mood back; uint32_t sleepAfterMs; } idleMotion = {'+
    [idle.everyMs[0], idle.everyMs[1], microMin, microMax, picks.length, '{'+picks.map(([n])=>'Mood::'+n)+'}', '{'+picks.map(([,w])=>w)+'}', 'Mood::'+idle.back, idle.sleepAfterMs]+'};');
}
// The character's colors: the original, then every tone. Top, core, base, rim, glint.
lines.push('constexpr Color characterTones[][5] = {{'+[...head.fill.stops.map(s => hex(s.color)),'0x265567','popAqua']+'},'+
  Object.values(palettes.tones).map(t=>'{'+[t.top,t.core,t.base,t.rim,t.light].map(hex)+'}').join(',')+'};');
lines.push('constexpr Expression expressions[] = {');
for (const name of names) {
  const e = face.emotions[name] ?? face.emotions.neutral;
  const tone = palettes.tones[palettes.expressions[name]];
  const colors = tone ? [tone.top,tone.core,tone.base,tone.rim] : [...head.fill.stops.map(s => s.color), '#265567'];
  const eyes = e.eyes.map(({x,y,w,h},i)=>'{'+[x+w/2,y+h/2,w/2,h/2,e.pupils.big[i]?26:25].join(',')+'}');
  lines.push('{'+[str(name),'{'+eyes+'}',...colors.map(hex),tone ? hex(tone.light) : 'popAqua',name==='neutral'?'nullptr':'&clip<'+name+'>',moves[name]?.at(-1)[0]??0]+'},');
}
lines.push('};');
function iconMask(icon) {
  const node = iconNode(icon);
  if (!node) throw Error(icon);
  const solid = ['moon','bell'].includes(icon);
  const parts = node.map(([tag, attrs])=>{
    const fill = solid || (icon==='music' && tag==='circle') ? 'white' : 'none';
    return '<'+tag+' '+Object.entries(attrs).map(([key,value])=>key+'="'+value+'"').join(' ')+' fill="'+fill+'"/>';
  });
  if (icon==='message-circle') for (const x of [8,12,16]) parts.push('<circle cx="'+x+'" cy="12" r="1.25" stroke="none" fill="white"/>');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="'+iconRender+'" height="'+iconRender+'" stroke="white" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">'+parts.join('')+'</svg>';
  const rgba = new Resvg(svg,{background:'black'}).render().pixels;
  // The same vector paths for the device's and the pet's masks.
  const mask = [];
  for (let y = 0; y < iconRender; y += iconSamples) {
    for (let x = 0; x < iconRender; x += iconSamples) {
      let sum = 0;
      for (let j = y; j < y + iconSamples; j++)
        for (let i = x; i < x + iconSamples; i++) sum += rgba[(j * iconRender + i) * 4];
      mask.push(Math.round(sum / (iconSamples ** 2)));
    }
  }
  return mask.join(',');
}
lines.push('constexpr App apps[] = {');
const builtins = ['calendar-days', 'clock', 'timer', 'settings', 'target', 'gamepad-2', 'bomb', 'orbit', 'wifi', 'mic'];
for (const [index, icon] of builtins.entries()) {
  lines.push('{'+[str(icon),appAccent(icon,index),'{'+iconMask(icon)+'}']+'},');
}
lines.push('};','constexpr struct { const char *name; uint8_t mask[Ui::iconSize * Ui::iconSize]; } viewIcons[] = {');
for (const icon of [...[...moduleIcons, ...wayIcons].filter(icon => !builtins.includes(icon)), 'pencil-line','layout-grid','gauge','zap','volume-x','cloud','calendar','video','utensils','pen-tool','sparkles','skip-back','play','skip-forward','pause','volume-2','monitor','droplet','check','circle','circle-check','trending-up','trending-down','minus','plus','rotate-ccw','chevron-left','chevron-right']) {
  lines.push('{'+str(icon)+',{'+iconMask(icon)+'}},');
}
lines.push('};');
// The menu's discs. The drawing's red and green are the masks of the white and of the second tone.
{
  const side = retina ? 112 : 80, small = side / 2;
  const boldFont = root+'node_modules/@expo-google-fonts/space-grotesk/700Bold/SpaceGrotesk_700Bold.ttf';
  const masks = (body, box, px) => {
    const n = px * iconSamples;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+box+' '+box+'" width="'+n+'" height="'+n+'">'+body+'</svg>';
    const rgba = new Resvg(svg,{background:'black',font:{fontFiles:[boldFont],loadSystemFonts:false}}).render().pixels;
    return [0,1].map(channel => Array.from({length:px*px}, (_,at) => {
      const x = at % px * iconSamples, y = Math.floor(at / px) * iconSamples;
      let sum = 0;
      for (let j = y; j < y + iconSamples; j++)
        for (let i = x; i < x + iconSamples; i++) sum += rgba[(j * n + i) * 4 + channel];
      return Math.round(sum / iconSamples ** 2);
    }));
  };
  const table = appArt.map(([names, top, bottom, second, body], i) => {
    const layers = body ? masks('<g transform="translate(32 32) scale('+artScale+') translate(-32 -32)">'+body+'</g>',64,side) : [[],[]];
    const refs = layers.map((mask, layer) => {
      if (!mask.some(Boolean)) return 'nullptr';
      lines.push('constexpr uint8_t art'+i+'_'+layer+'[] = {'+mask.join(',')+'};');
      return 'art'+i+'_'+layer;
    });
    return '{'+[str(' '+names+' '),hex(top),hex(bottom),hex(second),...refs]+'}';
  });
  lines.push('constexpr float artScale = '+artScale+'f;','constexpr int artSize = '+side+', dayMaskSize = '+small+';',
    'constexpr struct Art { const char *icons; Color top, bottom, second; const uint8_t *main, *extra; } appArt[] = {'+table.join(',')+'};',
    'constexpr Color otherDiscs[][2] = {'+otherDiscs.map(pair => '{'+pair.map(hex)+'}')+'};');
  // The calendar's day, on half the disc's square: the digits, the ink's width of each and the weekdays.
  const word = (text, size, base) => '<text x="16" y="'+base+'" font-family="Space Grotesk" font-weight="700" font-size="'+size+'" text-anchor="middle" fill="#ff0000">'+text+'</text>';
  const digits = Array.from({length:10}, (_,i) => masks(word(i,30,24),32,small)[0]);
  const ink = digits.map(mask => {
    const columns = mask.map((v,i) => v > 100 ? i % small : -1).filter(x => x >= 0);
    return [Math.min(...columns), Math.max(...columns) + 1].map(x => (x * 32 / small).toFixed(2)+'f');
  });
  lines.push('constexpr uint8_t dayDigits[10]['+small*small+'] = {'+digits.map(mask => '{'+mask+'}')+'};',
    'constexpr float dayInk[10][2] = {'+ink.map(pair => '{'+pair+'}')+'};',
    'constexpr uint8_t weekdays[7]['+small*small+'] = {'+['dom','lun','mar','mié','jue','vie','sáb'].map(day => '{'+masks(word(day,13.5,20),32,small)[0]+'}')+'};');
}
lines.push('}');
// What agents write besides letters: dashes, quotes, bullets, the euro, arrows and a little math.
const marks = '0x2010,0x2013,0x2014,0x2018-0x201a,0x201c-0x201e,0x2022,0x2026,0x2032,0x2033,0x2039,0x203a,0x20ac,0x20bf,0x2122,0x2190-0x2193,0x2212,0x221e,0x2248,0x2260,0x2264,0x2265';
// 14: only the mailbox badge's count on the small head (digits and '+').
for (const size of [14,22,34,48,68,86,108,184]) {
  const weight = size === 14 || size >= 68 ? '700Bold' : '500Medium';
  const font = root+'node_modules/@expo-google-fonts/space-grotesk/'+weight+'/SpaceGrotesk_'+weight+'.ttf';
  execFileSync(root+'node_modules/.bin/lv_font_conv',['--font',font,'--size',String(Math.round((size === 34 ? 27 : size) * displaySize / face.canvas.targetSize)),'--bpp',retina ? '8' : '4','--no-compress',
    '--format','lvgl','--lv-include','lvgl.h','-r',size===184?'0x2d,0x30-0x39':size>=86?'0x30-0x3a':size===14?'0x2b,0x30-0x39':size===68?'0x20-0x7e,0xb0':'0x20-0x7e,0xa1-0x17f,'+marks,'-o',out+'/fredo'+size+'.c']);
}
writeFileSync(out+'/assets.hpp',lines.join('\n'));
