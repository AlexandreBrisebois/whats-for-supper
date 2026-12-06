import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CooksMode } from './CooksMode';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore } from '@/store/weekStore';
import { useFamilyStore } from '@/store/familyStore';
import type { SupperDish } from '@/lib/planner/supperPlan';

const mockGetRecipe = vi.fn();
const mockGetIngredientProjection = vi.fn();
const mockPrepareSupper = vi.fn();
const mockMarkCooked = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/lib/api/recipes', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/recipes')>('@/lib/api/recipes');
  return {
    ...actual,
    getRecipe: (...args: unknown[]) => mockGetRecipe(...args),
    getIngredientProjection: (...args: unknown[]) => mockGetIngredientProjection(...args),
  };
});

vi.mock('@/lib/api/supper-servings', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/supper-servings')>(
    '@/lib/api/supper-servings'
  );
  return {
    ...actual,
    prepareSupper: (...args: unknown[]) => mockPrepareSupper(...args),
  };
});

const OCC_ID = '11111111-1111-1111-1111-111111111111';
const LASAGNA_ID = '22222222-2222-2222-2222-222222222222';
const CAESAR_ID = '33333333-3333-3333-3333-333333333333';
const TIRAMISU_ID = '44444444-4444-4444-4444-444444444444';
const SUPPER_DATE = '2026-10-17';

const makeRecipe = (id: string, name: string, ingredients: string[], steps: string[]) => ({
  id,
  name,
  description: '',
  imageUrl: '',
  totalTime: '30m',
  rating: 0,
  ingredients,
  recipeInstructions: steps,
  sourceType: 'synthesized' as const,
  canReimport: false,
  imageCount: 0,
  finishedDishIndex: -1,
  isReady: true,
});

const makeProjection = (recipeId: string, ingredients: string[], dishPreparation: any = null) => ({
  recipeId,
  contentRevision: `rev-${recipeId}`,
  contextKey: `ctx-${recipeId}`,
  supperDate: SUPPER_DATE,
  context: 'assigned' as const,
  occurrenceId: OCC_ID,
  baseServings: 4,
  targetServings: 4,
  factor: 1,
  servingVersion: 'sv-1',
  preparationPlanToken: 'v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  preparationServingVersion: 'A'.repeat(64),
  preparation: null,
  dishPreparation,
  version: `v-${recipeId}`,
  editable: true,
  status: 'scaled' as const,
  lines: ingredients.map((text) => ({
    originalText: text,
    displayText: text,
    name: text,
    quantity: 1,
    unitText: null,
    status: 'scaled' as const,
    issues: [],
  })),
});

const seedSupper = (dishes: SupperDish[]) => {
  useWeekStore.setState({
    schedule: [
      {
        day: 'Saturday',
        date: SUPPER_DATE,
        plan: { kind: 'meal', dishes },
        recipe: dishes[0]?.recipe ?? null,
        status: 0,
        occurrenceId: OCC_ID,
        preparation: null,
        nonCooking: null,
      } as any,
    ],
    markCooked: mockMarkCooked,
  });
};

const seedHostingSupper = (dishes: SupperDish[]) => {
  useWeekStore.setState({
    schedule: [
      {
        day: 'Saturday',
        date: SUPPER_DATE,
        plan: {
          kind: 'hosting',
          occasionId: 'occ-1',
          title: 'Dinner Party',
          status: 'chosen',
          canShare: true,
          votedCount: 2,
          voterCount: 2,
          headcount: 4,
          dishes,
        },
        recipe: dishes[0]?.recipe ?? null,
        status: 0,
        occurrenceId: OCC_ID,
        preparation: null,
        nonCooking: null,
      } as any,
    ],
    markCooked: mockMarkCooked,
  });
};

describe('CooksMode multi-dish cooking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    usePlannerStore.setState({ cookProgress: {} });
    useFamilyStore.setState({
      selectedFamilyMemberId: 'member-1',
      familyMembers: [{ id: 'member-1', name: 'Alex', cookingViewMode: 'step-by-step' } as any],
    });
    mockMarkCooked.mockResolvedValue(undefined);
    mockGetRecipe.mockImplementation(async (id: string) => {
      if (id === LASAGNA_ID)
        return makeRecipe(LASAGNA_ID, 'Homemade Lasagna', ['400g pasta'], ['Boil pasta', 'Bake']);
      if (id === CAESAR_ID)
        return makeRecipe(CAESAR_ID, 'Caesar Salad', ['1 head romaine'], ['Chop romaine', 'Toss']);
      return makeRecipe(TIRAMISU_ID, 'Tiramisu', ['250g mascarpone'], ['Layer', 'Chill']);
    });
    mockGetIngredientProjection.mockImplementation(async (id: string) => {
      if (id === LASAGNA_ID) return makeProjection(LASAGNA_ID, ['400g pasta']);
      if (id === CAESAR_ID) return makeProjection(CAESAR_ID, ['1 head romaine']);
      return makeProjection(TIRAMISU_ID, ['250g mascarpone']);
    });
  });

  const threeDishes: SupperDish[] = [
    {
      role: 'main',
      recipe: { id: LASAGNA_ID, name: 'Homemade Lasagna', image: '' },
      preparation: null,
    },
    { role: 'side', recipe: { id: CAESAR_ID, name: 'Caesar Salad', image: '' }, preparation: null },
    {
      role: 'dessert',
      recipe: { id: TIRAMISU_ID, name: 'Tiramisu', image: '' },
      preparation: {
        preparedOn: '2026-10-16' as any,
        preparedAtUtc: new Date('2026-10-16T18:00:00Z'),
      },
    },
  ];

  it('shows Dishes · 3, switches dishes preserving step position and gathered checks, and omits Dishes for undated/1-dish', async () => {
    seedSupper(threeDishes);
    const { unmount } = render(
      <CooksMode
        recipe={{ id: LASAGNA_ID, name: 'Homemade Lasagna', image: '' }}
        ingredientContext={{ context: 'assigned', supperDate: SUPPER_DATE, occurrenceId: OCC_ID }}
        onClose={vi.fn()}
      />
    );

    const dishesBtn = await screen.findByTestId('cooks-mode-dishes-btn');
    expect(dishesBtn).toHaveTextContent('Dishes · 3');

    // Check off Lasagna ingredient and advance to step 1
    fireEvent.click(screen.getByText('400g pasta'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await screen.findByText('Boil pasta');

    // Open Dishes sheet -> Lasagna has aria-current="true"
    fireEvent.click(dishesBtn);
    const lasagnaOption = await screen.findByTestId(`cooks-mode-dish-option-${LASAGNA_ID}`);
    expect(lasagnaOption).toHaveAttribute('aria-current', 'true');
    expect(screen.getByTestId(`cooks-mode-dish-option-${TIRAMISU_ID}`)).toHaveTextContent(
      'Prepared'
    );

    // Switch to Caesar Salad
    fireEvent.click(screen.getByTestId(`cooks-mode-dish-option-${CAESAR_ID}`));
    await screen.findByText('1 head romaine');

    // Switch back to Lasagna -> step 1 preserved and ingredient check preserved
    fireEvent.click(screen.getByTestId('cooks-mode-dishes-btn'));
    fireEvent.click(await screen.findByTestId(`cooks-mode-dish-option-${LASAGNA_ID}`));
    await screen.findByText('Boil pasta');
    fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
    const pastaBtn = (await screen.findByText('400g pasta')).closest('button');
    expect(pastaBtn).toHaveAttribute('aria-checked', 'true');

    unmount();

    // Undated cooking omits Dishes button
    render(
      <CooksMode
        recipe={{ id: LASAGNA_ID, name: 'Homemade Lasagna', image: '' }}
        onClose={vi.fn()}
      />
    );
    await screen.findByText('400g pasta');
    expect(screen.queryByTestId('cooks-mode-dishes-btn')).not.toBeInTheDocument();
  });

  it('shows remaining dishes + Leave for now after completing a dish with siblings left', async () => {
    seedSupper(threeDishes);
    mockPrepareSupper.mockResolvedValue({
      occurrenceId: OCC_ID,
      recipeId: CAESAR_ID,
      supperDate: SUPPER_DATE,
      dishPreparation: { preparedOn: '2026-10-17', preparedAtUtc: '2026-10-17T12:00:00Z' },
      alreadyPrepared: false,
      preparation: null,
    });
    const onClose = vi.fn();

    render(
      <CooksMode
        recipe={{ id: CAESAR_ID, name: 'Caesar Salad', image: '' }}
        ingredientContext={{ context: 'assigned', supperDate: SUPPER_DATE, occurrenceId: OCC_ID }}
        onClose={onClose}
      />
    );

    await screen.findByText('1 head romaine');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next')); // step 1
    fireEvent.click(screen.getByTestId('cooks-mode-step-next')); // step 2
    fireEvent.click(screen.getByTestId('cooks-mode-step-next')); // Cooked

    const remainingSheet = await screen.findByTestId('cooks-mode-post-dish-sheet');
    expect(remainingSheet).toHaveTextContent('Homemade Lasagna');
    expect(remainingSheet).not.toHaveTextContent('Tiramisu'); // already prepared

    fireEvent.click(screen.getByTestId('cooks-mode-leave-for-now'));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows already cooked notice when prepareSupper returns alreadyPrepared: true', async () => {
    seedSupper(threeDishes);
    mockPrepareSupper.mockResolvedValue({
      occurrenceId: OCC_ID,
      recipeId: CAESAR_ID,
      supperDate: SUPPER_DATE,
      dishPreparation: { preparedOn: '2026-10-17', preparedAtUtc: '2026-10-17T12:00:00Z' },
      alreadyPrepared: true,
      preparation: null,
    });

    render(
      <CooksMode
        recipe={{ id: CAESAR_ID, name: 'Caesar Salad', image: '' }}
        ingredientContext={{ context: 'assigned', supperDate: SUPPER_DATE, occurrenceId: OCC_ID }}
        onClose={vi.fn()}
      />
    );

    await screen.findByText('1 head romaine');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));

    const sheet = await screen.findByTestId('cooks-mode-post-dish-sheet');
    expect(sheet).toHaveTextContent('Caesar Salad is already cooked');
  });

  it('falls back to undated markCooked when dish was removed elsewhere without entering 409 review loop', async () => {
    seedSupper(threeDishes);
    mockPrepareSupper.mockRejectedValue({ responseStatusCode: 409 });

    render(
      <CooksMode
        recipe={{ id: CAESAR_ID, name: 'Caesar Salad', image: '' }}
        ingredientContext={{ context: 'assigned', supperDate: SUPPER_DATE, occurrenceId: OCC_ID }}
        onClose={vi.fn()}
      />
    );

    await screen.findByText('1 head romaine');

    // Another phone removes Caesar Salad from Saturday's supper
    act(() => {
      seedSupper([threeDishes[0]!, threeDishes[2]!]);
    });

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));

    await waitFor(() => expect(mockMarkCooked).toHaveBeenCalledWith(CAESAR_ID));
    const sheet = await screen.findByTestId('cooks-mode-post-dish-sheet');
    expect(sheet).toHaveTextContent(/Caesar Salad was removed from/i);
    expect(sheet).toHaveTextContent('Homemade Lasagna');
    expect(screen.queryByTestId('preparation-review')).not.toBeInTheDocument();
  });

  it('traps/returns focus, dismisses Dishes sheet on Escape, and falls back on broken dish thumbnails', async () => {
    const dishesWithImages: SupperDish[] = [
      {
        role: 'main',
        recipe: { id: LASAGNA_ID, name: 'Homemade Lasagna', image: '/lasagna.jpg' },
        preparation: null,
      },
      {
        role: 'side',
        recipe: { id: CAESAR_ID, name: 'Caesar Salad', image: '/broken-caesar.jpg' },
        preparation: null,
      },
    ];
    seedSupper(dishesWithImages);

    render(
      <CooksMode
        recipe={{ id: LASAGNA_ID, name: 'Homemade Lasagna', image: '/lasagna.jpg' }}
        ingredientContext={{ context: 'assigned', supperDate: SUPPER_DATE, occurrenceId: OCC_ID }}
        onClose={vi.fn()}
      />
    );

    const trigger = await screen.findByTestId('cooks-mode-dishes-btn');
    trigger.focus();
    fireEvent.click(trigger);

    const sheet = screen.getByTestId('cooks-mode-dishes-sheet');
    expect(sheet.className).toContain('pb-[calc(1.25rem+env(safe-area-inset-bottom))]');
    expect(sheet.className).not.toContain('safe-bottom');
    const caesarOption = screen.getByTestId(`cooks-mode-dish-option-${CAESAR_ID}`);
    const brokenImg = caesarOption.querySelector('img');
    expect(brokenImg).not.toBeNull();
    fireEvent.error(brokenImg!);
    expect(caesarOption.querySelector('img')).toBeNull();
    expect(caesarOption.querySelector('svg')).not.toBeNull();

    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(screen.queryByTestId('cooks-mode-dishes-sheet')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it('switches dishes and offers remaining dishes on a chosen multi-dish hosting plan', async () => {
    seedHostingSupper(threeDishes);
    mockPrepareSupper.mockResolvedValue({
      supperDate: SUPPER_DATE,
      occurrenceId: OCC_ID,
      recipeId: CAESAR_ID,
      preparedAtUtc: '2026-10-17T20:00:00Z',
    });

    render(
      <CooksMode
        recipe={{ id: LASAGNA_ID, name: 'Homemade Lasagna', image: '' }}
        ingredientContext={{ context: 'assigned', supperDate: SUPPER_DATE, occurrenceId: OCC_ID }}
        onClose={vi.fn()}
      />
    );

    const dishesBtn = await screen.findByTestId('cooks-mode-dishes-btn');
    expect(dishesBtn).toHaveTextContent('Dishes · 3');
    fireEvent.click(dishesBtn);

    expect(screen.getByTestId('cooks-mode-dishes-sheet')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`cooks-mode-dish-option-${CAESAR_ID}`));

    await screen.findByText('1 head romaine');
    expect(screen.getByTestId('cooks-mode-recipe-name')).toHaveTextContent('Caesar Salad');

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));

    const postDishSheet = await screen.findByTestId('cooks-mode-post-dish-sheet');
    expect(postDishSheet).toHaveTextContent('Homemade Lasagna');
    expect(postDishSheet).not.toHaveTextContent('Tiramisu');
  });
});
