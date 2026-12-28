import { mockSupperServings } from './supper-servings';
import type { CaptureActivityItem } from '../../src/lib/api/captures';
import type { RecipeDto } from '../../src/lib/api/generated/models/index';

export type SetupCommonRecoveryOptions = {
  structuredEditor?: RecipeDto;
  schedulePostCommitFailure?: (
    operation: 'assign' | 'defer' | 'move' | 'remove' | 'prepare'
  ) => boolean;
  scheduleRemovalReplyLost?: () => boolean;
  schedulePreparationReplyLost?: () => boolean;
  supperServings?: Omit<Parameters<typeof mockSupperServings>[2], 'readFamilyCount'>;
  demoMode?: boolean;
  demoGeneration?: () => string;
  sseMode?: 'connected-once';
  capturePace?: 'fast' | 'economy';
  capturePacePutFailure?: () => boolean;
  captureActivity?: CaptureActivityItem[];
  processNowStatus?: (id: string) => 403 | 409 | 503 | undefined;
  batchFlushStatus?: () => 403 | 503 | undefined;
  searchStatus?: {
    totalReadyRecipes: number;
    searchableRecipes: number;
    enrichedRecipes: number;
    activeIndexingJobs: number;
    recipesMissingFocuses?: number;
    openBatchJobs?: {
      embeddings?: number;
      focusClassification?: number;
      heroImage?: number;
    };
    demoMode?: boolean;
  };
  discoveryStatus?: {
    inDiscoveryCount?: number;
    inCooldownCount?: number;
  };
  hostingOccasions?: Array<{
    id?: string;
    supperDate: string;
    status?: 'open' | 'chosen' | 'cancelled';
    title?: string;
    shortlist?: string[];
    chosenRecipeId?: string | null;
    dishes?: string[];
    createdAt?: string;
    issueLinks?: boolean;
    participants?: Array<{
      id?: string;
      kind?: 'household' | 'guest';
      familyMemberId?: string | null;
      name: string;
      included?: boolean;
      addedBy?: string | null;
      active?: boolean;
      dietaryRestrictions?: string | null;
      votes?: Record<string, 'like' | 'pass'>;
      firstOpenedAt?: string | null;
      issuedForDate?: string | null;
      completedAt?: string | null;
    }>;
  }>;
};
