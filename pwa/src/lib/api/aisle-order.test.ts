import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AISLE_ORDER } from '@/lib/grocery/aisleOrder';

const mocks = vi.hoisted(() => ({
  getSetting: vi.fn(),
  postSetting: vi.fn(),
  byKey: vi.fn(),
}));

vi.mock('./api-client', () => ({
  apiClient: {
    api: {
      settings: {
        byKey: (...args: unknown[]) => mocks.byKey(...args),
      },
    },
  },
}));

import {
  AISLE_ORDER_SETTING_KEY,
  getAisleOrderSetting,
  saveAisleOrderSetting,
} from './aisle-order';

describe('aisle-order settings API wrapper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.byKey.mockReturnValue({
      get: mocks.getSetting,
      post: mocks.postSetting,
    });
  });

  it('returns DEFAULT_AISLE_ORDER on 404 responses', async () => {
    mocks.getSetting.mockRejectedValueOnce({ responseStatusCode: 404 });

    await expect(getAisleOrderSetting()).resolves.toEqual(DEFAULT_AISLE_ORDER);
    expect(mocks.byKey).toHaveBeenCalledWith(AISLE_ORDER_SETTING_KEY);
  });

  it('returns DEFAULT_AISLE_ORDER when value is null or malformed', async () => {
    mocks.getSetting.mockResolvedValueOnce({ data: { key: 'aisle_order', value: null } });
    await expect(getAisleOrderSetting()).resolves.toEqual(DEFAULT_AISLE_ORDER);

    mocks.getSetting.mockResolvedValueOnce({
      data: {
        key: 'aisle_order',
        value: { additionalData: { sections: ['UnknownAisle'] } },
      },
    });
    await expect(getAisleOrderSetting()).resolves.toEqual(DEFAULT_AISLE_ORDER);
  });

  it('extracts sections from Kiota additionalData or plain value and normalizes omitted sections', async () => {
    mocks.getSetting.mockResolvedValueOnce({
      data: {
        key: 'aisle_order',
        value: { additionalData: { sections: ['Pantry', 'Produce', 'Pantry'] } },
      },
    });
    await expect(getAisleOrderSetting()).resolves.toEqual([
      'Pantry',
      'Produce',
      'Deli',
      'Bakery',
      'Meat',
      'Seafood',
      'Dairy & Eggs',
      'Frozen',
      'Beverages',
      'Grocery',
    ]);

    const reversed = [...DEFAULT_AISLE_ORDER].reverse();
    mocks.getSetting.mockResolvedValueOnce({
      data: {
        key: 'aisle_order',
        value: { sections: reversed },
      },
    });
    await expect(getAisleOrderSetting()).resolves.toEqual(reversed);
  });

  it('rethrows non-404 errors on getAisleOrderSetting', async () => {
    mocks.getSetting.mockRejectedValueOnce({ responseStatusCode: 500, message: 'Server error' });
    await expect(getAisleOrderSetting()).rejects.toMatchObject({ responseStatusCode: 500 });

    mocks.getSetting.mockRejectedValueOnce(new Error('Network down'));
    await expect(getAisleOrderSetting()).rejects.toThrow('Network down');
  });

  it('normalizes sections, posts Kiota SettingsDto_value payload, and returns normalized array', async () => {
    const partial = ['Frozen', 'Produce', 'Frozen'] as any;
    const expectedNormalized = [
      'Frozen',
      'Produce',
      'Deli',
      'Bakery',
      'Meat',
      'Seafood',
      'Dairy & Eggs',
      'Pantry',
      'Beverages',
      'Grocery',
    ];

    mocks.postSetting.mockResolvedValueOnce({
      data: {
        key: 'aisle_order',
        value: { additionalData: { sections: expectedNormalized } },
      },
    });

    await expect(saveAisleOrderSetting(partial)).resolves.toEqual(expectedNormalized);

    expect(mocks.byKey).toHaveBeenCalledWith('aisle_order');
    expect(mocks.postSetting).toHaveBeenCalledWith(
      {
        key: 'aisle_order',
        value: {
          additionalData: {
            sections: expectedNormalized,
          },
        },
      },
      expect.objectContaining({ options: expect.any(Array) })
    );
  });

  it('falls back to returning normalized input when POST response echoes no value', async () => {
    const custom = [...DEFAULT_AISLE_ORDER].reverse();
    mocks.postSetting.mockResolvedValueOnce({ data: { key: 'aisle_order', value: null } });

    await expect(saveAisleOrderSetting(custom)).resolves.toEqual(custom);
  });
});
