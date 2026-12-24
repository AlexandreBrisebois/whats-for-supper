import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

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
import { usePlannerStore } from '@/store/plannerStore';
import { resetCooksModeApiMocks, setCookingView } from './cooks-mode/__tests__/fixtures';

describe('CooksMode projection', () => {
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

  it('keeps uncertain source wording readable without a routine notice or duplicate ingredients link', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'uncertain-cleanup',
      ingredients: ['200 g pasta'],
      recipeInstructions: ['Add 200 g pasta.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'uncertain-cleanup',
      factor: 2,
      targetServings: 8,
      version: 'eight',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
        },
      ],
      instructionProjection: {
        validatedUses: 0,
        uncertainUses: 1,
        sections: [
          {
            sectionId: 'section',
            steps: [{ stepId: 'step', originalText: 'Add 200 g pasta.', text: 'Add 200 g pasta.' }],
          },
        ],
      },
    });
    render(
      <CooksMode
        recipe={{ id: 'uncertain-cleanup', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('400 g pasta')).toBeVisible();
    for (const mode of ['step-by-step', 'all-steps']) {
      fireEvent.click(screen.getByTestId(`cooking-view-${mode}`));
      if (screen.queryAllByTestId('ingredient-toggle').length > 0)
        fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      expect(await screen.findByText('Add 200 g pasta.')).toBeVisible();
      expect(screen.queryByTestId('cooking-step-uncertainty')).not.toBeInTheDocument();
      expect(
        screen.queryByText(
          'Some step amounts remain as written. Review the step or consult the original recipe.'
        )
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'View adjusted ingredients' })
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('cooks-mode-step-next')).toBeEnabled();
    }
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
  });

  it('projects dated step quantities across cooking views without altering fixed metrics, keeps uncertain references quiet, and falls back cleanly when instructionProjection has no sections', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'dated-projected-steps',
      ingredients: ['200 g pasta', '1 can (400 g) tomatoes', 'Salt to taste'],
      recipeInstructions: [
        {
          name: 'Sauce',
          itemListElement: [
            {
              text: 'Add 200 g pasta and 1 can (400 g) tomatoes; bake 20 minutes at 180 °C with a pinch of herbs and salt to taste.',
            },
          ],
        },
      ],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'dated-projected-steps',
      factor: 3,
      targetServings: 6,
      version: 'six',
      status: 'scaled',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 600,
          unitText: 'g',
          status: 'scaled',
        },
        {
          originalText: '1 can (400 g) tomatoes',
          name: 'tomatoes',
          quantity: 3,
          unitText: 'cans (400 g)',
          status: 'scaled',
        },
        {
          originalText: 'Salt to taste',
          name: 'Salt to taste',
          quantity: null,
          status: 'unquantified',
        },
      ],
      instructionProjection: {
        validatedUses: 2,
        uncertainUses: 2,
        sections: [
          {
            sectionId: 'section-sauce',
            name: 'Sauce',
            steps: [
              {
                stepId: 'step-1',
                originalText:
                  'Add 200 g pasta and 1 can (400 g) tomatoes; bake 20 minutes at 180 °C with a pinch of herbs and salt to taste.',
                text: 'Add 600 g pasta and 3 cans (400 g) tomatoes; bake 20 minutes at 180 °C with a pinch of herbs and salt to taste.',
              },
            ],
          },
        ],
      },
    });
    const view = render(
      <CooksMode
        recipe={{ id: 'dated-projected-steps', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    for (const mode of ['step-by-step', 'all-steps']) {
      fireEvent.click(screen.getByTestId(`cooking-view-${mode}`));
      if (screen.queryAllByTestId('ingredient-toggle').length > 0)
        fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      expect(
        await screen.findByText(
          'Add 600 g pasta and 3 cans (400 g) tomatoes; bake 20 minutes at 180 °C with a pinch of herbs and salt to taste.'
        )
      ).toBeVisible();
      expect(screen.queryByTestId('cooking-step-uncertainty')).not.toBeInTheDocument();
      expect(screen.queryByTestId('cooking-instruction-limitation')).not.toBeInTheDocument();
    }
    view.unmount();

    usePlannerStore.setState({ cookProgress: {}, cookGathered: {} });
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'dated-fallback-steps',
      ingredients: ['200 g tomatoes'],
      recipeInstructions: [
        {
          name: 'Sauce',
          itemListElement: [{ text: 'Simmer 200 g tomatoes for 20 minutes at 180 °C.' }],
        },
      ],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'dated-fallback-steps',
      factor: 2,
      targetServings: 4,
      version: 'four',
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
        recipe={{ id: 'dated-fallback-steps', name: 'Tomatoes', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('400 g tomatoes')).toBeVisible();
    expect(screen.queryByTestId('cooking-context-chip')).toBeNull();
    expect(screen.queryByTestId('cooking-instruction-limitation')).toBeNull();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(screen.getByTestId('cooking-instruction-limitation')).toHaveTextContent(
      'Ingredients are adjusted; step amounts remain original.'
    );
    fireEvent.click(screen.getByTestId('cooking-view-all-steps'));
    const body = await screen.findByTestId('single-page-step-body-1');
    expect(body).toHaveTextContent('Simmer 200 g tomatoes for 20 minutes at 180 °C.');
    expect(body).not.toHaveTextContent('Sauce:');
  });

  it('keys duplicate undated ingredients independently and exposes checkbox role', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'duplicate-undated',
      ingredients: ['1 cup flour', '1 cup flour'],
      recipeInstructions: ['Mix flour.'],
    });
    render(
      <CooksMode recipe={{ id: 'duplicate-undated', name: 'Bread', image: '' }} onClose={vi.fn()} />
    );
    const checkboxes = await screen.findAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[0]!);
    expect(checkboxes[0]).toHaveAttribute('aria-checked', 'true');
    expect(checkboxes[1]).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText(/of \d+ ready/i)).not.toBeInTheDocument();
  });

  it('pins View Original inside hero, hides VEGGIE, and omits chip toggle when no extra notices exist', async () => {
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'hero-w12',
      name: 'Veggie Pasta',
      isVegetarian: true,
      sourceType: 'url',
      sourceUrl: 'https://example.com/pasta',
      ingredients: ['200 g pasta'],
      recipeInstructions: ['Boil pasta.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'hero-w12',
      factor: 1,
      targetServings: 4,
      version: 'v1',
      status: 'exact',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 200,
          unitText: 'g',
          status: 'exact',
        },
      ],
    });
    render(
      <CooksMode
        recipe={{ id: 'hero-w12', name: 'Veggie Pasta', image: '/pasta.jpg', isVegetarian: true }}
        dishes={[
          {
            role: 'main',
            recipe: { id: 'hero-w12', name: 'Veggie Pasta', image: '/pasta.jpg' },
          },
          {
            role: 'side',
            recipe: { id: 'salad-1', name: 'Salad', image: '' },
          },
        ]}
        ingredientContext={{
          supperDate: '2026-10-16',
          context: 'assigned',
          occurrenceId: 'occ-w12',
        }}
        onClose={vi.fn()}
      />
    );

    const originalBtn = await screen.findByTestId('cooks-mode-original');
    expect(screen.getByTestId('cooks-mode-hero')).toContainElement(originalBtn);
    expect(screen.getByTestId('cooks-mode-header-controls')).not.toContainElement(originalBtn);
    expect(screen.getByTestId('cooks-mode-header-controls')).toContainElement(
      screen.getByTestId('cooks-mode-dishes-btn')
    );
    expect(screen.queryByRole('button', { name: 'Open recipe details' })).toBeNull();
    expect(screen.getByTestId('cooks-mode-photo-open')).toHaveAccessibleName('View photo');
    expect(screen.queryByText('VEGGIE')).toBeNull();

    expect(screen.queryByTestId('cooking-context-chip')).toBeNull();
  });

  it('unblocks Check & Prep and Step 1 while assigned projection loads, never flashes unscaled amounts, and gates only Cooked', async () => {
    setCookingView('step-by-step');
    getRecipeMock.mockResolvedValue({
      id: 'pending-proj',
      ingredients: ['100 g unscaled flour'],
      recipeInstructions: ['Step 1: Boil water.', 'Step 2: Stir flour.'],
    });
    let resolveProjection!: (value: unknown) => void;
    getIngredientProjectionMock.mockReturnValue(
      new Promise((resolve) => {
        resolveProjection = resolve;
      })
    );

    render(
      <CooksMode
        recipe={{ id: 'pending-proj', name: 'Soup', image: '' }}
        ingredientContext={{
          supperDate: '2026-10-16',
          context: 'assigned',
          occurrenceId: 'occ-1',
        }}
        onClose={vi.fn()}
      />
    );

    const loadingNotice = await screen.findByTestId('cooks-mode-projection-loading');
    expect(loadingNotice).toHaveTextContent('Loading scaled amounts…');
    expect(screen.queryByText('100 g unscaled flour')).toBeNull();

    const nextBtn = screen.getByTestId('cooks-mode-step-next');
    expect(nextBtn).toBeEnabled();
    fireEvent.click(nextBtn);
    expect(await screen.findByText('Step 1: Boil water.')).toBeVisible();

    const stepNext = screen.getByTestId('cooks-mode-step-next');
    expect(stepNext).toBeEnabled();
    fireEvent.click(stepNext);
    expect(await screen.findByText('Step 2: Stir flour.')).toBeVisible();

    const gatedCooked = screen.getByTestId('cooks-mode-step-next');
    expect(gatedCooked).toBeDisabled();
    expect(gatedCooked).toHaveAttribute('aria-busy', 'true');
    expect(gatedCooked).toHaveTextContent('Cooked');

    resolveProjection({
      recipeId: 'pending-proj',
      factor: 2,
      targetServings: 4,
      version: 'v2',
      status: 'scaled',
      lines: [
        {
          originalText: '100 g unscaled flour',
          name: 'flour',
          quantity: 200,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    });

    await waitFor(() => expect(screen.getByTestId('cooks-mode-step-next')).toBeEnabled());
    expect(screen.getByTestId('cooks-mode-step-next')).not.toHaveAttribute('aria-busy');
  });

  it('omits cooked and prepped-ahead status chips in Cooks Mode (status belongs on recipe detail)', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'cooked-same-day',
      ingredients: ['200 g pasta'],
      recipeInstructions: ['Boil pasta.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'cooked-same-day',
      factor: 1,
      targetServings: 4,
      version: 'v1',
      status: 'scaled',
      preparation: { preparedOn: '2026-10-16', servings: 4 },
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 200,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    });

    const view = render(
      <CooksMode
        recipe={{ id: 'cooked-same-day', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'assigned', occurrenceId: 'occ-1' }}
        onClose={vi.fn()}
      />
    );

    await screen.findByText('200 g pasta');
    expect(screen.queryByTestId('preparation-status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dish-preparation-status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cooking-context-chip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cooking-context-details')).not.toBeInTheDocument();

    view.unmount();

    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'cooked-same-day',
      factor: 1,
      targetServings: 4,
      version: 'v1',
      status: 'scaled',
      preparation: { preparedOn: '2026-10-14', servings: 4 },
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 200,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    });

    render(
      <CooksMode
        recipe={{ id: 'cooked-same-day', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'assigned', occurrenceId: 'occ-1' }}
        onClose={vi.fn()}
      />
    );

    await screen.findByText('200 g pasta');
    expect(screen.queryByTestId('preparation-status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dish-preparation-status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cooking-context-chip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cooking-context-details')).not.toBeInTheDocument();
  });

  it('offers Retry, Show original ingredients, and Recipe details instead of a dead end when projection fails', async () => {
    setCookingView('step-by-step');
    getRecipeMock.mockResolvedValue({
      id: 'proj-error-recipe',
      ingredients: ['200 g pasta', '2 cloves garlic'],
      recipeInstructions: ['Boil pasta.'],
    });
    getIngredientProjectionMock.mockRejectedValue(new Error('409 Conflict'));

    render(
      <CooksMode
        recipe={{ id: 'proj-error-recipe', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'assigned', occurrenceId: 'occ-1' }}
        onClose={vi.fn()}
      />
    );

    const unavailable = await screen.findByTestId('cooks-mode-projection-unavailable');
    expect(unavailable).toHaveTextContent('Scaled amounts could not be confirmed yet.');
    expect(screen.queryByText('200 g pasta')).toBeNull();

    expect(screen.getByTestId('cooks-mode-projection-retry')).toHaveClass('min-h-12');
    expect(screen.getByTestId('cooks-mode-projection-details')).toHaveClass('min-h-12');
    const showOriginalBtn = screen.getByTestId('cooks-mode-show-original-ingredients');
    expect(showOriginalBtn).toHaveClass('min-h-12');

    fireEvent.click(showOriginalBtn);

    expect(await screen.findByTestId('cooks-mode-original-ingredients-notice')).toHaveTextContent(
      'Showing original recipe amounts (unscaled).'
    );
    expect(screen.getByText('200 g pasta')).toBeVisible();
    expect(screen.getByText('2 cloves garlic')).toBeVisible();
  });

  it('renders scaled spans in Hearth+underline and unscaled or Original spans in bold body ink across both views', async () => {
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'span-cues-recipe',
      ingredients: ['2 cloves garlic', '2 tbsp olive oil'],
      recipeInstructions: ['Add 2 cloves garlic and half the oil.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'span-cues-recipe',
      factor: 2,
      baseServings: 2,
      targetServings: 4,
      version: 'v-spans',
      status: 'scaled',
      lines: [
        {
          originalText: '2 cloves garlic',
          name: 'garlic',
          quantity: 4,
          unitText: 'cloves',
          status: 'scaled',
        },
        {
          originalText: '2 tbsp olive oil',
          name: 'olive oil',
          quantity: 4,
          unitText: 'tbsp',
          status: 'scaled',
        },
      ],
      instructionProjection: {
        validatedUses: 2,
        uncertainUses: 0,
        sections: [
          {
            sectionId: 'sec-1',
            name: null,
            steps: [
              {
                stepId: 'step-1',
                textRevision: 'r1',
                originalText: 'Add 2 cloves garlic and half the oil.',
                text: 'Add 4 cloves garlic and half the oil.',
                projectedSpans: [
                  { start: 4, end: 12, kind: 'scaled' },
                  { start: 24, end: 36, kind: 'unscaled' },
                ],
                originalSpans: [
                  { start: 4, end: 12 },
                  { start: 24, end: 36 },
                ],
              },
            ],
          },
        ],
      },
    });

    render(
      <CooksMode
        recipe={{ id: 'span-cues-recipe', name: 'Garlic Oil', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );

    await screen.findByText('4 cloves garlic');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));

    const allStepsBody = await screen.findByTestId('single-page-step-body-1');
    const scaledSpan = allStepsBody.querySelector('[data-span-kind="scaled"]');
    const unscaledSpan = allStepsBody.querySelector('[data-span-kind="unscaled"]');
    expect(scaledSpan).toHaveTextContent('4 cloves');
    expect(scaledSpan).toHaveClass(
      'text-hearth-ink',
      'font-bold',
      'underline',
      'decoration-current',
      'decoration-2',
      'underline-offset-4'
    );
    expect(unscaledSpan).toHaveTextContent('half the oil');
    expect(unscaledSpan).toHaveClass('font-bold', 'text-ink-body');
    expect(unscaledSpan).not.toHaveClass('text-hearth-ink');

    fireEvent.click(screen.getByTestId('cooking-view-step-by-step'));
    const focusedBody = await screen.findByTestId('cooks-mode-step-text');
    expect(focusedBody).toHaveClass('text-ink-body', 'font-normal');
    expect(focusedBody).not.toHaveClass('text-ink-muted');
    const focusedScaled = focusedBody.querySelector('[data-span-kind="scaled"]');
    expect(focusedScaled).toHaveTextContent('4 cloves');
    expect(focusedScaled).toHaveClass(
      'font-bold',
      'text-hearth-ink',
      'underline',
      'decoration-current',
      'decoration-2',
      'underline-offset-4'
    );
    expect(focusedBody.querySelector('[data-span-kind="unscaled"]')).toHaveTextContent(
      'half the oil'
    );

    fireEvent.click(screen.getByTestId('cooks-mode-amounts-toggle'));
    const originalFocusedBody = await screen.findByTestId('cooks-mode-step-text');
    expect(originalFocusedBody).toHaveTextContent('Add 2 cloves garlic and half the oil.');
    expect(originalFocusedBody.querySelector('[data-span-kind="scaled"]')).toBeNull();
    const originalSpans = originalFocusedBody.querySelectorAll('[data-span-kind="unscaled"]');
    expect(originalSpans).toHaveLength(2);
    expect(originalSpans[0]).toHaveTextContent('2 cloves');
    expect(originalSpans[1]).toHaveTextContent('half the oil');
  });

  it('shows unscaled-steps notice and hides step-header Original pill when validatedUses is 0', async () => {
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'zero-validated-uses',
      ingredients: ['200 g pasta'],
      recipeInstructions: ['Cook 200 g pasta until tender.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'zero-validated-uses',
      factor: 2,
      baseServings: 2,
      targetServings: 4,
      version: 'v-zero',
      status: 'scaled',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
        },
      ],
      instructionProjection: {
        validatedUses: 0,
        uncertainUses: 1,
        sections: [
          {
            sectionId: 'sec-1',
            name: null,
            steps: [
              {
                stepId: 'step-1',
                textRevision: 'r1',
                originalText: 'Cook 200 g pasta until tender.',
                text: 'Cook 200 g pasta until tender.',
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
        recipe={{ id: 'zero-validated-uses', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );

    await screen.findByText('400 g pasta');
    expect(screen.queryByTestId('cooking-instruction-limitation')).toBeNull();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await screen.findByTestId('single-page-step-body-1');
    expect(screen.getByTestId('cooking-instruction-limitation')).toHaveTextContent(
      'Ingredients are adjusted; step amounts remain original.'
    );
    expect(screen.queryByTestId('cooks-mode-amounts-toggle')).toBeNull();
  });

  it('persists checked ingredients in plannerStore across unmount/remount and clears on dish completion', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'persist-checks-recipe',
      ingredients: ['200 g pasta', '1 tbsp oil'],
      recipeInstructions: ['Boil pasta.'],
    });

    const firstMount = render(
      <CooksMode
        recipe={{ id: 'persist-checks-recipe', name: 'Pasta', image: '' }}
        onClose={vi.fn()}
      />
    );
    const checkboxes = await screen.findAllByRole('checkbox');
    fireEvent.click(checkboxes[0]!);
    expect(checkboxes[0]).toHaveAttribute('aria-checked', 'true');
    expect(
      usePlannerStore.getState().cookGathered['persist-checks-recipe']?.['0:200 g pasta']
    ).toBe(true);
    firstMount.unmount();

    render(
      <CooksMode
        recipe={{ id: 'persist-checks-recipe', name: 'Pasta', image: '' }}
        onClose={vi.fn()}
      />
    );
    const remountCheckboxes = await screen.findAllByRole('checkbox');
    expect(remountCheckboxes[0]).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
    await waitFor(() => {
      expect(usePlannerStore.getState().cookGathered['persist-checks-recipe']).toBeUndefined();
    });
  });

  it('displays visible Steps and All toggle labels inside >= 48px targets', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'labeled-toggle-recipe',
      ingredients: ['1 cup rice'],
      recipeInstructions: ['Cook rice.'],
    });
    render(
      <CooksMode
        recipe={{ id: 'labeled-toggle-recipe', name: 'Rice', image: '' }}
        onClose={vi.fn()}
      />
    );
    const stepsBtn = await screen.findByTestId('cooking-view-step-by-step');
    const allBtn = screen.getByTestId('cooking-view-all-steps');
    expect(stepsBtn).toHaveTextContent('Steps');
    expect(allBtn).toHaveTextContent('All');
    expect(stepsBtn).toHaveClass('min-h-[48px]', 'min-w-[48px]');
    expect(allBtn).toHaveClass('min-h-[48px]', 'min-w-[48px]');
  });

  it('groups ingredients by plain step name headers sorted alphabetically, checks off without line-through, toggles marginalia in 0ms, and edits untouched originalText on v3 recipes', async () => {
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'v3-grouped-recipe',
      contentSchemaVersion: 3,
      contentRevision: 'rev-v3',
      ingredients: [
        '1 tsp kosher salt',
        '500 g chicken thighs',
        '4 tbsp olive oil',
        '2 cups chicken broth',
        '4 cloves garlic',
        '1 lemon',
      ],
      instructionSections: [
        {
          id: 'sec-1',
          name: 'Instructions',
          steps: [
            { id: 'step-1', text: 'Pat thighs dry and sear.', textRevision: 'r1', bindings: [] },
            {
              id: 'step-2',
              text: 'Add 2 cloves garlic and broth.',
              textRevision: 'r2',
              bindings: [],
            },
          ],
        },
      ],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Instructions',
          itemListElement: [
            { '@type': 'HowToStep', name: 'Sear chicken', text: 'Pat thighs dry and sear.' },
            {
              '@type': 'HowToStep',
              name: 'Roast with garlic',
              text: 'Add 2 cloves garlic and broth.',
            },
          ],
        },
      ],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'v3-grouped-recipe',
      contentRevision: 'rev-v3',
      factor: 2,
      baseServings: 2,
      targetServings: 4,
      version: 'v-grouped',
      status: 'scaled',
      lines: [
        {
          ingredientLineId: 'id-salt',
          stepNumbers: [1, 2],
          originalText: '1/2 tsp kosher salt',
          displayText: '1 tsp kosher salt',
          name: 'kosher salt',
          quantity: 1,
          unitText: 'tsp',
          status: 'scaled',
          issues: [],
        },
        {
          ingredientLineId: 'id-chicken',
          stepNumbers: [1],
          originalText: '250 g chicken thighs',
          displayText: '500 g chicken thighs',
          name: 'chicken thighs',
          quantity: 500,
          unitText: 'g',
          status: 'scaled',
          issues: [],
        },
        {
          ingredientLineId: 'id-oil',
          stepNumbers: [2],
          originalText: '2 tbsp olive oil',
          displayText: '4 tbsp olive oil',
          name: 'olive oil',
          quantity: 4,
          unitText: 'tbsp',
          status: 'scaled',
          issues: [],
        },
        {
          ingredientLineId: 'id-broth',
          stepNumbers: [2],
          originalText: '1 cup chicken broth',
          displayText: '2 cups chicken broth',
          name: 'chicken broth',
          quantity: 2,
          unitText: 'cups',
          status: 'scaled',
          issues: [],
        },
        {
          ingredientLineId: 'id-garlic',
          stepNumbers: [2],
          originalText: '2 cloves garlic',
          displayText: '4 cloves garlic',
          name: 'garlic',
          quantity: 4,
          unitText: 'cloves',
          status: 'scaled',
          issues: [],
        },
        {
          ingredientLineId: 'id-lemon',
          stepNumbers: [],
          originalText: '1/2 lemon',
          displayText: '1 lemon',
          name: 'lemon',
          quantity: 1,
          unitText: null,
          status: 'scaled',
          issues: [],
        },
      ],
      instructionProjection: {
        validatedUses: 4,
        uncertainUses: 0,
        sections: [
          {
            sectionId: 'sec-1',
            name: 'Instructions',
            steps: [
              {
                stepId: 'step-1',
                textRevision: 'r1',
                originalText: 'Pat thighs dry and sear.',
                text: 'Pat thighs dry and sear.',
                projectedSpans: [],
                originalSpans: [],
                marginalia: null,
              },
              {
                stepId: 'step-2',
                textRevision: 'r2',
                originalText: 'Add 2 cloves garlic and broth.',
                text: 'Add 4 cloves garlic and broth.',
                projectedSpans: [{ start: 4, end: 12, kind: 'scaled' }],
                originalSpans: [{ start: 4, end: 12 }],
                marginalia: '↳ rice vinegar: 60 ml · spice: 24 g · garlic: 4 · cabbage: 450 g',
              },
            ],
          },
        ],
      },
    });

    render(
      <CooksMode
        recipe={{ id: 'v3-grouped-recipe', name: 'Roasted Garlic Chicken', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );

    const groupHeaders = await screen.findAllByTestId('ingredient-step-group-header');
    expect(groupHeaders.map((el) => el.textContent)).toEqual([
      '1Sear chicken',
      '2Roast with garlic',
      'Other',
    ]);

    const checkboxes = screen.getAllByTestId('ingredient-toggle');
    expect(checkboxes.map((el) => el.textContent)).toEqual([
      '500 g chicken thighs',
      '1 tsp kosher salt',
      '2 cups chicken broth',
      '4 cloves garlic',
      '4 tbsp olive oil',
      '1 lemon',
    ]);

    fireEvent.click(checkboxes[0]!);
    expect(checkboxes[0]).toHaveAttribute('aria-checked', 'true');
    expect(checkboxes[0]?.querySelector('span')).not.toHaveClass('line-through');
    expect(checkboxes[0]?.querySelector('span')).toHaveClass('text-ink-body');

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(screen.queryByText('Instructions')).not.toBeInTheDocument();
    expect(screen.getByTestId('step-marginalia')).toHaveTextContent(
      '↳ rice vinegar: 60 ml · spice: 24 g · garlic: 4 · cabbage: 450 g'
    );

    fireEvent.click(screen.getByTestId('cooks-mode-amounts-toggle'));
    expect(screen.queryByTestId('step-marginalia')).not.toBeInTheDocument();
    expect(screen.getByTestId('single-page-step-body-2')).toHaveTextContent(
      'Add 2 cloves garlic and broth.'
    );
    fireEvent.click(screen.getByTestId('cooks-mode-amounts-toggle'));
    expect(screen.getByTestId('step-marginalia')).toBeVisible();

    fireEvent.click(screen.getByTestId('single-page-edit-step-2'));
    expect(screen.getByRole('textbox')).toHaveValue('Add 2 cloves garlic and broth.');
  });

  it('groups undated ingredients with an earlier mention prep step under that first referenced step', async () => {
    layoutMocks.stacked = false;
    getRecipeMock.mockResolvedValue({
      id: 'undated-prep-mention',
      name: 'Garlic Chicken',
      image: '',
      ingredients: ['2 cloves garlic', '1 tbsp olive oil'],
      recipeInstructions: '1. Chop garlic.\n2. Sear in oil and add garlic.',
      ingredientLines: [
        { id: 'line-garlic', description: 'garlic', shopping: { name: 'garlic' } },
        { id: 'line-oil', description: 'olive oil', shopping: { name: 'olive oil' } },
      ],
      instructionSections: [
        {
          id: 'sec-1',
          name: 'Prep',
          steps: [
            {
              id: 'step-1',
              text: 'Chop garlic.',
              bindings: [{ ingredientLineId: 'line-garlic', role: 'mention' }],
            },
            {
              id: 'step-2',
              text: 'Sear in oil and add garlic.',
              bindings: [
                { ingredientLineId: 'line-oil', role: 'omitted_amount' },
                { ingredientLineId: 'line-garlic', role: 'omitted_amount' },
              ],
            },
          ],
        },
      ],
    });

    render(
      <CooksMode
        recipe={{ id: 'undated-prep-mention', name: 'Garlic Chicken', image: '' }}
        onClose={vi.fn()}
      />
    );

    const groupHeaders = await screen.findAllByTestId('ingredient-step-group-header');
    expect(groupHeaders.map((el) => el.textContent)).toEqual(['Step 1', 'Step 2']);

    const checkboxes = screen.getAllByTestId('ingredient-toggle');
    expect(checkboxes.map((el) => el.textContent)).toEqual(['2 cloves garlic', '1 tbsp olive oil']);
  });
});
