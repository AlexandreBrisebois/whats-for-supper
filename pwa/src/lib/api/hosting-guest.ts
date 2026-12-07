import {
  AnonymousAuthenticationProvider,
  type ApiError,
  type Guid,
  type Parsable,
} from '@microsoft/kiota-abstractions';
import {
  FetchRequestAdapter,
  HttpClient,
  MiddlewareFactory,
  RetryHandler,
} from '@microsoft/kiota-http-fetchlibrary';
import { createApiClient, type ApiClient } from './generated/apiClient';
import {
  HostingGuestVoteDto_voteObject,
  type HostingErrorDto,
  type HostingGuestDietaryResultDto,
  type HostingGuestDishDto,
  type HostingGuestMenuDishDto,
  type HostingGuestMenuDto,
  type HostingGuestViewDto,
  type HostingGuestVoteResultDto,
  type HostingHandoffGrantDto,
} from './generated/models/index';

const GENERATION_HEADER = 'X-Demo-Generation';
const GRANT_HEADER = 'X-Hosting-Grant';

export function resolveGuestHeroUrl(path: string | null | undefined): string {
  if (!path) return '';
  if (path.startsWith('http')) return path;
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (baseUrl && path.startsWith('/api')) {
    const cleanBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
    return `${cleanBase}${path}`;
  }
  return path;
}

export type HostingGuestState = 'voting' | 'menuReveal' | 'expired';
export type HostingGuestExpiredReason = 'supperPassed' | 'cancelled' | 'notActive';
export type HostingGuestVoteChoice = 'like' | 'pass';

export interface HostingGuestDish {
  recipeId: string;
  title: string;
  description: string | null;
  heroUrl: string;
  ingredientLines: string[];
  myVote: HostingGuestVoteChoice | null;
}

export interface HostingGuestMenuDish {
  recipeId: string;
  role: string;
  title: string;
  description: string | null;
  heroUrl: string;
  ingredientLines: string[];
}

export interface HostingGuestMenu {
  recipeId: string;
  title: string;
  description: string | null;
  heroUrl: string;
  ingredientLines: string[];
  dishes?: HostingGuestMenuDish[];
}

export interface HostingGuestOtherGuest {
  participantId: string;
  name: string;
  voted: boolean;
}

export interface HostingGuestView {
  state: HostingGuestState;
  expiredReason: HostingGuestExpiredReason | null;
  occasion: {
    title: string;
    supperDate: string;
    dateChanged: boolean;
  };
  me: {
    name: string;
    dietaryRestrictions: string | null;
    hasVoted: boolean;
    hasCompletedOnce: boolean;
  };
  dishes: HostingGuestDish[];
  newDishIds: string[];
  otherGuests: HostingGuestOtherGuest[];
  menu: HostingGuestMenu | null;
}

export interface HostingGuestVoteResult {
  recipeId: string;
  vote: HostingGuestVoteChoice;
  hasCompletedOnce: boolean;
}

export interface HostingGuestDietaryResult {
  dietaryRestrictions: string | null;
}

export interface HostingHandoffGrant {
  grant: string;
  expiresAtUtc: string;
  targetParticipantId: string;
  targetName: string;
  hasDietaryRestrictions: boolean;
  unvotedRecipeIds: string[];
}

export class HostingGuestApiError extends Error {
  public readonly status: number | null;
  public readonly code: string | null;

  constructor(message: string, status: number | null, code: string | null = null) {
    super(message);
    this.name = 'HostingGuestApiError';
    this.status = status;
    this.code = code;
  }
}

export class GuestDemoResetError extends HostingGuestApiError {
  constructor() {
    super('The demo has reset. Reloading invitation.', 412, 'DEMO_RESET_REQUIRED');
    this.name = 'GuestDemoResetError';
  }
}

export class GuestPlusOneThrottledError extends HostingGuestApiError {
  public readonly retryAfterSeconds: number | null;

  constructor(
    message = 'Slow down — try again in a moment',
    code: string | null = 'PLUS_ONE_THROTTLED',
    retryAfterSeconds: number | null = null
  ) {
    super(message, 429, code);
    this.name = 'GuestPlusOneThrottledError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface HostingGuestClientOptions {
  fetchFn?: typeof fetch;
  baseUrl?: string;
  onDemoReset?: () => void;
}

export interface HostingGuestClient {
  getInvitation: (token: string) => Promise<HostingGuestView>;
  castVote: (
    token: string,
    recipeId: string,
    vote: HostingGuestVoteChoice,
    mutationId: string,
    grant?: string
  ) => Promise<HostingGuestVoteResult>;
  saveGuestDietaryRestrictions: (
    token: string,
    body: { dietaryRestrictions: string | null; mutationId: string },
    grant?: string
  ) => Promise<HostingGuestDietaryResult>;
  startGuestHandoff: (
    token: string,
    body: { participantId: string; mutationId: string }
  ) => Promise<HostingHandoffGrant>;
  createGuestPlusOne: (
    token: string,
    body: { name: string; dietaryRestrictions?: string | null; mutationId: string }
  ) => Promise<HostingHandoffGrant>;
  getDemoGeneration: () => string | null;
}

function mapDish(dto: HostingGuestDishDto): HostingGuestDish {
  return {
    recipeId: dto.recipeId ? String(dto.recipeId) : '',
    title: dto.title ?? '',
    description: dto.description ?? null,
    heroUrl: dto.heroUrl ?? '',
    ingredientLines: dto.ingredientLines ?? [],
    myVote: dto.myVote === 'like' || dto.myVote === 'pass' ? dto.myVote : null,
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

function mapGuestView(dto: HostingGuestViewDto): HostingGuestView {
  const state: HostingGuestState =
    dto.state === 'menuReveal' || dto.state === 'expired' ? dto.state : 'voting';
  const expiredReason: HostingGuestExpiredReason | null =
    dto.expiredReason === 'supperPassed' ||
    dto.expiredReason === 'cancelled' ||
    dto.expiredReason === 'notActive'
      ? dto.expiredReason
      : null;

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

function mapVoteResult(dto: HostingGuestVoteResultDto): HostingGuestVoteResult {
  return {
    recipeId: dto.recipeId ? String(dto.recipeId) : '',
    vote: dto.vote === 'pass' ? 'pass' : 'like',
    hasCompletedOnce: Boolean(dto.hasCompletedOnce),
  };
}

function mapDietaryResult(dto: HostingGuestDietaryResultDto): HostingGuestDietaryResult {
  return {
    dietaryRestrictions: dto.dietaryRestrictions ?? null,
  };
}

function mapHandoffGrant(dto: HostingHandoffGrantDto): HostingHandoffGrant {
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

function parseRetryAfter(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const parsed = Number.parseInt(headerValue, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function toGuestApiError(err: unknown, lastRetryAfterSeconds: number | null): HostingGuestApiError {
  if (err instanceof HostingGuestApiError) {
    return err;
  }
  const apiErr = err as Partial<ApiError & HostingErrorDto> | undefined;
  const status = apiErr?.responseStatusCode ?? apiErr?.status ?? null;
  const code = apiErr?.code ?? null;
  const message =
    apiErr?.messageEscaped ?? (err instanceof Error ? err.message : 'Guest request failed.');
  if (status === 412) {
    return new GuestDemoResetError();
  }
  if (status === 429) {
    return new GuestPlusOneThrottledError(message, code, lastRetryAfterSeconds);
  }
  return new HostingGuestApiError(message, status, code);
}

export function createHostingGuestClient(
  options: HostingGuestClientOptions = {}
): HostingGuestClient {
  const send = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  let demoGeneration: string | null = null;
  let lastRetryAfterSeconds: number | null = null;

  const guestFetch = async (url: string, init: RequestInit): Promise<Response> => {
    lastRetryAfterSeconds = null;
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && demoGeneration) {
      headers.set(GENERATION_HEADER, demoGeneration);
    }

    const response = await send(url, {
      ...init,
      headers,
      credentials: 'omit',
    });

    if (response.status === 429) {
      lastRetryAfterSeconds = parseRetryAfter(response.headers?.get('Retry-After') ?? null);
    }

    const responseGeneration = response.headers?.get(GENERATION_HEADER) ?? null;

    if (response.status === 412) {
      demoGeneration = responseGeneration;
      options.onDemoReset?.();
      throw new GuestDemoResetError();
    }

    if (responseGeneration && (method === 'GET' || response.ok)) {
      demoGeneration = responseGeneration;
    }

    return response;
  };

  const middlewares = MiddlewareFactory.getDefaultMiddlewares(guestFetch).filter(
    (middleware) => !(middleware instanceof RetryHandler)
  );
  const requestAdapter = new FetchRequestAdapter(
    new AnonymousAuthenticationProvider(),
    undefined,
    undefined,
    new HttpClient(guestFetch, ...middlewares)
  );
  requestAdapter.baseUrl = options.baseUrl ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
  const client: ApiClient = createApiClient(requestAdapter);

  const grantConfig = (grant?: string) =>
    grant ? { headers: { [GRANT_HEADER]: grant } } : undefined;

  return {
    getDemoGeneration: () => demoGeneration,

    async getInvitation(token: string): Promise<HostingGuestView> {
      try {
        const response = await client.api.hosting.guest.byToken(token).get();
        if (!response?.data) {
          throw new HostingGuestApiError('Guest invitation was empty.', null);
        }
        return mapGuestView(response.data);
      } catch (err) {
        throw toGuestApiError(err, lastRetryAfterSeconds);
      }
    },

    async castVote(
      token: string,
      recipeId: string,
      vote: HostingGuestVoteChoice,
      mutationId: string,
      grant?: string
    ): Promise<HostingGuestVoteResult> {
      try {
        const response = await client.api.hosting.guest
          .byToken(token)
          .votes.byRecipeId(recipeId as unknown as Parsable & string)
          .put(
            {
              vote:
                vote === 'pass'
                  ? HostingGuestVoteDto_voteObject.Pass
                  : HostingGuestVoteDto_voteObject.Like,
              mutationId: mutationId as Guid,
            },
            grantConfig(grant)
          );
        if (!response?.data) {
          throw new HostingGuestApiError('Vote confirmation was empty.', null);
        }
        return mapVoteResult(response.data);
      } catch (err) {
        throw toGuestApiError(err, lastRetryAfterSeconds);
      }
    },

    async saveGuestDietaryRestrictions(
      token: string,
      body: { dietaryRestrictions: string | null; mutationId: string },
      grant?: string
    ): Promise<HostingGuestDietaryResult> {
      try {
        const response = await client.api.hosting.guest.byToken(token).dietaryRestrictions.put(
          {
            dietaryRestrictions: body.dietaryRestrictions,
            mutationId: body.mutationId as Guid,
          },
          grantConfig(grant)
        );
        if (!response?.data) {
          throw new HostingGuestApiError('Dietary restrictions response was empty.', null);
        }
        return mapDietaryResult(response.data);
      } catch (err) {
        throw toGuestApiError(err, lastRetryAfterSeconds);
      }
    },

    async startGuestHandoff(
      token: string,
      body: { participantId: string; mutationId: string }
    ): Promise<HostingHandoffGrant> {
      try {
        const response = await client.api.hosting.guest.byToken(token).handoff.post({
          participantId: body.participantId as Guid,
          mutationId: body.mutationId as Guid,
        });
        if (!response?.data) {
          throw new HostingGuestApiError('Handoff grant response was empty.', null);
        }
        return mapHandoffGrant(response.data);
      } catch (err) {
        throw toGuestApiError(err, lastRetryAfterSeconds);
      }
    },

    async createGuestPlusOne(
      token: string,
      body: { name: string; dietaryRestrictions?: string | null; mutationId: string }
    ): Promise<HostingHandoffGrant> {
      try {
        const response = await client.api.hosting.guest.byToken(token).plusOnes.post({
          name: body.name,
          dietaryRestrictions: body.dietaryRestrictions ?? null,
          mutationId: body.mutationId as Guid,
        });
        if (!response?.data) {
          throw new HostingGuestApiError('Plus-one handoff response was empty.', null);
        }
        return mapHandoffGrant(response.data);
      } catch (err) {
        throw toGuestApiError(err, lastRetryAfterSeconds);
      }
    },
  };
}
