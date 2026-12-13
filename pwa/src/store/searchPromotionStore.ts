import { create } from 'zustand';

interface SearchPromotionState {
  version: number;
  invalidate: () => void;
  reset: () => void;
}

export const useSearchPromotionStore = create<SearchPromotionState>((set) => ({
  version: 0,
  invalidate: () => set((state) => ({ version: state.version + 1 })),
  reset: () => set({ version: 0 }),
}));
