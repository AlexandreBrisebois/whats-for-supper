'use client';

import { create } from 'zustand';
import {
  getFamilyMembers,
  getCurrentFamilyMember,
  createFamilyMember,
  updateFamilyMember,
  updateFamilyMemberPreferences,
  deleteFamilyMember,
} from '@/lib/api/family';
import {
  getFamilyMemberIdCookie,
  setFamilyMemberIdCookie,
  removeFamilyMemberIdCookie,
} from '@/lib/identity/cookie';
import { setFamilyMemberCookie, clearFamilyMemberCookie } from '@/lib/auth';
import { apiClient } from '@/lib/api/api-client';
import { getAisleOrderSetting, saveAisleOrderSetting } from '@/lib/api/aisle-order';
import { demoSession } from '@/lib/api/demo-session';
import type { GoToListDto, GoToItem } from '@/lib/api/generated/models/index';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import type { FamilyMember } from '@/types/domain';
import { createFamilyAisleOrderSlice } from './familyAisleOrderSlice';
import { createFamilyGotoSlice, resetFamilyGotoSession } from './familyGotoSlice';
import { createFamilySettingsSlice } from './familySettingsSlice';

export interface FamilyState {
  familyMembers: FamilyMember[];
  selectedFamilyMemberId: string | null;
  isLoading: boolean;
  error: string | null;
  _hasHydrated: boolean;
  hasLoaded: boolean;
  familySettings: Record<string, unknown>;
  gotoMembershipVersion: number;
  gotoLoaded: boolean;
  activeGoto: GoToItem | null;
  activeGotoChecked: boolean;
  aisleOrder: GrocerySection[];
  aisleOrderLoaded: boolean;

  setFamilyMembers: (members: FamilyMember[]) => void;
  beginBootstrap: () => void;
  hydrateFromBootstrap: (payload: {
    currentMemberId: string | null;
    familyMembers: FamilyMember[];
    activeGoto: GoToItem | null;
    activeGotoChecked: boolean;
  }) => void;
  endBootstrapError: (error?: string) => void;
  selectFamilyMember: (id: string | null) => Promise<void>;
  addMember: (name: string) => Promise<FamilyMember | null>;
  updateMember: (id: string, name: string) => Promise<void>;
  updateMemberPreferences: (
    id: string,
    preferences: {
      browseViewMode?: 'stack' | 'list';
      browseSortMode?: 'alphabetical' | 'smart';
      preferredLanguage?: 'en' | 'fr';
      cookingViewMode?: 'step-by-step' | 'all-steps';
      contrastMode?: 'standard' | 'high';
    }
  ) => Promise<FamilyMember | null>;
  removeMember: (id: string) => Promise<void>;
  loadFamilyMembers: () => Promise<void>;
  loadSetting: (key: string) => Promise<unknown | null>;
  saveSetting: (key: string, value: any) => Promise<void>;
  loadGoTo: () => Promise<GoToListDto | null>;
  saveGoTo: (dto: GoToListDto) => Promise<void>;
  loadActiveGoTo: () => Promise<GoToItem | null>;
  loadCurrentIdentity: () => Promise<void>;
  loadAisleOrder: () => Promise<GrocerySection[]>;
  saveAisleOrder: (sections: GrocerySection[]) => Promise<GrocerySection[]>;
}

const preferenceSaveGeneration = new Map<string, number>();
let selectMemberGeneration = 0;
let rosterLoadInFlight = false;
let activeMutationCount = 0;

export const useFamilyStore = create<FamilyState>((set, get) => ({
  familyMembers: [],
  // Initialize from cookie if on client
  selectedFamilyMemberId:
    typeof window !== 'undefined' ? (getFamilyMemberIdCookie() ?? null) : null,
  isLoading: false,
  error: null,
  _hasHydrated: typeof window !== 'undefined',
  hasLoaded: false,

  ...createFamilySettingsSlice(set, { apiClient }),
  ...createFamilyGotoSlice(set, get, { apiClient, demoSession }),
  ...createFamilyAisleOrderSlice(set, get, { getAisleOrderSetting, saveAisleOrderSetting }),

  setFamilyMembers: (members) => set({ familyMembers: members }),

  beginBootstrap: () => {
    if (!get().hasLoaded) {
      rosterLoadInFlight = true;
      set({ isLoading: true, error: null });
    }
  },

  hydrateFromBootstrap: ({ currentMemberId, familyMembers, activeGoto, activeGotoChecked }) => {
    rosterLoadInFlight = false;
    set((state) => ({
      familyMembers,
      hasLoaded: true,
      isLoading: activeMutationCount > 0,
      error: null,
      activeGoto,
      activeGotoChecked,
      ...(currentMemberId && !state.selectedFamilyMemberId
        ? { selectedFamilyMemberId: currentMemberId }
        : {}),
    }));
  },

  endBootstrapError: (error) => {
    rosterLoadInFlight = false;
    set({
      isLoading: activeMutationCount > 0,
      error: error ?? 'Failed to load family members',
    });
  },

  selectFamilyMember: async (id) => {
    const generation = ++selectMemberGeneration;
    if (id) {
      await setFamilyMemberCookie(id);
      if (generation !== selectMemberGeneration) return;
      // Fallback for non-HttpOnly environments (local dev/test)
      setFamilyMemberIdCookie(id);
    } else {
      await clearFamilyMemberCookie();
      if (generation !== selectMemberGeneration) return;
      removeFamilyMemberIdCookie();
    }
    set({ selectedFamilyMemberId: id });
  },

  addMember: async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    activeMutationCount++;
    set({ isLoading: true, error: null });
    try {
      const member = await createFamilyMember({ name: trimmed });
      activeMutationCount = Math.max(0, activeMutationCount - 1);
      set((state) => ({
        familyMembers: [...state.familyMembers, member],
        isLoading: rosterLoadInFlight || activeMutationCount > 0,
      }));
      return member;
    } catch (err) {
      activeMutationCount = Math.max(0, activeMutationCount - 1);
      const message = err instanceof Error ? err.message : 'Failed to add member';
      set({ isLoading: rosterLoadInFlight || activeMutationCount > 0, error: message });
      return null;
    }
  },

  updateMember: async (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    activeMutationCount++;
    set({ isLoading: true, error: null });
    try {
      const updated = await updateFamilyMember(id, { name: trimmed });
      activeMutationCount = Math.max(0, activeMutationCount - 1);
      set((state) => ({
        familyMembers: state.familyMembers.map((m) => (m.id === id ? updated : m)),
        isLoading: rosterLoadInFlight || activeMutationCount > 0,
      }));
    } catch (err) {
      activeMutationCount = Math.max(0, activeMutationCount - 1);
      const message = err instanceof Error ? err.message : 'Failed to update member';
      set({ isLoading: rosterLoadInFlight || activeMutationCount > 0, error: message });
    }
  },

  updateMemberPreferences: async (
    id: string,
    preferences: {
      browseViewMode?: 'stack' | 'list';
      browseSortMode?: 'alphabetical' | 'smart';
      preferredLanguage?: 'en' | 'fr';
      cookingViewMode?: 'step-by-step' | 'all-steps';
      contrastMode?: 'standard' | 'high';
    }
  ) => {
    set({ error: null });
    const existing = get().familyMembers.find(
      (member) => member.id.toLowerCase() === id.toLowerCase()
    );
    if (!existing) return null;
    const targetId = existing.id;
    const generation = (preferenceSaveGeneration.get(targetId) ?? 0) + 1;
    preferenceSaveGeneration.set(targetId, generation);

    set((state) => ({
      familyMembers: state.familyMembers.map((member) =>
        member.id === targetId ? { ...member, ...preferences } : member
      ),
    }));

    try {
      const updated = await updateFamilyMemberPreferences(targetId, preferences);
      if (preferenceSaveGeneration.get(targetId) !== generation) return updated;
      set((state) => ({
        familyMembers: state.familyMembers.map((member) =>
          member.id === targetId
            ? {
                ...member,
                browseViewMode: updated.browseViewMode,
                browseSortMode: updated.browseSortMode,
                preferredLanguage: updated.preferredLanguage,
                cookingViewMode: updated.cookingViewMode,
                contrastMode: updated.contrastMode,
              }
            : member
        ),
      }));
      return updated;
    } catch (err) {
      if (preferenceSaveGeneration.get(targetId) !== generation) return null;
      const message =
        err instanceof Error ? err.message : 'Failed to update family member preferences';
      set((state) => ({
        familyMembers: state.familyMembers.map((member) => {
          if (member.id !== targetId) return member;
          const restored = { ...member };
          for (const key of Object.keys(preferences) as (keyof typeof preferences)[]) {
            Object.assign(restored, { [key]: existing[key] });
          }
          return restored;
        }),
        error:
          state.selectedFamilyMemberId?.toLowerCase() === targetId.toLowerCase()
            ? message
            : state.error,
      }));
      return null;
    }
  },

  removeMember: async (id: string) => {
    activeMutationCount++;
    set({ isLoading: true, error: null });
    try {
      await deleteFamilyMember(id);
      const isSelected = get().selectedFamilyMemberId === id;
      if (isSelected) {
        selectMemberGeneration++;
        await clearFamilyMemberCookie();
        removeFamilyMemberIdCookie();
      }
      activeMutationCount = Math.max(0, activeMutationCount - 1);
      set((state) => ({
        familyMembers: state.familyMembers.filter((m) => m.id !== id),
        selectedFamilyMemberId: isSelected ? null : state.selectedFamilyMemberId,
        isLoading: rosterLoadInFlight || activeMutationCount > 0,
      }));
    } catch (err) {
      activeMutationCount = Math.max(0, activeMutationCount - 1);
      const message = err instanceof Error ? err.message : 'Failed to remove member';
      set({ isLoading: rosterLoadInFlight || activeMutationCount > 0, error: message });
    }
  },

  loadFamilyMembers: async () => {
    if (rosterLoadInFlight) return;
    rosterLoadInFlight = true;
    set({ isLoading: true, error: null });
    try {
      const members = await getFamilyMembers();
      rosterLoadInFlight = false;
      set({
        familyMembers: members ?? [],
        isLoading: activeMutationCount > 0,
        hasLoaded: true,
      });
    } catch (err) {
      rosterLoadInFlight = false;
      const message = (err instanceof Error && err.message) || 'Failed to load family members';
      set({
        isLoading: activeMutationCount > 0,
        error: message,
        hasLoaded: true,
      });
    }
  },

  loadCurrentIdentity: async () => {
    // If we already have a selected member, no need to reload unless explicitly requested.
    // However, for hydration recovery, we check the server.
    try {
      const member = await getCurrentFamilyMember();
      if (member) {
        set({ selectedFamilyMemberId: member.id });
        // Also ensure it's in the list
        const members = get().familyMembers;
        if (!members.find((m) => m.id === member.id)) {
          set({ familyMembers: [...members, member] });
        }
      }
    } catch (err) {
      console.error('Failed to recover family identity from server:', err);
    }
  },
}));

demoSession.subscribe(() => {
  if (demoSession.resetRequired) {
    resetFamilyGotoSession(useFamilyStore.setState);
  }
});
