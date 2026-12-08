import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  let searchParams = '';
  return {
    getSearchParams: () => new URLSearchParams(searchParams),
    setSearchParams: (value: string) => {
      searchParams = value;
    },
    push: vi.fn(),
    replace: vi.fn(),
    getRecipe: vi.fn(),
    getRecipes: vi.fn(),
    searchRecipes: vi.fn(),
    getHostingOverview: vi.fn(),
    addHostingCandidate: vi.fn(),
    recipesGet: vi.fn(),
    librarySummaryGet: vi.fn(),
  };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.getSearchParams(),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useMotionValue: () => ({ get: () => 0, set: vi.fn() }),
  useTransform: () => ({ get: () => 0 }),
  useAnimation: () => ({ start: vi.fn().mockResolvedValue(undefined), stop: vi.fn() }),
  useDragControls: () => ({ start: vi.fn() }),
  useIsPresent: () => true,
  useMotionValueEvent: vi.fn(),
}));

vi.mock('@/components/recipes/RecipeDetailSheet', () => ({
  RecipeDetailSheet: ({
    recipeId,
    planning = {},
    onUseForDay,
    onClose,
  }: {
    recipeId: string;
    planning?: {
      planningMessage?: string;
      planningActionLabel?: string;
      onRetryTarget?: () => void;
      plannedDayLabel?: string;
    };
    onUseForDay: (recipe: { id: string; name: string; imageUrl: string }) => Promise<void>;
    onClose: () => void;
  }) => {
    const { planningMessage, planningActionLabel, onRetryTarget, plannedDayLabel } = planning;
    return (
      <div data-testid="mock-recipe-detail">
        {planningMessage && <p role="alert">{planningMessage}</p>}
        {plannedDayLabel && <p data-testid="mock-planned-day">Planned for {plannedDayLabel}</p>}
        <button
          type="button"
          data-testid="mock-select-recipe"
          onClick={() => {
            if (onRetryTarget) {
              onRetryTarget();
            } else {
              void onUseForDay({ id: recipeId, name: 'Homemade Lasagna', imageUrl: '' });
            }
          }}
        >
          {planningActionLabel ?? 'Select'}
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    );
  },
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      recipes: {
        librarySummary: { get: (...args: unknown[]) => mocks.librarySummaryGet(...args) },
        get: (...args: unknown[]) => mocks.recipesGet(...args),
        search: {
          filters: {
            get: vi.fn().mockResolvedValue({ data: { tags: [], cuisines: [], mealTypes: [] } }),
          },
        },
      },
      health: { get: vi.fn().mockResolvedValue({ status: 'ok' }) },
    },
  },
}));

vi.mock('@/lib/api/recipes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/recipes')>();
  return {
    ...actual,
    getRecipe: mocks.getRecipe,
    searchRecipes: mocks.searchRecipes,
  };
});

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    getHostingOverview: mocks.getHostingOverview,
    addHostingCandidate: mocks.addHostingCandidate,
  };
});

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    getFillTheGap: vi.fn().mockResolvedValue([]),
  };
});

vi.mock('@/store/familyStore', () => {
  const state = {
    selectedFamilyMemberId: 'fam-1',
    familyMembers: [{ id: 'fam-1', name: 'Alex', browseViewMode: 'list' }],
    familySettings: {},
    loadSetting: vi.fn().mockResolvedValue(null),
    loadGoTo: vi.fn().mockResolvedValue({ items: [] }),
    updateMemberPreferences: vi.fn(),
  };
  const hook = (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state);
  hook.getState = () => state;
  return { useFamilyStore: hook };
});

import RecipesExperience from './RecipesExperience';
import { setLocale } from '@/locales';

describe('RecipesExperience hosting add-dish mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    const sampleRecipe = {
      id: 'rec-1',
      name: 'Homemade Lasagna',
      description: 'Classic',
      imageUrl: '',
      isReady: true,
    };
    mocks.librarySummaryGet.mockResolvedValue({
      data: {
        total: 1,
        discoverable: 1,
        gotoCount: 0,
      },
    });
    mocks.recipesGet.mockResolvedValue({
      recipes: [sampleRecipe],
      pagination: { total: 1, page: 1, limit: 12, hasMore: false },
    });
  });

  it('shows Adding to <Title> · <Date> banner, Cancel returns to originating sheet, and selecting a recipe adds candidate with mutationId', async () => {
    mocks.setSearchParams(
      'hostingOccasion=occ-1&intent=addDish&returnTo=setup&weekOffset=1&referenceWeekStartDate=2026-12-14'
    );
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-1',
      status: 'open',
      version: 1,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [
        {
          recipeId: 'rec-1',
          title: 'Homemade Lasagna',
          heroUrl: '',
          ingredientLines: [],
          voteCount: 0,
        },
      ],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 2,
      portions: 2,
    });
    mocks.addHostingCandidate.mockResolvedValue({
      id: 'occ-1',
      status: 'open',
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [
        {
          recipeId: 'rec-1',
          title: 'Homemade Lasagna',
          heroUrl: '',
          ingredientLines: [],
          voteCount: 0,
        },
      ],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 2,
      portions: 2,
    });

    render(<RecipesExperience />);

    await waitFor(() => {
      expect(screen.getByTestId('hosting-add-dish-banner')).toHaveTextContent(
        "Adding to Grandma's Birthday · Sat, Dec 19"
      );
    });

    fireEvent.click(screen.getByTestId('hosting-add-dish-cancel'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?weekOffset=1&referenceWeekStartDate=2026-12-14&hostingOccasion=occ-1&hostingSheet=setup'
    );

    mocks.push.mockClear();
    fireEvent.click(screen.getByText('Homemade Lasagna'));
    await waitFor(() => expect(screen.getByTestId('mock-recipe-detail')).toBeInTheDocument());
    expect(screen.queryByTestId('mock-planned-day')).toBeNull();

    fireEvent.click(screen.getByTestId('mock-select-recipe'));
    await waitFor(() => {
      expect(mocks.addHostingCandidate).toHaveBeenCalledWith('occ-1', 'rec-1', expect.any(String));
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?weekOffset=1&referenceWeekStartDate=2026-12-14&hostingOccasion=occ-1&hostingSheet=setup'
      );
    });
  });

  it('shows locked message and Back to hosting on 409 (Chosen -> Overview, Cancelled -> Planner)', async () => {
    mocks.setSearchParams(
      'hostingOccasion=occ-1&intent=addDish&returnTo=overview&weekOffset=0&referenceWeekStartDate=2026-12-14'
    );
    mocks.getHostingOverview
      .mockResolvedValueOnce({
        id: 'occ-1',
        status: 'open',
        version: 1,
        title: "Grandma's Birthday",
        supperDate: '2026-12-19',
        canShare: true,
        shortlist: [],
        tally: [],
        myVotes: {},
        participants: [],
        headcount: 2,
        portions: 2,
      })
      .mockResolvedValueOnce({
        id: 'occ-1',
        status: 'chosen',
        version: 2,
        title: "Grandma's Birthday",
        supperDate: '2026-12-19',
        canShare: true,
        shortlist: [],
        tally: [],
        myVotes: {},
        participants: [],
        headcount: 2,
        portions: 2,
      });
    mocks.addHostingCandidate.mockRejectedValue({ responseStatusCode: 409 });

    render(<RecipesExperience />);
    await waitFor(() =>
      expect(screen.getByTestId('hosting-add-dish-banner')).toHaveTextContent(
        "Adding to Grandma's Birthday · Sat, Dec 19"
      )
    );

    fireEvent.click(screen.getByText('Homemade Lasagna'));
    await waitFor(() => expect(screen.getByTestId('mock-recipe-detail')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('mock-select-recipe'));

    await waitFor(() => {
      expect(
        screen.getAllByText("Menu ideas for Grandma's Birthday are locked.").length
      ).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByTestId('hosting-add-dish-back'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?weekOffset=0&referenceWeekStartDate=2026-12-14&hostingOccasion=occ-1&hostingSheet=overview'
    );
  });

  it('shows graceful Back to Planner on 404 and Cancelled 409', async () => {
    mocks.setSearchParams(
      'hostingOccasion=occ-missing&intent=addDish&returnTo=setup&weekOffset=2&referenceWeekStartDate=2026-12-14'
    );
    mocks.getHostingOverview.mockRejectedValueOnce({ responseStatusCode: 404 });

    const { unmount } = render(<RecipesExperience />);
    await waitFor(() => {
      expect(screen.getByTestId('hosting-add-dish-banner')).toHaveTextContent(
        'This hosting occasion could not be found.'
      );
    });
    fireEvent.click(screen.getByTestId('hosting-add-dish-back'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?weekOffset=2&referenceWeekStartDate=2026-12-14'
    );
    unmount();

    mocks.push.mockClear();
    mocks.setSearchParams(
      'hostingOccasion=occ-cancelled&intent=addDish&returnTo=overview&weekOffset=2&referenceWeekStartDate=2026-12-14'
    );
    mocks.getHostingOverview.mockResolvedValueOnce({
      id: 'occ-cancelled',
      status: 'cancelled',
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 2,
      portions: 2,
    });
    render(<RecipesExperience />);
    await waitFor(() => {
      expect(screen.getByTestId('hosting-add-dish-banner')).toHaveTextContent(
        "Menu ideas for Grandma's Birthday are locked."
      );
    });
    fireEvent.click(screen.getByTestId('hosting-add-dish-back'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?weekOffset=2&referenceWeekStartDate=2026-12-14'
    );
  });

  it('allows adding a dish when the hosting occasion is Chosen', async () => {
    mocks.setSearchParams(
      'hostingOccasion=occ-chosen&intent=addDish&returnTo=overview&weekOffset=0&referenceWeekStartDate=2026-12-14'
    );
    mocks.getHostingOverview.mockResolvedValueOnce({
      id: 'occ-chosen',
      status: 'chosen',
      chosenRecipeId: 'r-1',
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: true,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 2,
      portions: 2,
    });
    mocks.addHostingCandidate.mockResolvedValueOnce({ id: 'occ-chosen', version: 3 });

    render(<RecipesExperience />);

    await waitFor(() => {
      expect(screen.getByTestId('hosting-add-dish-banner')).toHaveTextContent(
        "Adding to Grandma's Birthday · Sat, Dec 19"
      );
    });

    fireEvent.click(await screen.findByText('Homemade Lasagna'));
    await waitFor(() => {
      expect(screen.getByTestId('mock-select-recipe')).toHaveTextContent(
        "Add to Grandma's Birthday"
      );
    });
    fireEvent.click(screen.getByTestId('mock-select-recipe'));

    await waitFor(() => {
      expect(mocks.addHostingCandidate).toHaveBeenCalledWith(
        'occ-chosen',
        'rec-1',
        expect.any(String)
      );
    });
  });
});
