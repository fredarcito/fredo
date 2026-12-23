/** To the hub: a command of this source starts or ends (with no id: all of them ended). */
export async function sendBusy(body: { source: string; id?: string; on: boolean }): Promise<void> {
  await fetch(`${(process.env.FREDO_URL ?? 'http://127.0.0.1:7777').replace(/\/$/, '')}/busy`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
  });
}
