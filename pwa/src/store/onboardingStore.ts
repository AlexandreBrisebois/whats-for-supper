'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface OnboardingState {
  hasCompletedOnboarding: boolean;
  showAddForm: boolean;

  completeOnboarding: () => void;
  resetOnboarding: () => void;
  toggleAddForm: () => void;
  setShowAddForm: (show: boolean) => void;
}

export const useOnboardingStore = create<OnboardingState>()(
  persist(
    (set) => ({
      hasCompletedOnboarding: false,
      showAddForm: false,

      completeOnboarding: () => set({ hasCompletedOnboarding: true }),
      resetOnboarding: () => set({ hasCompletedOnboarding: false, showAddForm: false }),
      toggleAddForm: () => set((state) => ({ showAddForm: !state.showAddForm })),
      setShowAddForm: (show) => set({ showAddForm: show }),
    }),
    {
      name: 'onboarding-storage',
      partialize: (state) => ({ hasCompletedOnboarding: state.hasCompletedOnboarding }),
    }
  )
);
