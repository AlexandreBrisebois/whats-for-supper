import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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
    usePlannerStore.setState({ cookProgress: {} });
    setCookingView('step-by-step');
    useFamilyStore.setState({ updateMemberPreferences: originalUpdateMemberPreferences });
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
    expect(screen.getByTestId('cooking-instruction-limitation')).toHaveTextContent(
      'Ingredients are adjusted; step amounts remain original.'
    );
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    const body = await screen.findByTestId('single-page-step-body-1');
    expect(body).toHaveTextContent('Simmer 200 g tomatoes for 20 minutes at 180 °C.');
    expect(body).not.toHaveTextContent('Sauce:');
  });

  it('uses one dated projection for ingredients and step wording while editing original text', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'bound-pasta',
      ingredients: ['250 g pasta'],
      recipeInstructions: ['Add 200 g pasta.'],
    });
    getIngredientProjectionMock.mockResolvedValue({
      recipeId: 'bound-pasta',
      contentRevision: 'corrected',
      contextKey: 'corrected-eight',
      version: 'eight',
      factor: 2,
      targetServings: 8,
      lines: [
        {
          originalText: '250 g pasta',
          name: 'pasta',
          quantity: 500,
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
            name: null,
            steps: [
              {
                stepId: 'step',
                textRevision: 'text',
                originalText: 'Add 200 g pasta.',
                text: 'Add 500 g pasta.',
              },
            ],
          },
        ],
      },
    });
    render(
      <CooksMode
        recipe={{ id: 'bound-pasta', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('500 g pasta')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Add 500 g pasta.')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
    expect(screen.getByRole('textbox')).toHaveValue('Add 200 g pasta.');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Stir the pasta.' } });
    updateRecipeMock.mockRejectedValueOnce(new Error('Conflict'));
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() =>
      expect(updateRecipeMock).toHaveBeenCalledWith('bound-pasta', {
        expectedContentRevision: 'corrected',
        instructionSections: [
          { id: 'section', name: null, steps: [{ id: 'step', text: 'Stir the pasta.' }] },
        ],
      })
    );
    expect(screen.getByRole('textbox')).toHaveValue('Stir the pasta.');
  });

  it.each(['saved', 'conflict', 'refreshed-conflict'] as const)(
    'guards undated canonical step edits from their captured revision (%s)',
    async (outcome) => {
      const recipe = {
        id: 'original-canonical',
        canReimport: true,
        importIssue: { reasons: ['steps'], status: 'reported' },
        contentSchemaVersion: 2,
        contentRevision: 'captured',
        ingredients: ['200 g pasta', 'Salt to taste'],
        recipeInstructions: [
          { name: 'Sauce', itemListElement: [{ text: 'Add 200 g pasta.' }, { text: 'Serve.' }] },
        ],
        instructionSections: [
          {
            id: 'section',
            name: 'Sauce',
            steps: [
              { id: 'first', text: 'Add 200 g pasta.', textRevision: 'text', bindings: [] },
              { id: 'second', text: 'Serve.', textRevision: 'other', bindings: [] },
            ],
          },
        ],
      };
      const firstSection = recipe.instructionSections[0];
      const firstStep = firstSection?.steps[0];
      const secondStep = firstSection?.steps[1];
      expect(firstSection).toBeDefined();
      expect(firstStep).toBeDefined();
      expect(secondStep).toBeDefined();
      if (!firstSection || !firstStep || !secondStep) return;
      const newer = {
        ...recipe,
        contentRevision: 'newer',
        ingredients: ['250 g pasta', 'Salt to taste'],
        recipeInstructions: [
          {
            name: 'Sauce',
            itemListElement: [{ text: 'Authoritative saved wording.' }, { text: 'Serve.' }],
          },
        ],
        instructionSections: [
          {
            ...firstSection,
            steps: [{ ...firstStep, text: 'Authoritative saved wording.' }, secondStep],
          },
        ],
      };
      getRecipeMock.mockResolvedValue(recipe);
      render(<CooksMode recipe={{ id: recipe.id, name: 'Pasta', image: '' }} onClose={vi.fn()} />);
      const salt = (await screen.findAllByTestId('ingredient-toggle'))[1];
      expect(salt).toBeDefined();
      if (!salt) return;
      fireEvent.click(salt);
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      if (outcome === 'refreshed-conflict') {
        resolveRecipeImportIssueMock.mockResolvedValue(newer);
        fireEvent.click(screen.getByTestId('cooks-mode-report-steps'));
        fireEvent.click(await screen.findByRole('button', { name: 'Mark as resolved' }));
        await screen.findByRole('button', { name: 'Refresh quantities' });
      }
      fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
      expect(screen.getByRole('textbox')).toHaveValue('Add 200 g pasta.');
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My source correction.' } });
      if (outcome === 'refreshed-conflict') {
        getRecipeMock.mockResolvedValue(newer);
        fireEvent.click(await screen.findByRole('button', { name: 'Refresh quantities' }));
        await waitFor(() =>
          expect(screen.queryByTestId('cooking-quantities-available')).not.toBeInTheDocument()
        );
        expect(screen.getByRole('textbox')).toHaveValue('My source correction.');
      }
      let finishSave!: (value: typeof newer) => void;
      if (outcome === 'saved')
        updateRecipeMock.mockReturnValue(
          new Promise<typeof newer>((resolve) => {
            finishSave = resolve;
          })
        );
      else
        updateRecipeMock.mockRejectedValue(Object.assign(new Error('Conflict'), { status: 409 }));
      fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
      await waitFor(() =>
        expect(updateRecipeMock).toHaveBeenCalledWith(recipe.id, {
          expectedContentRevision: 'captured',
          instructionSections: [
            {
              id: 'section',
              name: 'Sauce',
              steps: [
                { id: 'first', text: 'My source correction.' },
                { id: 'second', text: 'Serve.' },
              ],
            },
          ],
        })
      );
      if (outcome === 'saved') {
        expect(screen.getByTestId('cooks-mode-save-edit')).toBeDisabled();
        expect(screen.getByTestId('cooks-mode-cancel-edit')).toBeDisabled();
        fireEvent.click(screen.getByTestId('cooks-mode-save-edit'));
        expect(updateRecipeMock).toHaveBeenCalledTimes(1);
        await act(async () => finishSave(newer));
        expect(await screen.findByText('Sauce: Authoritative saved wording.')).toBeVisible();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.getByText('Step saved')).toHaveAttribute('aria-live', 'polite');
      } else {
        expect(screen.getByRole('textbox')).toHaveValue('My source correction.');
        expect(screen.getByRole('alert')).toHaveTextContent("Couldn't save this step.");
        expect(screen.queryByText('Step saved')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      }
      fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
      expect(screen.getAllByTestId('ingredient-toggle')[1]).toHaveAttribute('aria-checked', 'true');
      expect(
        screen.getByText(outcome === 'conflict' ? '200 g pasta' : '250 g pasta')
      ).toBeVisible();
      expect(getIngredientProjectionMock).not.toHaveBeenCalled();
      expect(cookingMocks.markCooked).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['original', 'committed'],
    ['original', 'unchanged'],
    ['original', 'read-failed'],
    ['original', 'conflicting'],
    ['original', 'draft-changed'],
    ['original', 'reopened'],
    ['dated', 'committed'],
    ['dated', 'projection-failed'],
  ] as const)(
    'reads current content before recovering a lost %s instruction reply (%s)',
    async (mode, outcome) => {
      const source = 'Add 200 g pasta.';
      const draft = 'Stir the pasta gently.';
      const sections = (text: string) => [
        {
          id: 'section',
          name: null,
          steps: [
            { id: 'step', text, textRevision: text, bindings: [] },
            { id: 'untouched', text: 'Serve.', textRevision: 'serve', bindings: [] },
          ],
        },
      ];
      const detail = (revision: string, text: string) => ({
        id: 'lost-reply',
        contentSchemaVersion: 2,
        contentRevision: revision,
        ingredients: ['200 g pasta', 'Salt to taste'],
        instructionSections: sections(text),
        recipeInstructions: [{ name: null, itemListElement: [{ text }, { text: 'Serve.' }] }],
      });
      const original = detail('before', source);
      const saved = detail('after', draft);
      const projected = (revision: string, text: string) => ({
        recipeId: original.id,
        contentRevision: revision,
        version: revision,
        targetServings: 8,
        lines: [
          {
            lineId: 'pasta',
            originalText: '200 g pasta',
            name: 'pasta',
            quantity: 400,
            unitText: 'g',
            status: 'scaled',
          },
          { lineId: 'salt', originalText: 'Salt to taste', status: 'original' },
        ],
        instructionProjection: {
          sections: [
            {
              sectionId: 'section',
              name: null,
              steps: [
                { stepId: 'step', originalText: text, text, textRevision: text },
                { stepId: 'untouched', originalText: 'Serve.', text: 'Serve.' },
              ],
            },
          ],
        },
      });
      getRecipeMock.mockResolvedValue(original);
      getIngredientProjectionMock.mockResolvedValue(projected('before', source));
      render(
        <CooksMode
          recipe={{ id: original.id, name: 'Pasta', image: '' }}
          ingredientContext={
            mode === 'dated' ? { supperDate: '2026-10-16', context: 'proposed' } : undefined
          }
          onClose={vi.fn()}
        />
      );
      const checks = await screen.findAllByTestId('ingredient-toggle');
      const secondCheck = checks[1];
      expect(secondCheck).toBeDefined();
      if (!secondCheck) return;
      fireEvent.click(secondCheck);
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: draft } });
      if (outcome === 'projection-failed') {
        updateRecipeMock.mockResolvedValue(saved);
        getIngredientProjectionMock.mockRejectedValueOnce(new Error('projection unavailable'));
      } else updateRecipeMock.mockRejectedValueOnce(new TypeError('reply lost'));
      fireEvent.click(screen.getByTestId('cooks-mode-save-edit'));
      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save this step.");
      expect(screen.getByRole('textbox')).toHaveValue(draft);
      expect(updateRecipeMock).toHaveBeenCalledTimes(1);
      if (outcome === 'reopened') {
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
        fireEvent.change(screen.getByRole('textbox'), { target: { value: draft } });
      }
      if (outcome === 'draft-changed')
        fireEvent.change(screen.getByRole('textbox'), {
          target: { value: 'Keep my newer draft.' },
        });
      if (outcome === 'read-failed')
        getRecipeMock.mockRejectedValueOnce(new Error('read unavailable'));
      else
        getRecipeMock.mockResolvedValue(
          outcome === 'unchanged'
            ? original
            : outcome === 'conflicting'
              ? detail('someone-else', 'Another correction.')
              : saved
        );
      getIngredientProjectionMock.mockResolvedValue(projected('after', draft));
      if (outcome === 'unchanged') updateRecipeMock.mockResolvedValue(saved);
      fireEvent.click(
        outcome === 'reopened'
          ? screen.getByTestId('cooks-mode-save-edit')
          : screen.getByRole('button', { name: 'Try again' })
      );
      await waitFor(() => expect(getRecipeMock).toHaveBeenCalledTimes(2));
      if (['read-failed', 'conflicting', 'draft-changed'].includes(outcome)) {
        await waitFor(() => expect(screen.getByTestId('cooks-mode-save-edit')).toBeEnabled());
        expect(updateRecipeMock).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('textbox')).toHaveValue(
          outcome === 'draft-changed' ? 'Keep my newer draft.' : draft
        );
        expect(screen.getByRole('alert')).toHaveTextContent("Couldn't save this step.");
        expect(screen.queryByText('Step saved')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      } else {
        await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
        expect(screen.getByTestId('cooks-mode-instructions')).toHaveTextContent(draft);
        expect(screen.getByText('Step saved')).toHaveAttribute('aria-live', 'polite');
        expect(updateRecipeMock).toHaveBeenCalledTimes(outcome === 'unchanged' ? 2 : 1);
        if (outcome === 'unchanged') {
          const readOrder = getRecipeMock.mock.invocationCallOrder[1];
          const updateOrder = updateRecipeMock.mock.invocationCallOrder[1];
          expect(readOrder).toBeDefined();
          expect(updateOrder).toBeDefined();
          if (readOrder === undefined || updateOrder === undefined) return;
          expect(readOrder).toBeLessThan(updateOrder);
        }
      }
      fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
      expect(screen.getAllByTestId('ingredient-toggle')[1]).toHaveAttribute('aria-checked', 'true');
      expect(cookingMocks.markCooked).not.toHaveBeenCalled();
      expect(preparationMocks.prepareSupper).not.toHaveBeenCalled();
    }
  );

  it.each(['write', 'recovery-read', 'dated-projection'] as const)(
    'retains newer typing when an older canonical %s resolves',
    async (phase) => {
      const source = 'Add 200 g pasta.';
      const submitted = 'Stir gently.';
      const latest = 'Keep this newer unsaved draft.';
      const detail = (revision: string, text: string) => ({
        id: 'typing-reply',
        contentRevision: revision,
        contentSchemaVersion: 2,
        ingredients: ['200 g pasta'],
        recipeInstructions: [{ name: null, itemListElement: [{ text }] }],
        instructionSections: [
          { id: 'section', name: null, steps: [{ id: 'step', text, textRevision: text }] },
        ],
      });
      const original = detail('before', source);
      const saved = detail('saved', submitted);
      const projection = (revision: string, text: string) => ({
        recipeId: original.id,
        contentRevision: revision,
        version: revision,
        targetServings: 8,
        lines: [
          {
            lineId: 'pasta',
            originalText: '200 g pasta',
            name: 'pasta',
            quantity: 400,
            unitText: 'g',
            status: 'scaled',
          },
        ],
        instructionProjection: {
          sections: [
            {
              sectionId: 'section',
              name: null,
              steps: [{ stepId: 'step', originalText: text, text, textRevision: text }],
            },
          ],
        },
      });
      getRecipeMock.mockResolvedValue(original);
      getIngredientProjectionMock.mockResolvedValue(projection('before', source));
      render(
        <CooksMode
          recipe={{ id: original.id, name: 'Pasta', image: '' }}
          ingredientContext={
            phase === 'dated-projection'
              ? { supperDate: '2026-10-16', context: 'proposed' }
              : undefined
          }
          onClose={vi.fn()}
        />
      );
      fireEvent.click(await screen.findByTestId('ingredient-toggle'));
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: submitted } });
      let finish!: (value: any) => void;
      const held = new Promise((resolve) => {
        finish = resolve;
      });
      if (phase === 'write') updateRecipeMock.mockReturnValueOnce(held);
      else if (phase === 'dated-projection') {
        updateRecipeMock.mockResolvedValueOnce(saved);
        getIngredientProjectionMock.mockReturnValueOnce(held);
      } else updateRecipeMock.mockRejectedValueOnce(new TypeError('reply lost'));
      fireEvent.click(screen.getByTestId('cooks-mode-save-edit'));
      if (phase === 'recovery-read') {
        await screen.findByRole('alert');
        getRecipeMock.mockReturnValueOnce(held);
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await waitFor(() => expect(getRecipeMock).toHaveBeenCalledTimes(2));
      } else if (phase === 'dated-projection')
        await waitFor(() => expect(getIngredientProjectionMock).toHaveBeenCalledTimes(2));
      else await waitFor(() => expect(updateRecipeMock).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('cooks-mode-save-edit')).toBeDisabled();
      fireEvent.change(screen.getByRole('textbox'), { target: { value: latest } });
      await act(async () =>
        finish(phase === 'dated-projection' ? projection('saved', submitted) : saved)
      );
      expect(screen.getByRole('textbox')).toHaveValue(latest);
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't save this step.");
      expect(screen.queryByText('Step saved')).not.toBeInTheDocument();
      expect(updateRecipeMock).toHaveBeenCalledTimes(1);
      getRecipeMock.mockResolvedValue(saved);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.getByTestId('cooks-mode-save-edit')).toBeEnabled());
      expect(screen.getByRole('textbox')).toHaveValue(latest);
      expect(updateRecipeMock).toHaveBeenCalledTimes(1);
      expect(preparationMocks.prepareSupper).not.toHaveBeenCalled();
    }
  );

  it('retains a dated canonical draft while its coherent projection is still pending', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'pending-canonical',
      contentSchemaVersion: 2,
      contentRevision: 'original',
      ingredients: ['200 g pasta'],
      recipeInstructions: [{ name: null, itemListElement: [{ text: 'Add 200 g pasta.' }] }],
      instructionSections: [
        { id: 'section', name: null, steps: [{ id: 'step', text: 'Add 200 g pasta.' }] },
      ],
    });
    let finishProjection!: (value: any) => void;
    getIngredientProjectionMock.mockReturnValue(
      new Promise((resolve) => {
        finishProjection = resolve;
      })
    );
    updateRecipeMock.mockResolvedValue({
      id: 'pending-canonical',
      contentRevision: 'saved',
      recipeInstructions: ['Edited source.'],
    });
    render(
      <CooksMode
        recipe={{ id: 'pending-canonical', name: 'Pasta', image: '' }}
        ingredientContext={{ supperDate: '2026-10-16', context: 'proposed' }}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Edited source.' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save this step.");
    expect(screen.getByRole('textbox')).toHaveValue('Edited source.');
    expect(updateRecipeMock).not.toHaveBeenCalled();
    await act(async () =>
      finishProjection({
        recipeId: 'pending-canonical',
        contentRevision: 'original',
        version: 'dated-eight',
        targetServings: 8,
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
          sections: [
            {
              sectionId: 'section',
              name: null,
              steps: [
                { stepId: 'step', originalText: 'Add 200 g pasta.', text: 'Add 400 g pasta.' },
              ],
            },
          ],
        },
      })
    );
    expect(screen.getByRole('textbox')).toHaveValue('Edited source.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Add 400 g pasta.')).toBeVisible();
    expect(getIngredientProjectionMock).toHaveBeenCalledTimes(1);
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
  });

  it('prepares only the saved occurrence using guards captured with displayed quantities', async () => {
    const id = 'saved-pasta';
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: ['200 g pasta'],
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
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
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
      const context = {
        supperDate: '2026-10-16',
        context: 'assigned' as const,
        occurrenceId: '11111111-1111-4111-8111-111111111121',
      };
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
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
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
    fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
    expect(screen.getAllByTestId('ingredient-toggle')[0]).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps the original uncertain request when later review cannot resolve the captured occurrence', async () => {
    const id = 'recreated-review';
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
    const displayed = {
      recipeId: id,
      ...context,
      version: 'six',
      preparationPlanToken: 'original-plan',
      preparationServingVersion: 'original-six',
      targetServings: 6,
      lines: [],
    };
    getRecipeMock.mockResolvedValue({ id, ingredients: [], recipeInstructions: ['Serve.'] });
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
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
    const displayed = {
      recipeId: id,
      ...context,
      version: 'six',
      preparationPlanToken: 'plan',
      preparationServingVersion: 'six',
      targetServings: 6,
      lines: [],
    };
    getRecipeMock.mockResolvedValue({ id, ingredients: [], recipeInstructions: ['Serve.'] });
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
    expect(await screen.findByText('Prepared')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Review current supper' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark recipe as cooked' })).toBeNull();
    expect(preparationMocks.prepareSupper).toHaveBeenCalledTimes(1);
  });

  it('keeps prepared ingredients and instructions readable without another completion', async () => {
    const id = 'prepared-pasta';
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: ['200 g pasta'],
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
    expect(await screen.findByText('Prepared')).toBeVisible();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Serve.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Mark recipe as cooked' })).toBeNull();
    expect(cookingMocks.markCooked).not.toHaveBeenCalled();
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

  it('reads assigned dated ingredients while preserving original instructions and original-basis editing', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'dated-pasta',
      name: 'Pasta',
      servings: 2,
      ingredients: ['200 g pasta', 'Salt to taste'],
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
    expect(screen.getByTestId('cooking-instruction-limitation')).toHaveTextContent(
      'step amounts remain original'
    );
    expect(getIngredientProjectionMock).toHaveBeenCalledWith('dated-pasta', context);
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Add 200 g pasta.')).toBeVisible();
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
      // The prompt stays pinned to the top of the scrolling cooking area so it is never scrolled away.
      expect(screen.getByTestId('cooking-update-bar')).toHaveClass('sticky', 'top-0');
      expect(screen.getByText('Add 400 g pasta.')).toBeVisible();
      // Report metadata applies immediately, without installing its new instruction source.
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
        recipeInstructions: ['Add 200 g pasta.'],
        importIssue: { reasons: ['steps'], note: 'Saved feedback', status: 'reported' },
      };
      const updated = {
        ...recipe,
        contentRevision: action === 'same-revision' ? 'before' : 'after',
        ingredients:
          action === 'same-revision' ? recipe.ingredients : ['250 g pasta', 'Salt to taste'],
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
    // An unrelated date changes the optimistic week version, but not this supper's quantities.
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
    fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
    expect(screen.getByText('600 g pasta')).toBeVisible();
    expect(screen.getAllByTestId('ingredient-toggle')[0]).toHaveAttribute('aria-checked', 'true');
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
    fireEvent.click(screen.getByRole('button', { name: 'Ingredients' }));
    expect(screen.getAllByTestId('ingredient-toggle')[0]).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps the recipe photo and direct controls separate from reading position', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      sourceType: 'photos',
      imageCount: 1,
      finishedDishIndex: -1,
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
    expect(
      within(screen.getByTestId('cooking-reading-context')).getByTestId('cooks-mode-step-indicator')
    ).toHaveTextContent('Check & Prep');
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
      recipeInstructions: ['Cook.'],
    });
    render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Check & Prep' });
    expect(screen.queryByTestId('cooks-mode-original')).toBeNull();
  });

  it('opens the website externally and uses images when its URL is absent', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      sourceType: 'url',
      sourceUrl: 'https://example.test/soup',
      imageCount: 0,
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
      recipeInstructions: ['Cook.'],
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
    expect(screen.queryByRole('heading', { name: 'Check & Prep' })).not.toBeInTheDocument();
    await act(async () =>
      finish({
        id: 'recipe-1',
        ingredients: ['Returned pasta', 'Returned sauce'],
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
    await screen.findByRole('heading', { name: 'Check & Prep' });
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByText('Actual instruction')).toBeVisible();
  });

  it.each([null, [], ['   '], [{ text: '' }]])(
    'explains absent or unusable instructions %j without invented steps',
    async (recipeInstructions) => {
      getRecipeMock.mockResolvedValue({ id: 'recipe-1', canReimport: false, recipeInstructions });
      render(<CooksMode recipe={{ id: 'recipe-1', name: 'Pasta', image: '' }} onClose={vi.fn()} />);
      expect(await screen.findByTestId('cooks-mode-no-steps')).toHaveTextContent(
        'Cooking instructions are not available for this recipe.'
      );
      expect(screen.queryByRole('button', { name: 'Report steps' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Open recipe details' }));
      expect(screen.getByTestId('recipe-detail-sheet')).toHaveTextContent('recipe-1');
    }
  );

  it('offers contextual reporting and acknowledges background reimport while keeping completion available', async () => {
    const recipe = { id: 'recipe-1', canReimport: true, ingredients: [], recipeInstructions: [] };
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
      recipeInstructions: ['Recovered instruction'],
    });
    fireEvent.click(screen.getByTestId('cooks-mode-content-retry'));
    await screen.findByRole('heading', { name: 'Check & Prep' });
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

  it('defaults missing cooking preferences to All steps without a feature snapshot', async () => {
    const id = '11111111-1111-4111-8111-111111111118';
    setCookingView(null);
    getRecipeMock.mockResolvedValue({ id, recipeInstructions: ['Boil water', 'Cook pasta'] });

    render(<CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} />);

    const allStepsButton = await screen.findByRole('button', { name: 'All steps' });
    expect(allStepsButton).toHaveAttribute('aria-pressed', 'true');
    expect(allStepsButton).toHaveTextContent('');
    expect(allStepsButton.querySelector('.lucide-file')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(screen.getByTestId('all-steps-recipe-list')).toHaveTextContent('Cook pasta');
  });

  it('switches views locally and persists only for the selected member', async () => {
    const id = '11111111-1111-4111-8111-111111111117';
    const updateMemberPreferences = vi.fn().mockResolvedValue({
      ...member,
      cookingViewMode: 'all-steps',
    });
    useFamilyStore.setState({ updateMemberPreferences });
    getRecipeMock.mockResolvedValue({ id, recipeInstructions: ['Boil water', 'Cook pasta'] });
    render(<CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} />);

    const stepByStepButton = await screen.findByRole('button', { name: 'Step by step' });
    const allStepsButton = screen.getByRole('button', { name: 'All steps' });
    expect(stepByStepButton).toHaveAttribute('aria-pressed', 'true');
    expect(stepByStepButton.querySelector('.lucide-layers-3')).toBeInTheDocument();
    expect(screen.queryByText('Remembered for Alex')).not.toBeInTheDocument();
    fireEvent.click(allStepsButton);

    expect(updateMemberPreferences).toHaveBeenCalledWith(member.id, {
      cookingViewMode: 'all-steps',
    });
    expect(allStepsButton).toHaveAttribute('aria-pressed', 'true');
    expect(stepByStepButton).toHaveAttribute('aria-pressed', 'false');
    expect(allStepsButton.querySelector('.lucide-file')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(screen.getByTestId('all-steps-recipe-list')).toHaveTextContent('Cook pasta');
    expect(
      within(screen.getByTestId('cooks-mode-hero')).getByTestId('cooking-view-toggle')
    ).toBeInTheDocument();
  });

  it('keeps a session view and offers retry when preference persistence fails', async () => {
    const id = '11111111-1111-4111-8111-111111111116';
    const updateMemberPreferences = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({
        ...member,
        cookingViewMode: 'all-steps',
      });
    useFamilyStore.setState({ updateMemberPreferences });
    getRecipeMock.mockResolvedValue({ id, recipeInstructions: ['Boil water'] });
    render(<CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'All steps' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save for Alex");
    expect(screen.getByRole('button', { name: 'All steps' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(updateMemberPreferences).toHaveBeenCalledTimes(2));
  });

  it.each([false, true])(
    'records the viewed recipe on completion without a parent callback (single page: %s)',
    async (singlePage) => {
      const id = '550e8400-e29b-41d4-a716-446655440102';
      getRecipeMock.mockResolvedValue({ id, name: 'Lunch', recipeInstructions: ['Cook lunch.'] });
      if (singlePage) {
        setCookingView('all-steps');
      }
      const onClose = vi.fn();
      render(<CooksMode recipe={{ id, name: 'Lunch', image: '' }} onClose={onClose} />);
      fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
      await screen.findByText('Cook lunch.');
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      await waitFor(() => expect(cookingMocks.markCooked).toHaveBeenCalledWith(id));
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    }
  );

  it('keeps cooking open and shows an error if saving completion fails', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440102';
    getRecipeMock.mockResolvedValue({ id, recipeInstructions: ['Cook lunch.'] });
    cookingMocks.markCooked.mockRejectedValueOnce(new Error('Saving failed'));
    const onClose = vi.fn();
    render(<CooksMode recipe={{ id, name: 'Lunch', image: '' }} onClose={onClose} />);
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
    await screen.findByText('Cook lunch.');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save cooking completion');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('returns to ingredients without losing checks, the step bookmark, or the reading offset', async () => {
    const id = '11111111-1111-4111-8111-111111111113';
    getRecipeMock.mockResolvedValue({
      id,
      ingredients: ['Pasta', 'Butter'],
      recipeInstructions: ['Boil water.', 'Cook pasta.'],
    });
    setCookingView('all-steps');
    const onCooked = vi.fn();
    render(
      <CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} onCooked={onCooked} />
    );
    const [ingredient] = await screen.findAllByTestId('ingredient-toggle');
    expect(ingredient).toBeDefined();
    if (!ingredient) return;
    fireEvent.click(ingredient);
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    const scroll = screen.getByTestId('cooks-mode-instructions');
    scroll.scrollTop = 137;
    act(() => usePlannerStore.getState().setCookProgress(id, 2));
    fireEvent.click(screen.getByRole('button', { name: 'Ingredients' }));
    expect(scroll.scrollTop).toBe(0);
    expect(screen.getByRole('heading', { name: 'Check & Prep' })).toBeInTheDocument();
    expect(screen.getAllByTestId('ingredient-toggle')[0]).toHaveAttribute('aria-checked', 'true');
    expect(usePlannerStore.getState().cookProgress[id]).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: /Resume steps/ }));
    expect(screen.getByTestId('all-steps-recipe-list')).toBeInTheDocument();
    expect(scroll.scrollTop).toBe(137);
    expect(screen.getByTestId('cooks-mode-step-indicator')).toHaveTextContent('2 / 2');
    expect(onCooked).not.toHaveBeenCalled();
    expect(getRecipeMock).toHaveBeenCalledOnce();
  });

  it('renders section context, supplied headings, and scan-friendly source text without changing edits', async () => {
    const id = '11111111-1111-4111-8111-111111111114';
    const text =
      '1. Verser 60 ml (1/4 tasse) de pâte. Cuire environ 1 minute. Retourner et cuire 30 secondes.';
    const recipeInstructions = [
      {
        '@type': 'HowToSection',
        name: 'Crêpes de base',
        itemListElement: [
          { name: 'Cuire les crêpes', text },
          { name: '', text: 'Réserver au chaud. Couvrir.\n\nServir avec la salade.' },
        ],
      },
    ];
    getRecipeMock.mockResolvedValue({ id, recipeInstructions });
    setCookingView('all-steps');
    render(<CooksMode recipe={{ id, name: 'Crêpes', image: '' }} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
    expect(screen.getAllByText('Crêpes de base')).toHaveLength(1);
    const row = screen.getByTestId('single-page-step-1');
    expect(within(row).getByRole('heading', { name: 'Cuire les crêpes' })).toBeInTheDocument();
    const body = within(row).getByTestId('single-page-step-body-1');
    expect(body.textContent).toBe(text);
    expect(row.textContent).toBe(`Crêpes de baseCuire les crêpes${text}`);
    expect(body.querySelectorAll('p')).toHaveLength(1);
    expect(body.querySelectorAll('strong')).toHaveLength(0);
    const untitled = screen.getByTestId('single-page-step-2');
    expect(within(untitled).queryByRole('heading')).not.toBeInTheDocument();
    const paragraphs = within(untitled)
      .getByTestId('single-page-step-body-2')
      .querySelectorAll('p');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toHaveTextContent('Réserver au chaud. Couvrir.');
    expect(paragraphs[1]).toHaveTextContent('Servir avec la salade.');
    fireEvent.click(within(row).getByRole('button', { name: 'Edit step 1' }));
    expect(screen.getByLabelText('Edit step 1 instructions')).toHaveValue(text);
    expect(screen.getByRole('button', { name: 'Ingredients' })).toBeDisabled();
    for (const label of ['Step by step', 'All steps']) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled();
      expect(screen.getByRole('button', { name: label })).toHaveAttribute(
        'title',
        'Save or cancel your edit to change view.'
      );
    }
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Ingredients' })).toBeEnabled();
  });

  it('keeps preparation and then renders every editable step on one page when enabled', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      ingredients: ['Pasta'],
      recipeInstructions: ['Boil water', 'Cook pasta'],
    });
    updateRecipeMock.mockResolvedValue(undefined);
    setCookingView('all-steps');

    render(
      <CooksMode recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '' }} onClose={vi.fn()} />
    );

    expect(await screen.findByRole('heading', { name: 'Check & Prep' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(await screen.findByTestId('all-steps-recipe-list')).toHaveTextContent('Boil water');
    expect(screen.getByTestId('all-steps-recipe-list')).toHaveTextContent('Cook pasta');
    expect(screen.queryByRole('heading', { name: /^Step \d+$/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit step 2' }));
    fireEvent.change(screen.getByLabelText('Edit step 2 instructions'), {
      target: { value: 'Cook gently' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(updateRecipeMock).toHaveBeenCalledWith('recipe-1', {
        recipeInstructions: ['Boil water', 'Cook gently'],
      })
    );
  });

  it('tracks single-page reading position without remounting rows or completing cooking', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    // Use a consistent structured representation, including a redundant source title.
    getRecipeMock.mockResolvedValue({
      id,
      recipeInstructions: [
        { name: 'Step 1', text: 'Boil water' },
        { name: 'Simmer gently', text: 'Cook pasta' },
      ],
    });
    setCookingView('all-steps');
    const onCooked = vi.fn();
    const { unmount } = render(
      <CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} onCooked={onCooked} />
    );
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
    expect(screen.queryByRole('heading', { name: 'Step 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cooking steps' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Simmer gently' })).toBeInTheDocument();
    expect(screen.getByTestId('cooks-mode-step-next')).toHaveTextContent('Cooked');
    expect(screen.getByTestId('cooks-mode-step-next')).toHaveAccessibleName(
      'Mark recipe as cooked'
    );
    expect(screen.getByTestId('cooks-mode-step-next').querySelector('svg')).toBeNull();
    const scroll = screen.getByTestId('cooks-mode-instructions');
    const row = screen.getByTestId('single-page-step-2');
    vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue({ top: 0 } as DOMRect);
    vi.spyOn(screen.getByTestId('single-page-step-1'), 'getBoundingClientRect').mockReturnValue({
      top: -300,
    } as DOMRect);
    const secondRect = vi
      .spyOn(row, 'getBoundingClientRect')
      .mockReturnValue({ top: 0 } as DOMRect);
    fireEvent.scroll(scroll);
    expect(screen.getByTestId('cooks-mode-step-indicator')).toHaveTextContent('2 / 2');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByTestId('single-page-step-2')).toBe(row);
    expect(onCooked).not.toHaveBeenCalled();
    secondRect.mockReturnValue({ top: 300 } as DOMRect);
    fireEvent.scroll(scroll);
    expect(screen.getByTestId('cooks-mode-step-indicator')).toHaveTextContent('1 / 2');
    fireEvent.click(screen.getByTestId('single-page-edit-step-2'));
    const editor = screen.getByLabelText('Edit step 2 instructions');
    fireEvent.change(editor, { target: { value: 'Keep this draft' } });
    secondRect.mockReturnValue({ top: 0 } as DOMRect);
    fireEvent.scroll(scroll);
    expect(screen.getByLabelText('Edit step 2 instructions')).toBe(editor);
    expect(editor).toHaveValue('Keep this draft');
    expect(usePlannerStore.getState().cookProgress[id]).toBe(2);
    unmount();
    render(
      <CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} onCooked={onCooked} />
    );
    expect(await screen.findByTestId('cooks-mode-step-indicator')).toHaveTextContent('2 / 2');
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(onCooked).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves focused headings, Next/Back navigation, and ignores scrolling with the flag off', async () => {
    const id = '11111111-1111-4111-8111-111111111112';
    getRecipeMock.mockResolvedValue({ id, recipeInstructions: ['Boil water', 'Cook pasta'] });
    render(<CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
    expect(screen.getByRole('heading', { name: 'Step 1' })).toBeInTheDocument();
    expect(screen.getByTestId('cooks-mode-step-next')).toHaveTextContent('Next');
    fireEvent.scroll(screen.getByTestId('cooks-mode-instructions'));
    expect(screen.getByTestId('cooks-mode-step-indicator')).toHaveTextContent('1 / 2');
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    expect(screen.getByRole('heading', { name: 'Step 2' })).toBeInTheDocument();
    expect(screen.getByTestId('cooks-mode-step-next')).toHaveTextContent('Cooked');
    expect(screen.getByTestId('cooks-mode-step-next')).toHaveAccessibleName(
      'Mark recipe as cooked'
    );
    expect(screen.getByTestId('cooks-mode-step-next').querySelector('svg')).toBeNull();
    fireEvent.click(screen.getByTestId('cooks-mode-step-prev'));
    expect(screen.getByTestId('cooks-mode-step-text')).toHaveTextContent('Boil water');
    expect(screen.queryByTestId('all-steps-recipe-list')).not.toBeInTheDocument();
  });

  it('completes Cook Mode in place so the Home cooked state is not remounted', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      recipeInstructions: [{ name: 'Cook Pasta', text: 'Cook until al dente.' }],
    });
    const onCooked = vi.fn();
    const onClose = vi.fn();

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onCooked={onCooked}
        onClose={onClose}
      />
    );

    const nextButton = await screen.findByTestId('cooks-mode-step-next');
    fireEvent.click(nextButton);
    await screen.findByRole('heading', { name: 'Cook Pasta' });

    vi.useFakeTimers();
    try {
      fireEvent.click(nextButton);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });

      expect(onCooked).toHaveBeenCalledOnce();
      expect(onClose).toHaveBeenCalledOnce();
      expect(routerMocks.push).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports Ingredients from Check & Prep without losing checked ingredients or cook progress', async () => {
    const recipe = {
      id: 'recipe-1',
      name: 'Pasta Night',
      canReimport: true,
      importIssue: null,
      ingredients: ['Pasta', 'Tomatoes'],
      recipeInstructions: [{ name: 'Boil Water', text: 'Boil the water.' }],
    };
    getRecipeMock.mockResolvedValue(recipe);
    saveRecipeImportIssueMock.mockResolvedValue({
      recipe: {
        ...recipe,
        importIssue: { reasons: ['ingredients', 'steps'], note: null, status: 'reported' },
      },
      reimportStarted: false,
      reimportLaunchFailed: false,
      importId: null,
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    const [firstIngredient] = await screen.findAllByTestId('ingredient-toggle');
    expect(firstIngredient).toBeDefined();
    if (!firstIngredient) return;
    fireEvent.click(firstIngredient);

    const reportAction = screen.getByRole('button', { name: 'Report issue with ingredients' });
    const topActions = screen.getByTestId('cooks-mode-top-actions');
    expect(reportAction).toHaveClass('h-12', 'w-12', 'text-hearth-ink');
    expect(reportAction).toHaveTextContent('');
    expect(topActions).toContainElement(reportAction);
    expect(topActions).toContainElement(screen.getByRole('button', { name: "Close cook's mode" }));
    expect(screen.getByTestId('cooks-mode-hero')).toContainElement(reportAction);
    expect(reportAction.closest('[data-testid="cooks-mode-controls"]')).toBeNull();
    expect(screen.queryByTestId('cooks-mode-report-duplicate')).toBeNull();
    fireEvent.click(reportAction);

    expect(screen.getByRole('button', { name: 'Ingredients' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Steps' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(saveRecipeImportIssueMock).toHaveBeenCalledWith('recipe-1', {
        reasons: ['ingredients', 'steps'],
        note: null,
      })
    );
    expect(screen.queryByRole('dialog', { name: 'Report issue' })).toBeNull();
    expect(firstIngredient).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('heading', { name: 'Check & Prep' })).toBeInTheDocument();
    expect(usePlannerStore.getState().cookProgress['recipe-1']).toBeUndefined();
  });

  it('merges Steps into an existing issue and preserves its reasons, note, and active step', async () => {
    const recipe = {
      id: 'recipe-1',
      name: 'Pasta Night',
      canReimport: true,
      ingredients: ['Pasta'],
      recipeInstructions: [{ name: 'Boil Water', text: 'Boil the water.' }],
      importIssue: {
        reasons: ['ingredients'],
        note: 'The amounts are unclear',
        status: 'reported',
      },
    };
    getRecipeMock.mockResolvedValue(recipe);
    saveRecipeImportIssueMock.mockResolvedValue({
      recipe: {
        ...recipe,
        importIssue: {
          reasons: ['ingredients', 'steps'],
          note: 'The amounts are unclear',
          status: 'reported',
        },
      },
      reimportStarted: false,
      reimportLaunchFailed: false,
      importId: null,
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));
    expect(await screen.findByRole('heading', { name: 'Boil Water' })).toBeInTheDocument();

    const reportAction = screen.getByRole('button', { name: 'Report issue with steps' });
    const editAction = screen.getByRole('button', { name: 'Edit step' });
    expect(reportAction).toHaveClass('h-12', 'w-12', 'text-hearth-ink');
    expect(editAction).toHaveClass('h-12', 'w-12');
    expect(reportAction).toHaveTextContent('');
    expect(editAction).toHaveTextContent('');
    expect(screen.getByTestId('cooks-mode-top-actions')).toContainElement(reportAction);
    expect(screen.getByTestId('cooks-mode-hero')).toContainElement(reportAction);
    expect(screen.getByTestId('cooks-mode-header-controls')).toContainElement(editAction);
    expect(reportAction.closest('[data-testid="cooks-mode-controls"]')).toBeNull();
    fireEvent.click(reportAction);

    expect(screen.queryByTestId('recipe-detail-sheet')).toBeNull();
    expect(screen.getByRole('button', { name: 'Ingredients' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Steps' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('What should we check?')).toHaveValue('The amounts are unclear');

    fireEvent.click(screen.getByRole('button', { name: 'Close review issue' }));
    expect(screen.queryByRole('dialog', { name: 'Review issue' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Boil Water' })).toBeInTheDocument();
    expect(usePlannerStore.getState().cookProgress['recipe-1']).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Report issue with steps' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(saveRecipeImportIssueMock).toHaveBeenCalledWith('recipe-1', {
        reasons: ['ingredients', 'steps'],
        note: 'The amounts are unclear',
      })
    );
    expect(screen.queryByRole('dialog', { name: 'Review issue' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Boil Water' })).toBeInTheDocument();
    expect(usePlannerStore.getState().cookProgress['recipe-1']).toBe(1);
  });

  it('does not offer contextual reporting for an ineligible recipe', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Synthesized Pasta',
      canReimport: false,
      ingredients: ['Pasta'],
      recipeInstructions: [{ name: 'Step 1', text: 'Cook pasta.' }],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Synthesized Pasta', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    await screen.findByRole('heading', { name: 'Check & Prep' });
    expect(screen.queryByRole('button', { name: /Report issue with/ })).toBeNull();
  });

  it("keeps check and prep focused on ingredients, then starts recipe content at step 1 after Let's Cook", async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      description: '',
      imageUrl: '/img/pasta.jpg',
      totalTime: '30 mins',
      category: 'Dinner',
      rating: 0,
      ingredients: ['Pasta', 'Tomatoes'],
      recipeInstructions: [
        { name: 'Boil Water', text: 'Bring a large pot of salted water to a boil.' },
        { name: 'Cook Pasta', text: 'Cook the pasta until al dente.' },
      ],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByRole('heading', { name: 'Check & Prep' })).toBeInTheDocument();
    expect(screen.getByText('Pasta')).toBeInTheDocument();
    expect(screen.queryByText('Boil Water')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Bring a large pot of salted water to a boil.')
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));

    expect(await screen.findByText('Boil Water')).toBeInTheDocument();
    expect(screen.getByText('Bring a large pot of salted water to a boil.')).toBeInTheDocument();
  });

  it('aligns instructions to the left for better legibility', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      recipeInstructions: [{ name: 'Step 1', text: 'Instruction 1' }],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    // Advance past Check & Prep
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));

    const instructionArea = screen.getByText('Instruction 1').closest('.text-left');
    expect(instructionArea).toBeInTheDocument();
  });

  it('retains the dish photo and opens detail from its accessible action', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      recipeInstructions: [{ name: 'Step 1', text: 'Instruction 1' }],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    const heroImage = await screen.findByAltText('Pasta Night');
    const heroContainer = screen.getByTestId('cooks-mode-hero');

    expect(heroContainer).toContainElement(heroImage);
    expect(screen.getByTestId('cooks-mode-photo')).toContainElement(heroImage);

    const openDetails = screen.getByRole('button', { name: 'Open recipe details' });
    expect(openDetails).toBeInTheDocument();
    fireEvent.click(openDetails);
    expect(screen.getByTestId('recipe-detail-sheet')).toBeInTheDocument();
  });

  it.each([true, false])(
    'keeps one focused editor at the responsive action owner (stacked: %s)',
    async (stacked) => {
      layoutMocks.stacked = stacked;
      getRecipeMock.mockResolvedValue({
        id: 'recipe-1',
        name: 'Pasta',
        recipeInstructions: ['First instruction', 'Second instruction'],
      });
      render(
        <CooksMode
          recipe={{ id: 'recipe-1', name: 'Pasta', image: '/pasta.jpg' }}
          onClose={vi.fn()}
        />
      );
      await screen.findByTestId('cooks-mode-step-next');
      expect(screen.queryByRole('button', { name: 'Edit step' })).toBeNull();
      fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      const edit = screen.getByRole('button', { name: 'Edit step' });
      expect(
        screen.getByTestId(stacked ? 'cooks-mode-header-controls' : 'cooking-reading-context')
      ).toContainElement(edit);
      fireEvent.click(edit);
      expect(screen.getByRole('textbox')).toHaveValue('First instruction');
      expect(screen.queryByRole('button', { name: 'Edit step' })).toBeNull();
      expect(screen.queryByTestId('recipe-detail-sheet')).toBeNull();
      fireEvent.click(screen.getByTestId('cooks-mode-cancel-edit'));
      fireEvent.click(screen.getByTestId('cooking-view-all-steps'));
      expect(screen.queryByRole('button', { name: 'Edit step' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Edit step 1' })).toBeInTheDocument();
    }
  );

  it('allows editing a step and saves on explicit Save button click', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      recipeInstructions: ['Original Step 1', 'Original Step 2'],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    // Advance to Step 1
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));

    // Should find a pencil icon to trigger edit
    const editBtn = screen.getByTestId('cooks-mode-edit-step');
    fireEvent.click(editBtn);

    const textarea = screen.getByDisplayValue('Original Step 1');
    fireEvent.change(textarea, { target: { value: 'Updated Step 1' } });

    // Save button should be present
    const saveBtn = screen.getByTestId('cooks-mode-save-edit');
    fireEvent.click(saveBtn);

    await waitFor(() =>
      expect(updateRecipeMock).toHaveBeenCalledWith('recipe-1', {
        recipeInstructions: ['Updated Step 1', 'Original Step 2'],
      })
    );
    expect(await screen.findByText('Updated Step 1')).toBeInTheDocument();
  });

  it('cancels editing without saving when Cancel button is clicked', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      recipeInstructions: ['Original Step 1'],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    // Advance to Step 1
    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));

    fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
    const textarea = screen.getByDisplayValue('Original Step 1');
    fireEvent.change(textarea, { target: { value: 'Nonsense' } });

    const cancelBtn = screen.getByTestId('cooks-mode-cancel-edit');
    fireEvent.click(cancelBtn);

    expect(updateRecipeMock).not.toHaveBeenCalled();
    expect(screen.getByText('Original Step 1')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Nonsense')).not.toBeInTheDocument();
  });

  it('ingredient checklist toggles aria-checked on tap', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      ingredients: ['Pasta', 'Tomatoes'],
      recipeInstructions: [{ name: 'Step 1', text: 'Cook pasta.' }],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    const toggles = await screen.findAllByTestId('ingredient-toggle');
    const [first] = toggles;
    expect(first).toBeDefined();
    if (!first) return;

    expect(first).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-checked', 'false');
  });

  it('dietary badge text is absent on the ingredient prep screen', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      isVegetarian: true,
      ingredients: ['Pasta'],
      recipeInstructions: [{ name: 'Step 1', text: 'Cook pasta.' }],
    });

    render(
      <CooksMode
        recipe={{
          id: 'recipe-1',
          name: 'Pasta Night',
          image: '/img/pasta.jpg',
          isVegetarian: true,
        }}
        onClose={vi.fn()}
      />
    );

    await screen.findByTestId('ingredient-toggle');

    expect(screen.queryByText('Plant-Powered Choice!')).not.toBeInTheDocument();
    expect(screen.queryByText('Healthy Pick!')).not.toBeInTheDocument();
  });

  it('next button reads "Let\'s Cook" on the ingredient prep screen (step 0)', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      ingredients: ['Pasta'],
      recipeInstructions: [{ name: 'Step 1', text: 'Cook pasta.' }],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    await screen.findByTestId('ingredient-toggle');

    expect(screen.getByTestId('cooks-mode-step-next')).toHaveTextContent("Let's Cook");
  });
});

it('requests the external original after the cooking reader loads', async () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

  let finish!: (value: unknown) => void;
  getRecipeMock.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const view = render(
    <CooksMode recipe={{ id: 'external', name: 'Private', image: '' }} onClose={vi.fn()} />
  );
  try {
    await act(async () =>
      finish({
        id: 'external',
        name: 'Private',
        sourceType: 'url',
        sourceUrl: 'https://private.invalid/source',
        recipeInstructions: ['Cook.'],
      })
    );
    fireEvent.click(screen.getByTestId('cooks-mode-original'));
    expect(open).toHaveBeenCalledOnce();
  } finally {
    view.unmount();

    open.mockRestore();
  }
});

describe('Cook’s Mode pull-forward & Era 3 recovery surfaces', () => {
  beforeEach(() => {
    setCookingView('step-by-step');
    getRecipeMock.mockReset();
    getIngredientProjectionMock.mockReset();
    updateRecipeMock.mockReset();
    preparationMocks.prepareSupper.mockReset();
    cookingMocks.markCooked.mockReset();
    cookingMocks.confirmPreparation.mockReset();
  });

  it('auto-applies remote quantity changes on window focus before cooking progress starts', async () => {
    const id = 'auto-focus-pasta';
    const context = {
      supperDate: '2026-05-06',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
    const projected = (count: number) => ({
      recipeId: id,
      ...context,
      baseServings: 2,
      targetServings: count,
      factor: count / 2,
      status: 'scaled',
      version: String(count),
      contentRevision: 'rev-1',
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
    getRecipeMock.mockResolvedValue({
      id,
      name: 'Pasta',
      ingredients: ['200 g pasta'],
      recipeInstructions: ['Add 200 g pasta.'],
    });
    getIngredientProjectionMock.mockResolvedValue(projected(4));
    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByText('400 g pasta')).toBeVisible();
    getIngredientProjectionMock.mockResolvedValue(projected(6));
    fireEvent.focus(window);
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    expect(screen.getByTestId('cooking-portion-context')).toHaveTextContent('6 portions');
    expect(screen.queryByRole('button', { name: 'Refresh quantities' })).not.toBeInTheDocument();
  });

  it('unifies preparation conflict and changed quantities into one Era 3 Hearth bar with one action', async () => {
    setCookingView('all-steps');
    const id = 'unified-bar-pasta';
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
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
      recipeInstructions: ['Serve.'],
    });
    getIngredientProjectionMock.mockResolvedValueOnce(displayed).mockResolvedValue(changed);
    preparationMocks.prepareSupper.mockRejectedValue({ responseStatusCode: 409 });

    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(await screen.findByTestId('ingredient-toggle'));
    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark recipe as cooked' }));

    const bar = await screen.findByTestId('preparation-review');
    expect(bar).toHaveClass('border-hearth-line', 'bg-terracotta-50');
    const reviewBtn = within(bar).getByRole('button', { name: 'Review current supper' });
    expect(within(bar).getAllByRole('button')).toHaveLength(1);
    expect(reviewBtn).toHaveClass('min-h-12', 'focus-visible:outline-ink-body');

    fireEvent.click(reviewBtn);
    await waitFor(() =>
      expect(within(bar).getByRole('button', { name: 'Refresh quantities' })).toBeInTheDocument()
    );
    expect(screen.getAllByTestId('preparation-review')).toHaveLength(1);
    expect(screen.queryByTestId('cooking-update-bar')).not.toBeInTheDocument();
    expect(within(bar).getAllByRole('button')).toHaveLength(1);
    expect(within(bar).getByTestId('cooking-quantities-available')).toBeVisible();
  });

  it('styles projection, step-edit, completion, and view-save inline errors with Hearth tokens and >= 48px Button triggers', async () => {
    const id = 'errors-pasta';
    const context = {
      supperDate: '2026-10-16',
      context: 'assigned' as const,
      occurrenceId: '11111111-1111-4111-8111-111111111121',
    };
    const updateMemberPreferences = vi.fn().mockResolvedValue(null);
    useFamilyStore.setState({ updateMemberPreferences });
    getRecipeMock.mockResolvedValue({
      id,
      name: 'Pasta',
      ingredients: ['200 g pasta'],
      recipeInstructions: ['Boil water.'],
    });
    getIngredientProjectionMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      recipeId: id,
      ...context,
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
    });

    render(
      <CooksMode
        recipe={{ id, name: 'Pasta', image: '' }}
        ingredientContext={context}
        onClose={vi.fn()}
      />
    );

    const projAlert = await screen.findByText('Could not confirm ingredients for this supper.');
    const projCard = projAlert.closest('[role="alert"]');
    expect(projCard).toHaveClass('border-hearth-line', 'bg-terracotta-50');
    const projRetry = within(projCard as HTMLElement).getByRole('button', { name: 'Retry' });
    expect(projRetry).toHaveClass('min-h-12', 'focus-visible:outline-ink-body');
    fireEvent.click(projRetry);
    expect(await screen.findByText('400 g pasta')).toBeVisible();

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
    fireEvent.click(screen.getByTestId('cooks-mode-edit-step'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Edited' } });
    updateRecipeMock.mockRejectedValueOnce(new Error('save failed'));
    fireEvent.click(screen.getByTestId('cooks-mode-save-edit'));
    const stepAlert = (await screen.findByText("Couldn't save this step.")).closest(
      '[role="alert"]'
    );
    expect(stepAlert).toHaveClass('border-hearth-line', 'bg-terracotta-50');
    expect(within(stepAlert as HTMLElement).getByRole('button', { name: 'Try again' })).toHaveClass(
      'min-h-12',
      'focus-visible:outline-ink-body'
    );
    fireEvent.click(screen.getByTestId('cooks-mode-cancel-edit'));

    fireEvent.click(screen.getByRole('button', { name: 'All steps' }));
    const viewAlert = (await screen.findByText(/Couldn't save for Alex/)).closest('[role="alert"]');
    expect(viewAlert).toHaveClass('border-hearth-line', 'bg-terracotta-50');
    expect(within(viewAlert as HTMLElement).getByRole('button', { name: 'Retry' })).toHaveClass(
      'min-h-12',
      'focus-visible:outline-ink-body'
    );

    preparationMocks.prepareSupper.mockRejectedValueOnce({ responseStatusCode: 409 });
    fireEvent.click(screen.getByRole('button', { name: 'Mark recipe as cooked' }));
    const completionAlert = await screen.findByText(
      'Could not save cooking completion. Please try again.'
    );
    expect(completionAlert).toHaveClass('border-hearth-line', 'bg-terracotta-50');
  });
});
