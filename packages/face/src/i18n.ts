import type { Locale, MessageKey } from './types.ts';

export const LOCALES: readonly Locale[] = ['en', 'es'];
export const DEFAULT_LOCALE: Locale = 'en';

/** Strings the face itself shows or announces. Component content comes from props. */
export const messages: Record<Locale, Record<MessageKey, string>> = {
  en: {
    recLabel: 'REC',
    approve: 'Approve',
    deny: 'Deny',
    faceLabel: 'Fredo',
    more: 'See more',
    back: 'Tap to go back',
  },
  es: {
    recLabel: 'REC',
    approve: 'Aprobar',
    deny: 'No aprobar',
    faceLabel: 'Fredo',
    more: 'Ver más',
    back: 'Tocá para volver',
  },
};

export function t(locale: Locale, key: MessageKey): string {
  return messages[locale][key];
}

export function resolveLocale(input: string | undefined | null): Locale {
  const base = (input ?? '').toLowerCase().split(/[-_]/)[0];
  return (LOCALES as readonly string[]).includes(base ?? '') ? (base as Locale) : DEFAULT_LOCALE;
}

/** 0.68 → "68%". */
export function formatPercent(value: number): string {
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
}

/** Seconds → "m:ss" (or "h:mm:ss"); strings pass through unchanged. */
export function formatTime(value: string | number): string {
  if (typeof value === 'string') return value;
  const total = Math.max(0, Math.floor(value));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}
