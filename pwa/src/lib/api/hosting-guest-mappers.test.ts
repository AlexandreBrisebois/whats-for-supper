import { describe, expect, it } from 'vitest';
import type { HostingGuestViewDto, HostingGuestVoteResultDto } from './generated/models/index';
import { mapGuestView, mapVoteResult } from './hosting-guest-mappers';

function baseGuestViewDto(overrides: Record<string, unknown> = {}): HostingGuestViewDto {
  return {
    state: 'voting',
    expiredReason: null,
    occasion: {
      title: 'Supper',
      supperDate: '2026-12-19' as unknown as HostingGuestViewDto['occasion'] extends infer O
        ? O extends { supperDate?: infer D }
          ? D
          : never
        : never,
      dateChanged: false,
    },
    me: {
      name: 'Grandma',
      dietaryRestrictions: null,
      hasVoted: false,
      hasCompletedOnce: false,
    },
    dishes: [],
    newDishIds: [],
    otherGuests: [],
    menu: null,
    ...overrides,
  } as HostingGuestViewDto;
}

describe('hosting-guest-mappers', () => {
  it('throws on unknown or missing guest view state', () => {
    expect(() => mapGuestView(baseGuestViewDto({ state: 'archived' }))).toThrow(
      /Unknown guest state/
    );
    expect(() => mapGuestView(baseGuestViewDto({ state: undefined }))).toThrow(
      /Unknown guest state/
    );
    expect(() => mapGuestView(baseGuestViewDto({ state: null }))).toThrow(/Unknown guest state/);
  });

  it('throws on unknown non-null expiredReason while allowing null/undefined', () => {
    expect(mapGuestView(baseGuestViewDto({ expiredReason: null })).expiredReason).toBeNull();
    expect(mapGuestView(baseGuestViewDto({ expiredReason: undefined })).expiredReason).toBeNull();
    expect(
      mapGuestView(baseGuestViewDto({ state: 'expired', expiredReason: 'cancelled' })).expiredReason
    ).toBe('cancelled');

    expect(() =>
      mapGuestView(baseGuestViewDto({ state: 'expired', expiredReason: 'deleted' }))
    ).toThrow(/Unknown expiredReason/);
  });

  it('throws on unknown non-null dish myVote while allowing null/undefined, like, and pass', () => {
    const valid = mapGuestView(
      baseGuestViewDto({
        dishes: [
          { recipeId: 'r1', title: 'A', myVote: null },
          { recipeId: 'r2', title: 'B', myVote: 'like' },
          { recipeId: 'r3', title: 'C', myVote: 'pass' },
        ],
      })
    );
    expect(valid.dishes.map((d) => d.myVote)).toEqual([null, 'like', 'pass']);

    expect(() =>
      mapGuestView(
        baseGuestViewDto({
          dishes: [{ recipeId: 'r1', title: 'A', myVote: 'superlike' }],
        })
      )
    ).toThrow(/Unknown guest vote/);
  });

  it('throws on unknown or missing vote result vote', () => {
    expect(
      mapVoteResult({
        recipeId: 'r1',
        vote: 'like',
        hasCompletedOnce: true,
      } as HostingGuestVoteResultDto)
    ).toEqual({
      recipeId: 'r1',
      vote: 'like',
      hasCompletedOnce: true,
    });

    expect(() =>
      mapVoteResult({
        recipeId: 'r1',
        vote: 'abstain',
        hasCompletedOnce: false,
      } as unknown as HostingGuestVoteResultDto)
    ).toThrow(/Unknown guest vote/);

    expect(() =>
      mapVoteResult({
        recipeId: 'r1',
        vote: undefined,
        hasCompletedOnce: false,
      } as unknown as HostingGuestVoteResultDto)
    ).toThrow(/Unknown guest vote/);
  });
});
