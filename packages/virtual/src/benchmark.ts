import type { Shell } from './ui/shell.ts';

// Opt-in simulator diagnostic. rAF measures scheduling, not panel scanout.
const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));

export function summarize(intervals: number[]) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const total = intervals.reduce((sum, dt) => sum + dt, 0);
  return {
    count: sorted.length,
    fps: 1000 * sorted.length / total,
    p95: sorted[Math.ceil(.95 * sorted.length) - 1]!,
    worst: sorted[sorted.length - 1]!,
    slow: sorted.filter(dt => dt > 33.5).length,
  };
}

export async function benchmark(shell: Shell, count: number) {
  const report = document.createElement('pre');
  report.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);color:#cef4ef;background:#101820;padding:12px;font:14px/1.6 monospace;z-index:10';
  document.body.append(report);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    report.textContent = 'Medición omitida por preferencia de movimiento reducido.';
    return;
  }
  let interrupted = document.hidden;
  const interrupt = () => { interrupted = true; };
  document.addEventListener('visibilitychange', interrupt);
  const samples = new Map<string, number[]>();
  const phase = async (name: string, ms: number, action: () => void, tick?: (elapsed: number) => void) => {
    if (interrupted) throw new Error('La pestaña perdió visibilidad.');
    const times = samples.get(name) ?? [];
    samples.set(name, times);
    report.textContent = 'Midiendo · ' + name + '   |   Mantené la pestaña visible';
    await frame();
    const start = await frame();
    let last = start;
    action();
    do {
      tick?.(last - start);
      const now = await frame();
      if (interrupted) throw new Error('La pestaña perdió visibilidad.');
      times.push(now - last);
      last = now;
    } while (last - start < ms);
  };
  const check = (ok: boolean) => {
    if (!ok) throw new Error('La navegación cambió durante la prueba.');
  };
  try {
    await document.fonts.ready;
    await phase('Reposo', 1200, () => {});
    for (let i = 0; i < 3; i++) {
      await phase('Cara → menú', 700, () => check(shell.openDial()));
      await phase('Menú → cara', 700, () => shell.close());
    }
    await phase('Cara → menú', 700, () => check(shell.openDial()));
    for (const dir of [1, -1, 1, -1]) {
      let distance = 0;
      await phase('Scroll', 720, () => check(shell.current === 'dial'), elapsed => {
        const next = Math.min(1, elapsed / 420) * 290;
        if (next > distance) shell.stage.dispatchEvent(new WheelEvent('wheel', { deltaY: dir * (next - distance) }));
        distance = next;
      });
    }
    await phase('Abrir app', 650, () => check(shell.openApp(0)));
    for (let i = 1; i <= count; i++) {
      await phase('Entre apps', 470, () => check(shell.pageApp(1) && shell.appOnScreen() === i % count));
    }
    await phase('Volver al menú', 600, () => {
      shell.stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      check(shell.current === 'dial');
    });
    const rows = [...samples].map(([name, values]) => {
      const s = summarize(values);
      return [name.padEnd(16), String(s.count).padStart(4), ...[s.fps, s.p95, s.worst].map(v => v.toFixed(1).padStart(6)), String(s.slow).padStart(6)].join(' ');
    });
    report.style.top = '50%';
    report.style.transform = 'translate(-50%, -50%)';
    report.textContent = ['Fredo · Simulador · intervalos rAF en ms', 'Escenario          N    FPS    p95    máx   >33,5', ...rows,
      'Recargá para repetir · clic para cerrar'].join('\n');
    report.addEventListener('click', () => report.remove(), { once: true });
  } catch (error) {
    report.textContent = String(error) + ' Recargá para repetir.';
  } finally {
    document.removeEventListener('visibilitychange', interrupt);
  }
}
