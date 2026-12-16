import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { pruneExpiredCookGathered } from '@/lib/cooking/ingredientChecklist';

interface PlannerState {
  currentWeekOffset: number;
  activeTab: 'planner' | 'grocery';
  isVotingOpen: boolean;
  isLocked: boolean;
  isDragActive: boolean;
  cookProgress: Record<string, number>;
  cookGathered: Record<string, Record<string, boolean>>;
  groceryState: Record<string, boolean>;
  setWeekOffset: (offset: number) => void;
  setActiveTab: (tab: 'planner' | 'grocery') => void;
  setVotingOpen: (open: boolean) => void;
  setIsLocked: (locked: boolean) => void;
  setIsDragActive: (active: boolean) => void;
  setCookProgress: (recipeId: string, stepIndex: number) => void;
  resetCookProgress: (recipeId: string) => void;
  toggleCookGathered: (progressKey: string, ingredientKey: string) => void;
  resetCookGathered: (progressKey: string) => void;
  setGroceryItemToggle: (ingredientName: string, isToggled: boolean) => void;
  setGroceryState: (state: Record<string, boolean>) => void;
}

export const PLANNER_COOK_GATHERED_STORAGE_KEY = 'planner-cook-gathered';

export const usePlannerStore = create<PlannerState>()(
  persist(
    (set) => ({
      currentWeekOffset: 0,
      activeTab: 'planner',
      isVotingOpen: false,
      isLocked: false,
      isDragActive: false,
      cookProgress: {},
      cookGathered: {},
      groceryState: {},
      setWeekOffset: (offset) =>
        set({ currentWeekOffset: offset, isVotingOpen: false, isLocked: false }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setVotingOpen: (open) => set({ isVotingOpen: open }),
      setIsLocked: (locked) => set({ isLocked: locked }),
      setIsDragActive: (active) => set({ isDragActive: active }),
      setCookProgress: (recipeId, stepIndex) =>
        set((state) => {
          if (state.cookProgress[recipeId] === stepIndex) return state;
          return { cookProgress: { ...state.cookProgress, [recipeId]: stepIndex } };
        }),
      resetCookProgress: (recipeId) =>
        set((state) => {
          const { [recipeId]: _, ...rest } = state.cookProgress;
          return { cookProgress: rest };
        }),
      toggleCookGathered: (progressKey, ingredientKey) =>
        set((state) => {
          const current = state.cookGathered[progressKey] ?? {};
          return {
            cookGathered: {
              ...state.cookGathered,
              [progressKey]: {
                ...current,
                [ingredientKey]: !current[ingredientKey],
              },
            },
          };
        }),
      resetCookGathered: (progressKey) =>
        set((state) => {
          if (!(progressKey in state.cookGathered)) return state;
          const { [progressKey]: _, ...rest } = state.cookGathered;
          return { cookGathered: rest };
        }),
      setGroceryItemToggle: (ingredientName, isToggled) =>
        set((state) => ({
          groceryState: {
            ...state.groceryState,
            [ingredientName]: isToggled,
          },
        })),
      setGroceryState: (state) => set({ groceryState: state }),
    }),
    {
      name: PLANNER_COOK_GATHERED_STORAGE_KEY,
      partialize: (state) => ({ cookGathered: state.cookGathered }),
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<Pick<PlannerState, 'cookGathered'>> | undefined;
        return {
          ...currentState,
          cookGathered: persisted?.cookGathered
            ? pruneExpiredCookGathered(persisted.cookGathered)
            : currentState.cookGathered,
        };
      },
    }
  )
);
