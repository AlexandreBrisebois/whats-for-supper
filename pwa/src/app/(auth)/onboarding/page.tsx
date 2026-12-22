'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/components/common/LocaleProvider';
import { FamilySelector } from '@/components/identity/FamilySelector';
import { useFamily } from '@/hooks/useFamily';
import { useIsBrowser } from '@/hooks/useIsBrowser';
import { useOnboardingStore } from '@/store/onboardingStore';
import { ROUTES } from '@/lib/constants/routes';
import { t } from '@/locales';

export default function OnboardingPage() {
  const { locale } = useLocale();
  const router = useRouter();
  const {
    familyMembers,
    isLoading,
    error,
    selectedFamilyMemberId,
    loadFamily,
    selectFamilyMember,
  } = useFamily();
  const completeOnboarding = useOnboardingStore((s) => s.completeOnboarding);

  const isSwitching = useIsBrowser() && !!selectedFamilyMemberId;

  useEffect(() => {
    void loadFamily();
  }, [loadFamily]);

  async function handleFamilyMemberSelected(familyMemberId: string) {
    await selectFamilyMember(familyMemberId);
    completeOnboarding();
    router.replace(ROUTES.HOME);
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-cream px-6 py-12">
      <div className="text-center animate-in fade-in slide-in-from-bottom-4 duration-700">
        <h1
          className="font-heading text-4xl font-bold text-ink-body tracking-tight"
          data-testid="onboarding-title"
        >
          {isSwitching
            ? t('auth.switchMember', 'Switch Member', locale)
            : t('auth.onboardingTitle', 'Who Are You?', locale)}
        </h1>
        <p className="mt-2 text-sm font-medium text-ink-muted">
          {isSwitching
            ? t(
                'auth.switchMemberSubtitle',
                'Select a different name to change perspective',
                locale
              )
            : t('auth.onboardingSubtitle', 'Select your name or add a new family member', locale)}
        </p>
      </div>

      {isLoading && (
        <p className="text-center text-sm text-ink-muted">
          {t('profile.loading', 'Loading family members…', locale)}
        </p>
      )}
      {error && familyMembers.length > 0 && (
        <p
          role="alert"
          className="rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-center text-sm font-medium text-hearth-ink"
        >
          {error}
        </p>
      )}

      <div className="w-full max-w-sm">
        <FamilySelector onFamilyMemberSelected={handleFamilyMemberSelected} isLoading={isLoading} />
      </div>
    </main>
  );
}
