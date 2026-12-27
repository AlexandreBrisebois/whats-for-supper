import { normalizeGroceryQuantity } from '../grocery-quantities';
import type {
  RecipeDto,
  RecipeImportIssueDto,
  RecipeImportIssueStatus,
  RecipeSearchResultDto,
} from '../generated/models/index';
import type { Recipe, RecipeImportIssue, RecipeSearchResult } from './types';

type KiotaAdditionalData = {
  additionalData?: Record<string, unknown>;
};

export function mapImportIssue(
  issue: RecipeImportIssueDto | null | undefined
): RecipeImportIssue | null {
  if (!issue?.status) return null;
  return {
    reasons: issue.reasons ?? [],
    note: issue.note ?? null,
    status: issue.status,
    isReimporting: issue.isReimporting ?? false,
    reimportFailureMessage: issue.reimportFailureMessage ?? null,
    reimportFailureImportId: issue.reimportFailureImportId
      ? String(issue.reimportFailureImportId)
      : null,
    suspectedDuplicateRecipeId: issue.suspectedDuplicateRecipeId
      ? String(issue.suspectedDuplicateRecipeId)
      : null,
  };
}

export function readField<T>(source: unknown, key: string): T | undefined {
  if (!source || typeof source !== 'object') return undefined;

  const direct = (source as Record<string, unknown>)[key];
  if (direct !== undefined) return direct as T;

  const additional = (source as KiotaAdditionalData).additionalData;
  if (additional && key in additional) return additional[key] as T;

  return undefined;
}

export function unwrapUntypedNode(node: any): any {
  if (node && typeof node.getValue === 'function') {
    const value = node.getValue();
    if (Array.isArray(value)) {
      return value.map(unwrapUntypedNode);
    }
    if (typeof value === 'object' && value !== null) {
      const result: any = {};
      for (const [key, val] of Object.entries(value)) {
        result[key] = unwrapUntypedNode(val);
      }
      return result;
    }
    return value;
  }
  return node;
}

function nullableFact<T extends object>(value: T | null | undefined): T | null {
  return value && Object.keys(value).length > 0 ? value : null;
}

export function mapToRecipe(dto: RecipeDto): Recipe {
  const recipeInstructions = unwrapUntypedNode(dto.recipeInstructions);

  return {
    id: dto.id || '',
    name: dto.name || '',
    description: dto.description || '',
    imageUrl: dto.imageUrl || '',
    totalTime: dto.totalTime || '',
    rating: dto.rating || 0,
    notes: dto.notes ?? null,
    isDiscoverable: dto.isDiscoverable ?? false,
    inCooldown: dto.inCooldown ?? false,
    lastCookedDate:
      dto.lastCookedDate instanceof Date
        ? dto.lastCookedDate.toISOString()
        : (dto.lastCookedDate ?? null),
    contentSchemaVersion: dto.contentSchemaVersion,
    contentRevision: dto.contentRevision,
    ingredientLines: dto.ingredientLines?.map((row) => {
      const pack = nullableFact(row.packageEscaped);
      return {
        ...row,
        amount: normalizeGroceryQuantity(row.amount),
        unit: nullableFact(row.unit),
        packageEscaped: pack?.capacity
          ? {
              ...pack,
              capacity: {
                ...pack.capacity,
                amount: normalizeGroceryQuantity(pack.capacity.amount),
              },
            }
          : pack,
      };
    }),
    instructionSections: dto.instructionSections,
    ingredients: dto.ingredients ?? [],
    servings: dto.servings ?? null,
    isVegetarian: dto.isVegetarian ?? false,
    recipeInstructions,
    sourceType: (dto.sourceType as any) || 'synthesized',
    canReimport: dto.canReimport ?? false,
    imageCount: dto.imageCount || 0,
    finishedDishIndex: dto.finishedDishIndex ?? -1,
    heroSource:
      dto.heroSource === 'user' || dto.heroSource === 'ai' || dto.heroSource === 'none'
        ? dto.heroSource
        : dto.imageUrl
          ? 'ai'
          : 'none',
    sourceUrl: dto.sourceUrl ?? null,
    isReady: dto.isReady ?? false,
    indexStatus: dto.indexStatus ?? null,
    embeddingStatus: dto.embeddingStatus ?? null,
    cuisineType: dto.cuisineType ?? null,
    mealTypes: dto.mealTypes ?? null,
    focuses: dto.focuses ?? null,
    importIssue: mapImportIssue(dto.importIssue),
  };
}

export function mapSearchResult(
  dto: RecipeSearchResultDto | null | undefined
): RecipeSearchResult | null {
  if (!dto) return null;

  const id = readField<string>(dto, 'id') || '';
  const name = readField<string>(dto, 'name') || '';
  const description = readField<string>(dto, 'description') || '';
  const imageUrl = readField<string>(dto, 'imageUrl') || '';
  const totalTime = readField<string>(dto, 'totalTime') || '';
  const rating = readField<number>(dto, 'rating') || 0;
  const isDiscoverable = readField<boolean>(dto, 'isDiscoverable') ?? false;
  const notes = (readField<string | null>(dto, 'notes') ?? null) as string | null;
  const reasonsValue = readField<Array<{ source?: string | null; label?: string | null }>>(
    dto,
    'reasons'
  );
  const importIssueStatus = (readField<RecipeImportIssueStatus | null>(dto, 'importIssueStatus') ??
    null) as RecipeImportIssueStatus | null;
  const isPromotionEligible = readField<boolean>(dto, 'isPromotionEligible') ?? false;

  if (!id && !name && !imageUrl && !totalTime && !notes) {
    return null;
  }

  return {
    id,
    name,
    description,
    imageUrl,
    totalTime,
    rating,
    isDiscoverable,
    notes,
    reasons: (reasonsValue || []).map((reason) => ({
      source: reason?.source || '',
      label: reason?.label || '',
    })),
    importIssueStatus,
    isPromotionEligible,
  };
}
