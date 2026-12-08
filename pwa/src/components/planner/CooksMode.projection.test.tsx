import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/image', () => ({
  default: ({ fill: _fill, priority: _priority, unoptimized: _unoptimized, ...props }: any) => (
    // eslint-disable-next-line @next/next/no-img-element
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

    usePlannerStore.setState({ cookProgress: {} });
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
    const chip = screen.getByTestId('cooking-context-chip');
    expect(chip).toHaveTextContent('Steps unscaled');
    fireEvent.click(chip);
    expect(screen.getByTestId('cooking-instruction-limitation')).toHaveTextContent(
      'Ingredients are adjusted; step amounts remain original.'
    );
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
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
    expect(screen.getByText('1 of 2 ready')).toBeVisible();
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
    expect(screen.queryByText('VEGGIE')).toBeNull();

    const chip = screen.getByTestId('cooking-context-chip');
    expect(chip.tagName).toBe('DIV');
    expect(chip).not.toHaveAttribute('aria-expanded');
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
});
