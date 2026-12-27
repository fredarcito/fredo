async function post(path: string, body: object): Promise<Response> {
  return fetch(`${(process.env.FREDO_URL ?? 'http://127.0.0.1:7777').replace(/\/$/, '')}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
  });
}

/** Whether the hub itself runs this agent, for what the person asked by voice: it knows already what it does. */
export const own = (): boolean => !!process.env.FREDO_OWN;

/** To the hub: a command of this source starts or ends (with no id: all of them ended). */
export const sendBusy = async (body: { source: string; id?: string; on: boolean }): Promise<unknown> => own() || post('/busy', body);

/** To the hub: what this source does now. Without `doing`, it finished that and goes on thinking. */
export const sendStep = async (body: { source: string; doing?: string }): Promise<unknown> => own() || post('/step', body);

/** From the hub: what the person told this source while it works, once. With `peek`, only whether there is something, or was just now. */
export const heard = async (body: { source: string; peek?: true }): Promise<{ texts: string[]; goesOn: boolean }> => {
  const res = await post('/told', body);
  return res.ok ? (await res.json() as { texts: string[]; goesOn: boolean }) : { texts: [], goesOn: false };
};
