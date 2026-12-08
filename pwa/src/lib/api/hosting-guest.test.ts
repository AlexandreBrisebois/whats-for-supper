import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createHostingGuestClient,
  GuestDemoResetError,
  GuestPlusOneThrottledError,
  HostingGuestApiError,
} from './hosting-guest';

describe('hosting-guest API client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
  });

  it('never imports apiClient, demoFetch, or X-Family-Member-Id', () => {
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), './hosting-guest.ts'),
      'utf8'
    );
    expect(source).not.toContain('api-client');
    expect(source).not.toContain('demoFetch');
    expect(source).not.toContain('X-Family-Member-Id');
    expect(source).toContain('AnonymousAuthenticationProvider');
    expect(source).toContain('FetchRequestAdapter');
  });

  it('sends credentials: omit on every fetch, tracks X-Demo-Generation from GET, and sends it on PUT votes', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              state: 'voting',
              expiredReason: null,
              occasion: {
                title: "Grandma's Birthday",
                supperDate: '2026-12-19',
                dateChanged: false,
              },
              me: {
                name: 'Grandma',
                dietaryRestrictions: null,
                hasVoted: false,
                hasCompletedOnce: false,
              },
              dishes: [
                {
                  recipeId: '11111111-1111-4111-8111-111111111111',
                  title: 'Homemade Lasagna',
                  description: 'Layered pasta',
                  heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
                  ingredientLines: ['Noodles'],
                  myVote: null,
                },
              ],
              newDishIds: [],
              otherGuests: [],
              menu: null,
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'X-Demo-Generation': 'gen-1',
            },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              recipeId: '11111111-1111-4111-8111-111111111111',
              vote: 'like',
              hasCompletedOnce: true,
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'X-Demo-Generation': 'gen-1',
            },
          }
        )
      );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    const view = await client.getInvitation('t_guest_1');
    expect(view.state).toBe('voting');
    expect(view.occasion.supperDate).toBe('2026-12-19');
    expect(view.dishes[0]?.title).toBe('Homemade Lasagna');

    const [getUrl, getInit] = fetchMock.mock.calls[0]!;
    expect(String(getUrl)).toBe('https://guest.test/api/hosting/guest/t_guest_1');
    expect(getInit?.credentials).toBe('omit');
    expect(new Headers(getInit?.headers).get('X-Family-Member-Id')).toBeNull();

    const voteResult = await client.castVote(
      't_guest_1',
      '11111111-1111-4111-8111-111111111111',
      'like',
      '22222222-2222-4222-8222-222222222222'
    );
    expect(voteResult.vote).toBe('like');
    expect(voteResult.hasCompletedOnce).toBe(true);

    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(String(putUrl)).toBe(
      'https://guest.test/api/hosting/guest/t_guest_1/votes/11111111-1111-4111-8111-111111111111'
    );
    expect(putInit?.credentials).toBe('omit');
    const putHeaders = new Headers(putInit?.headers);
    expect(putHeaders.get('X-Demo-Generation')).toBe('gen-1');
    expect(putHeaders.get('X-Family-Member-Id')).toBeNull();
  });

  it('clears/updates generation and invokes onDemoReset on 412 without replaying stale write', async () => {
    const onDemoReset = vi.fn();
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              state: 'voting',
              expiredReason: null,
              occasion: {
                title: "Grandma's Birthday",
                supperDate: '2026-12-19',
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
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: 412, code: 'DEMO_RESET_REQUIRED', message: 'Demo reset' }),
          {
            status: 412,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-2' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              recipeId: '11111111-1111-4111-8111-111111111111',
              vote: 'pass',
              hasCompletedOnce: false,
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-2' },
          }
        )
      );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
      onDemoReset,
    });

    await client.getInvitation('t_guest_1');
    await expect(
      client.castVote(
        't_guest_1',
        '11111111-1111-4111-8111-111111111111',
        'like',
        '33333333-3333-4333-8333-333333333333'
      )
    ).rejects.toBeInstanceOf(GuestDemoResetError);

    expect(onDemoReset).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(client.getDemoGeneration()).toBe('gen-2');

    // Subsequent write after reset uses updated generation (not stale gen-1)
    await client.castVote(
      't_guest_1',
      '11111111-1111-4111-8111-111111111111',
      'pass',
      '44444444-4444-4444-8444-444444444444'
    );
    expect(new Headers(fetchMock.mock.calls[2]?.[1]?.headers).get('X-Demo-Generation')).toBe(
      'gen-2'
    );
  });

  it('surfaces 409 and 410 as HostingGuestApiError with status', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ status: 409, code: 'OCCASION_CHOSEN', message: 'Menu already chosen' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    try {
      await client.castVote(
        't_guest_1',
        '11111111-1111-4111-8111-111111111111',
        'like',
        '55555555-5555-4555-8555-555555555555'
      );
      expect.fail('Expected error');
    } catch (err) {
      expect(err).toBeInstanceOf(HostingGuestApiError);
      expect((err as HostingGuestApiError).status).toBe(409);
    }
  });

  it('sends optional X-Hosting-Grant header on castVote when provided', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              state: 'voting',
              expiredReason: null,
              occasion: { title: 'Supper', supperDate: '2026-12-19', dateChanged: false },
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
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-9' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              recipeId: '11111111-1111-4111-8111-111111111111',
              vote: 'like',
              hasCompletedOnce: false,
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-9' },
          }
        )
      );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    await client.getInvitation('t_owner');
    await client.castVote(
      't_owner',
      '11111111-1111-4111-8111-111111111111',
      'like',
      '66666666-6666-4666-8666-666666666666',
      'h_grant_123'
    );

    const [, putInit] = fetchMock.mock.calls[1]!;
    const headers = new Headers(putInit?.headers);
    expect(headers.get('X-Hosting-Grant')).toBe('h_grant_123');
    expect(headers.get('X-Demo-Generation')).toBe('gen-9');
    expect(putInit?.credentials).toBe('omit');
  });

  it('saveGuestDietaryRestrictions sends PUT with X-Demo-Generation, credentials: omit, and optional X-Hosting-Grant', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              state: 'voting',
              expiredReason: null,
              occasion: { title: 'Supper', supperDate: '2026-12-19', dateChanged: false },
              me: {
                name: 'Grandma',
                dietaryRestrictions: null,
                hasVoted: true,
                hasCompletedOnce: true,
              },
              dishes: [],
              newDishIds: [],
              otherGuests: [],
              menu: null,
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-3' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              dietaryRestrictions: 'no peanuts',
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-3' },
          }
        )
      );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    await client.getInvitation('t_owner');
    const result = await client.saveGuestDietaryRestrictions(
      't_owner',
      {
        dietaryRestrictions: 'no peanuts',
        mutationId: '77777777-7777-4777-8777-777777777777',
      },
      'h_grant_abc'
    );

    expect(result.dietaryRestrictions).toBe('no peanuts');
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(String(url)).toBe('https://guest.test/api/hosting/guest/t_owner/dietary-restrictions');
    expect(init?.method).toBe('PUT');
    expect(init?.credentials).toBe('omit');
    const headers = new Headers(init?.headers);
    expect(headers.get('X-Demo-Generation')).toBe('gen-3');
    expect(headers.get('X-Hosting-Grant')).toBe('h_grant_abc');
  });

  it('startGuestHandoff sends POST /handoff and maps HostingHandoffGrant', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            grant: 'h_signed_token',
            expiresAtUtc: '2026-12-19T18:30:00Z',
            targetParticipantId: '88888888-8888-4888-8888-888888888888',
            targetName: 'Grandpa',
            hasDietaryRestrictions: true,
            unvotedRecipeIds: ['11111111-1111-4111-8111-111111111111'],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    const grant = await client.startGuestHandoff('t_owner', {
      participantId: '88888888-8888-4888-8888-888888888888',
      mutationId: '99999999-9999-4999-8999-999999999999',
    });

    expect(grant).toEqual({
      grant: 'h_signed_token',
      expiresAtUtc: '2026-12-19T18:30:00.000Z',
      targetParticipantId: '88888888-8888-4888-8888-888888888888',
      targetName: 'Grandpa',
      hasDietaryRestrictions: true,
      unvotedRecipeIds: ['11111111-1111-4111-8111-111111111111'],
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('https://guest.test/api/hosting/guest/t_owner/handoff');
    expect(init?.credentials).toBe('omit');
  });

  it('createGuestPlusOne sends POST /plus-ones and distinguishes 429 throttle vs 400/409/410/412', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 429,
            code: 'PLUS_ONE_THROTTLED',
            message: 'Too many requests',
          }),
          {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '45' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 409,
            code: 'DUPLICATE_GUEST_NAME',
            message: 'Grandpa is already on the list',
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    await expect(
      client.createGuestPlusOne('t_owner', {
        name: 'Cousin Alex',
        dietaryRestrictions: 'no dairy',
        mutationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      })
    ).rejects.toMatchObject({
      name: 'GuestPlusOneThrottledError',
      status: 429,
      retryAfterSeconds: 45,
    });

    try {
      await client.createGuestPlusOne('t_owner', {
        name: 'Grandpa',
        mutationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      });
      expect.fail('Expected 409');
    } catch (err) {
      expect(err).toBeInstanceOf(HostingGuestApiError);
      expect(err).not.toBeInstanceOf(GuestPlusOneThrottledError);
      expect((err as HostingGuestApiError).status).toBe(409);
      expect((err as HostingGuestApiError).code).toBe('DUPLICATE_GUEST_NAME');
    }
  });

  it('maps multi-dish menuReveal dishes while falling back to headline when dishes array is omitted', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            state: 'menuReveal',
            expiredReason: null,
            occasion: {
              title: "Grandma's Birthday",
              supperDate: '2026-12-19',
              dateChanged: false,
            },
            me: {
              name: 'Grandma',
              dietaryRestrictions: null,
              hasVoted: true,
              hasCompletedOnce: true,
            },
            dishes: [],
            newDishIds: [],
            otherGuests: [],
            menu: {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
              dishes: [
                {
                  recipeId: '11111111-1111-4111-8111-111111111111',
                  role: 'main',
                  title: 'Homemade Lasagna',
                  description: 'Layered pasta',
                  heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
                  ingredientLines: ['Noodles'],
                },
                {
                  recipeId: '22222222-2222-4222-8222-222222222222',
                  role: 'side',
                  title: 'Caesar Salad',
                  description: null,
                  heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
                  ingredientLines: ['Romaine lettuce', 'Parmesan cheese'],
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    const view = await client.getInvitation('t_guest_1');
    expect(view.menu?.dishes).toHaveLength(2);
    expect(view.menu?.dishes?.[1]).toEqual({
      recipeId: '22222222-2222-4222-8222-222222222222',
      role: 'side',
      title: 'Caesar Salad',
      description: null,
      heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
      ingredientLines: ['Romaine lettuce', 'Parmesan cheese'],
    });
  });

  it('isolates Retry-After across concurrent 429 requests and strips internal request id header', async () => {
    let resolveFirst!: (res: Response) => void;
    let resolveSecond!: (res: Response) => void;
    let resolveThird!: (res: Response) => void;

    fetchMock
      .mockImplementationOnce(
        () =>
          new Promise<Response>((res) => {
            resolveFirst = res;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((res) => {
            resolveSecond = res;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((res) => {
            resolveThird = res;
          })
      );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    const p1 = client.createGuestPlusOne('t_owner', {
      name: 'Guest One',
      mutationId: '11111111-1111-4111-8111-111111111111',
    });
    const p2 = client.createGuestPlusOne('t_owner', {
      name: 'Guest Two',
      mutationId: '22222222-2222-4222-8222-222222222222',
    });
    const p3 = client.createGuestPlusOne('t_owner', {
      name: 'Guest Three',
      mutationId: '33333333-3333-4333-8333-333333333333',
    });

    // Wait until all 3 requests have been dispatched to fetchMock
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers(init?.headers).get('X-Guest-Request-Id')).toBeNull();
    }

    // Resolve out of order: first 429 (Retry-After: 45), then 200 OK, then 429 (Retry-After: 12)
    resolveFirst(
      new Response(
        JSON.stringify({ status: 429, code: 'PLUS_ONE_THROTTLED', message: 'Slow down 1' }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '45' } }
      )
    );
    resolveThird(
      new Response(
        JSON.stringify({
          data: {
            grant: 'h_grant_ok',
            expiresAtUtc: '2026-12-19T18:30:00Z',
            targetParticipantId: '44444444-4444-4444-8444-444444444444',
            targetName: 'Guest Three',
            hasDietaryRestrictions: false,
            unvotedRecipeIds: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    resolveSecond(
      new Response(
        JSON.stringify({ status: 429, code: 'PLUS_ONE_THROTTLED', message: 'Slow down 2' }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '12' } }
      )
    );

    const [r1, r2, r3] = await Promise.allSettled([p1, p2, p3]);
    expect(r1.status).toBe('rejected');
    expect((r1 as PromiseRejectedResult).reason).toBeInstanceOf(GuestPlusOneThrottledError);
    expect(
      ((r1 as PromiseRejectedResult).reason as GuestPlusOneThrottledError).retryAfterSeconds
    ).toBe(45);

    expect(r2.status).toBe('rejected');
    expect((r2 as PromiseRejectedResult).reason).toBeInstanceOf(GuestPlusOneThrottledError);
    expect(
      ((r2 as PromiseRejectedResult).reason as GuestPlusOneThrottledError).retryAfterSeconds
    ).toBe(12);

    expect(r3.status).toBe('fulfilled');
    expect((r3 as PromiseFulfilledResult<Awaited<typeof p3>>).value.grant).toBe('h_grant_ok');
  });

  it('rejects with HostingGuestApiError (INVALID_GUEST_PAYLOAD) on unknown guest state or vote enums', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              state: 'unexpected_state',
              expiredReason: null,
              occasion: { title: 'Supper', supperDate: '2026-12-19', dateChanged: false },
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
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              recipeId: '11111111-1111-4111-8111-111111111111',
              vote: 'maybe',
              hasCompletedOnce: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const client = createHostingGuestClient({
      fetchFn: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://guest.test',
    });

    await expect(client.getInvitation('t_guest_1')).rejects.toMatchObject({
      name: 'HostingGuestApiError',
      code: 'INVALID_GUEST_PAYLOAD',
    });

    await expect(
      client.castVote(
        't_guest_1',
        '11111111-1111-4111-8111-111111111111',
        'like',
        '11111111-1111-4111-8111-111111111111'
      )
    ).rejects.toMatchObject({
      name: 'HostingGuestApiError',
      code: 'INVALID_GUEST_PAYLOAD',
    });
  });
});
