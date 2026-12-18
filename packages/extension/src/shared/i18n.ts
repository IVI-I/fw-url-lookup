import type { Locale } from '@fw-url-lookup/core';

export type LanguagePreference = 'auto' | 'de' | 'en';

export function detectBrowserLocale(): Locale {
  try {
    const uiLang =
      (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage?.()) ||
      (typeof navigator !== 'undefined' && navigator.language) ||
      'en';
    return uiLang.toLowerCase().startsWith('de') ? 'de' : 'en';
  } catch {
    return 'en';
  }
}

export function resolveLocale(pref?: LanguagePreference): Locale {
  if (pref === 'de' || pref === 'en') return pref;
  return detectBrowserLocale();
}

export function makePick(locale: Locale): <T>(de: T, en: T) => T {
  return <T,>(de: T, en: T): T => (locale === 'en' ? en : de);
}

export function formatLocaleMetric(
  value: number | string,
  locale: Locale,
  unit?: string,
): string {
  if (typeof value !== 'number') return unit ? `${value} ${unit}` : value;
  const numLoc = locale === 'en' ? 'en-US' : 'de-DE';
  const formatted =
    unit === '€'
      ? value.toLocaleString(numLoc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : Number.isInteger(value)
        ? value.toLocaleString(numLoc)
        : value.toLocaleString(numLoc, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return unit ? `${formatted} ${unit}` : formatted;
}
