import type { MockCommonContext } from '../context';

export interface MockManagementState {
  searchStatusState: {
    totalReadyRecipes: number;
    searchableRecipes: number;
    enrichedRecipes: number;
    activeIndexingJobs: number;
    recipesMissingFocuses: number;
    openBatchJobs: {
      embeddings: number;
      focusClassification: number;
      heroImage: number;
    };
    demoMode: boolean;
  };
  discoveryStatusState: {
    inDiscoveryCount: number;
    inCooldownCount: number;
  };
}

export function createManagementState(ctx: MockCommonContext): MockManagementState {
  return {
    searchStatusState: {
      totalReadyRecipes: ctx.recoveryOptions.searchStatus?.totalReadyRecipes ?? 145,
      searchableRecipes: ctx.recoveryOptions.searchStatus?.searchableRecipes ?? 142,
      enrichedRecipes: ctx.recoveryOptions.searchStatus?.enrichedRecipes ?? 139,
      activeIndexingJobs: ctx.recoveryOptions.searchStatus?.activeIndexingJobs ?? 0,
      recipesMissingFocuses: ctx.recoveryOptions.searchStatus?.recipesMissingFocuses ?? 0,
      openBatchJobs: {
        embeddings: ctx.recoveryOptions.searchStatus?.openBatchJobs?.embeddings ?? 0,
        focusClassification:
          ctx.recoveryOptions.searchStatus?.openBatchJobs?.focusClassification ?? 0,
        heroImage: ctx.recoveryOptions.searchStatus?.openBatchJobs?.heroImage ?? 0,
      },
      demoMode: ctx.recoveryOptions.searchStatus?.demoMode ?? Boolean(ctx.recoveryOptions.demoMode),
    },

    discoveryStatusState: {
      inDiscoveryCount: ctx.recoveryOptions.discoveryStatus?.inDiscoveryCount ?? 98,
      inCooldownCount: ctx.recoveryOptions.discoveryStatus?.inCooldownCount ?? 14,
    },
  };
}
