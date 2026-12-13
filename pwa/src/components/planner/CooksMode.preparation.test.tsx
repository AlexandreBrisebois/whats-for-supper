import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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
import {
  createAssignedContext,
  resetCooksModeApiMocks,
  setCookingView,
} from './cooks-mode/__tests__/fixtures';

describe('CooksMode preparation', () => {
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

  it('prepares only the saved occurrence using guards captured with displayed quantities', async () => {
    const id = 'saved-pasta';
    const context = createAssignedContext();
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: id,
      ...context,
      version: 'quantities-six',
      servingVersion: 'whole-week',
      preparationPlanToken: 'captured-plan',
      preparationServingVersion: 'captured-six',
      targetServings: 6,
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 600,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    });
    preparationMocks.prepareSupper.mockResolvedValue({
      occurrenceId: context.occurrenceId,
      recipeId: id,
      supperDate: context.supperDate,
      preparation: { preparedOn: '2026-10-13', servings: 6 },
    });
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await waitFor(() =>
      expect(preparationMocks.prepareSupper).toHaveBeenCalledWith(context.supperDate, {
        expectedOccurrenceId: context.occurrenceId,
        recipeId: id,
        expectedPlanToken: 'captured-plan',
        expectedServingVersion: 'captured-six',
      })
    );
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
  });

  it('rereads an uncertain preparation before retrying and never replays the mutation', async () => {
    const id = 'uncertain-pasta';
    const context = createAssignedContext();
    const displayed = {
      recipeId: id,
      ...context,
      version: 'six',
      preparationPlanToken: 'plan',
      preparationServingVersion: 'six',
      targetServings: 6,
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 600,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    };
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock
      .mockResolvedValueOnce(displayed)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        ...displayed,
        preparation: {
          preparedOn: '2026-10-13',
          preparedAtUtc: '2026-10-13T12:00:00Z',
          servings: 6,
          planToken: 'plan',
          servingVersion: 'six',
        },
      });
    preparationMocks.prepareSupper.mockRejectedValue(new Error('reply lost'));
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByRole('alert')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await waitFor(() => expect(getIngredientProjectionMock).toHaveBeenCalledTimes(3));
    expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
  });

  it.each(['unknown', 'conflict'])(
    'requires explicit fresh review and a separate guarded attempt after %s negative outcome',
    async (kind) => {
      const id = 'review-pasta';
      const context = createAssignedContext();
      const displayed = {
        recipeId: id,
        ...context,
        version: 'same-six',
        targetServings: 6,
        preparationPlanToken: 'old-plan',
        preparationServingVersion: 'old-source',
        lines: [
          {
            originalText: '200 g pasta',
            name: 'pasta',
            quantity: 600,
            unitText: 'g',
            status: 'scaled',
          },
        ],
      };
      const reviewed = {
        ...displayed,
        preparationPlanToken: 'current-plan',
        preparationServingVersion: 'current-source',
      };
      getRecipeMock.mockResolvedValue({
        id,
        ingredients: ['200 g pasta'],
        contentSchemaVersion: 2,
        recipeInstructions: ['Serve.'],
      });
      getIngredientProjectionMock.mockResolvedValueOnce(displayed).mockResolvedValue(reviewed);
      preparationMocks.prepareSupper
        .mockRejectedValueOnce(
          kind === 'conflict' ? { responseStatusCode: 409 } : new Error('reply unavailable')
        )
        .mockResolvedValue({
          occurrenceId: context.occurrenceId,
          recipeId: id,
          supperDate: context.supperDate,
          preparation: { preparedOn: '2026-10-13', servings: 6 },
        });
      render(
        <CooksMode
          recipe={{ id, name: 'Pasta', image: '' }}
          ingredientContext={context}
          onClose={vi.fn()}
        />
      );
      await screen.findByText('600 g pasta');
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      await screen.findByRole('alert');
      expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Review current supper' }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Mark recipe as cooked' })).toBeEnabled()
      );
      expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('cooks-mode-step-text')).toHaveTextContent('Serve.');
      fireEvent.click(screen.getByRole('button', { name: 'Mark recipe as cooked' }));
      await waitFor(() => expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(2));
      expect(preparationMocks.prepareSupper.mock.calls[1]?.[1]).toMatchObject({
        expectedOccurrenceId: context.occurrenceId,
        expectedPlanToken: 'current-plan',
        expectedServingVersion: 'current-source',
      });
    }
  );

  it('keeps uncertain source guards until explicit review and changed-quantity refresh, retaining cooking work', async () => {
    setCookingView('all-steps');
    const id = 'changed-review-pasta';
    const context = createAssignedContext();
    const displayed = {
      recipeId: id,
      ...context,
      version: 'four',
      targetServings: 4,
      preparationPlanToken: 'plan',
      preparationServingVersion: 'four',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    };
    const changed = {
      ...displayed,
      version: 'six',
      targetServings: 6,
      preparationServingVersion: 'six',
      lines: [{ ...displayed.lines[0], quantity: 600 }],
    };
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock.mockResolvedValueOnce(displayed).mockResolvedValue(changed);
    preparationMocks.prepareSupper.mockRejectedValue(new Error('reply unavailable'));
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    const [firstToggle] = await screen.findAllByTestId('ingredient-toggle');
    expect(firstToggle).toBeDefined();
    if (!firstToggle) return;
    fireEvent.click(firstToggle);
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark recipe as cooked' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByTestId('single-page-edit-step-1'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep my correction' } });
    const reading = screen.getByTestId('cooks-mode-instructions');
    reading.scrollTop = 137;
    fireEvent.click(screen.getByRole('button', { name: 'Review current supper' }));
    await screen.findByTestId('cooking-quantities-available');
    expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('4 portions');
    expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
    await waitFor(() =>
      expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('6 portions')
    );
    expect(screen.getByRole('textbox')).toHaveValue('Keep my correction');
    expect(reading.scrollTop).toBe(137);
    expect(screen.getByTestId('cooks-mode-step-indicator')).toHaveTextContent('1');
    expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('button', { name: 'View adjusted ingredients' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cooks-mode-ingredients-peek'));
    const sheet = await screen.findByTestId('cooks-mode-ingredients-sheet');
    expect(within(sheet).getAllByTestId('ingredient-toggle')[0]).toHaveAttribute(
      'aria-checked',
      'true'
    );
  });

  it('keeps the original uncertain request when later review cannot resolve the captured occurrence', async () => {
    const id = 'recreated-review';
    const context = createAssignedContext();
    const displayed = {
      recipeId: id,
      ...context,
      version: 'six',
      preparationPlanToken: 'original-plan',
      preparationServingVersion: 'original-six',
      targetServings: 6,
      lines: [],
    };
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: [],
      contentSchemaVersion: 2,
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock
      .mockResolvedValueOnce(displayed)
      .mockResolvedValueOnce(displayed)
      .mockRejectedValue({ responseStatusCode: 409 });
    preparationMocks.prepareSupper.mockRejectedValue(new Error('reply lost'));
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    await screen.findByTestId('cooking-portion-context');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Review current supper' }));
    expect(
      await screen.findByText('Could not review this supper. Your cooking work is kept.')
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Check preparation' })).toBeDisabled();
    expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
    expect(
      getIngredientProjectionMock.mock.calls.every(
        ([, current]) => current.occurrenceId === context.occurrenceId
      )
    ).toBe(true);
  });

  it('authoritative review can recognise later prepared state without another completion', async () => {
    const id = 'later-confirmed';
    const context = createAssignedContext();
    const displayed = {
      recipeId: id,
      ...context,
      version: 'six',
      preparationPlanToken: 'plan',
      preparationServingVersion: 'six',
      targetServings: 6,
      lines: [],
    };
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: [],
      contentSchemaVersion: 2,
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock
      .mockResolvedValueOnce(displayed)
      .mockResolvedValueOnce(displayed)
      .mockResolvedValue({
        ...displayed,
        preparation: {
          preparedOn: '2026-10-13',
          planToken: 'plan',
          servingVersion: 'six',
          servings: 6,
        },
      });
    preparationMocks.prepareSupper.mockRejectedValue(new Error('reply lost'));
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    await screen.findByTestId('cooking-portion-context');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Review current supper' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Review current supper' })).toBeNull()
    );
    expect(screen.queryByTestId('cooking-context-chip')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark recipe as cooked' })).toBeNull();
    expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
  });

  it('keeps prepared ingredients and instructions readable without another completion', async () => {
    const id = 'prepared-pasta';
    const context = createAssignedContext();
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: id,
      ...context,
      version: 'prepared',
      targetServings: 6,
      preparation: {
        preparedOn: '2026-10-13',
        preparedAtUtc: '2026-10-13T12:00:00Z',
        servings: 6,
        portionContext: 'dated',
      },
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 600,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    });
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    expect(screen.queryByTestId('cooking-context-chip')).toBeNull();
    expect(screen.queryByTestId('preparation-status')).toBeNull();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Serve.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Mark recipe as cooked' })).toBeNull();
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
  });

  it('preserves localized preparation-review error message instead of overwriting with generic completion error', async () => {
    const id = 'review-message-pasta';
    const context = createAssignedContext();
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: [],
      contentSchemaVersion: 2,
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: id,
      ...context,
      version: 'six',
      targetServings: 6,
      lines: [],
    });
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    await screen.findByTestId('cooking-portion-context');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Review the current supper and quantities before preparing it.'
    );
  });

  it('clears the completion celebration timer on unmount so onClose/onCooked are not called', async () => {
    vi.useFakeTimers();
    try {
      getRecipeMock.mockResolvedValue({
        id: 'timer-cleanup',
        ingredients: [],
        contentSchemaVersion: 2,
        recipeInstructions: ['Serve.'],
      });
      const onClose = vi.fn();
      const onCooked = vi.fn();
      const view = render(
        <CooksMode
          recipe={{ id: 'timer-cleanup', name: 'Pasta', image: '' }}
          onClose={onClose}
          onCooked={onCooked}
        />
      );
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      await act(async () => {
        await Promise.resolve();
      });
      view.unmount();
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(onCooked).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
