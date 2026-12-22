import { apiClient } from './api-client';
import type {
  ManagementDiscoveryStatusResponse,
  ManagementSearchStatusResponse,
} from './generated/models';

export interface SearchIndexStatus {
  totalReadyRecipes: number;
  searchableRecipes: number;
  enrichedRecipes: number;
  activeIndexingJobs: number;
  demoMode: boolean;
}

export interface DiscoveryStatus {
  inDiscoveryCount: number;
  inCooldownCount: number;
}

function mapSearchStatus(dto: ManagementSearchStatusResponse | undefined): SearchIndexStatus {
  if (
    dto?.totalReadyRecipes == null ||
    dto.searchableRecipes == null ||
    dto.enrichedRecipes == null ||
    dto.activeIndexingJobs == null
  ) {
    throw new Error('Search status unavailable');
  }
  return {
    totalReadyRecipes: dto.totalReadyRecipes,
    searchableRecipes: dto.searchableRecipes,
    enrichedRecipes: dto.enrichedRecipes,
    activeIndexingJobs: dto.activeIndexingJobs,
    demoMode: Boolean(dto.demoMode),
  };
}

export async function getSearchIndexStatus(): Promise<SearchIndexStatus> {
  const response = await apiClient.api.management.searchStatus.get();
  return mapSearchStatus(response);
}

function mapDiscoveryStatus(dto: ManagementDiscoveryStatusResponse | undefined): DiscoveryStatus {
  if (dto?.inDiscoveryCount == null || dto.inCooldownCount == null) {
    throw new Error('Discovery status unavailable');
  }
  return {
    inDiscoveryCount: dto.inDiscoveryCount,
    inCooldownCount: dto.inCooldownCount,
  };
}

export async function getDiscoveryStatus(): Promise<DiscoveryStatus> {
  const response = await apiClient.api.management.discoveryStatus.get();
  return mapDiscoveryStatus(response);
}

export async function triggerSearchBackfill(
  force = false
): Promise<{ message: string; queued: boolean }> {
  const response = await apiClient.api.management.backfillSearch.post({ force });
  return {
    message: response?.message ?? 'Search index backfill triggered in the background.',
    queued: response?.queued ?? true,
  };
}
