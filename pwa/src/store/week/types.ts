import type { StoreApi } from 'zustand';
import type { CalendarAnchor, CalendarContext } from '@/lib/deployment-calendar';
import type { ScheduleDay } from '@/lib/api/planner';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import type {
  GroceryExtraDto,
  GroceryLineItemDto,
  NonCookingPlanDto,
  PrepareSupperResult,
  ScheduleDays,
  ScheduleRecipeDto,
  ServingGroceryRefresh,
  SmartDefaultsDto,
  SupperPlanDto,
  SupperPreparation,
} from '@/lib/api/generated/models';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';

// Re-export the type so the planner page can import it from here
export type UILocalScheduleDay = Omit<ScheduleDay, 'recipe' | 'plan'> & {
  plan?: SupperPlan;
  recipe?: ScheduleRecipeDto | null;
  _uiId: string;
  _isPending?: boolean;
  _voteCount?: number | null;
  _unanimousVote?: boolean | null;
  _userCleared?: boolean;
  status?: number;
};

export interface PinnedCurrentWeek {
  weekStartDate: string;
  status: 0 | 1 | 2;
  locked: boolean;
  votingRoundId: string | null;
  days: UILocalScheduleDay[];
  revision: number;
}

export type PendingCalendarAction =
  | { kind: 'assign'; recipe: { id: string; name: string | null; image: string } }
  | { kind: 'order_in' }
  | null;

export interface PendingScheduleMutation {
  id: string;
  kind: 'move' | 'assign' | 'remove' | 'today_assign' | 'today_status' | 'preparation';
  weekStartDate: string | null;
  startedAt: number;
}

export interface TodayProjection {
  plan: SupperPlan;
  currentRecipe: ScheduleRecipeDto | null;
  occurrenceId: string | null;
  preparation: SupperPreparation | null;
  status: 0 | 2 | 3;
  skipCookedCelebration: boolean;
  calendar: CalendarContext | null;
  calendarAnchor: CalendarAnchor | null;
  calendarVersion: number;
  calendarError: string | null;
  pendingCalendarAction: PendingCalendarAction;
  isLoading: boolean;
}

export interface WeekState {
  /** Latest valid week hint, including a week not currently displayed by Planner. */
  ingredientProjectionUpdate?: { weekStartDate: string; sequence: number };
  calendar: CalendarContext | null;
  calendarAnchor: CalendarAnchor | null;
  calendarVersion: number;
  calendarError: string | null;
  pendingCalendarAction: PendingCalendarAction;
  weekStartDate: string | null;
  votingRoundId: string | null;
  weekOffset: number;
  schedule: UILocalScheduleDay[];
  pinnedCurrentWeek: PinnedCurrentWeek | null;
  acceptedRevision: number;
  demoGeneration: string | null;
  skipCookedCelebration: boolean;
  pendingMutations: Record<string, PendingScheduleMutation>;
  deferredWeekSnapshot: ScheduleDays | null;

  /** Pre-computed grocery items from the API, grouped by section for display */
  groceryItems: GroceryLineItemDto[];
  groceryListVersion: string | null;
  groceryVersionWeek: string | null;
  groceryPresentationEpoch: string | null;
  groceryPresentationVersion: string | null;
  authoritativeGroceryChecks: Record<string, boolean>;
  applyGrocerySnapshot: (
    snapshot: {
      presentationVersion?: string | null;
      presentationEpoch?: string | null;
      weekStartDate?: unknown;
      groceryListVersion?: string | null;
      groceryItems?: GroceryLineItemDto[] | null;
      groceryState?: unknown;
      groceryRefresh?: ServingGroceryRefresh | null;
    },
    authority?: { expectedPresentationEpoch: string | null }
  ) => boolean;
  groceryRefresh?: ServingGroceryRefresh | null;
  /** Identity-bearing household-entered rows, kept separate from recipe groceries. */
  groceryExtras: GroceryExtraDto[];
  pendingGroceryExtraIds: Set<string>;
  /** 0 = Draft, 1 = VotingOpen, 2 = Locked — seeded from WeeklyPlan.Status */
  status: 0 | 1 | 2;
  isLoading: boolean;
  lastSyncedAt: number | null;

  // Calendar actions (shared across Home & Planner)
  calendarIsFresh: () => boolean;
  ensureCalendar: (force?: boolean) => Promise<CalendarContext>;
  invalidateCalendar: () => void;
  retryCalendarAction: () => Promise<void>;

  // Bootstrap & Demo Reset
  hydrateFromBootstrap: (
    week: ScheduleDays,
    calendarStarted?: number,
    calendarReceived?: number
  ) => void;
  resetRevisionBaseline: (generation?: string | null) => void;

  // Displayed-week actions
  init: (weekOffset: number, referenceWeekStartDate?: string) => Promise<void>;
  assignRecipe: (
    dayIndex: number,
    recipe: { id: string; name: string | null; image: string },
    target?: { weekOffset: number; referenceWeekStartDate?: string }
  ) => Promise<void>;
  removeRecipe: (dayIndex: number, date: string) => void;
  addDish: (
    dayIndex: number,
    date: string,
    recipe: ScheduleRecipeDto & { mealTypes?: readonly string[] | null },
    options?: { headline?: boolean }
  ) => Promise<boolean>;
  showDishFirst: (dayIndex: number, date: string, recipeId: string) => Promise<boolean>;
  removeDish: (dayIndex: number, date: string, recipeId: string) => Promise<boolean>;
  reorderLocally: (from: number, to: number, baseSchedule?: UILocalScheduleDay[]) => void;
  commitMove: (from: number, to: number, preDragSnapshot: UILocalScheduleDay[]) => void;
  /** @deprecated Use reorderLocally (for onReorder) + commitMove (for onDragEnd) instead. */
  moveRecipe: (from: number, to: number) => void;
  openVoting: () => Promise<void>;
  closeVoting: () => Promise<void>;
  lockWeek: () => Promise<void>;
  sync: () => Promise<void>;
  syncToday: (options?: { silent?: boolean }) => Promise<void>;
  refreshGroceries: () => Promise<void>;
  reclassifyGroceryItem: (normalizedKey: string, section: GrocerySection) => void;
  upsertGroceryExtra: (extra: GroceryExtraDto) => void;
  removeGroceryExtra: (id: string) => void;
  setGroceryExtraPending: (id: string, pending: boolean) => void;
  applyGroceryExtrasUpdate: (weekStartDate: string, extras: GroceryExtraDto[]) => void;
  releaseDeferredSnapshotIfSettled: (validWeek?: boolean) => void;

  // Migrated Tonight domain actions
  assignTonightRecipe: (
    recipe: { id: string; name: string | null; image: string },
    capturedCalendar?: CalendarContext
  ) => void;
  saveRecoveryRecipe: (
    recipe: { id: string; name: string | null; image: string },
    capturedCalendar: CalendarContext
  ) => Promise<void>;
  markCooked: (recipeId: string) => Promise<void>;
  confirmPreparation: (outcome: PrepareSupperResult) => void;
  markOrderedIn: (capturedCalendar?: CalendarContext) => void;

  // SSE-driven actions
  applySnapshot: (schedule: ScheduleDays) => void;
  applySlotUpdate: (update: {
    date: string;
    plan?: SupperPlan | SupperPlanDto | null;
    recipe?: any;
    status: number;
    nonCooking?: NonCookingPlanDto | null;
    occurrenceId?: string | null;
    preparation?: SupperPreparation | null;
    revision?: number;
  }) => void;
  applyVoteUpdate: (update: { recipeId: string; voteCount: number }) => void;
  applySmartDefaultsUpdate: (defaults: SmartDefaultsDto) => void;
}

export type WeekStoreSet = StoreApi<WeekState>['setState'];
export type WeekStoreGet = StoreApi<WeekState>['getState'];
