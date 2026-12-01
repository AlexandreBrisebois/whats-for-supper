export type Locale = 'en' | 'fr';

export const DEFAULT_LOCALE: Locale =
  (process.env.NEXT_PUBLIC_DEFAULT_LOCALE as Locale) === 'fr' ? 'fr' : 'en';
