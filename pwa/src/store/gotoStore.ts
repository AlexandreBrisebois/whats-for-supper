import { create } from 'zustand';

interface GotoState {
  readyRecipeIds: Set<string>;

  markReady: (recipeId: string) => void;

  isReady: (recipeId: string) => boolean;

  reset: () => void;
}

export const useGotoStore = create<GotoState>((set, get) => ({
  readyRecipeIds: new Set<string>(),

  markReady(recipeId: string) {
    set((state) => {
      const next = new Set(state.readyRecipeIds);
      next.add(recipeId);
      return { readyRecipeIds: next };
    });
  },

  isReady(recipeId: string) {
    return get().readyRecipeIds.has(recipeId);
  },

  reset() {
    set({ readyRecipeIds: new Set() });
  },
}));

if (typeof window !== 'undefined') {
  (window as any).__gotoStore = useGotoStore;
}
