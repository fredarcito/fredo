// What a currency costs, from Coinbase Exchange (public data, no key), as a Fredo view.
import { type BuiltView, weatherCard as card, get } from './weather.ts';

/** Now, against 24 hours ago, with the line between. Throws when offline or if there is no such pair. */
export async function priceView(pair: string): Promise<BuiltView> {
  // Each hour, the newest first: [time, low, high, open, close, volume].
  const hours: number[][] = await get(`https://api.exchange.coinbase.com/products/${pair}/candles?granularity=3600`);
  const points = hours.slice(0, 25).map(hour => hour[4]!).reverse();
  if (points.length < 2 || !points.every(price => price > 0)) throw Error('price');
  const [coin, money] = pair.split('-') as [string, string];
  const now = points.at(-1)!;
  const digits = now >= 1000 ? 0 : now >= 1 ? 2 : 4;
  const price = now.toLocaleString('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const view = card(
    { type: 'label', props: { text: `${coin === 'BTC' ? 'Bitcoin' : coin} · 24 horas` } },
    { type: 'title', props: { size: 'lg', text: money === 'USD' ? `$${price}` : `${price} ${money}` } },
    { type: 'delta', props: { value: (now / points[0]! - 1) * 100 } },
    { type: 'sparkline', props: { points, fill: true } },
    { type: 'label', props: { text: new Date().toTimeString().slice(0, 5) } },
  );
  view.elements.root!.props = { align: 'center' };
  return view;
}
