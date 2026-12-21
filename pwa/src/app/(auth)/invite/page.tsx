'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFamily } from '@/hooks/useFamily';
import { useOnboardingStore } from '@/store/onboardingStore';

import { useLocale } from '@/components/common/LocaleProvider';
import { validateHearthSecret, setHearthCookie } from '@/lib/auth';
import { ROUTES } from '@/lib/constants/routes';
import { t } from '@/locales';

export default function InvitePage() {
  const { locale } = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { selectFamilyMember } = useFamily();
  const completeOnboarding = useOnboardingStore((s) => s.completeOnboarding);
  const [status, setStatus] = useState<'validating' | 'error'>('validating');

  useEffect(() => {
    const secret = searchParams.get('secret');
    const memberId = searchParams.get('memberId');
    const redirect = (searchParams.get('redirect') as string) || '/home';

    if (!secret) {
      setTimeout(() => setStatus('error'), 0);
      return;
    }

    async function handleJoin() {
      if (!secret) return;
      try {
        const isValid = await validateHearthSecret(secret);
        if (isValid) {
          await setHearthCookie(secret);

          if (memberId) {
            try {
              await selectFamilyMember(memberId);
            } catch (error) {
              console.error('Failed to select family member:', error);
              router.replace(ROUTES.PROFILE);
              return;
            }
            completeOnboarding();
          }

          router.replace(redirect as any);
        } else {
          setStatus('error');
        }
      } catch {
        setStatus('error');
      }
    }

    handleJoin();
  }, [searchParams, router, selectFamilyMember, completeOnboarding]);

  if (status === 'error') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 bg-cream">
        <h1 className="font-heading text-2xl font-bold text-ink-body">
          {t('invite.invalidTitle', 'Invalid invite link', locale)}
        </h1>
        <p className="text-sm text-ink-muted">
          {t(
            'invite.invalidDescription',
            'This link may have expired or been tampered with.',
            locale
          )}
        </p>
        <a
          href="/welcome"
          className="inline-flex min-h-12 items-center justify-center rounded-xl px-4 text-sm font-semibold text-hearth-ink underline transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
        >
          {t('invite.goToWelcome', 'Go to welcome', locale)}
        </a>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-cream">
      <p className="text-sm text-ink-muted">
        {t('invite.joiningFamily', 'Joining your family…', locale)}
      </p>
    </main>
  );
}
