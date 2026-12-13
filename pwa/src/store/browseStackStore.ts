import { create } from 'zustand';
import type { RecipeDto } from '@/lib/api/generated/models/index';

export interface BrowseStackStore {
  recipes: RecipeDto[];
  currentIndex: number;
  totalCount: number;

  currentPage: number;
  isLoading: boolean;
  hasMorePages: boolean;

  setRecipes: (recipes: RecipeDto[]) => void;
  appendRecipes: (recipes: RecipeDto[]) => void;
  setCurrentIndex: (index: number) => void;
  setTotalCount: (count: number) => void;
  nextCard: () => void;
  previousCard: () => void;
  reset: () => void;
}

const initialState = {
  recipes: [] as RecipeDto[],
  currentIndex: 0,
  totalCount: 0,
  currentPage: 1,
  isLoading: false,
  hasMorePages: false,
};

export const useBrowseStackStore = create<BrowseStackStore>((set, get) => ({
  ...initialState,

  setRecipes(recipes) {
    set({ recipes });
  },

  appendRecipes(recipes) {
    set((s) => {
      const existingIds = new Set(s.recipes.map((recipe) => recipe.id).filter(Boolean));
      const deduped = recipes.filter((recipe) => {
        if (!recipe.id || existingIds.has(recipe.id)) return false;
        existingIds.add(recipe.id);
        return true;
      });
      const merged = [...s.recipes, ...deduped];
      return { recipes: merged };
    });
  },

  setCurrentIndex(index) {
    set({ currentIndex: index });
  },

  setTotalCount(count) {
    set({ totalCount: count });
  },

  nextCard() {
    set((s) => ({ currentIndex: s.currentIndex + 1 }));
  },

  previousCard() {
    const { currentIndex } = get();
    if (currentIndex <= 0) return;
    set({ currentIndex: currentIndex - 1 });
  },

  reset() {
    set({ ...initialState });
  },
}));
