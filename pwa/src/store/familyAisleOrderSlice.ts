import type { StoreApi } from 'zustand';
import type {
  getAisleOrderSetting as GetAisleOrderFn,
  saveAisleOrderSetting as SaveAisleOrderFn,
} from '@/lib/api/aisle-order';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import { DEFAULT_AISLE_ORDER, normalizeAisleOrder } from '@/lib/grocery/aisleOrder';
import type { FamilyState } from './familyStore';

type FamilyStoreSet = StoreApi<FamilyState>['setState'];
type FamilyStoreGet = StoreApi<FamilyState>['getState'];

export interface FamilyAisleOrderSliceDeps {
  getAisleOrderSetting: typeof GetAisleOrderFn;
  saveAisleOrderSetting: typeof SaveAisleOrderFn;
}

let aisleOrderGeneration = 0;

export function createFamilyAisleOrderSlice(
  set: FamilyStoreSet,
  get: FamilyStoreGet,
  { getAisleOrderSetting, saveAisleOrderSetting }: FamilyAisleOrderSliceDeps
): Pick<FamilyState, 'aisleOrder' | 'aisleOrderLoaded' | 'loadAisleOrder' | 'saveAisleOrder'> {
  return {
    aisleOrder: [...DEFAULT_AISLE_ORDER],
    aisleOrderLoaded: false,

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
  };
}
