const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);

const FAILED = {
  invalid: 'El código tiene 10 letras y números.',
  timeout: 'No lo encontré. Revisá el código y que los dos estén en la misma red Wi-Fi.',
  local_network: 'macOS no deja que Fredo use tu red. Activalo en Ajustes del Sistema › Privacidad y seguridad › Red local.',
  no_hub: 'El hub no responde. Cerrá Fredo y volvé a abrirlo.',
};
let on = false;
let busy = false;

function draw() {
  $('go').disabled = !on || busy;
  $('go').textContent = busy ? 'Buscando…' : 'Emparejar';
}
function say(text, bad = false) {
  $('msg').textContent = text;
  $('msg').className = bad ? 'bad' : '';
}

async function watch() {
  const state = await invoke('state');
  on = state.kind === 'on';
  $('dot').className = on ? 'dot on' : 'dot';
  $('state').textContent = {
    starting: 'Iniciando…',
    on: state.robots ? 'Robot conectado' : 'Hub andando, sin robot',
    foreign: 'Ya hay otro hub abierto. Cerralo para que Fredo use el suyo.',
    off: 'El hub no arranca',
  }[state.kind];
  draw();
}
void watch();
setInterval(watch, 1000);

$('code').addEventListener('input', e => {
  const c = e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);
  e.target.value = c.length > 5 ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
});

$('pair').addEventListener('submit', async e => {
  e.preventDefault();
  if (!on || busy) return;
  const code = $('code').value.replace('-', '');
  if (code.length < 10) return say(FAILED.invalid, true);
  busy = true;
  draw();
  say('Buscando a Fredo en tu red…');
  try {
    await invoke('pair', { code });
    $('code').value = '';
    say('Fredo quedó emparejado. De ahora en más se conecta solo.');
  } catch (err) {
    say(FAILED[err] ?? String(err), true);
  }
  busy = false;
  draw();
});
