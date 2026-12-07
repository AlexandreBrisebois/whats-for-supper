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
});
