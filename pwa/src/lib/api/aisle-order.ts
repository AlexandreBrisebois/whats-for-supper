import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import { DEFAULT_AISLE_ORDER, normalizeAisleOrder } from '@/lib/grocery/aisleOrder';
import { apiClient } from './api-client';
import type { SettingsDto_value } from './generated/models';

export const AISLE_ORDER_SETTING_KEY = 'aisle_order';

const noReplay = { options: [new RetryHandlerOptions({ maxRetries: 0 })] };

function extractRawSettingValue(
  value: SettingsDto_value | Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  const candidate =
    'additionalData' in value && value.additionalData && typeof value.additionalData === 'object'
      ? (value.additionalData as Record<string, unknown>)
      : (value as Record<string, unknown>);
  return candidate;
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status =
    (error as { responseStatusCode?: number; status?: number }).responseStatusCode ??
    (error as { status?: number }).status;
  return status === 404;
}

export async function getAisleOrderSetting(): Promise<GrocerySection[]> {
  try {
    const response = await apiClient.api.settings.byKey(AISLE_ORDER_SETTING_KEY).get(noReplay);
    const raw = extractRawSettingValue(response?.data?.value);
    return normalizeAisleOrder(raw);
  } catch (error) {
    if (isNotFoundError(error)) {
      return [...DEFAULT_AISLE_ORDER];
    }
    throw error;
  }
}

export async function saveAisleOrderSetting(sections: GrocerySection[]): Promise<GrocerySection[]> {
  const normalized = normalizeAisleOrder(sections);

  const response = await apiClient.api.settings.byKey(AISLE_ORDER_SETTING_KEY).post(
    {
      key: AISLE_ORDER_SETTING_KEY,
      value: {
        additionalData: {
          sections: normalized,
        },
      },
    },
    noReplay
  );

  const raw = extractRawSettingValue(response?.data?.value);
  if (!raw) {
    return normalized;
  }
  return normalizeAisleOrder(raw);
}
