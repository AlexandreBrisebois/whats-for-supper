'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { create } from 'zustand';

export type AiStatus = 'unconfigured' | 'paused' | 'active';
export type AiPausedReason = 'limit_reached' | 'service_unavailable' | null;

interface AiCapabilityStoreState {
  aiStatus: AiStatus;
  aiPausedReason: AiPausedReason;
  hydrated: boolean;
  setAiCapability: (aiStatus: AiStatus, aiPausedReason?: AiPausedReason) => void;
  resetAiCapability: () => void;
}

export function normalizeAiStatus(value: unknown): AiStatus {
  if (value === 'unconfigured' || value === 'paused' || value === 'active') {
    return value;
  }
  return 'active';
}

export function normalizeAiPausedReason(value: unknown): AiPausedReason {
  if (value === 'limit_reached' || value === 'service_unavailable') {
    return value;
  }
  return null;
}

export const useAiCapabilityStore = create<AiCapabilityStoreState>((set) => ({
  aiStatus: 'active',
  aiPausedReason: null,
  hydrated: false,
  setAiCapability: (aiStatus, aiPausedReason = null) =>
    set({
      aiStatus,
      aiPausedReason: aiStatus === 'paused' ? aiPausedReason : null,
      hydrated: true,
    }),
  resetAiCapability: () =>
    set({
      aiStatus: 'active',
      aiPausedReason: null,
      hydrated: false,
    }),
}));

export interface AiCapabilityContextValue {
  aiStatus: AiStatus;
  aiPausedReason: AiPausedReason;
  hydrated: boolean;
  isAiActive: boolean;
  isAiPaused: boolean;
  isAiUnconfigured: boolean;
  setAiCapability: (aiStatus: AiStatus, aiPausedReason?: AiPausedReason) => void;
}

const AiCapabilityContext = createContext<AiCapabilityContextValue | null>(null);

export function AiCapabilityProvider({ children }: { children: ReactNode }) {
  const aiStatus = useAiCapabilityStore((s) => s.aiStatus);
  const aiPausedReason = useAiCapabilityStore((s) => s.aiPausedReason);
  const hydrated = useAiCapabilityStore((s) => s.hydrated);
  const setAiCapability = useAiCapabilityStore((s) => s.setAiCapability);

  return (
    <AiCapabilityContext.Provider
      value={{
        aiStatus,
        aiPausedReason,
        hydrated,
        isAiActive: aiStatus === 'active',
        isAiPaused: aiStatus === 'paused',
        isAiUnconfigured: aiStatus === 'unconfigured',
        setAiCapability,
      }}
    >
      {children}
    </AiCapabilityContext.Provider>
  );
}

export function useAiCapability(): AiCapabilityContextValue {
  const ctx = useContext(AiCapabilityContext);
  const aiStatus = useAiCapabilityStore((s) => s.aiStatus);
  const aiPausedReason = useAiCapabilityStore((s) => s.aiPausedReason);
  const hydrated = useAiCapabilityStore((s) => s.hydrated);
  const setAiCapability = useAiCapabilityStore((s) => s.setAiCapability);

  if (ctx) return ctx;
  return {
    aiStatus,
    aiPausedReason,
    hydrated,
    isAiActive: aiStatus === 'active',
    isAiPaused: aiStatus === 'paused',
    isAiUnconfigured: aiStatus === 'unconfigured',
    setAiCapability,
  };
}
