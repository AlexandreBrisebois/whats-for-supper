import { beforeEach, describe, expect, it, vi } from 'vitest';

const discoveryMocks = vi.hoisted(() => ({
  get: vi.fn(),
}));

vi.mock('./api-client', () => ({
  apiClient: {
    api: {
      discovery: {
        get: discoveryMocks.get,
      },
    },
  },
}));

import { getDiscoveryStack } from './discovery';

describe('getDiscoveryStack', () => {
  beforeEach(() => {
    discoveryMocks.get.mockReset();
  });

  it('requests GET /api/discovery with mealType query parameter and maps recipes without category', async () => {
    discoveryMocks.get.mockResolvedValueOnce({
      data: [
        {
          id: 'recipe-1',
          name: 'Supper Pasta',
          description: 'Quick pasta',
          imageUrl: '/api/recipes/recipe-1/hero',
          totalTime: 'PT25M',
          voteCount: 2,
          cuisineType: 'Italian',
          mealTypes: ['Supper'],
        },
      ],
    });

    const stack = await getDiscoveryStack('Supper');

    expect(discoveryMocks.get).toHaveBeenCalledWith({
      queryParameters: { mealType: 'Supper' },
    });
    expect(stack).toEqual([
      {
        id: 'recipe-1',
        name: 'Supper Pasta',
        description: 'Quick pasta',
        imageUrl: '/api/recipes/recipe-1/hero',
        totalTime: 'PT25M',
        voteCount: 2,
        cuisineType: 'Italian',
        mealTypes: ['Supper'],
        hasFamilyInterest: true,
      },
    ]);
    expect('category' in stack[0]!).toBe(false);
  });

  it('forwards non-Supper mealType filter values without category', async () => {
    discoveryMocks.get.mockResolvedValueOnce({ data: [] });

    await getDiscoveryStack('Lunch');

    expect(discoveryMocks.get).toHaveBeenCalledWith({
      queryParameters: { mealType: 'Lunch' },
    });
  });
});
