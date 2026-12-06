import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  token: 't_grandma_token',
  replace: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ token: mocks.token }),
  useRouter: () => ({ replace: mocks.replace }),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({
      children,
      animate: _animate,
      transition: _transition,
      whileTap: _whileTap,
      drag: _drag,
      dragControls: _dragControls,
      dragListener: _dragListener,
      dragConstraints: _dragConstraints,
      dragElastic: _dragElastic,
      dragMomentum: _dragMomentum,
      ...props
    }: any) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
  useMotionValue: () => ({ get: () => 0, set: vi.fn() }),
  useTransform: () => ({ get: () => 0 }),
  useAnimation: () => ({ start: vi.fn().mockResolvedValue(undefined) }),
  useMotionValueEvent: vi.fn(),
  useDragControls: () => ({ start: vi.fn() }),
}));

import HostingGuestPage from './page';

function makeGuestViewResponse(overrides: Record<string, unknown> = {}, generation = 'gen-1') {
  return new Response(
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
          {
            recipeId: '22222222-2222-4222-8222-222222222222',
            title: 'Herb Roast Chicken',
            description: 'Crispy rosemary chicken',
            heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
            ingredientLines: ['Chicken'],
            myVote: null,
          },
        ],
        newDishIds: [],
        otherGuests: [],
        menu: null,
        ...overrides,
      },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'X-Demo-Generation': generation,
      },
    }
  );
}

describe('HostingGuestPage (/hosting/[token])', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows loading then welcome card on first visit, starts voting, advances immediately, completes, and makes zero app-shell requests', async () => {
    let resolveGet!: (res: Response) => void;
    fetchSpy.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveGet = resolve;
      })
    );

    render(<HostingGuestPage />);
    expect(screen.getByText('Setting the table for you…')).toBeInTheDocument();

    await act(async () => {
      resolveGet(makeGuestViewResponse());
    });

    expect(screen.getByRole('heading', { name: 'Hi Grandma!' })).toBeInTheDocument();
    expect(screen.getByText('2 dishes · only you see your picks')).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-date-changed-badge')).not.toBeInTheDocument();

    // Start voting
    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Homemade Lasagna' })).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-date-changed-badge')).not.toBeInTheDocument();

    fetchSpy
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
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              recipeId: '22222222-2222-4222-8222-222222222222',
              vote: 'pass',
              hasCompletedOnce: true,
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      );

    // Vote Like on dish 1 -> advances immediately to dish 2
    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Herb Roast Chicken' })).toBeInTheDocument();

    // Vote Pass on dish 2 -> shows completion message
    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-pass'));
    });
    expect(screen.getByText('Thanks, Grandma!')).toBeInTheDocument();
    expect(
      screen.getByText('The hosts will pick the menu. Check back on this link to see it.')
    ).toBeInTheDocument();

    // Assert zero app-shell requests and no /welcome redirect
    const requestedUrls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(requestedUrls.some((u) => u.includes('/api/bootstrap'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/api/stream'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/api/family/me'))).toBe(false);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('skips welcome card when hasVoted is true and opens at first unvoted dish', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeGuestViewResponse({
        me: {
          name: 'Grandma',
          dietaryRestrictions: null,
          hasVoted: true,
          hasCompletedOnce: false,
        },
        dishes: [
          {
            recipeId: '11111111-1111-4111-8111-111111111111',
            title: 'Homemade Lasagna',
            description: 'Layered pasta',
            heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
            ingredientLines: [],
            myVote: 'like',
          },
          {
            recipeId: '22222222-2222-4222-8222-222222222222',
            title: 'Herb Roast Chicken',
            description: 'Crispy rosemary chicken',
            heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
            ingredientLines: [],
            myVote: null,
          },
        ],
      })
    );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    expect(screen.queryByRole('heading', { name: 'Hi Grandma!' })).not.toBeInTheDocument();
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Herb Roast Chicken' })).toBeInTheDocument();
  });

  it('retries failed votes quietly with same mutationId and shows Saving your picks banner only after sustained failure', async () => {
    vi.useFakeTimers();
    fetchSpy
      .mockResolvedValueOnce(makeGuestViewResponse())
      .mockRejectedValueOnce(new Error('Network down'))
      .mockRejectedValueOnce(new Error('Still down'))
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
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));

    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });

    // Advances immediately; first failure does not show banner yet
    expect(screen.getByRole('heading', { name: 'Herb Roast Chicken' })).toBeInTheDocument();
    expect(screen.queryByText("Saving your picks… we'll keep trying")).not.toBeInTheDocument();

    // First retry fails -> sustained failure shows banner
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByText("Saving your picks… we'll keep trying")).toBeInTheDocument();

    // Second retry succeeds with identical mutationId and clears banner
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(screen.queryByText("Saving your picks… we'll keep trying")).not.toBeInTheDocument();

    const putBodies = fetchSpy.mock.calls
      .slice(1)
      .map((call) => JSON.parse(new TextDecoder().decode(call[1].body as Uint8Array)).mutationId);
    expect(putBodies).toHaveLength(3);
    expect(new Set(putBodies).size).toBe(1);
  });

  it('reloads view cleanly on 409 (Menu Reveal) and 412 (demo reset) without showing conflict dialogs', async () => {
    fetchSpy
      .mockResolvedValueOnce(makeGuestViewResponse())
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 409, code: 'OCCASION_CHOSEN', message: 'Chosen' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          state: 'menuReveal',
          menu: {
            recipeId: '11111111-1111-4111-8111-111111111111',
            title: 'Homemade Lasagna',
            description: 'Layered pasta',
            heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
            ingredientLines: [],
          },
        })
      );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));

    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });

    expect(screen.getByText("Menu's in!")).toBeInTheDocument();
    expect(screen.getByText("We're having Homemade Lasagna!")).toBeInTheDocument();
  });

  it('reloads invitation cleanly on 412 demo reset without replaying stale vote', async () => {
    fetchSpy
      .mockResolvedValueOnce(makeGuestViewResponse({}, 'gen-1'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: 412, code: 'DEMO_RESET_REQUIRED', message: 'Reset' }),
          {
            status: 412,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-2' },
          }
        )
      )
      .mockResolvedValueOnce(makeGuestViewResponse({}, 'gen-2'));

    await act(async () => {
      render(<HostingGuestPage />);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));

    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });

    // Reloaded back to fresh invitation (welcome card since hasVoted=false in gen-2)
    expect(screen.getByRole('heading', { name: 'Hi Grandma!' })).toBeInTheDocument();
    // 1 initial GET + 1 failed PUT (412) + 1 reload GET = 3 fetches (no PUT replay)
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('never renders dietary-restrictions input on the welcome card', async () => {
    fetchSpy.mockResolvedValueOnce(makeGuestViewResponse());

    await act(async () => {
      render(<HostingGuestPage />);
    });

    expect(screen.getByRole('heading', { name: 'Hi Grandma!' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/dietary restrictions/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Only the hosts see this/i)).not.toBeInTheDocument();
  });

  it('lands on wrap-up when hasCompletedOnce is true and votes on only newDishIds when Vote is clicked', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeGuestViewResponse({
        me: {
          name: 'Grandma',
          dietaryRestrictions: null,
          hasVoted: true,
          hasCompletedOnce: true,
        },
        dishes: [
          {
            recipeId: '11111111-1111-4111-8111-111111111111',
            title: 'Homemade Lasagna',
            description: 'Layered pasta',
            heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
            ingredientLines: ['Noodles'],
            myVote: 'like',
          },
          {
            recipeId: '22222222-2222-4222-8222-222222222222',
            title: 'Herb Roast Chicken',
            description: 'Crispy rosemary chicken',
            heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
            ingredientLines: ['Chicken'],
            myVote: 'pass',
          },
          {
            recipeId: '33333333-3333-4333-8333-333333333333',
            title: 'Lemon Tart',
            description: 'Bright citrus tart',
            heroUrl: '/api/recipes/33333333-3333-4333-8333-333333333333/hero',
            ingredientLines: ['Lemon', 'Sugar'],
            myVote: null,
          },
        ],
        newDishIds: ['33333333-3333-4333-8333-333333333333'],
      })
    );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    expect(screen.getByRole('heading', { name: 'Thanks, Grandma!' })).toBeInTheDocument();
    expect(screen.getByText('1 new dish to vote on')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Vote' }));

    expect(screen.getByText('1 of 1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Lemon Tart' })).toBeInTheDocument();
  });

  it('supports borrowed turn flow: dock, vote-only with X-Hosting-Grant, dietary save before first vote, early exit confirm, Nice picks, and Welcome back toast', async () => {
    fetchSpy
      // 1. Initial owner GET (finished voting)
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          me: {
            name: 'Grandma',
            dietaryRestrictions: 'no peanuts',
            hasVoted: true,
            hasCompletedOnce: true,
          },
          dishes: [
            {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
              myVote: 'like',
            },
            {
              recipeId: '22222222-2222-4222-8222-222222222222',
              title: 'Herb Roast Chicken',
              description: 'Crispy rosemary chicken',
              heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
              ingredientLines: ['Chicken'],
              myVote: 'pass',
            },
          ],
          otherGuests: [{ participantId: 'p-grandpa', name: 'Grandpa', voted: false }],
        })
      )
      // 2. POST /handoff for Grandpa
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              grant: 'h_grandpa_grant',
              expiresAtUtc: '2099-12-19T18:30:00Z',
              targetParticipantId: 'p-grandpa',
              targetName: 'Grandpa',
              hasDietaryRestrictions: false,
              unvotedRecipeIds: [
                '11111111-1111-4111-8111-111111111111',
                '22222222-2222-4222-8222-222222222222',
              ],
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      )
      // 3. PUT /dietary-restrictions with X-Hosting-Grant
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { dietaryRestrictions: 'no shellfish' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
        })
      )
      // 4. PUT /votes dish 1 with X-Hosting-Grant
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
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      )
      // 5. PUT /votes dish 2 with X-Hosting-Grant
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              recipeId: '22222222-2222-4222-8222-222222222222',
              vote: 'pass',
              hasCompletedOnce: true,
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      )
      // 6. Reload owner GET on return
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          me: {
            name: 'Grandma',
            dietaryRestrictions: 'no peanuts',
            hasVoted: true,
            hasCompletedOnce: true,
          },
          dishes: [
            {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
              myVote: 'like',
            },
            {
              recipeId: '22222222-2222-4222-8222-222222222222',
              title: 'Herb Roast Chicken',
              description: 'Crispy rosemary chicken',
              heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
              ingredientLines: ['Chicken'],
              myVote: 'pass',
            },
          ],
          otherGuests: [{ participantId: 'p-grandpa', name: 'Grandpa', voted: true }],
        })
      );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    expect(screen.getByText('Dietary restrictions: no peanuts')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pass the phone' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Grandpa/i }));
    });

    // Enter dietary restriction on curtain and start turn
    fireEvent.change(screen.getByLabelText('Any dietary restrictions?'), {
      target: { value: 'no shellfish' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Let's go, Grandpa!" }));
    });

    // Borrowed turn active: top dock, vote-only (no review/pass the phone/plus-one)
    expect(screen.getByText("Grandpa's turn")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to Grandma/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Review & edit my votes' })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pass the phone' })).not.toBeInTheDocument();

    // Vote on dish 1
    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });

    // Tapping Back to Grandma early prompts Return to Grandma? with Keep voting
    fireEvent.click(screen.getByRole('button', { name: /Back to Grandma/i }));
    expect(screen.getByRole('heading', { name: 'Return to Grandma?' })).toBeInTheDocument();
    expect(screen.getByText("Grandpa's votes so far are saved.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Keep voting' }));
    expect(screen.queryByRole('heading', { name: 'Return to Grandma?' })).not.toBeInTheDocument();

    // Vote on last dish -> Nice picks, Grandpa!
    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-pass'));
    });
    expect(screen.getByRole('heading', { name: 'Nice picks, Grandpa!' })).toBeInTheDocument();

    // Return to Grandma -> reloads owner wrap-up with Welcome back toast
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Back to Grandma/i }));
    });
    expect(screen.getByRole('heading', { name: 'Thanks, Grandma!' })).toBeInTheDocument();
    expect(
      screen.getByText("Welcome back, Grandma — Grandpa's votes are saved.")
    ).toBeInTheDocument();

    // Verify X-Hosting-Grant was sent on dietary + both votes
    const grantCalls = fetchSpy.mock.calls.filter(
      ([, init]) => new Headers(init?.headers).get('X-Hosting-Grant') === 'h_grandpa_grant'
    );
    expect(grantCalls).toHaveLength(3);
  });

  it('returns quietly to owner wrap-up without error modal if target guest is removed mid-turn (403/410)', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          me: {
            name: 'Grandma',
            dietaryRestrictions: null,
            hasVoted: true,
            hasCompletedOnce: true,
          },
          dishes: [
            {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: [],
              myVote: 'like',
            },
          ],
          otherGuests: [{ participantId: 'p-grandpa', name: 'Grandpa', voted: false }],
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              grant: 'h_grandpa_grant',
              expiresAtUtc: '2099-12-19T18:30:00Z',
              targetParticipantId: 'p-grandpa',
              targetName: 'Grandpa',
              hasDietaryRestrictions: true,
              unvotedRecipeIds: ['11111111-1111-4111-8111-111111111111'],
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
          JSON.stringify({ status: 410, code: 'GUEST_NOT_ACTIVE', message: 'Removed' }),
          {
            status: 410,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          me: {
            name: 'Grandma',
            dietaryRestrictions: null,
            hasVoted: true,
            hasCompletedOnce: true,
          },
          dishes: [
            {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: [],
              myVote: 'like',
            },
          ],
          otherGuests: [],
        })
      );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Pass the phone' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Grandpa/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Let's go, Grandpa!" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });

    // Quietly back on Grandma's wrap-up without any error modal
    expect(screen.getByRole('heading', { name: 'Thanks, Grandma!' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reloading during a borrowed turn returns to the link owner without persisting borrowed state', async () => {
    const ownerResponse = makeGuestViewResponse({
      me: { name: 'Grandma', dietaryRestrictions: null, hasVoted: true, hasCompletedOnce: true },
      dishes: [
        {
          recipeId: '11111111-1111-4111-8111-111111111111',
          title: 'Homemade Lasagna',
          description: 'Layered pasta',
          heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
          ingredientLines: ['Noodles'],
          myVote: 'like',
        },
      ],
      otherGuests: [{ participantId: 'p-grandpa', name: 'Grandpa', voted: false }],
    });

    fetchSpy
      .mockResolvedValueOnce(ownerResponse)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              grant: 'h_grandpa_grant',
              expiresAtUtc: '2099-12-19T18:30:00Z',
              targetParticipantId: 'p-grandpa',
              targetName: 'Grandpa',
              hasDietaryRestrictions: true,
              unvotedRecipeIds: ['11111111-1111-4111-8111-111111111111'],
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      )
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          me: {
            name: 'Grandma',
            dietaryRestrictions: null,
            hasVoted: true,
            hasCompletedOnce: true,
          },
          dishes: [
            {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
              myVote: 'like',
            },
          ],
          otherGuests: [{ participantId: 'p-grandpa', name: 'Grandpa', voted: false }],
        })
      );

    const { unmount } = await act(async () => render(<HostingGuestPage />));

    fireEvent.click(screen.getByRole('button', { name: 'Pass the phone' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Grandpa/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Let's go, Grandpa!" }));
    });

    expect(screen.getByText("Grandpa's turn")).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    // Simulate full page reload by unmounting and remounting
    unmount();
    await act(async () => {
      render(<HostingGuestPage />);
    });

    expect(screen.getByRole('heading', { name: 'Thanks, Grandma!' })).toBeInTheDocument();
    expect(screen.queryByText("Grandpa's turn")).not.toBeInTheDocument();
  });

  it('saves owner dietary restrictions and edits votes in review using owner token (no grant)', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          me: {
            name: 'Grandma',
            dietaryRestrictions: null,
            hasVoted: true,
            hasCompletedOnce: true,
          },
          dishes: [
            {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
              myVote: 'pass',
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { dietaryRestrictions: 'no peanuts' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
        })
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
            headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
          }
        )
      );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    fireEvent.change(screen.getByLabelText('Any dietary restrictions?'), {
      target: { value: 'no peanuts' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(screen.getByText('Dietary restrictions: no peanuts')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Review & edit my votes' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('review-like-11111111-1111-4111-8111-111111111111'));
    });

    expect(screen.getByTestId('review-like-11111111-1111-4111-8111-111111111111')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // Neither call carried X-Hosting-Grant
    expect(
      fetchSpy.mock.calls.some(([, init]) =>
        Boolean(new Headers(init?.headers).get('X-Hosting-Grant'))
      )
    ).toBe(false);
  });

  it('renders HostingMenuRevealCard with photo, ingredients, and editable dietary restrictions (and switches to Expired on 410)', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          state: 'menuReveal',
          occasion: {
            title: "Grandma's Birthday",
            supperDate: '2026-12-26',
            dateChanged: true,
          },
          me: {
            name: 'Aunt May',
            dietaryRestrictions: null,
            hasVoted: false,
            hasCompletedOnce: false,
          },
          dishes: [],
          menu: {
            recipeId: '11111111-1111-4111-8111-111111111111',
            title: 'Homemade Lasagna',
            description: 'Layered pasta',
            heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
            ingredientLines: ['Wheat lasagna noodles', 'Ricotta'],
          },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { dietaryRestrictions: 'no dairy' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'X-Demo-Generation': 'gen-1' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 410, code: 'SUPPER_PASSED', message: 'Ended' }), {
          status: 410,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          state: 'expired',
          expiredReason: 'supperPassed',
          occasion: {
            title: "Grandma's Birthday",
            supperDate: '2026-12-26',
            dateChanged: false,
          },
          dishes: [],
          menu: null,
        })
      );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    expect(screen.getByText("Menu's in!")).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: "We're having Homemade Lasagna!" })
    ).toBeInTheDocument();
    expect(screen.getByText('Sat, Dec 26')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date changed');
    expect(screen.queryByText('See you at supper!')).not.toBeInTheDocument();

    // Expand ingredients
    fireEvent.click(screen.getByRole('button', { name: 'View ingredients' }));
    expect(screen.getByText('Wheat lasagna noodles')).toBeInTheDocument();
    expect(screen.getByText('Ricotta')).toBeInTheDocument();

    // Late guest adds dietary restrictions
    fireEvent.click(screen.getByRole('button', { name: 'Add dietary restrictions' }));
    fireEvent.change(screen.getByLabelText('Any dietary restrictions?'), {
      target: { value: 'no dairy' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(screen.getByText('Dietary restrictions: no dairy')).toBeInTheDocument();

    // Later edit hits 410 -> seamlessly switches to Expired card with no error dialog
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Any dietary restrictions?'), {
      target: { value: 'gluten free' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    expect(
      screen.getByRole('heading', { name: 'This supper invite has ended' })
    ).toBeInTheDocument();
    expect(screen.getByText("Grandma's Birthday on Sat, Dec 26 has passed.")).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('reloads seamlessly to HostingMenuRevealCard when dietary save receives 409 and to HostingExpiredCard when vote receives 410', async () => {
    // Part 1: dietary save receives 409 -> switches to Menu Reveal
    fetchSpy
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          me: {
            name: 'Grandma',
            dietaryRestrictions: null,
            hasVoted: true,
            hasCompletedOnce: true,
          },
          dishes: [
            {
              recipeId: '11111111-1111-4111-8111-111111111111',
              title: 'Homemade Lasagna',
              description: 'Layered pasta',
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
              myVote: 'like',
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 409, code: 'OCCASION_CHOSEN', message: 'Chosen' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          state: 'menuReveal',
          menu: {
            recipeId: '11111111-1111-4111-8111-111111111111',
            title: 'Homemade Lasagna',
            description: 'Layered pasta',
            heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
            ingredientLines: ['Noodles'],
          },
        })
      );

    const { unmount } = await act(async () => render(<HostingGuestPage />));
    fireEvent.change(screen.getByLabelText('Any dietary restrictions?'), {
      target: { value: 'no peanuts' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    expect(screen.getByText("Menu's in!")).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    unmount();

    // Part 2: mid-voting vote receives 410 -> switches to Expired card (cancelled)
    fetchSpy
      .mockResolvedValueOnce(makeGuestViewResponse())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: 410, code: 'OCCASION_CANCELLED', message: 'Cancelled' }),
          {
            status: 410,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
      .mockResolvedValueOnce(
        makeGuestViewResponse({
          state: 'expired',
          expiredReason: 'cancelled',
          dishes: [],
        })
      );

    await act(async () => {
      render(<HostingGuestPage />);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });

    expect(
      screen.getByRole('heading', { name: 'Plans changed for this evening' })
    ).toBeInTheDocument();
    expect(screen.getByText('The host cancelled this supper vote.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('shows Date changed badge on welcome card and voting card when view.occasion.dateChanged is true (EN & FR)', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeGuestViewResponse({
        occasion: {
          title: "Grandma's Birthday",
          supperDate: '2026-12-26',
          dateChanged: true,
        },
      })
    );

    await act(async () => {
      render(<HostingGuestPage />);
    });

    expect(screen.getByText('Sat, Dec 26')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date changed');

    // Switch to French on welcome card
    fireEvent.click(screen.getByTestId('hosting-guest-locale-fr'));
    expect(screen.getByText('sam. 26 déc.')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date modifiée');

    // Switch back to English and proceed to voting card
    fireEvent.click(screen.getByTestId('hosting-guest-locale-en'));
    fireEvent.click(screen.getByTestId('hosting-welcome-start'));

    expect(screen.getByText("Grandma's Birthday · Sat, Dec 26")).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date changed');
  });

  it('silently refreshes guest view on visibilitychange when idle and skips while vote mutations are pending', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeGuestViewResponse({
        state: 'menuReveal',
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
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
            },
          ],
        },
      })
    );

    const { unmount } = await act(async () => render(<HostingGuestPage />));
    expect(screen.queryByText('Caesar Salad')).not.toBeInTheDocument();

    fetchSpy.mockResolvedValueOnce(
      makeGuestViewResponse({
        state: 'menuReveal',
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
              heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
              ingredientLines: ['Noodles'],
            },
            {
              recipeId: '33333333-3333-4333-8333-333333333333',
              role: 'side',
              title: 'Caesar Salad',
              heroUrl: '/api/recipes/33333333-3333-4333-8333-333333333333/hero',
              ingredientLines: ['Romaine'],
            },
          ],
        },
      })
    );

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(await screen.findByText('Caesar Salad')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    unmount();

    // Part 2: Pending vote mutation blocks visibility refresh
    let resolveVote!: (res: Response) => void;
    fetchSpy.mockReset();
    fetchSpy.mockResolvedValueOnce(makeGuestViewResponse());
    fetchSpy.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveVote = resolve;
      })
    );

    await act(async () => render(<HostingGuestPage />));
    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));
    act(() => {
      fireEvent.click(screen.getByTestId('hosting-vote-like'));
    });

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Only initial GET + in-flight vote POST — no visibility GET triggered
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    resolveVote(
      new Response(JSON.stringify({ data: { accepted: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  });
});
