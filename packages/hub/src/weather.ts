// Current weather from Open-Meteo (free, no key) as a Fredo view: the assistant's
// answers and live weather modules. Without a city, the place comes from the
// hub's IP address (ipwho.is, else geojs.io), looked up once per hub run.

export interface Place { name: string; latitude: number; longitude: number }
type Node = { type: string; props: Record<string, unknown> };
/** A view the hub builds by itself. */
export interface BuiltView {
  root: string;
  elements: Record<string, Node & { children: string[] }>;
}

export const get = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw Error(`${new URL(url).host}: ${res.status}`);
  return res.json();
};

/** Same keys as the assistant's cards: a center with n0, n1… */
export function weatherCard(...nodes: Node[]): BuiltView {
  const entries = nodes.map((node, i) => ['n' + i, { ...node, children: [] as string[] }] as const);
  return { root: 'root', elements: { root: { type: 'center', props: {}, children: entries.map(([key]) => key) }, ...Object.fromEntries(entries) } };
}

let here: Promise<Place> | undefined;
/** ipwho.is, then geojs.io: free, without a key. Coordinates may come as strings. */
const IP_SERVICES = ['https://ipwho.is/', 'https://get.geojs.io/v1/ip/geo.json'];
/** The hub's own place, from its IP address; a failure is retried next time. */
export function locateByIp(): Promise<Place> {
  here ??= (async () => {
    for (const url of IP_SERVICES) {
      try {
        const d: Record<string, unknown> = await get(url);
        const latitude = Number(d.latitude), longitude = Number(d.longitude);
        if (d.success !== false && typeof d.city === 'string' && d.city && Number.isFinite(latitude) && Number.isFinite(longitude))
          return { name: d.city, latitude, longitude };
      } catch { /* try the next service */ }
    }
    throw Error('weather');
  })().catch(err => { here = undefined; throw err; });
  return here;
}

/** The first match for a city, or undefined when there is none. */
export async function geocode(city: string, country: string | undefined, lang: string): Promise<Place | undefined> {
  const geo = await get('https://geocoding-api.open-meteo.com/v1/search?' +
    new URLSearchParams({ name: city, count: '1', language: lang, ...(country && { countryCode: country }) }));
  const place = geo.results?.[0];
  return place && { name: place.name, latitude: place.latitude, longitude: place.longitude };
}

/** The nodes of the weather card: place, temperature with its sky, condition, range and humidity, source and time. */
export async function forecast(place: Place, lang: string, labels: string[] = []): Promise<Node[]> {
  const en = lang === 'en', pt = lang === 'pt';
  const data = await get('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: String(place.latitude), longitude: String(place.longitude), timezone: 'auto',
    current: 'temperature_2m,relative_humidity_2m,weather_code,is_day',
    daily: 'temperature_2m_max,temperature_2m_min', forecast_days: '1',
  }));
  const { temperature_2m: value, relative_humidity_2m: humidity, weather_code: code, time } = data.current;
  if (![value, humidity, code].every(Number.isFinite)) throw Error('weather');
  const conditions = labels.length && labels.every(Boolean) ? labels : en
    ? ['Clear', 'Mostly clear', 'Partly cloudy', 'Cloudy', 'Fog', 'Storm', 'Snow', 'Rain']
    : pt ? ['Limpo', 'Quase limpo', 'Poucas nuvens', 'Nublado', 'Neblina', 'Tempestade', 'Neve', 'Chuva']
    : ['Despejado', 'Casi despejado', 'Algo nublado', 'Nublado', 'Niebla', 'Tormenta', 'Nieve', 'Lluvia'];
  const index = code <= 3 ? code : code < 50 ? 4 : code >= 95 ? 5 : (code >= 71 && code <= 77 || code >= 85) ? 6 : 7;
  const sky = conditions[index];
  const high = data.daily?.temperature_2m_max?.[0], low = data.daily?.temperature_2m_min?.[0];
  const scene = code <= 1 ? (data.current.is_day === 0 ? 'moon' : 'sun') : (index === 5 || index === 7) ? 'rain' : 'cloud';
  return [
    { type: 'title', props: { text: place.name } },
    { type: 'number', props: { value, unit: '°C', sky: scene,
      ...(Number.isFinite(high) && Number.isFinite(low) && { range: `${Math.round(low)}° ${en ? 'to' : 'a'} ${Math.round(high)}°` }) } },
    { type: 'tag', props: { text: sky, tone: 'info' } },
    { type: 'text', props: { text: Number.isFinite(high) && Number.isFinite(low)
      ? (en ? 'High ' : 'Máx. ') + Math.round(high) + (en ? '° · Low ' : '° · Mín. ') + Math.round(low) + '° · ' + humidity + ' %'
      : (en ? 'Humidity ' : pt ? 'Umidade ' : 'Humedad ') + humidity + ' %' } },
    { type: 'text', props: { text: 'Open-Meteo · ' + time.slice(11, 16) } },
  ];
}

export const notFound = (lang: string): Node[] => [
  { type: 'title', props: { text: lang === 'en' ? 'Weather' : 'Clima' } },
  { type: 'text', props: { text: lang === 'en' ? 'City not found.' : lang === 'pt' ? 'Cidade não encontrada.' : 'No encontré esa ciudad.' } },
];

/** A live weather module's view: the given city, or the hub's place by IP. Throws when offline. */
export async function weatherView(source: { city?: string | undefined; country?: string | undefined }, lang = 'es'): Promise<BuiltView> {
  const place = source.city ? await geocode(source.city, source.country, lang) : await locateByIp();
  return weatherCard(...(place ? await forecast(place, lang) : notFound(lang)));
}
