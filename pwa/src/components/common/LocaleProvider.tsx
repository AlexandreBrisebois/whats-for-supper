'use client';

import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { usePathname } from 'next/navigation';

import { Locale, DEFAULT_LOCALE } from '@/lib/i18n';
import {
  getLocale,
  setActiveLocale,
  setLocale as persistLocale,
  shareLocaleWithServer,
} from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { useIsBrowser } from '@/hooks/useIsBrowser';

interface LocaleContextValue {
  locale: Locale;
  setCurrentLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({
  children,
  serverLocale = DEFAULT_LOCALE,
}: {
  children: React.ReactNode;
  serverLocale?: Locale;
}) {
  const isBrowser = useIsBrowser();
  const pathname = usePathname();
  const isHosting = pathname === '/hosting' || Boolean(pathname?.startsWith('/hosting/'));
  const { familyMembers, selectedFamilyMemberId } = useFamilyStore();
  const [localLocale, setLocalLocale] = useState<Locale>(() =>
    isHosting ? DEFAULT_LOCALE : getLocale()
  );

  const setCurrentLocale = useCallback(
    (next: Locale) => {
      if (isHosting) return;
      persistLocale(next);
      setLocalLocale(next);
    },
    [isHosting]
  );

  useEffect(() => {
    return () => {
      setActiveLocale(null);
    };
  }, []);

  const member = isHosting ? undefined : familyMembers.find((m) => m.id === selectedFamilyMemberId);
  const backendLocale =
    member?.preferredLanguage === 'en' || member?.preferredLanguage === 'fr'
      ? (member.preferredLanguage as Locale)
      : undefined;

  const locale = isHosting ? DEFAULT_LOCALE : (backendLocale ?? localLocale);

  if (typeof window !== 'undefined') {
    setActiveLocale(isHosting ? null : locale);
  }

  useEffect(() => {
    if (!isHosting) {
      shareLocaleWithServer(locale);
      document.documentElement.lang = locale;
    }
  }, [isHosting, locale]);

  return (
    <LocaleContext.Provider value={{ locale, setCurrentLocale }}>
      {isHosting || isBrowser || serverLocale === DEFAULT_LOCALE ? children : null}
    </LocaleContext.Provider>
  );
}

function readFallbackLocale(): Locale {
  try {
    return getLocale();
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  return ctx ?? { locale: readFallbackLocale(), setCurrentLocale: () => {} };
}
