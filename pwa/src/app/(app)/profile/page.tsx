'use client';

import { useEffect, useState } from 'react';
import type { Route } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Settings } from 'lucide-react';

import { ProfileDropdown } from '@/components/profile/ProfileDropdown';
import { LanguageSelection } from '@/components/profile/LanguageSelection';
import { ContrastSelection } from '@/components/profile/ContrastSelection';
import { PassThePhoneSettingsSection } from '@/components/profile/PassThePhoneSettingsSection';
import { useLocale } from '@/components/common/LocaleProvider';
import { useFamily } from '@/hooks/useFamily';
import { useOnboardingStore } from '@/store/onboardingStore';
import { ROUTES } from '@/lib/constants/routes';
import { t } from '@/locales';

export default function ProfilePage() {
  const router = useRouter();
  const { locale } = useLocale();
  const { selectFamilyMember, loadFamily, hasLoaded } = useFamily();
  const completeOnboarding = useOnboardingStore((s) => s.completeOnboarding);
  const [selectError, setSelectError] = useState(false);

  useEffect(() => {
    if (!hasLoaded) {
      void loadFamily();
    }
  }, [hasLoaded, loadFamily]);

  async function handleFamilyMemberSelected(familyMemberId: string) {
    setSelectError(false);
    try {
      await selectFamilyMember(familyMemberId);
      completeOnboarding();
      router.push(ROUTES.HOME);
    } catch (error) {
      console.error('Failed to select family member:', error);
      setSelectError(true);
    }
  }

  return (
    <div
      data-testid="profile-page"
      className="mx-auto flex w-full max-w-md flex-col gap-8 px-[16px] pt-12 pb-12"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="font-outfit text-4xl font-bold text-ink-body tracking-tight leading-tight">
            {t('profile.title', "Table's Set!", locale)}
          </h1>
        </div>
        <Link
          href={ROUTES.PROFILE_SETTINGS as Route}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white border border-chrome-line text-hearth-ink shadow-glass hover:bg-terracotta-50 active:bg-terracotta-100 scroll-mb-[calc(8rem+env(safe-area-inset-bottom))] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-hearth-ink"
          data-testid="settings-btn"
          aria-label={t('profile.settings', 'Settings', locale)}
        >
          <Settings aria-hidden="true" className="h-5 w-5" />
        </Link>
      </header>

      <div className="flex w-full flex-col gap-6">
        <ProfileDropdown onSelect={handleFamilyMemberSelected} />
        {selectError && (
          <p
            data-testid="profile-select-error"
            className="text-sm font-semibold text-hearth-ink"
            role="alert"
          >
            {t('profile.selectMemberError', "Couldn't switch member. Try again.", locale)}
          </p>
        )}

        <LanguageSelection />

        <ContrastSelection />

        <PassThePhoneSettingsSection />
      </div>
    </div>
  );
}
