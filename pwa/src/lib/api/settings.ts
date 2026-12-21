import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import { apiClient } from './api-client';
import {
  normalizeAiPausedReason,
  normalizeAiStatus,
  useAiCapabilityStore,
  type AiPausedReason,
  type AiStatus,
} from '@/components/ai/AiCapabilityProvider';

export type CapturePace = 'fast' | 'economy';

export interface AiCapabilityStatusResult {
  aiStatus: AiStatus;
  aiPausedReason: AiPausedReason;
  checkedAt: string | null;
}

const noReplay = { options: [new RetryHandlerOptions({ maxRetries: 0 })] };

function normalizeCapturePace(pace: string | null | undefined): CapturePace {
  return pace === 'fast' ? 'fast' : 'economy';
}

export async function readCapturePace(): Promise<CapturePace> {
  const response = await apiClient.api.settings.capturePace.get(noReplay);
  return normalizeCapturePace(response?.data?.pace);
}

export async function saveCapturePace(pace: CapturePace): Promise<CapturePace> {
  const response = await apiClient.api.settings.capturePace.put({ pace }, noReplay);
  return response?.data?.pace ? normalizeCapturePace(response.data.pace) : pace;
}

export async function checkAiCapabilityStatus(): Promise<AiCapabilityStatusResult> {
  const response = await apiClient.api.settings.aiStatus.check.post(noReplay);
  const aiStatus = normalizeAiStatus(response?.data?.aiStatus);
  const aiPausedReason = normalizeAiPausedReason(response?.data?.aiPausedReason);
  const checkedAt =
    response?.data?.checkedAt instanceof Date
      ? response.data.checkedAt.toISOString()
      : ((response?.data?.checkedAt as string | null | undefined) ?? null);
  useAiCapabilityStore.getState().setAiCapability(aiStatus, aiPausedReason);
  return { aiStatus, aiPausedReason, checkedAt };
}

export async function fillUnfinishedRecipes(): Promise<number> {
  const response = await apiClient.api.settings.aiStatus.fillUnfinished.post(noReplay);
  return response?.data?.queuedCount ?? 0;
}
