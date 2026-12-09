import type {
  HostingGuestDietaryResultDto,
  HostingGuestDishDto,
  HostingGuestMenuDishDto,
  HostingGuestMenuDto,
  HostingGuestViewDto,
  HostingGuestVoteResultDto,
  HostingHandoffGrantDto,
} from './generated/models/index';
import type {
  HostingGuestDietaryResult,
  HostingGuestDish,
  HostingGuestExpiredReason,
  HostingGuestMenu,
  HostingGuestMenuDish,
  HostingGuestState,
  HostingGuestView,
  HostingGuestVoteChoice,
  HostingGuestVoteResult,
  HostingHandoffGrant,
} from './hosting-guest';

class GuestPayloadParseError extends Error {
  readonly code = 'INVALID_GUEST_PAYLOAD';

  constructor(message: string) {
    super(message);
    this.name = 'GuestPayloadParseError';
  }
}

function parseGuestState(value: unknown): HostingGuestState {
  if (value === 'voting' || value === 'menuReveal' || value === 'expired') {
    return value;
  }
  throw new GuestPayloadParseError(`Unknown guest state: ${String(value)}`);
}

function parseExpiredReason(value: unknown): HostingGuestExpiredReason | null {
  if (value == null) return null;
  if (value === 'supperPassed' || value === 'cancelled' || value === 'notActive') {
    return value;
  }
  throw new GuestPayloadParseError(`Unknown expiredReason: ${String(value)}`);
}

function parseOptionalVote(value: unknown): HostingGuestVoteChoice | null {
  if (value == null) return null;
  if (value === 'like' || value === 'pass') {
    return value;
  }
  throw new GuestPayloadParseError(`Unknown guest vote: ${String(value)}`);
}

function parseRequiredVote(value: unknown): HostingGuestVoteChoice {
  if (value === 'like' || value === 'pass') {
    return value;
  }
  throw new GuestPayloadParseError(`Unknown guest vote: ${String(value)}`);
}

function mapDish(dto: HostingGuestDishDto): HostingGuestDish {
  return {
    recipeId: dto.recipeId ? String(dto.recipeId) : '',
    title: dto.title ?? '',
    description: dto.description ?? null,
    heroUrl: dto.heroUrl ?? '',
    ingredientLines: dto.ingredientLines ?? [],
    myVote: parseOptionalVote(dto.myVote),
  };
}

function mapMenuDish(dto: HostingGuestMenuDishDto): HostingGuestMenuDish {
  return {
    recipeId: dto.recipeId ? String(dto.recipeId) : '',
    role: dto.role ? String(dto.role) : 'main',
    title: dto.title ?? '',
    description: dto.description ?? null,
    heroUrl: dto.heroUrl ?? '',
    ingredientLines: dto.ingredientLines ?? [],
  };
}

function mapMenu(dto: HostingGuestMenuDto): HostingGuestMenu {
  const recipeId = dto.recipeId ? String(dto.recipeId) : '';
  const title = dto.title ?? '';
  const description = dto.description ?? null;
  const heroUrl = dto.heroUrl ?? '';
  const ingredientLines = dto.ingredientLines ?? [];
  const mappedDishes = (dto.dishes ?? []).map(mapMenuDish);
  const dishes =
    mappedDishes.length > 0
      ? mappedDishes
      : recipeId
        ? [{ recipeId, role: 'main', title, description, heroUrl, ingredientLines }]
        : [];
  return {
    recipeId,
    title,
    description,
    heroUrl,
    ingredientLines,
    dishes,
  };
}

export function mapGuestView(dto: HostingGuestViewDto): HostingGuestView {
  const state = parseGuestState(dto.state);
  const expiredReason = parseExpiredReason(dto.expiredReason);

  return {
    state,
    expiredReason,
    occasion: {
      title: dto.occasion?.title ?? '',
      supperDate: dto.occasion?.supperDate ? String(dto.occasion.supperDate) : '',
      dateChanged: Boolean(dto.occasion?.dateChanged),
    },
    me: {
      name: dto.me?.name ?? '',
      dietaryRestrictions: dto.me?.dietaryRestrictions ?? null,
      hasVoted: Boolean(dto.me?.hasVoted),
      hasCompletedOnce: Boolean(dto.me?.hasCompletedOnce),
    },
    dishes: (dto.dishes ?? []).map(mapDish),
    newDishIds: (dto.newDishIds ?? []).map((id) => String(id)),
    otherGuests: (dto.otherGuests ?? []).map((g) => ({
      participantId: g.participantId ? String(g.participantId) : '',
      name: g.name ?? '',
      voted: Boolean(g.voted),
    })),
    menu: dto.menu ? mapMenu(dto.menu) : null,
  };
}

export function mapVoteResult(dto: HostingGuestVoteResultDto): HostingGuestVoteResult {
  return {
    recipeId: dto.recipeId ? String(dto.recipeId) : '',
    vote: parseRequiredVote(dto.vote),
    hasCompletedOnce: Boolean(dto.hasCompletedOnce),
  };
}

export function mapDietaryResult(dto: HostingGuestDietaryResultDto): HostingGuestDietaryResult {
  return {
    dietaryRestrictions: dto.dietaryRestrictions ?? null,
  };
}

export function mapHandoffGrant(dto: HostingHandoffGrantDto): HostingHandoffGrant {
  return {
    grant: dto.grant ?? '',
    expiresAtUtc: dto.expiresAtUtc
      ? dto.expiresAtUtc instanceof Date
        ? dto.expiresAtUtc.toISOString()
        : String(dto.expiresAtUtc)
      : '',
    targetParticipantId: dto.targetParticipantId ? String(dto.targetParticipantId) : '',
    targetName: dto.targetName ?? '',
    hasDietaryRestrictions: Boolean(dto.hasDietaryRestrictions),
    unvotedRecipeIds: (dto.unvotedRecipeIds ?? []).map((id) => String(id)),
  };
}
