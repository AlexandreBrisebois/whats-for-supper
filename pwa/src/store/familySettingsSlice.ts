import type { StoreApi } from 'zustand';
import type { apiClient as ApiClientType } from '@/lib/api/api-client';
import type { FamilyState } from './familyStore';

type FamilyStoreSet = StoreApi<FamilyState>['setState'];

export interface FamilySettingsSliceDeps {
  apiClient: typeof ApiClientType;
}

export function createFamilySettingsSlice(
  set: FamilyStoreSet,
  { apiClient }: FamilySettingsSliceDeps
): Pick<FamilyState, 'familySettings' | 'loadSetting' | 'saveSetting'> {
  return {
    familySettings: {},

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
  };
}
