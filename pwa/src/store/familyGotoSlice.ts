import type { StoreApi } from 'zustand';
import type { apiClient as ApiClientType } from '@/lib/api/api-client';
import type { demoSession as DemoSessionType } from '@/lib/api/demo-session';
import type { GoToListDto } from '@/lib/api/generated/models/index';
import type { FamilyState } from './familyStore';

type FamilyStoreSet = StoreApi<FamilyState>['setState'];
type FamilyStoreGet = StoreApi<FamilyState>['getState'];

export interface FamilyGotoSliceDeps {
  apiClient: typeof ApiClientType;
  demoSession: typeof DemoSessionType;
}

let gotoInFlight: Promise<GoToListDto | null> | null = null;

export function resetFamilyGotoSession(set: FamilyStoreSet) {
  gotoInFlight = null;
  set({ gotoLoaded: false, activeGoto: null, activeGotoChecked: false });
}

export function createFamilyGotoSlice(
  set: FamilyStoreSet,
  get: FamilyStoreGet,
  { apiClient, demoSession }: FamilyGotoSliceDeps
): Pick<
  FamilyState,
  | 'gotoMembershipVersion'
  | 'gotoLoaded'
  | 'activeGoto'
  | 'activeGotoChecked'
  | 'loadGoTo'
  | 'saveGoTo'
  | 'loadActiveGoTo'
> {
  return {
    gotoMembershipVersion: 0,
    gotoLoaded: false,
    activeGoto: null,
    activeGotoChecked: false,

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
      } catch {
        // 404 is normal if no ready recipes
        return null;
      }
    },
  };
}
