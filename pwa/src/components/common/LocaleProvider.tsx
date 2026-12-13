'use client';

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useSyncExternalStore,
} from 'react';
import { usePathname } from 'next/navigation';

import { Locale, DEFAULT_LOCALE } from '@/lib/i18n';
import { getLocale, setLocale as persistLocale, shareLocaleWithServer } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';

interface LocaleContextValue {
  locale: Locale;
  setCurrentLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: DEFAULT_LOCALE,
  setCurrentLocale: () => {},
});

const neverChanges = () => () => {};

export function LocaleProvider({
  children,
  serverLocale = DEFAULT_LOCALE,
}: {
  children: React.ReactNode;
  serverLocale?: Locale;
}) {
  const isBrowser = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false
  );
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
    if (!isHosting) shareLocaleWithServer(getLocale());
  }, [isHosting]);

  const member = isHosting ? undefined : familyMembers.find((m) => m.id === selectedFamilyMemberId);
  const backendLocale =
    member?.preferredLanguage === 'en' || member?.preferredLanguage === 'fr'
      ? (member.preferredLanguage as Locale)
      : undefined;

  const locale = isHosting ? DEFAULT_LOCALE : (backendLocale ?? localLocale);

  return (
    <LocaleContext.Provider value={{ locale, setCurrentLocale }}>
      {isHosting || isBrowser || serverLocale === DEFAULT_LOCALE ? children : null}
    </LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}
