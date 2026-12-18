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

const savedSteps = (...texts: string[]) => [
  { id: 'section', name: null, steps: texts.map((text, index) => ({ id: `step-${index}`, text })) },
];
const structuredSteps = (...texts: string[]) => ({
  instructionSections: savedSteps(...texts),
  recipeInstructions: [{ name: null, itemListElement: texts.map((text) => ({ text })) }],
});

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

  it('defaults missing cooking preferences to All steps without a feature snapshot', async () => {
    const id = '11111111-1111-4111-8111-111111111118';
    setCookingView(null);
    getRecipeMock.mockResolvedValue({ id, recipeInstructions: ['Boil water', 'Cook pasta'] });

    render(<CooksMode recipe={{ id, name: 'Pasta', image: '' }} onClose={vi.fn()} />);

    const allStepsButton = await screen.findByRole('button', { name: 'All steps' });
    expect(allStepsButton).toHaveAttribute('aria-pressed', 'true');
    expect(allStepsButton).toHaveTextContent('All');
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
    fireEvent.click(screen.getByTestId('cooks-mode-ingredients-peek'));
    const sheet = await screen.findByTestId('cooks-mode-ingredients-sheet');
    expect(within(sheet).getByRole('heading', { name: /Ingredients/ })).toBeInTheDocument();
    expect(within(sheet).getAllByTestId('ingredient-toggle')[0]).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(usePlannerStore.getState().cookProgress[id]).toBe(2);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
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
    getRecipeMock.mockResolvedValue({ id, contentSchemaVersion: 2, recipeInstructions });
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
    expect(screen.queryByTestId('cooks-mode-ingredients-peek')).toBeNull();
    for (const label of ['Step by step', 'All steps']) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled();
      expect(screen.getByRole('button', { name: label })).toHaveAttribute(
        'title',
        'Save or cancel your edit to change view.'
      );
    }
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('cooks-mode-ingredients-peek')).toBeEnabled();
  });

  it('keeps preparation and then renders every editable step on one page when enabled', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      ingredients: ['Pasta'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      ...structuredSteps('Boil water', 'Cook pasta'),
    });
    updateRecipeMock.mockResolvedValue(undefined);
    setCookingView('all-steps');

    render(
      <CooksMode recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '' }} onClose={vi.fn()} />
    );

    expect(await screen.findByRole('heading', { name: /Ingredients/ })).toBeInTheDocument();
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
        expectedContentRevision: 'r1',
        instructionSections: savedSteps('Boil water', 'Cook gently'),
      })
    );
  });

  it('tracks single-page reading position without remounting rows or completing cooking', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    getRecipeMock.mockResolvedValue({
      id,
      contentSchemaVersion: 2,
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
    expect(
      screen.getByTestId('cooks-mode-step-next').querySelector('.lucide-check')
    ).not.toBeNull();
    expect(
      screen.getByTestId('cooks-mode-step-next').querySelector('.lucide-chevron-right')
    ).toBeNull();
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
    expect(
      screen.getByTestId('cooks-mode-step-next').querySelector('.lucide-check')
    ).not.toBeNull();
    expect(
      screen.getByTestId('cooks-mode-step-next').querySelector('.lucide-chevron-right')
    ).toBeNull();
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

    const reviewDialog = screen.getByRole('dialog', { name: 'Report issue' });
    expect(within(reviewDialog).getByRole('button', { name: 'Ingredients' })).toHaveAttribute(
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
    expect(screen.getByRole('heading', { name: /Ingredients/ })).toBeInTheDocument();
    expect(usePlannerStore.getState().cookProgress['recipe-1']).toBeUndefined();
  });

  it('merges Steps into an existing issue and preserves its reasons, note, and active step', async () => {
    const recipe = {
      id: 'recipe-1',
      name: 'Pasta Night',
      canReimport: true,
      ingredients: ['Pasta'],
      contentSchemaVersion: 2,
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
    const reviewDialog = screen.getByRole('dialog', { name: 'Review issue' });
    expect(within(reviewDialog).getByRole('button', { name: 'Ingredients' })).toHaveAttribute(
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

    await screen.findByRole('heading', { name: /Ingredients/ });
    expect(screen.queryByRole('button', { name: /Report issue with/ })).toBeNull();
  });

  it("keeps check and prep focused on ingredients, then starts recipe content at step 1 after Let's Cook", async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      description: '',
      imageUrl: '/img/pasta.jpg',
      totalTime: '30 mins',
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

    expect(await screen.findByRole('heading', { name: /Ingredients/ })).toBeInTheDocument();
    expect(screen.getByText('Pasta')).toBeInTheDocument();
    expect(screen.queryByText('Boil Water')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Bring a large pot of salted water to a boil.')
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('cooks-mode-step-next'));

    expect(await screen.findByText('Boil Water')).toBeInTheDocument();
    expect(screen.getByText('Bring a large pot of salted water to a boil.')).toBeInTheDocument();
  });

  describe('hero photo viewer', () => {
    const renderWithPhoto = async (image = '/img/pasta.jpg') => {
      getRecipeMock.mockResolvedValue({
        id: 'recipe-1',
        name: 'Pasta Night',
        recipeInstructions: [{ name: 'Step 1', text: 'Instruction 1' }],
      });
      const onClose = vi.fn();
      render(
        <CooksMode recipe={{ id: 'recipe-1', name: 'Pasta Night', image }} onClose={onClose} />
      );
      if (image) await screen.findByAltText('Pasta Night');
      else await screen.findByTestId('cooks-mode-hero');
      return onClose;
    };

    it.each([true, false])(
      'opens the photo viewer from the hero photo and closes it with one tap (stacked: %s)',
      async (stacked) => {
        layoutMocks.stacked = stacked;
        await renderWithPhoto();
        const opener = screen.getByTestId('cooks-mode-photo-open');

        expect(screen.getByTestId('cooks-mode-photo')).toContainElement(opener);
        expect(opener).toHaveAccessibleName('View photo');
        expect(screen.queryByRole('button', { name: 'Open recipe details' })).toBeNull();
        expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();

        fireEvent.click(opener);

        const viewer = screen.getByTestId('hero-photo-viewer');
        expect(within(viewer).getByRole('img')).toHaveAttribute('src', '/img/pasta.jpg');
        expect(screen.queryByTestId('recipe-detail-sheet')).toBeNull();
        expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();

        fireEvent.click(viewer);

        expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();
        expect(screen.getByTestId('cooks-mode-photo-open')).toHaveFocus();
        expect(screen.queryByTestId('recipe-detail-sheet')).toBeNull();
      }
    );

    it("closes the viewer with the Close control and Escape without closing cook's mode", async () => {
      const onClose = await renderWithPhoto();

      fireEvent.click(screen.getByTestId('cooks-mode-photo-open'));
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();

      fireEvent.click(screen.getByTestId('cooks-mode-photo-open'));
      fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'Escape' });
      expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('leaves View Original, the flag and the view toggle acting on their own', async () => {
      getRecipeMock.mockResolvedValue({
        id: 'recipe-1',
        name: 'Pasta Night',
        sourceType: 'url',
        sourceUrl: 'https://example.com/pasta',
        recipeInstructions: [{ name: 'Step 1', text: 'Instruction 1' }],
      });
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);
      render(
        <CooksMode
          recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
          onClose={vi.fn()}
        />
      );

      fireEvent.click(await screen.findByTestId('cooks-mode-original'));
      fireEvent.click(screen.getByTestId('cooking-view-all-steps'));

      expect(open).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();
      open.mockRestore();
    });

    it('offers no photo control when the recipe has no usable photo', async () => {
      await renderWithPhoto('');

      expect(screen.queryByTestId('cooks-mode-photo-open')).toBeNull();
      expect(screen.queryByRole('button', { name: 'View photo' })).toBeNull();
    });

    it('drops the photo control when the image fails to load', async () => {
      await renderWithPhoto();

      fireEvent.error(screen.getByAltText('Pasta Night'));

      expect(screen.queryByTestId('cooks-mode-photo-open')).toBeNull();
    });

    it('keeps the step and scroll state across opening and closing the viewer', async () => {
      await renderWithPhoto();
      const before = screen.getByTestId('cooks-mode-overlay').textContent;

      fireEvent.click(screen.getByTestId('cooks-mode-photo-open'));
      fireEvent.click(screen.getByTestId('hero-photo-viewer'));

      expect(screen.getByTestId('cooks-mode-overlay').textContent).toBe(before);
    });
  });

  it.each([true, false])(
    'keeps one focused editor at the responsive action owner (stacked: %s)',
    async (stacked) => {
      layoutMocks.stacked = stacked;
      getRecipeMock.mockResolvedValue({
        id: 'recipe-1',
        name: 'Pasta',
        contentSchemaVersion: 2,
        recipeInstructions: ['First instruction', 'Second instruction'],
      });
      render(
        <CooksMode
          recipe={{ id: 'recipe-1', name: 'Pasta', image: '/pasta.jpg' }}
          onClose={vi.fn()}
        />
      );
      await screen.findByTestId('cooks-mode-step-next');
      if (stacked) {
        expect(screen.queryByRole('button', { name: 'Edit step' })).toBeNull();
        fireEvent.click(screen.getByTestId('cooks-mode-step-next'));
      }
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
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      ...structuredSteps('Original Step 1', 'Original Step 2'),
    });

    updateRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      contentSchemaVersion: 2,
      contentRevision: 'r2',
      ...structuredSteps('Updated Step 1', 'Original Step 2'),
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('cooks-mode-step-next'));

    const editBtn = screen.getByTestId('cooks-mode-edit-step');
    fireEvent.click(editBtn);

    const textarea = screen.getByDisplayValue('Original Step 1');
    fireEvent.change(textarea, { target: { value: 'Updated Step 1' } });

    const saveBtn = screen.getByTestId('cooks-mode-save-edit');
    fireEvent.click(saveBtn);

    await waitFor(() =>
      expect(updateRecipeMock).toHaveBeenCalledWith('recipe-1', {
        expectedContentRevision: 'r1',
        instructionSections: savedSteps('Updated Step 1', 'Original Step 2'),
      })
    );
    expect(await screen.findByText('Updated Step 1')).toBeInTheDocument();
  });

  it('cancels editing without saving when Cancel button is clicked', async () => {
    getRecipeMock.mockResolvedValue({
      id: 'recipe-1',
      name: 'Pasta Night',
      contentSchemaVersion: 2,
      recipeInstructions: ['Original Step 1'],
    });

    render(
      <CooksMode
        recipe={{ id: 'recipe-1', name: 'Pasta Night', image: '/img/pasta.jpg' }}
        onClose={vi.fn()}
      />
    );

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
      contentSchemaVersion: 2,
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
