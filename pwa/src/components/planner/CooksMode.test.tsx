import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('next/image', () => ({
  default: ({ fill: _fill, priority: _priority, unoptimized: _unoptimized, ...props }: any) => (
    <img {...props} alt={props.alt} />
  ),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
    button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAnimation: () => ({ start: vi.fn() }),
}));

const layoutMocks = vi.hoisted(() => ({ stacked: true }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => layoutMocks.stacked }));

const preparationMocks = vi.hoisted(() => ({ prepareSupper: vi.fn() }));
vi.mock('@/lib/api/supper-servings', () => preparationMocks);

const routerMocks = vi.hoisted(() => ({ push: vi.fn() }));
const cookingMocks = vi.hoisted(() => ({ markCooked: vi.fn(), confirmPreparation: vi.fn() }));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: { getState: () => cookingMocks, subscribe: () => () => {} },
  selectTodayState: (s: any) => s,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMocks,
  usePathname: () => '/recipes',
}));

vi.mock('@/locales', () => ({
  getLocale: () => 'en',
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce(
      (value, [key, replacement]) => value.replace(`{{${key}}}`, String(replacement)),
      fallback
    ),
}));

vi.mock('@/components/ui/SolarLoader', () => ({
  SolarLoader: () => <div>Loading...</div>,
}));

vi.mock('@/lib/imageUtils', () => ({
  getImageUrl: (value: string) => value,
}));

const getIngredientProjectionMock = vi.fn();
const getRecipeMock = vi.fn();
const updateRecipeMock = vi.fn();
const saveRecipeImportIssueMock = vi.fn();
const resolveRecipeImportIssueMock = vi.fn();

vi.mock('@/lib/api/recipes', () => ({
  getRecipe: (...args: any[]) => getRecipeMock(...args),
  getIngredientProjection: (...args: any[]) => getIngredientProjectionMock(...args),
  updateRecipe: (...args: any[]) => updateRecipeMock(...args),
  saveRecipeImportIssue: (...args: any[]) => saveRecipeImportIssueMock(...args),
  resolveRecipeImportIssue: (...args: any[]) => resolveRecipeImportIssueMock(...args),
}));

vi.mock('@/components/recipes/RecipeDetailSheet', () => ({
  RecipeDetailSheet: ({ recipeId }: { recipeId: string }) => (
    <div data-testid="recipe-detail-sheet">Recipe Detail for {recipeId}</div>
  ),
}));

import { CooksMode } from './CooksMode';
import { resetCooksModeApiMocks, setCookingView } from './cooks-mode/__tests__/fixtures';

describe('CooksMode', () => {
  beforeEach(() => {
    resetCooksModeApiMocks({
      layoutMocks,
      preparationMocks,
      routerMocks,
      cookingMocks,
      getRecipeMock,
      getIngredientProjectionMock,
      updateRecipeMock,
      saveRecipeImportIssueMock,
      resolveRecipeImportIssueMock,
    });
  });

  it('replaces an unavailable cooking photo with the existing neutral fallback', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'missing-photo',
      name: 'Pasta',
      ingredients: [],
      recipeInstructions: ['Serve.'],
    });
    render(
      <CooksMode
        recipe={{ id: 'missing-photo', name: 'Pasta', image: '/missing-hero.jpg' }}
        onClose={vi.fn()}
      />
    );
    const photo = within(await screen.findByTestId('cooks-mode-photo')).getByRole('img');
    fireEvent.error(photo);
    expect(within(screen.getByTestId('cooks-mode-photo')).queryByRole('img')).toBeNull();
    expect(screen.getByTestId('close-cooks-mode')).toBeVisible();
  });

  it('locks body scroll while mounted and restores previous overflow on unmount', async () => {
    document.body.style.overflow = 'auto';
    getRecipeMock.mockResolvedValue({
      id: 'scroll-lock',
      name: 'Pasta',
      ingredients: [],
      recipeInstructions: ['Serve.'],
    });
    const view = render(
      <CooksMode recipe={{ id: 'scroll-lock', name: 'Pasta', image: '' }} onClose={vi.fn()} />
    );
    await screen.findByTestId('cooks-mode-overlay');
    expect(document.body.style.overflow).toBe('hidden');
    view.unmount();
    expect(document.body.style.overflow).toBe('auto');
  });

  it('acquires a screen wake lock while open, re-acquires on visibilitychange, and releases on unmount', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    const sentinel = { released: false, release };
    const request = vi.fn().mockResolvedValue(sentinel);
    const originalWakeLock = (navigator as { wakeLock?: unknown }).wakeLock;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    try {
      getRecipeMock.mockResolvedValue({
        id: 'wake-lock',
        name: 'Pasta',
        ingredients: [],
        recipeInstructions: ['Serve.'],
      });
      const view = render(
        <CooksMode recipe={{ id: 'wake-lock', name: 'Pasta', image: '' }} onClose={vi.fn()} />
      );
      await screen.findByTestId('cooks-mode-overlay');
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith('screen');

      sentinel.released = true;
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));

      view.unmount();
      await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    } finally {
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: originalWakeLock,
      });
    }
  });

  it('releases a screen wake lock that resolves after Cook Mode unmounts', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    let resolveRequest!: (value: { released: boolean; release: typeof release }) => void;
    const request = vi.fn(
      () =>
        new Promise<{ released: boolean; release: typeof release }>((resolve) => {
          resolveRequest = resolve;
        })
    );
    const originalWakeLock = (navigator as { wakeLock?: unknown }).wakeLock;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    try {
      getRecipeMock.mockResolvedValue({
        id: 'wake-lock-race',
        name: 'Pasta',
        ingredients: [],
        recipeInstructions: ['Serve.'],
      });
      const view = render(
        <CooksMode recipe={{ id: 'wake-lock-race', name: 'Pasta', image: '' }} onClose={vi.fn()} />
      );
      await screen.findByTestId('cooks-mode-overlay');
      expect(request).toHaveBeenCalledTimes(1);

      view.unmount();
      resolveRequest({ released: false, release });
      await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    } finally {
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: originalWakeLock,
      });
    }
  });

  it('degrades silently when navigator.wakeLock is absent or rejects', async () => {
    const originalWakeLock = (navigator as { wakeLock?: unknown }).wakeLock;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: undefined,
    });

    try {
      getRecipeMock.mockResolvedValue({
        id: 'wake-lock-absent',
        name: 'Pasta',
        ingredients: [],
        recipeInstructions: ['Serve.'],
      });
      const absentView = render(
        <CooksMode
          recipe={{ id: 'wake-lock-absent', name: 'Pasta', image: '' }}
          onClose={vi.fn()}
        />
      );
      expect(await screen.findByTestId('cooks-mode-overlay')).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      absentView.unmount();

      const request = vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: { request },
      });

      getRecipeMock.mockResolvedValue({
        id: 'wake-lock-rejected',
        name: 'Pasta',
        ingredients: [],
        recipeInstructions: ['Serve.'],
      });
      render(
        <CooksMode
          recipe={{ id: 'wake-lock-rejected', name: 'Pasta', image: '' }}
          onClose={vi.fn()}
        />
      );
      expect(await screen.findByTestId('cooks-mode-overlay')).toBeVisible();
      expect(request).toHaveBeenCalledWith('screen');
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: originalWakeLock,
      });
    }
  });

  it('renders a slim mobile hero, single-row Ingredients · portions heading, and toggles Original/Planned amounts while keeping checks', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'fajitas',
      name: 'Chicken Fajitas',
      servings: 2,
      ingredients: ['1 pound boneless, skinless chicken breasts', 'Salt to taste'],
      recipeInstructions: ['Cook 1 pound chicken.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'fajitas',
      supperDate: '2026-12-13',
      baseServings: 2,
      targetServings: 4,
      factor: 2,
      status: 'scaled',
      lines: [
        {
          originalText: '1 pound boneless, skinless chicken breasts',
          name: 'boneless, skinless chicken breasts',
          quantity: 2,
          unitText: 'pound',
          status: 'scaled',
        },
        {
          originalText: 'Salt to taste',
          name: 'Salt',
          quantity: null,
          status: 'unquantified',
        },
      ],
      instructionProjection: {
        sections: [
          {
            steps: [
              {
                text: 'Cook 2 pounds chicken.',
                originalText: 'Cook 1 pound chicken.',
              },
            ],
          },
        ],
      },
    });

    render(
      <CooksMode
        recipe={{ id: 'fajitas', name: 'Chicken Fajitas', image: '' }}
        ingredientContext={{ supperDate: '2026-12-13', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText('2 pound boneless, skinless chicken breasts')).toBeVisible();
    expect(screen.getByTestId('cooks-mode-hero')).toHaveClass(
      'grid-rows-[minmax(9.25rem,auto)_auto]'
    );
    expect(screen.getByTestId('cooks-mode-photo')).toHaveClass('min-h-36');
    expect(screen.queryByTestId('cooking-context-chip')).toBeNull();
    expect(screen.queryByTestId('cooks-mode-step-indicator')).toBeNull();
    expect(screen.queryByText(/Check off your ingredients/i)).toBeNull();

    const heading = screen.getByRole('heading', { name: /Ingredients/ });
    const portionContext = within(heading).getByTestId('cooking-portion-context');
    expect(portionContext).toHaveTextContent('4 portions');
    expect(portionContext.textContent).not.toMatch(/Dec|December|Sunday|2026/);

    const chickenToggle = screen
      .getAllByTestId('ingredient-toggle')
      .find((el) => el.textContent?.includes('chicken breasts'));
    expect(chickenToggle).toBeDefined();
    fireEvent.click(chickenToggle!);
    expect(chickenToggle).toHaveAttribute('aria-checked', 'true');

    const pill = screen.getByTestId('cooks-mode-amounts-toggle');
    expect(pill).toHaveAttribute('aria-pressed', 'false');
    expect(pill).toHaveTextContent('Original');
    expect(pill.querySelector('span')).toHaveClass('bg-white', 'border-hearth-line');

    fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-pressed', 'true');
    expect(pill).toHaveTextContent('Planned');
    expect(pill.querySelector('span')).toHaveClass('bg-terracotta-50', 'border-hearth-line');
    expect(screen.getByText('1 pound boneless, skinless chicken breasts')).toBeVisible();
    expect(portionContext).toHaveTextContent('2 portions');

    const updatedChickenToggle = screen
      .getAllByTestId('ingredient-toggle')
      .find((el) => el.textContent?.includes('chicken breasts'));
    expect(updatedChickenToggle).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Cook 1 pound chicken.')).toBeVisible();

    const stepPill = within(screen.getByTestId('cooks-mode-header-controls')).getByTestId(
      'cooks-mode-amounts-toggle'
    );
    expect(stepPill).toHaveAttribute('aria-pressed', 'true');
    expect(stepPill).toHaveTextContent('Planned');

    fireEvent.click(stepPill);
    expect(await screen.findByText('Cook 2 pounds chicken.')).toBeVisible();
    expect(stepPill).toHaveAttribute('aria-pressed', 'false');
    expect(stepPill).toHaveTextContent('Original');
    expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('4 portions');
  });

  it('hides the amounts pill on unscaled recipes and on unscaled steps', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'unscaled-recipe',
      name: 'Soup',
      servings: 4,
      ingredients: ['400 g tomatoes'],
      recipeInstructions: ['Simmer tomatoes.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'unscaled-recipe',
      supperDate: '2026-12-13',
      baseServings: 4,
      targetServings: 4,
      factor: 1,
      status: 'exact',
      lines: [
        {
          originalText: '400 g tomatoes',
          name: 'tomatoes',
          quantity: 400,
          unitText: 'g',
          status: 'exact',
        },
      ],
    });

    const unscaledView = render(
      <CooksMode
        recipe={{ id: 'unscaled-recipe', name: 'Soup', image: '' }}
        ingredientContext={{ supperDate: '2026-12-13', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('400 g tomatoes')).toBeVisible();
    expect(screen.queryByTestId('cooks-mode-amounts-toggle')).toBeNull();
    unscaledView.unmount();

    getRecipeMock.mockResolvedValue({
      id: 'scaled-ingredients-only',
      name: 'Tomatoes',
      servings: 2,
      ingredients: ['200 g tomatoes'],
      recipeInstructions: ['Simmer 200 g tomatoes.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'scaled-ingredients-only',
      supperDate: '2026-12-13',
      baseServings: 2,
      targetServings: 4,
      factor: 2,
      status: 'scaled',
      lines: [
        {
          originalText: '200 g tomatoes',
          name: 'tomatoes',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
        },
      ],
      instructionProjection: {},
    });

    render(
      <CooksMode
        recipe={{ id: 'scaled-ingredients-only', name: 'Tomatoes', image: '' }}
        ingredientContext={{ supperDate: '2026-12-13', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('400 g tomatoes')).toBeVisible();
    expect(screen.getByTestId('cooks-mode-amounts-toggle')).toBeVisible();

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Simmer 200 g tomatoes.')).toBeVisible();
    expect(screen.queryByTestId('cooks-mode-amounts-toggle')).toBeNull();
  });

  it('opens md+ directly in the Open Cookbook Spread with photo, live ingredients, disabled Back at Step 1, and single unified Original pill', async () => {
    layoutMocks.stacked = false;
    setCookingView('step-by-step');
    getRecipeMock.mockResolvedValue({
      id: 'spread-recipe',
      name: 'Chicken Fajitas',
      image: '/img/fajitas.jpg',
      servings: 2,
      ingredients: ['1 pound chicken'],
      recipeInstructions: ['Cook 1 pound chicken.', 'Serve warm.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'spread-recipe',
      supperDate: '2026-12-13',
      baseServings: 2,
      targetServings: 4,
      factor: 2,
      status: 'scaled',
      lines: [
        {
          originalText: '1 pound chicken',
          name: 'chicken',
          quantity: 2,
          unitText: 'pound',
          status: 'scaled',
        },
      ],
      instructionProjection: {
        validatedUses: 1,
        uncertainUses: 0,
        sections: [
          {
            steps: [
              {
                text: 'Cook 2 pounds chicken.',
                originalText: 'Cook 1 pound chicken.',
                projectedSpans: [{ start: 5, end: 13, kind: 'scaled' }],
                originalSpans: [{ start: 5, end: 12 }],
              },
              {
                text: 'Serve warm.',
                originalText: 'Serve warm.',
                projectedSpans: [],
                originalSpans: [],
              },
            ],
          },
        ],
      },
    });

    render(
      <CooksMode
        recipe={{ id: 'spread-recipe', name: 'Chicken Fajitas', image: '/img/fajitas.jpg' }}
        ingredientContext={{ supperDate: '2026-12-13', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText('2 pound chicken')).toBeVisible();
    expect(screen.getByTestId('cooks-mode-step-text')).toHaveTextContent('Cook 2 pounds chicken.');
    expect(screen.getByTestId('cooks-mode-photo')).toBeVisible();
    expect(screen.getByTestId('cooks-mode-step-prev')).toBeDisabled();
    expect(screen.queryByTestId('cooks-mode-ingredients-peek')).toBeNull();
    expect(screen.getAllByTestId('cooks-mode-amounts-toggle')).toHaveLength(1);

    fireEvent.click(screen.getByTestId('cooks-mode-amounts-toggle'));
    expect(screen.getByText('1 pound chicken')).toBeVisible();
    expect(screen.getByTestId('cooks-mode-step-text')).toHaveTextContent('Cook 1 pound chicken.');
  });

  it('opens mobile peekable Ingredients sheet in All steps and Step by step, restores focus on Escape/backdrop/X, and hides peek while editing', async () => {
    layoutMocks.stacked = true;
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'mobile-peek-recipe',
      name: 'Pasta',
      contentSchemaVersion: 2,
      ingredients: ['200 g pasta', '1 tbsp oil'],
      instructionSections: [
        {
          id: 'sec-1',
          name: null,
          steps: [
            { id: 's1', text: 'Boil water.', textRevision: 'r1' },
            { id: 's2', text: 'Cook pasta.', textRevision: 'r2' },
          ],
        },
      ],
      recipeInstructions: ['Boil water.', 'Cook pasta.'],
    });

    render(
      <CooksMode
        recipe={{ id: 'mobile-peek-recipe', name: 'Pasta', image: '' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText('200 g pasta')).toBeVisible();
    fireEvent.click(screen.getAllByTestId('ingredient-toggle')[0]!);
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await screen.findByTestId('all-steps-recipe-list');

    const peekTrigger = screen.getByTestId('cooks-mode-ingredients-peek');
    expect(peekTrigger).toHaveTextContent('Ingredients');
    expect(peekTrigger).not.toHaveTextContent('1/2');
    peekTrigger.focus();
    fireEvent.click(peekTrigger);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getAllByTestId('ingredient-toggle')[0]).toHaveAttribute(
      'aria-checked',
      'true'
    );
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(peekTrigger).toHaveFocus();

    fireEvent.click(screen.getByTestId('cooking-view-step-by-step'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(screen.getByTestId('cooks-mode-step-text')).toHaveTextContent('Cook pasta.');

    const stepPrev = screen.getByTestId('cooks-mode-step-prev');
    expect(stepPrev).toBeEnabled();
    expect(stepPrev).toHaveTextContent('Back');

    const stepPeek = screen.getByTestId('cooks-mode-ingredients-peek');
    expect(stepPeek).toHaveTextContent('');
    expect(stepPeek).toHaveAccessibleName('Ingredients');
    stepPeek.focus();
    fireEvent.click(stepPeek);
    const stepDialog = await screen.findByRole('dialog');
    fireEvent.click(within(stepDialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(stepPeek).toHaveFocus();
    expect(screen.getByTestId('cooks-mode-step-text')).toHaveTextContent('Cook pasta.');

    fireEvent.click(stepPeek);
    const backdrop = (await screen.findByRole('dialog')).parentElement!;
    fireEvent.click(backdrop);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
    expect(screen.queryByTestId('cooks-mode-ingredients-peek')).toBeNull();
  });

  it('renders a single cooking-portion-context while the mobile Ingredients sheet is open', async () => {
    layoutMocks.stacked = true;
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'mobile-portion-dedupe',
      name: 'Pasta',
      contentSchemaVersion: 2,
      ingredients: ['200 g pasta'],
      recipeInstructions: ['Boil water.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'mobile-portion-dedupe',
      supperDate: '2026-12-13',
      context: 'proposed',
      baseServings: 2,
      targetServings: 4,
      factor: 2,
      status: 'scaled',
      lines: [{ name: 'pasta', displayText: '400 g pasta', status: 'scaled' }],
    });

    render(
      <CooksMode
        recipe={{ id: 'mobile-portion-dedupe', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-12-13', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText('400 g pasta')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await screen.findByTestId('all-steps-recipe-list');
    expect(screen.getAllByTestId('cooking-portion-context')).toHaveLength(1);

    fireEvent.click(screen.getByTestId('cooks-mode-ingredients-peek'));
    await screen.findByRole('dialog');
    const portionNodes = screen.getAllByTestId('cooking-portion-context');
    expect(portionNodes).toHaveLength(1);
    expect(portionNodes[0]).toHaveTextContent('4 portions');
  });
});
