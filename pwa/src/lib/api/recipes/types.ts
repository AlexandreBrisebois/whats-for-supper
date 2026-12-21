import type {
  RecipeIngredientLine,
  RecipeInstructionSection,
  RecipeImportIssueReason,
  RecipeImportIssueStatus,
  UpdateRecipeDto_mealTypes,
} from '../generated/models/index';

export type { RecipeImportIssueReason, RecipeImportIssueStatus };

export interface Recipe {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  totalTime: string;
  rating: number;
  notes?: string | null;
  isDiscoverable?: boolean;
  inCooldown?: boolean;
  lastCookedDate?: string | null;
  contentSchemaVersion?: number | null;
  contentRevision?: string | null;
  ingredientLines?: RecipeIngredientLine[] | null;
  instructionSections?: RecipeInstructionSection[] | null;
  ingredients?: string[];
  servings?: number | null;
  isVegetarian?: boolean;
  recipeInstructions?: unknown[];
  sourceType: 'url' | 'photos' | 'synthesized';
  canReimport: boolean;
  imageCount: number;
  finishedDishIndex: number;
  heroSource?: 'none' | 'user' | 'ai';
  sourceUrl?: string | null;
  isReady: boolean;
  indexStatus?: 'pending' | 'indexing' | 'ready' | 'failed' | null;
  embeddingStatus?: 'pending' | 'indexing' | 'ready' | 'failed' | null;
  cuisineType?: string | null;
  mealTypes?: UpdateRecipeDto_mealTypes[] | null;
  importIssue?: RecipeImportIssue | null;
}

export interface RecipeImportIssue {
  reasons: RecipeImportIssueReason[];
  note: string | null;
  status: RecipeImportIssueStatus;
  isReimporting?: boolean;
  reimportFailureMessage?: string | null;
  reimportFailureImportId?: string | null;
  suspectedDuplicateRecipeId?: string | null;
}

export interface RecipeImportIssueDraft {
  reasons: RecipeImportIssueReason[];
  note: string | null;
}

export type RecipeSearchResult = {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  totalTime: string;
  rating: number;
  isDiscoverable: boolean;
  notes: string | null;
  reasons: Array<{ source: string; label: string }>;
  importIssueStatus: RecipeImportIssueStatus | null;
  isPromotionEligible: boolean;
};

export type RecipeSearchResponse = {
  results: RecipeSearchResult[];
  appliedFilters: Record<string, boolean | null>;
  searchMode: string | null;
  resultPath: string | null;
  nextCursor: string | null;
};

export type IngredientContext = { supperDate: string } & (
  { context: 'proposed' } | { context: 'assigned'; occurrenceId: string }
);

export type PreviewPortions = 2 | 4 | 6;

export type IssueResultReason =
  'saved_manual' | 'processing_acknowledged' | 'saved_launch_failed' | 'unconfirmed';

export interface RecipeImportReportSubmission {
  recipe: Recipe;
  reimportStarted: boolean;
  importId: string | null;
  reimportLaunchFailed: boolean;
  issueResult: IssueResultReason;
}

export interface RecipeImportStatus {
  status: string;
  errorMessage: string | null;
}

export class RecipeSearchRequestError extends Error {
  constructor(readonly status: number) {
    super(`Recipe search failed with status ${status}`);
    this.name = 'RecipeSearchRequestError';
  }
}

export type TrashItem = {
  id: string;
  name: string | null;
  imageUrl: string | null;
  deletedAt: string;
  deletedBy: string | null;
};
