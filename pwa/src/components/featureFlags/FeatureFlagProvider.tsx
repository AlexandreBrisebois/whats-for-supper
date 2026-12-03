'use client';

import { useEffect } from 'react';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import { useFamilyStore } from '@/store/familyStore';
import { useFeatureFlagStore } from '@/store/featureFlagStore';

export function FeatureFlagProvider({ children }: { children: React.ReactNode }) {
  const memberId = useFamilyStore((state) => state.selectedFamilyMemberId);
  const bootstrapStatus = useShellBootstrapStore((state) => state.status);
  const load = useFeatureFlagStore((state) => state.load);
  const refresh = useFeatureFlagStore((state) => state.refresh);

  useEffect(() => {
    const liveBootstrapStatus = useShellBootstrapStore.getState().status;
    if (bootstrapStatus === 'loading' || liveBootstrapStatus === 'loading') return;
    const state = useFeatureFlagStore.getState();
    if (
      (bootstrapStatus === 'ready' || liveBootstrapStatus === 'ready') &&
      state.hydrated &&
      state.memberId === memberId
    ) {
      return;
    }
    void load(memberId);
  }, [bootstrapStatus, load, memberId]);

  useEffect(() => {
    const onFocus = () => {
      if (useShellBootstrapStore.getState().status === 'loading') return;
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  return children;
}
