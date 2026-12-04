import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DishPreparationDto, ScheduleDayDto } from './generated/models';

const apiMocks = vi.hoisted(() => ({
  put: vi.fn(),
  del: vi.fn(),
  refreshSession: vi.fn(),
}));

vi.mock('./api-client', () => ({
  apiClient: {
    api: {
      schedule: {
        day: {
          byDate: () => ({
            dishes: {
              byRecipeId: () => ({
                put: apiMocks.put,
                delete: apiMocks.del,
              }),
            },
          }),
        },
      },
    },
  },
}));

vi.mock('@/store/discoveryStore', () => ({
  useDiscoveryStore: {
    getState: () => ({
      refreshSession: apiMocks.refreshSession,
    }),
  },
}));

import { normalizeDishPreparation, removeSupperDish, upsertSupperDish } from './planner';

const OCCURRENCE_ID = '990e8400-e29b-41d4-a716-446655440070';
const RECIPE_LASAGNA = '660e8400-e29b-41d4-a716-446655440010';
const RECIPE_SALAD = '660e8400-e29b-41d4-a716-446655440011';

describe('planner dish API helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('normalizes empty Kiota DishPreparationDto objects to null and retains valid preparations', () => {
    expect(normalizeDishPreparation(null)).toBeNull();
    expect(normalizeDishPreparation(undefined)).toBeNull();
    expect(normalizeDishPreparation({} as DishPreparationDto)).toBeNull();

    const valid = {
      preparedOn: '2026-05-08' as unknown as DishPreparationDto['preparedOn'],
      preparedAtUtc: new Date('2026-05-08T18:30:00Z'),
    } satisfies DishPreparationDto;
    expect(normalizeDishPreparation(valid)).toEqual(valid);
  });

  it('calls PUT /api/schedule/day/{date}/dishes/{recipeId} via Kiota and normalizes dish preparations', async () => {
    const rawDay: ScheduleDayDto = {
      day: 'Saturday',
      date: '2026-05-09',
      status: 0,
      occurrenceId: OCCURRENCE_ID,
      preparation: {} as any,
      plan: {
        kind: 'meal',
        dishes: [
          {
            role: 'main',
            preparation: {} as DishPreparationDto,
            recipe: { id: RECIPE_LASAGNA, name: 'Homemade Lasagna', image: '/lasagna.jpg' },
          },
          {
            role: 'side',
            preparation: {
              preparedOn: '2026-05-08' as any,
              preparedAtUtc: new Date('2026-05-08T19:00:00Z'),
            },
            recipe: { id: RECIPE_SALAD, name: 'Caesar Salad', image: '/salad.jpg' },
          },
        ],
      } as any,
    };
    apiMocks.put.mockResolvedValueOnce({ data: rawDay });

    const result = await upsertSupperDish('2026-05-09', RECIPE_SALAD, {
      occurrenceId: OCCURRENCE_ID,
      headline: true,
    });

    expect(apiMocks.put).toHaveBeenCalledWith({
      occurrenceId: OCCURRENCE_ID,
      headline: true,
    });
    expect(apiMocks.refreshSession).toHaveBeenCalledOnce();
    expect(result?.preparation).toBeNull();
    expect((result?.plan as any).dishes[0].preparation).toBeNull();
    expect((result?.plan as any).dishes[1].preparation).toEqual({
      preparedOn: '2026-05-08',
      preparedAtUtc: new Date('2026-05-08T19:00:00.000Z'),
    });
  });

  it('calls DELETE /api/schedule/day/{date}/dishes/{recipeId}?occurrenceId= via Kiota and normalizes response', async () => {
    const rawDay: ScheduleDayDto = {
      day: 'Saturday',
      date: '2026-05-09',
      status: 0,
      occurrenceId: OCCURRENCE_ID,
      preparation: {} as any,
      plan: {
        kind: 'meal',
        dishes: [
          {
            role: 'main',
            preparation: {} as DishPreparationDto,
            recipe: { id: RECIPE_LASAGNA, name: 'Homemade Lasagna', image: '/lasagna.jpg' },
          },
        ],
      } as any,
    };
    apiMocks.del.mockResolvedValueOnce({ data: rawDay });

    const result = await removeSupperDish('2026-05-09', RECIPE_SALAD, OCCURRENCE_ID);

    expect(apiMocks.del).toHaveBeenCalledWith({
      queryParameters: { occurrenceId: OCCURRENCE_ID },
    });
    expect(apiMocks.refreshSession).toHaveBeenCalledOnce();
    expect((result?.plan as any).dishes).toHaveLength(1);
    expect((result?.plan as any).dishes[0].preparation).toBeNull();
  });
});
