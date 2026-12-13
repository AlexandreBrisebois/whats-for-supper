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
import { usePlannerStore } from '@/store/plannerStore';
import { useFamilyStore } from '@/store/familyStore';

const member = {
  id: '11111111-1111-4111-8111-111111111119',
  name: 'Alex',
  browseViewMode: 'stack' as const,
  preferredLanguage: 'en',
  cookingViewMode: 'step-by-step' as const,
};

function setCookingView(cookingViewMode: 'step-by-step' | 'all-steps' | null) {
  useFamilyStore.setState({
    selectedFamilyMemberId: member.id,
    familyMembers: [{ ...member, cookingViewMode }],
  });
}

const originalUpdateMemberPreferences = useFamilyStore.getState().updateMemberPreferences;

describe('CooksMode', () => {
  beforeEach(() => {
    layoutMocks.stacked = true;
    preparationMocks.prepareSupper.mockReset();
    getRecipeMock.mockReset();
    getIngredientProjectionMock.mockReset();
    updateRecipeMock.mockReset();
    saveRecipeImportIssueMock.mockReset();
    resolveRecipeImportIssueMock.mockReset();
    routerMocks.push.mockReset();
    cookingMocks.markCooked.mockReset().mockResolvedValue(undefined);
    usePlannerStore.setState({ cookProgress: {}, cookGathered: {} });
    setCookingView('step-by-step');
    useFamilyStore.setState({ updateMemberPreferences: originalUpdateMemberPreferences });
  });

  it('reads assigned dated ingredients while preserving original instructions and original-basis editing', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'dated-pasta',
      name: 'Pasta',
      servings: 2,
      ingredients: ['200 g pasta', 'Salt to taste'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Add 200 g pasta.'],
    });
    const context = {
      supperDate: '2026-05-08',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'dated-pasta',
      ...context,
      baseServings: 2,
      targetServings: 6,
      factor: 3,
      version: 'six',
      servingVersion: 'v6',
      status: 'scaled',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 600,
          unitText: 'g',
          status: 'scaled',
        },
        { originalText: 'Salt to taste', name: 'Salt', quantity: null, status: 'unquantified' },
      ],
    });
    render(
      <CooksMode
        recipe={{ id: 'dated-pasta', name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('6 portions');
    expect(screen.getByText('Salt to taste')).toBeVisible();
    expect(screen.queryByTestId('cooking-context-chip')).toBeNull();
    expect(screen.queryByTestId('cooking-instruction-limitation')).toBeNull();
    expect(getIngredientProjectionMock).toHaveBeenCalledWith('dated-pasta', context);
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Add 200 g pasta.')).toBeVisible();
    expect(screen.getByTestId('cooking-instruction-limitation')).toHaveTextContent(
      'step amounts remain original'
    );
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
  });

  it.each(['save', 'resolve', 'launch-failure'] as const)(
    'keeps dated content coherent after report %s until explicit refresh',
    async (action) => {
      const context = {
        context: 'assigned' as const,
        supperDate: '2026-05-06',
        occurrenceId: 'saved',
      };
      const recipe = {
        id: 'report-pasta',
        name: 'Pasta',
        contentRevision: 'before',
        canReimport: true,
        ingredients: ['200 g pasta'],
        contentSchemaVersion: 2,
        recipeInstructions: ['Add 200 g pasta.'],
        importIssue: { reasons: ['steps'], note: 'Saved feedback', status: 'reported' },
      };
      const projected = (revision: string, amount: number) => ({
        ...context,
        recipeId: recipe.id,
        contentRevision: revision,
        version: revision,
        targetServings: 4,
        factor: 2,
        status: 'scaled',
        lines: [
          {
            originalText: `${amount / 2} g pasta`,
            name: 'pasta',
            quantity: amount,
            unitText: 'g',
            status: 'scaled',
          },
        ],
        instructionProjection: {
          validatedUses: 1,
          uncertainUses: 0,
          sections: [
            {
              sectionId: 'section',
              steps: [
                {
                  stepId: 'step',
                  originalText: `Add ${amount / 2} g pasta.`,
                  text: `Add ${amount} g pasta.`,
                },
              ],
            },
          ],
        },
      });
      getRecipeMock.mockResolvedValue(recipe);
      getIngredientProjectionMock.mockResolvedValue(projected('before', 400));
      const updated = {
        ...recipe,
        contentRevision: 'after',
        ingredients: ['250 g pasta'],
        contentSchemaVersion: 2,
        recipeInstructions: ['Add 250 g pasta.'],
        importIssue: action === 'resolve' ? null : { ...recipe.importIssue, note: 'New feedback' },
      };
      saveRecipeImportIssueMock.mockResolvedValue({
        recipe: updated,
        reimportStarted: false,
        reimportLaunchFailed: action === 'launch-failure',
      });
      resolveRecipeImportIssueMock.mockResolvedValue(updated);
      render(
        <CooksMode
          recipe={{ id: recipe.id, name: 'Pasta', image: '' }}
          ingredientContext={context}
          onClose={vi.fn()}
        />
      );
      const [firstToggle] = await screen.findAllByTestId('ingredient-toggle');
      expect(firstToggle).toBeDefined();
      if (!firstToggle) return;
      fireEvent.click(firstToggle);
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      expect(await screen.findByText('Add 400 g pasta.')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-report-steps'));
      fireEvent.click(
        screen.getByRole('button', { name: action === 'resolve' ? 'Mark as resolved' : 'Save' })
      );
      if (action === 'launch-failure') {
        expect(
          await screen.findByText(
            'We saved your report, but couldn’t start re-import. Try again later.'
          )
        ).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Close review issue' }));
      } else await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(await screen.findByTestId('cooking-quantities-available')).toBeVisible();
      expect(screen.getByTestId('cooking-update-bar')).toHaveClass('sticky', 'top-0');
      expect(screen.getByText('Add 400 g pasta.')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-report-steps'));
      expect(
        screen.getByRole('dialog', { name: action === 'resolve' ? 'Report issue' : 'Review issue' })
      ).toBeVisible();
      if (action !== 'resolve')
        expect(screen.getByLabelText('What should we check?')).toHaveValue('New feedback');
      fireEvent.click(
        screen.getByRole('button', {
          name: action === 'resolve' ? 'Close report issue' : 'Close review issue',
        })
      );
      fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
      const draft = screen.getByRole('textbox');
      expect(draft).toHaveValue('Add 200 g pasta.');
      fireEvent.change(draft, { target: { value: 'Keep my correction' } });
      const reading = screen.getByTestId('cooks-mode-instructions');
      reading.scrollTop = 137;
      getIngredientProjectionMock.mockRejectedValueOnce(new Error('Offline'));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
      expect(
        await screen.findByText(
          'Could not confirm updated quantities. Your current quantities and cooking work are kept.'
        )
      ).toBeVisible();
      expect(draft).toHaveValue('Keep my correction');
      getIngredientProjectionMock.mockResolvedValue(projected('after', 500));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
      await waitFor(() =>
        expect(screen.queryByTestId('cooking-quantities-available')).not.toBeInTheDocument()
      );
      expect(draft).toHaveValue('Keep my correction');
      expect(reading.scrollTop).toBe(137);
      expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('4 portions');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText('Add 500 g pasta.')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
      expect(screen.getByText('500 g pasta')).toBeVisible();
      expect(screen.getByTestId('ingredient-toggle')).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByText(/0 of 1 ready/)).toBeVisible();
      expect(getIngredientProjectionMock).toHaveBeenLastCalledWith(recipe.id, context);
      expect(cookingMocks.markCooked).not.toHaveBeenCalled();
    }
  );

  it.each(['save', 'resolve', 'launch-failure', 'same-revision'] as const)(
    'keeps undated original content coherent after report %s until explicit refresh',
    async (action) => {
      const recipe = {
        id: 'original-pasta',
        name: 'Pasta',
        contentRevision: 'before',
        canReimport: true,
        ingredients: ['200 g pasta', 'Salt to taste'],
        contentSchemaVersion: 2,
        recipeInstructions: ['Add 200 g pasta.'],
        importIssue: { reasons: ['steps'], note: 'Saved feedback', status: 'reported' },
      };
      const updated = {
        ...recipe,
        contentRevision: action === 'same-revision' ? 'before' : 'after',
        ingredients:
          action === 'same-revision' ? recipe.ingredients : ['250 g pasta', 'Salt to taste'],
        contentSchemaVersion: 2,
        recipeInstructions:
          action === 'same-revision' ? recipe.recipeInstructions : ['Add 250 g pasta.'],
        importIssue: action === 'resolve' ? null : { ...recipe.importIssue, note: 'New feedback' },
      };
      getRecipeMock.mockResolvedValue(recipe);
      saveRecipeImportIssueMock.mockResolvedValue({
        recipe: updated,
        reimportStarted: false,
        reimportLaunchFailed: action === 'launch-failure',
      });
      resolveRecipeImportIssueMock.mockResolvedValue(updated);
      render(<CooksMode recipe={{ id: recipe.id, name: 'Pasta', image: '' }} onClose={vi.fn()} />);
      const secondToggle = (await screen.findAllByTestId('ingredient-toggle'))[1];
      expect(secondToggle).toBeDefined();
      if (!secondToggle) return;
      fireEvent.click(secondToggle);
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      expect(await screen.findByText('Add 200 g pasta.')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-report-steps'));
      fireEvent.click(
        screen.getByRole('button', { name: action === 'resolve' ? 'Mark as resolved' : 'Save' })
      );
      if (action === 'launch-failure') {
        expect(
          await screen.findByText(
            'We saved your report, but couldn’t start re-import. Try again later.'
          )
        ).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Close review issue' }));
      } else await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByText('Add 200 g pasta.')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-report-steps'));
      if (action !== 'resolve')
        expect(screen.getByLabelText('What should we check?')).toHaveValue('New feedback');
      fireEvent.click(
        screen.getByRole('button', {
          name: action === 'resolve' ? 'Close report issue' : 'Close review issue',
        })
      );
      if (action === 'same-revision') {
        expect(screen.queryByTestId('cooking-quantities-available')).not.toBeInTheDocument();
        expect(getRecipeMock).toHaveBeenCalledTimes(1);
        return;
      }
      expect(screen.getByTestId('cooking-quantities-available')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
      const draft = screen.getByRole('textbox');
      fireEvent.change(draft, { target: { value: 'Keep my original draft' } });
      const reading = screen.getByTestId('cooks-mode-instructions');
      reading.scrollTop = 137;
      getRecipeMock.mockRejectedValueOnce(new Error('Offline'));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
      expect(
        await screen.findByText(
          'Could not confirm updated quantities. Your current quantities and cooking work are kept.'
        )
      ).toBeVisible();
      expect(draft).toHaveValue('Keep my original draft');
      getRecipeMock.mockResolvedValue(updated);
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
      await waitFor(() =>
        expect(screen.queryByTestId('cooking-quantities-available')).not.toBeInTheDocument()
      );
      expect(draft).toHaveValue('Keep my original draft');
      expect(reading.scrollTop).toBe(137);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText('Add 250 g pasta.')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
      expect(screen.getByText('250 g pasta')).toBeVisible();
      const salt = screen
        .getAllByTestId('ingredient-toggle')
        .find((row) => row.textContent?.includes('Salt to taste'))!;
      expect(salt).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByText(/1 of 2 ready/)).toBeVisible();
      expect(getRecipeMock).toHaveBeenLastCalledWith(recipe.id);
      expect(getIngredientProjectionMock).not.toHaveBeenCalled();
      expect(cookingMocks.markCooked).not.toHaveBeenCalled();
    }
  );

  it.each(['success', 'failure'] as const)(
    'rejects an initial projection after report and explicit refresh on late %s',
    async (outcome) => {
      const context = {
        context: 'assigned' as const,
        supperDate: '2026-05-06',
        occurrenceId: 'saved',
      };
      const recipe = {
        id: 'overlap-pasta',
        name: 'Pasta',
        contentRevision: 'before',
        canReimport: true,
        ingredients: ['200 g pasta'],
        contentSchemaVersion: 2,
        recipeInstructions: ['Add 200 g pasta.'],
      };
      const projected = (revision: string, quantity: number) => ({
        ...context,
        recipeId: recipe.id,
        contentRevision: revision,
        version: revision,
        targetServings: 4,
        factor: 2,
        status: 'scaled',
        lines: [
          { originalText: '200 g pasta', name: 'pasta', quantity, unitText: 'g', status: 'scaled' },
        ],
        instructionProjection: {
          validatedUses: 1,
          uncertainUses: 0,
          sections: [
            {
              sectionId: 'section',
              steps: [
                {
                  stepId: 'step',
                  originalText: 'Add 200 g pasta.',
                  text: `Add ${quantity} g pasta.`,
                },
              ],
            },
          ],
        },
      });
      let resolve!: (value: unknown) => void;
      let reject!: (reason: Error) => void;
      getRecipeMock.mockResolvedValue(recipe);
      getIngredientProjectionMock.mockImplementationOnce(
        () =>
          new Promise((done, fail) => {
            resolve = done;
            reject = fail;
          })
      );
      saveRecipeImportIssueMock.mockResolvedValue({
        recipe: {
          ...recipe,
          contentRevision: 'newest',
          importIssue: {
            reasons: ['ingredients'],
            note: 'Current feedback',
            status: 'reported',
          },
        },
        reimportStarted: false,
        reimportLaunchFailed: false,
      });
      render(
        <CooksMode
          recipe={{ id: recipe.id, name: 'Pasta', image: '' }}
          ingredientContext={context}
          onClose={vi.fn()}
        />
      );
      fireEvent.click(await screen.findByTestId('cooks-mode-report-ingredients'));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByTestId('cooking-quantities-available')).toBeVisible();
      getIngredientProjectionMock.mockResolvedValue(projected('newest', 600));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
      const [firstToggle] = await screen.findAllByTestId('ingredient-toggle');
      expect(firstToggle).toBeDefined();
      if (!firstToggle) return;
      fireEvent.click(firstToggle);
      expect(screen.getByText('600 g pasta')).toBeVisible();
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      expect(await screen.findByText('Add 600 g pasta.')).toBeVisible();
      await act(async () => {
        if (outcome === 'success') resolve(projected('before', 400));
        else reject(new Error('Late initial failure'));
      });
      expect(screen.getByText('Add 600 g pasta.')).toBeVisible();
      expect(
        screen.queryByText('Could not confirm ingredients for this supper.')
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('cooking-quantities-available')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
      expect(screen.getByText('600 g pasta')).toBeVisible();
      expect(screen.getByTestId('ingredient-toggle')).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('4 portions');
      expect(getIngredientProjectionMock).toHaveBeenLastCalledWith(recipe.id, context);
      expect(cookingMocks.markCooked).not.toHaveBeenCalled();
      expect(preparationMocks.prepareSupper).not.toHaveBeenCalled();
    }
  );

  it.each(['success', 'failure'] as const)(
    'releases a refresh retired by newer report content after its late %s',
    async (outcome) => {
      const context = {
        context: 'assigned' as const,
        supperDate: '2026-05-06',
        occurrenceId: 'saved',
      };
      const recipe = {
        id: 'overlap-pasta',
        name: 'Pasta',
        contentRevision: 'before',
        canReimport: true,
        ingredients: ['200 g pasta'],
        contentSchemaVersion: 2,
        recipeInstructions: ['Add 200 g pasta.'],
      };
      const projected = (revision: string, quantity: number) => ({
        ...context,
        recipeId: recipe.id,
        contentRevision: revision,
        version: revision,
        targetServings: 4,
        factor: 2,
        status: 'scaled',
        lines: [
          { originalText: '200 g pasta', name: 'pasta', quantity, unitText: 'g', status: 'scaled' },
        ],
        instructionProjection: {
          validatedUses: 1,
          uncertainUses: 0,
          sections: [
            {
              sectionId: 'section',
              steps: [
                {
                  stepId: 'step',
                  originalText: 'Add 200 g pasta.',
                  text: `Add ${quantity} g pasta.`,
                },
              ],
            },
          ],
        },
      });
      getRecipeMock.mockResolvedValue(recipe);
      getIngredientProjectionMock.mockResolvedValue(projected('before', 400));
      saveRecipeImportIssueMock.mockResolvedValue({
        recipe: {
          ...recipe,
          contentRevision: 'newest',
          importIssue: { reasons: ['duplicate'], note: 'Retained feedback', status: 'reported' },
        },
        reimportStarted: false,
        reimportLaunchFailed: false,
      });
      render(
        <CooksMode
          recipe={{ id: recipe.id, name: 'Pasta', image: '' }}
          ingredientContext={context}
          onClose={vi.fn()}
        />
      );
      const [firstToggle] = await screen.findAllByTestId('ingredient-toggle');
      expect(firstToggle).toBeDefined();
      if (!firstToggle) return;
      fireEvent.click(firstToggle);
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      expect(await screen.findByText('Add 400 g pasta.')).toBeVisible();
      getIngredientProjectionMock.mockResolvedValue(projected('middle', 500));
      fireEvent.focus(window);
      expect(await screen.findByTestId('cooking-quantities-available')).toBeVisible();
      let resolve!: (value: unknown) => void;
      let reject!: (reason: Error) => void;
      getIngredientProjectionMock.mockImplementationOnce(
        () =>
          new Promise((done, fail) => {
            resolve = done;
            reject = fail;
          })
      );
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
      expect(screen.getByRole('button', { name: 'Refreshing quantities…' })).toBeDisabled();
      fireEvent.click(screen.getByTestId('cooks-mode-report-steps'));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await act(async () => {
        if (outcome === 'success') resolve(projected('middle', 500));
        else reject(new Error('Late offline'));
      });
      expect(screen.getByText('Add 400 g pasta.')).toBeVisible();
      expect(screen.getByTestId('cooking-quantities-available')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Refresh quantities' })).toBeEnabled();
      getIngredientProjectionMock.mockResolvedValue(projected('newest', 600));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
      expect(await screen.findByText('Add 600 g pasta.')).toBeVisible();
      expect(screen.queryByTestId('cooking-quantities-available')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
      expect(screen.getByTestId('ingredient-toggle')).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByText('600 g pasta')).toBeVisible();
      expect(cookingMocks.markCooked).not.toHaveBeenCalled();
    }
  );

  it('offers explicit remote refresh without losing ingredient checks, position or an instruction draft', async () => {
    setCookingView('all-steps');
    const id = 'remote-pasta';
    const context = {
      supperDate: '2026-05-06',
      context: 'assigned' as const,
      occurrenceId: 'saved',
    };
    getRecipeMock.mockResolvedValue({
      id,
      name: 'Pasta',
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Add 200 g pasta.', 'Serve.'],
    });
    const projected = (count: number, version: string) => ({
      recipeId: id,
      ...context,
      baseServings: 2,
      targetServings: count,
      factor: count / 2,
      status: 'scaled',
      servingVersion: version,
      contentRevision: 'unchanged-content',
      contextKey: version,
      version: String(count),
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: count * 100,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    });
    getIngredientProjectionMock.mockResolvedValue(projected(4, 'four'));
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
    fireEvent.click(screen.getByTestId('single-page-edit-step-1'));
    const edit = screen.getByRole('textbox');
    fireEvent.change(edit, { target: { value: 'Keep my unsaved correction' } });
    getIngredientProjectionMock.mockResolvedValue(projected(4, 'unrelated-saturday'));
    fireEvent.focus(window);
    await waitFor(() => expect(getIngredientProjectionMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('cooking-quantities-available')).not.toBeInTheDocument();
    getIngredientProjectionMock.mockResolvedValue({
      ...projected(4, 'step-edit'),
      contentRevision: 'updated-step-content',
    });
    fireEvent.focus(window);
    expect(await screen.findByTestId('cooking-quantities-available')).toBeVisible();
    expect(edit).toHaveValue('Keep my unsaved correction');
    getIngredientProjectionMock.mockResolvedValue(projected(6, 'six'));
    fireEvent.focus(window);
    expect(await screen.findByTestId('cooking-quantities-available')).toBeVisible();
    expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('4 portions');
    expect(edit).toHaveValue('Keep my unsaved correction');
    const reading = screen.getByTestId('cooks-mode-instructions');
    reading.scrollTop = 137;
    getIngredientProjectionMock.mockRejectedValueOnce(new Error('Offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
    expect(
      await screen.findByText(
        'Could not confirm updated quantities. Your current quantities and cooking work are kept.'
      )
    ).toBeVisible();
    expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('4 portions');
    expect(edit).toHaveValue('Keep my unsaved correction');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh quantities' }));
    await waitFor(() =>
      expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('6 portions')
    );
    expect(edit).toHaveValue('Keep my unsaved correction');
    expect(screen.getByTestId('cooks-mode-step-indicator')).toHaveTextContent('1');
    expect(reading.scrollTop).toBe(137);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('button', { name: 'View adjusted ingredients' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cooks-mode-ingredients-peek'));
    const sheet = await screen.findByTestId('cooks-mode-ingredients-sheet');
    expect(within(sheet).getByText('600 g pasta')).toBeVisible();
    expect(within(sheet).getAllByTestId('ingredient-toggle')[0]).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
  });

  it('consults original photos without losing an unsaved draft, bookmark, scroll or ingredient checks', async () => {
    const id = 'recipe-original';
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id,
      name: 'Pasta',
      sourceType: 'photos',
      imageCount: 3,
      finishedDishIndex: 1,
      ingredients: ['Pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Boil water.', 'Cook pasta.'],
    });
    const onClose = vi.fn();
    render(<CooksMode recipe={{ id, name: 'Pasta', image: '/pasta.jpg' }} onClose={onClose} />);
    const [firstToggle] = await screen.findAllByTestId('ingredient-toggle');
    expect(firstToggle).toBeDefined();
    if (!firstToggle) return;
    fireEvent.click(firstToggle);
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    act(() => usePlannerStore.getState().setCookProgress(id, 2));
    const surface = screen.getByTestId('cooks-mode-instructions');
    surface.scrollTop = 137;
    fireEvent.click(screen.getByTestId('single-page-edit-step-2'));
    const editor = screen.getByRole('textbox');
    fireEvent.change(editor, { target: { value: 'My unsaved correction' } });
    const original = screen.getByTestId('cooks-mode-original');
    original.focus();
    fireEvent.click(original);
    const dialog = screen.getByRole('dialog', { name: 'View Original' });
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', `/api/recipes/${id}/original/1`);
    expect(screen.getByTestId('cooks-mode-overlay')).toHaveAttribute('inert');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(original).toHaveFocus();
    expect(editor).toHaveValue('My unsaved correction');
    expect(surface.scrollTop).toBe(137);
    expect(usePlannerStore.getState().cookProgress[id]).toBe(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(updateRecipeMock).not.toHaveBeenCalled();
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
    expect(getRecipeMock).toHaveBeenCalledOnce();
    fireEvent.click(original);
    expect(within(screen.getByRole('dialog')).getByRole('img')).toHaveAttribute(
      'src',
      `/api/recipes/${id}/original/1`
    );
    fireEvent.click(screen.getByTestId('action-close-viewer'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByTestId('cooks-mode-ingredients-peek'));
    const sheet = await screen.findByTestId('cooks-mode-ingredients-sheet');
    expect(within(sheet).getAllByTestId('ingredient-toggle')[0]).toHaveAttribute(
      'aria-checked',
      'true'
    );
  });

  it('keeps the recipe photo and direct controls separate from reading position', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      sourceType: 'photos',
      imageCount: 1,
      finishedDishIndex: -1,
      contentSchemaVersion: 2,
      recipeInstructions: ['Cook pasta.'],
    });
    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta', image: '/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );
    await screen.findByTestId('cooks-mode-original');
    const hero = screen.getByTestId('cooks-mode-hero');
    expect(within(hero).getByRole('img', { name: 'Pasta' })).toHaveAttribute('src', '/pasta.jpg');
    expect(within(hero).getByTestId('cooking-view-toggle')).toBeInTheDocument();
    expect(within(hero).queryByTestId('cooks-mode-step-indicator')).toBeNull();
    expect(screen.queryByTestId('cooks-mode-step-indicator')).toBeNull();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  });

  it.each([
    ['photos', null, 0],
    ['synthesized', null, 0],
    ['url', null, 0],
  ])('hides Original without a destination (%s)', async (sourceType, sourceUrl, imageCount) => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      sourceType,
      sourceUrl,
      imageCount,
      contentSchemaVersion: 2,
      recipeInstructions: ['Cook.'],
    });
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    await screen.findByRole('heading', { name: /Ingredients/ });
    expect(screen.queryByTestId('cooks-mode-original')).toBeNull();
  });

  it('opens the website externally and uses images when its URL is absent', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      sourceType: 'url',
      sourceUrl: 'https://example.test/soup',
      imageCount: 0,
      contentSchemaVersion: 2,
      recipeInstructions: [],
    });
    const { rerender } = render(
      <CooksMode recipe={{ id: 'recipe-1', name: 'Soup', image: '' }} onClose={vi.fn()} />
    );
    fireEvent.click(await screen.findByTestId('cooks-mode-original'));
    expect(open).toHaveBeenCalledWith('https://example.test/soup', '_blank', 'noopener,noreferrer');
    expect(screen.queryByRole('dialog')).toBeNull();
    getRecipeMock.mockResolvedValue({
      id: 'recipe-2',
      sourceType: 'url',
      sourceUrl: null,
      imageCount: 2,
      finishedDishIndex: -1,
      contentSchemaVersion: 2,
      recipeInstructions: [],
    });
    rerender(<CooksMode recipe={{ id: 'recipe-2', name: 'Soup', image: '' }} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('cooks-mode-original'));
    expect(within(screen.getByRole('dialog')).getByRole('img')).toHaveAttribute(
      'src',
      '/api/recipes/recipe-2/original/0'
    );
    expect(open).toHaveBeenCalledOnce();
    open.mockRestore();
  });

  it('blocks Original while an instruction save is pending, then retains failed-draft recovery', async () => {
    let reject!: (error: Error) => void;
    updateRecipeMock.mockReturnValue(
      new Promise((_resolve, fail) => {
        reject = fail;
      })
    );
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      sourceType: 'photos',
      imageCount: 1,
      finishedDishIndex: -1,
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      recipeInstructions: [{ name: null, itemListElement: [{ text: 'Cook.' }] }],
      instructionSections: [{ id: 'section', name: null, steps: [{ id: 'step', text: 'Cook.' }] }],
    });
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    await screen.findByTestId('cooks-mode-original');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('single-page-edit-step-1'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByTestId('cooks-mode-original')).toBeDisabled();
    await act(async () => reject(new Error('offline')));
    expect(screen.getByTestId('cooks-mode-original')).toBeEnabled();
    expect(screen.getByRole('textbox')).toHaveValue('My draft');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('blocks Original during preference writes and pending cooking completion without replaying it', async () => {
    let save!: (value: unknown) => void;
    let failCompletion!: (error: Error) => void;
    useFamilyStore.setState({
      updateMemberPreferences: vi.fn().mockReturnValue(
        new Promise((resolve) => {
          save = resolve;
        })
      ),
    });
    cookingMocks.markCooked.mockReturnValue(
      new Promise((_resolve, reject) => {
        failCompletion = reject;
      })
    );
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      sourceType: 'photos',
      imageCount: 1,
      finishedDishIndex: -1,
      contentSchemaVersion: 2,
      recipeInstructions: [],
    });
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    const original = await screen.findByTestId('cooks-mode-original');
    fireEvent.click(screen.getByRole('button', { name: 'All steps' }));
    expect(original).toBeDisabled();
    fireEvent.click(original);
    await act(async () => save({ ...member, cookingViewMode: 'all-steps' }));
    expect(original).toBeEnabled();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark recipe as cooked' }));
    expect(original).toBeDisabled();
    await act(async () => failCompletion(new Error('offline')));
    expect(original).toBeEnabled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('blocks Original during a cooking quality-report write and restores it afterwards', async () => {
    const recipe = {
      id: 'recipe-1',
      name: 'Pasta',
      canReimport: true,
      sourceType: 'photos',
      imageCount: 1,
      finishedDishIndex: -1,
      ingredients: ['Pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Cook.'],
    };
    let finish!: (value: unknown) => void;
    getRecipeMock.mockResolvedValue(recipe);
    saveRecipeImportIssueMock.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    const original = await screen.findByTestId('cooks-mode-original');
    fireEvent.click(screen.getByTestId('cooks-mode-report-ingredients'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    expect(original).toBeDisabled();
    await act(async () => finish({ recipe, reimportStarted: false }));
    expect(original).toBeEnabled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('holds the initial cooking loader until returned ingredients and instructions are available', async () => {
    let finish!: (value: unknown) => void;
    getRecipeMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    expect(screen.getByTestId('cooks-mode-loading')).toBeVisible();
    expect(screen.queryByText('Returned pasta')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Ingredients/ })).not.toBeInTheDocument();
    await act(async () =>
      finish({
        id: 'recipe-1',
        ingredients: ['Returned pasta', 'Returned sauce'],
        contentSchemaVersion: 2,
        recipeInstructions: ['Returned first step', 'Returned second step'],
      })
    );
    expect(screen.queryByTestId('cooks-mode-loading')).not.toBeInTheDocument();
    expect(screen.getByText('Returned pasta')).toBeVisible();
    expect(screen.getByText('Returned sauce')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Returned first step')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Returned second step')).toBeVisible();
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
    expect(preparationMocks.prepareSupper).not.toHaveBeenCalled();
  });

  it('shows a failed read honestly and retries real steps', async () => {
    getRecipeMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      id: 'recipe-1',
      ingredients: [],
      contentSchemaVersion: 2,
      recipeInstructions: ['Actual instruction'],
    });
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load cooking instructions.'
    );
    expect(
      screen.queryByText('Gather everything you need. Clear the counter and get ready to cook!')
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark recipe as cooked' })).toBeEnabled();
    fireEvent.click(screen.getByTestId('cooks-mode-content-retry'));
    await screen.findByRole('heading', { name: /Ingredients/ });
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Actual instruction')).toBeVisible();
  });

  it.each([null, [], ['   '], [{ text: '' }]])(
    'explains absent or unusable instructions %j without invented steps',
    async (recipeInstructions) => {
      getRecipeMock.mockResolvedValue({
        id: 'recipe-1',
        canReimport: false,
        contentSchemaVersion: 2,
        recipeInstructions,
      });
      render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
      expect(await screen.findByTestId('cooks-mode-no-steps')).toHaveTextContent(
        'Cooking instructions are not available for this recipe.'
      );
      expect(screen.queryByRole('button', { name: 'Report steps' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Recipe details' }));
      expect(screen.getByTestId('recipe-detail-sheet')).toHaveTextContent('recipe-1');
    }
  );

  it('offers contextual reporting and acknowledges background reimport while keeping completion available', async () => {
    const recipe = {
      id: 'recipe-1',
      canReimport: true,
      ingredients: [],
      contentSchemaVersion: 2,
      recipeInstructions: [],
    };
    getRecipeMock.mockResolvedValue(recipe);
    saveRecipeImportIssueMock.mockResolvedValue({
      recipe: {
        ...recipe,
        importIssue: {
          reasons: ['steps'],
          note: 'Missing steps',
          status: 'reported',
          isReimporting: true,
        },
      },
      reimportStarted: true,
      reimportLaunchFailed: false,
    });
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Report steps' }));
    expect(screen.getByRole('button', { name: 'Steps' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('import-issue-note-disclosure'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Missing steps' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Reimporting in background')).toBeVisible();
    expect(saveRecipeImportIssueMock).toHaveBeenCalledWith('recipe-1', {
      reasons: ['steps'],
      note: 'Missing steps',
    });
    expect(screen.getByRole('button', { name: 'Mark recipe as cooked' })).toBeEnabled();
    expect(screen.getByTestId('cooks-mode-content-retry')).toBeEnabled();
    getRecipeMock.mockResolvedValueOnce({
      ...recipe,
      contentSchemaVersion: 2,
      recipeInstructions: ['Recovered instruction'],
    });
    fireEvent.click(screen.getByTestId('cooks-mode-content-retry'));
    await screen.findByRole('heading', { name: /Ingredients/ });
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Recovered instruction')).toBeVisible();
  });

  it('keeps existing completion failure recovery when instructions are missing', async () => {
    getRecipeMock.mockResolvedValue({ id: 'recipe-1', recipeInstructions: [] });
    cookingMocks.markCooked
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined);
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark recipe as cooked' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save cooking completion.'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark recipe as cooked' }));
    await waitFor(() => expect(cookingMocks.markCooked).toHaveBeenCalledTimes(2));
  });

  it('ignores a departed identity response after the next recipe succeeds', async () => {
    let finish!: (value: unknown) => void;
    getRecipeMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      )
      .mockResolvedValueOnce({ id: 'recipe-2', recipeInstructions: [] });
    const view = render(
      <CooksMode recipe={{ id: 'recipe-1', name: 'Old', image: '' }} onClose={vi.fn()} />
    );
    view.rerender(
      <CooksMode recipe={{ id: 'recipe-2', name: 'New', image: '' }} onClose={vi.fn()} />
    );
    await screen.findByTestId('cooks-mode-no-steps');
    await act(async () => finish({ id: 'recipe-1', recipeInstructions: ['Departed instruction'] }));
    expect(screen.getByTestId('cooks-mode-no-steps')).toBeVisible();
    expect(screen.getByTestId('cooks-mode-recipe-name')).toHaveTextContent('New');
  });

  it('keeps both ingredients and steps import-issue report buttons accessible on md+ Open Cookbook Spread', async () => {
    layoutMocks.stacked = false;
    setCookingView('all-steps');
    getRecipeMock.mockResolvedValue({
      id: 'recipe-spread-report',
      name: 'Pasta',
      canReimport: true,
      sourceType: 'url',
      sourceUrl: 'https://example.com/pasta',
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      recipeInstructions: ['Cook pasta.'],
    });
    render(
      <CooksMode
        recipe={{ id: 'recipe-spread-report', name: 'Pasta', image: '' }}
        onClose={vi.fn()}
      />
    );

    const ingredientsFlag = await screen.findByTestId('cooks-mode-report-ingredients');
    expect(screen.getByTestId('cooks-mode-report-steps')).toBeVisible();
    fireEvent.click(ingredientsFlag);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeVisible();
  });
});
