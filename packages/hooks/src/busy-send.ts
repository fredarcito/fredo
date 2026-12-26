async function post(path: string, body: object): Promise<void> {
  await fetch(`${(process.env.FREDO_URL ?? 'http://127.0.0.1:7777').replace(/\/$/, '')}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
  });
}

/** To the hub: a command of this source starts or ends (with no id: all of them ended). */
export const sendBusy = (body: { source: string; id?: string; on: boolean }): Promise<void> => post('/busy', body);

/** To the hub: what this source does now. Without `doing`, it finished that and goes on thinking. */
export const sendStep = (body: { source: string; doing?: string }): Promise<void> => post('/step', body);
