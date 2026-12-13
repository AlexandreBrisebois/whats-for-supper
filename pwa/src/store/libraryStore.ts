import { create } from 'zustand';

export interface LibraryNotification {
  recipeId: string;
  workflowInstanceId?: string;
  name: string;
  imageUrl?: string;
  type: 'ready' | 'failed';
  isSuspectedDuplicate?: boolean;
  errorMessage?: string;
  failedStep?: string;
  partialData?: object;
}

interface LibraryState {
  notifications: LibraryNotification[];

  pushNotification: (n: LibraryNotification) => void;

  dismissNotification: (recipeId: string) => void;
}

export const useLibraryStore = create<LibraryState>((set) => ({
  notifications: [],

  pushNotification(n) {
    set((s) => ({ notifications: [...s.notifications, n] }));
  },

  dismissNotification(recipeId) {
    set((s) => ({
      notifications: s.notifications.filter((n) => n.recipeId !== recipeId),
    }));
  },
}));
