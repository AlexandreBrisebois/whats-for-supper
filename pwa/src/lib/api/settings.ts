import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import { apiClient } from './api-client';

export type CapturePace = 'fast' | 'economy';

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
