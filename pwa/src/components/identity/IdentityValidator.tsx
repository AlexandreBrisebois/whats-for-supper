'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useFamily } from '@/hooks/useFamily';
import { useFamilyStore } from '@/store/familyStore';
import { ROUTES } from '@/lib/constants/routes';
import { getFamilyMemberIdCookie } from '@/lib/identity/cookie';

interface IdentityValidatorProps {
  children: React.ReactNode;
  initialMemberId?: string | null;
}

/**
 * IdentityValidator acts as the primary safety net and router.
 * It enforces identity presence on protected routes and handles
 * public redirects (e.g. landing page logic).
 * It also checks if the selected member actually exists in the database.
 */
export function IdentityValidator({ children, initialMemberId = null }: IdentityValidatorProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { familyMembers, selectedFamilyMemberId, _hasHydrated, hasLoaded, loadFamily } =
    useFamily();
  const [isReady, setIsReady] = useState(false);
  const [evictedInitialId, setEvictedInitialId] = useState<string | null>(null);
  const seededInitialRef = useRef<string | null>(null);

  const isHosting = pathname === '/hosting' || Boolean(pathname?.startsWith('/hosting/'));

  const activeInitialId =
    initialMemberId && initialMemberId !== evictedInitialId ? initialMemberId : null;

  useLayoutEffect(() => {
    if (isHosting) return;
    if (!activeInitialId) return;
    if (seededInitialRef.current === activeInitialId) return;
    seededInitialRef.current = activeInitialId;
    if (!useFamilyStore.getState().selectedFamilyMemberId) {
      useFamilyStore.setState({ selectedFamilyMemberId: activeInitialId });
    }
  }, [activeInitialId, isHosting]);

  const isLanding = pathname === ROUTES.LANDING;
  const isOnboarding = pathname === ROUTES.ONBOARDING;
  const isPublic = pathname === ROUTES.WELCOME || pathname === ROUTES.INVITE;
  const effectiveMemberId = selectedFamilyMemberId || activeInitialId || null;
  const canRenderImmediately =
    !isHosting && (isOnboarding || isPublic || (!isLanding && Boolean(effectiveMemberId)));

  useEffect(() => {
    if (isHosting) return;
    let cancelled = false;

    async function verifyIdentity() {
      try {
        if (!_hasHydrated) {
          return;
        }

        const currentMemberId =
          useFamilyStore.getState().selectedFamilyMemberId || activeInitialId || null;

        // 1. Landing page: Instant redirect based on identity
        if (isLanding) {
          const target = currentMemberId ? ROUTES.HOME : ROUTES.ONBOARDING;
          if (process.env.NEXT_PUBLIC_ENVIRONMENT === 'test') {
            console.log(
              `[IdentityValidator] Landing redirect: ${target} (memberId: ${currentMemberId})`
            );
          }
          router.replace(target);
          return;
        }

        // 2. Onboarding & Public pages: Always allow (Ready).
        if (isOnboarding || isPublic) {
          setIsReady(true);
          return;
        }

        if (!useFamilyStore.getState().selectedFamilyMemberId) {
          if (activeInitialId) {
            useFamilyStore.setState({ selectedFamilyMemberId: activeInitialId });
          } else {
            // Attempt recovery from client cookie or server (HttpOnly)
            const cookieId = getFamilyMemberIdCookie();
            if (cookieId) {
              await useFamilyStore.getState().selectFamilyMember(cookieId);
              return;
            }

            await useFamilyStore.getState().loadCurrentIdentity();
            if (cancelled) return;

            if (useFamilyStore.getState().selectedFamilyMemberId) {
              return; // useEffect will re-run
            }

            if (process.env.NEXT_PUBLIC_ENVIRONMENT === 'test') {
              console.log(
                `[IdentityValidator] Identity missing at ${pathname}, redirecting to /onboarding`
              );
            }

            router.replace(ROUTES.ONBOARDING);
            return;
          }
        }

        // 4. Validate if the stored ID actually exists in the family
        // Only load if not already loaded AND not currently loading
        if (!useFamilyStore.getState().hasLoaded && !useFamilyStore.getState().isLoading) {
          await loadFamily();
        }
        if (cancelled) return;

        const latestState = useFamilyStore.getState();
        const latestMembers = latestState.familyMembers ?? [];
        const activeId = latestState.selectedFamilyMemberId;
        const exists = activeId
          ? latestMembers.some((m) => String(m.id).toLowerCase() === String(activeId).toLowerCase())
          : false;

        // Only clear and redirect if we HAVE members but the ID is missing (e.g. deleted on another device)
        // We only do this after a successful load to avoid race conditions during onboarding
        if (latestState.hasLoaded && !exists && latestMembers.length > 0) {
          console.warn('[IdentityValidator] Selected member no longer exists. Clearing identity.');
          if (initialMemberId) {
            setEvictedInitialId(initialMemberId);
          }
          await useFamilyStore.getState().selectFamilyMember(null);
          if (!cancelled) {
            router.replace(ROUTES.ONBOARDING);
          }
          return;
        }

        setIsReady(true);
      } catch (error) {
        console.error('[IdentityValidator] Error during verification:', error);
        if (!cancelled) {
          router.replace(ROUTES.ONBOARDING);
        }
      }
    }

    void verifyIdentity();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isHosting,
    pathname,
    selectedFamilyMemberId,
    activeInitialId,
    _hasHydrated,
    hasLoaded,
    familyMembers?.length,
  ]);

  if (isHosting) {
    return <>{children}</>;
  }

  if (!isReady && !canRenderImmediately) {
    return null; // Prevent flicker while checking identity or performing client-side redirects
  }

  return <>{children}</>;
}
