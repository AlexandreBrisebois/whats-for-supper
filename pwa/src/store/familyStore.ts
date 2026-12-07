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
import { demoSession } from '@/lib/api/demo-session';
import { getAisleOrderSetting, saveAisleOrderSetting } from '@/lib/api/aisle-order';
import type { GoToListDto, GoToItem } from '@/lib/api/generated/models/index';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import { DEFAULT_AISLE_ORDER, normalizeAisleOrder } from '@/lib/grocery/aisleOrder';
import type { FamilyMember } from '@/types/domain';

interface FamilyState {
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
let aisleOrderGeneration = 0;
let gotoInFlight: Promise<GoToListDto | null> | null = null;

export const useFamilyStore = create<FamilyState>((set, get) => ({
  familyMembers: [],
  // Initialize from cookie if on client
  selectedFamilyMemberId:
    typeof window !== 'undefined' ? (getFamilyMemberIdCookie() ?? null) : null,
  isLoading: false,
  error: null,
  _hasHydrated: typeof window !== 'undefined',
  hasLoaded: false,
  familySettings: {},
  gotoMembershipVersion: 0,
  gotoLoaded: false,
  activeGoto: null,
  activeGotoChecked: false,
  aisleOrder: [...DEFAULT_AISLE_ORDER],
  aisleOrderLoaded: false,

  setFamilyMembers: (members) => set({ familyMembers: members }),

  beginBootstrap: () => {
    if (!get().hasLoaded) {
      set({ isLoading: true, error: null });
    }
  },

  hydrateFromBootstrap: ({ currentMemberId, familyMembers, activeGoto, activeGotoChecked }) =>
    set((state) => ({
      familyMembers,
      hasLoaded: true,
      isLoading: false,
      error: null,
      activeGoto,
      activeGotoChecked,
      ...(currentMemberId && !state.selectedFamilyMemberId
        ? { selectedFamilyMemberId: currentMemberId }
        : {}),
    })),

  endBootstrapError: (error) =>
    set({ isLoading: false, error: error ?? 'Failed to load family members' }),

  selectFamilyMember: async (id) => {
    if (id) {
      await setFamilyMemberCookie(id);
      // Fallback for non-HttpOnly environments (local dev/test)
      setFamilyMemberIdCookie(id);
    } else {
      await clearFamilyMemberCookie();
      removeFamilyMemberIdCookie();
    }
    set({ selectedFamilyMemberId: id });
  },

  addMember: async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    set({ isLoading: true, error: null });
    try {
      const member = await createFamilyMember({ name: trimmed });
      set((state) => ({
        familyMembers: [...state.familyMembers, member],
        isLoading: false,
      }));
      return member;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to add member';
      set({ isLoading: false, error: message });
      return null;
    }
  },

  updateMember: async (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    set({ isLoading: true, error: null });
    try {
      const updated = await updateFamilyMember(id, { name: trimmed });
      set((state) => ({
        familyMembers: state.familyMembers.map((m) => (m.id === id ? updated : m)),
        isLoading: false,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update member';
      set({ isLoading: false, error: message });
    }
  },

  updateMemberPreferences: async (
    id: string,
    preferences: {
      browseViewMode?: 'stack' | 'list';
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
      const updated = await updateFamilyMemberPreferences(targetId, preferences as any);
      if (preferenceSaveGeneration.get(targetId) !== generation) return updated;
      set((state) => ({
        familyMembers: state.familyMembers.map((member) =>
          member.id === targetId
            ? {
                ...member,
                browseViewMode: updated.browseViewMode,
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
    set({ isLoading: true, error: null });
    try {
      await deleteFamilyMember(id);
      const isSelected = get().selectedFamilyMemberId === id;
      if (isSelected) {
        await clearFamilyMemberCookie();
        removeFamilyMemberIdCookie();
      }
      set((state) => ({
        familyMembers: state.familyMembers.filter((m) => m.id !== id),
        selectedFamilyMemberId: isSelected ? null : state.selectedFamilyMemberId,
        isLoading: false,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to remove member';
      set({ isLoading: false, error: message });
    }
  },

  loadFamilyMembers: async () => {
    if (get().isLoading) return;
    set({ isLoading: true, error: null });
    try {
      const members = await getFamilyMembers();
      set({ familyMembers: members ?? [], isLoading: false, hasLoaded: true });
    } catch (err) {
      const message = (err instanceof Error && err.message) || 'Failed to load family members';
      set({ isLoading: false, error: message, hasLoaded: true });
    }
  },

  loadSetting: async (key: string) => {
    try {
      const response = await apiClient.api.settings.byKey(key).get();
      // value is now a typed GoToSettingValue — read it directly.
      const value = response?.data?.value ?? null;
      set((state) => ({
        familySettings: { ...state.familySettings, [key]: value },
      }));
      return value;
    } catch (err: unknown) {
      // 404 means not configured yet — store null and return null
      const status =
        err != null && typeof err === 'object' && 'responseStatusCode' in err
          ? (err as { responseStatusCode: number }).responseStatusCode
          : undefined;
      if (status === 404) {
        set((state) => ({
          familySettings: { ...state.familySettings, [key]: null },
        }));
        return null;
      }
      console.error(`Failed to load setting "${key}":`, err);
      return null;
    }
  },

  saveSetting: async (key: string, value: any) => {
    const response = await apiClient.api.settings.byKey(key).post({ key, value });
    // Use the echoed value from the server, fall back to what we sent.
    const saved = response?.data?.value ?? value;
    set((state) => ({
      familySettings: { ...state.familySettings, [key]: saved },
    }));
  },

  loadGoTo: async () => {
    const state = get();
    if (state.gotoLoaded && state.familySettings.family_goto !== undefined) {
      return (state.familySettings.family_goto as GoToListDto) ?? { items: [] };
    }
    if (gotoInFlight) {
      return gotoInFlight;
    }

    const version = state.gotoMembershipVersion;
    const generation = demoSession.generation;
    let pending!: Promise<GoToListDto | null>;
    pending = (async () => {
      try {
        const response = await apiClient.api.goto.get();
        if (demoSession.resetRequired || (generation && demoSession.generation !== generation)) {
          return null;
        }
        if (version !== get().gotoMembershipVersion) {
          return (get().familySettings.family_goto as GoToListDto) ?? { items: [] };
        }
        const value = response?.data ?? { items: [] };
        set((current) => ({
          familySettings: { ...current.familySettings, family_goto: value },
          gotoLoaded: true,
        }));
        return value;
      } catch (err) {
        console.error('Failed to load GOTO list:', err);
        return null;
      } finally {
        if (gotoInFlight === pending) {
          gotoInFlight = null;
        }
      }
    })();
    gotoInFlight = pending;
    return pending;
  },

  saveGoTo: async (dto: GoToListDto) => {
    await apiClient.api.goto.put(dto);
    gotoInFlight = null;
    set((state) => ({
      familySettings: { ...state.familySettings, family_goto: dto },
      gotoMembershipVersion: state.gotoMembershipVersion + 1,
      gotoLoaded: false,
    }));
  },

  loadActiveGoTo: async () => {
    try {
      const response = await apiClient.api.goto.active.get();
      return response?.data ?? null;
    } catch (err) {
      // 404 is normal if no ready recipes
      return null;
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

  loadAisleOrder: async () => {
    const generation = aisleOrderGeneration;
    const order = await getAisleOrderSetting();
    if (generation === aisleOrderGeneration) {
      set({ aisleOrder: order, aisleOrderLoaded: true });
    }
    return get().aisleOrder;
  },

  saveAisleOrder: async (sections: GrocerySection[]) => {
    const previous = get().aisleOrder;
    const normalized = normalizeAisleOrder(sections);
    const generation = ++aisleOrderGeneration;
    set({ aisleOrder: normalized, aisleOrderLoaded: true });
    try {
      const saved = await saveAisleOrderSetting(normalized);
      if (generation === aisleOrderGeneration) {
        set({ aisleOrder: saved, aisleOrderLoaded: true });
      }
      return saved;
    } catch (err) {
      if (generation === aisleOrderGeneration) {
        set({ aisleOrder: previous, aisleOrderLoaded: true });
      }
      throw err;
    }
  },
}));

demoSession.subscribe(() => {
  if (demoSession.resetRequired) {
    gotoInFlight = null;
    useFamilyStore.setState({ gotoLoaded: false, activeGoto: null, activeGotoChecked: false });
  }
});
