import { ExplanationLanguage, LocalizedText } from '../types';

export const EXPLANATION_LANG_OPTIONS: Array<{
  id: ExplanationLanguage;
  short: string;
  label: string;
}> = [
  { id: 'en', short: 'EN', label: 'English' },
  { id: 'pt-PT', short: 'PT', label: 'Português (PT-PT)' },
  { id: 'cs', short: 'CZ', label: 'Čeština' },
];

export function isExplanationLanguage(value: unknown): value is ExplanationLanguage {
  return value === 'pt-PT' || value === 'en' || value === 'cs';
}

export function getExplanationLanguageName(lang: ExplanationLanguage): string {
  switch (lang) {
    case 'pt-PT':
      return 'European Portuguese (PT-PT)';
    case 'en':
      return 'English';
    case 'cs':
      return 'Czech';
  }
}

export function getLocalizedText(
  localized: LocalizedText | undefined,
  fallbackText: string | undefined,
  lang: ExplanationLanguage
): string {
  if (localized) {
    const direct = localized[lang]?.trim();
    if (direct) return direct;
    const pt = localized['pt-PT']?.trim();
    if (pt) return pt;
    const en = localized.en?.trim();
    if (en) return en;
    const cs = localized.cs?.trim();
    if (cs) return cs;
  }
  return (fallbackText || '').trim();
}

export function buildLocalizedText(
  pt: string | undefined,
  en: string | undefined,
  cs: string | undefined
): LocalizedText | undefined {
  const cleanPt = (pt || '').trim();
  const cleanEn = (en || '').trim();
  const cleanCs = (cs || '').trim();
  const primary = cleanPt || cleanEn || cleanCs;
  if (!primary) return undefined;
  return {
    'pt-PT': primary,
    en: cleanEn || undefined,
    cs: cleanCs || undefined,
  };
}
