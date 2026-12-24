import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { buildCookProgressKey } from '@/lib/cooking/ingredientChecklist';
import { setLocale } from '@/locales';
import { usePlannerStore } from '@/store/plannerStore';
import { TonightMenuCard } from './TonightMenuCard';

const projectionMocks = vi.hoisted(() => ({
  read: vi.fn(),
  invalidate: null as (() => void) | null,
}));
vi.mock('@/lib/api/recipes', () => ({ getIngredientProjection: projectionMocks.read }));
vi.mock('@/lib/ingredient-projection-invalidation', () => ({
  subscribeIngredientProjectionInvalidation: (_context: unknown, invalidate: () => void) => {
    projectionMocks.invalidate = invalidate;
    return () => {
      projectionMocks.invalidate = null;
    };
  },
}));
beforeEach(() => {
  setLocale('en');
  projectionMocks.read.mockReset();
  projectionMocks.invalidate = null;
  usePlannerStore.setState({ cookProgress: {}, cookGathered: {} });
  localStorage.clear();
});
const recipe = {
  recipeId: 'one',
  recipeName: 'Garden supper',
  description: 'Fresh vegetables',
  ingredients: ['Carrot'],
};

describe('Tonight planned actions and disclosure', () => {
  it('exposes one Cook and Change plan and calls each once without opening details', () => {
    const onCookMode = vi.fn();
    const onSkip = vi.fn();
    render(<TonightMenuCard {...recipe} onCookMode={onCookMode} onSkip={onSkip} />);
    expect(screen.getByTestId('cook-mode-btn')).toBeVisible();
    expect(screen.getByTestId('skip-tonight-btn')).toBeVisible();
    expect(screen.getByTestId('cook-mode-btn')).toHaveAccessibleName('Cook');
    expect(screen.getByTestId('skip-tonight-btn')).toHaveAccessibleName('Change plan');
    fireEvent.click(screen.getByTestId('cook-mode-btn'));
    fireEvent.click(screen.getByTestId('skip-tonight-btn'));
    expect(onCookMode).toHaveBeenCalledExactlyOnceWith('one');
    expect(onSkip).toHaveBeenCalledExactlyOnceWith('one');
    expect(screen.queryByText('Carrot')).not.toBeInTheDocument();
  });

  it('only explicit disclosure opens and closes details with semantic state', () => {
    const onCookMode = vi.fn();
    const onSkip = vi.fn();
    render(<TonightMenuCard {...recipe} onCookMode={onCookMode} onSkip={onSkip} />);
    fireEvent.click(screen.getByRole('heading', { name: recipe.recipeName }));
    const toggle = screen.getByTestId('tonight-ingredients-toggle');
    expect(toggle).toHaveAccessibleName('View ingredients');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('Hide ingredients');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toHaveTextContent(
      'Carrot'
    );
    expect(screen.getByText(recipe.description)).toBeVisible();
    expect(screen.getByTestId('cook-mode-btn')).toBeVisible();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Carrot')).not.toBeInTheDocument();
    expect(onCookMode).not.toHaveBeenCalled();
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('keeps same-identity hydration expanded and resets for a different identity', () => {
    const { rerender } = render(<TonightMenuCard recipeId="one" recipeName="Garden supper" />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(screen.getByText('No ingredients listed')).toBeVisible();
    rerender(<TonightMenuCard {...recipe} />);
    expect(screen.getByText('Carrot')).toBeVisible();
    expect(screen.getByTestId('tonight-ingredients-toggle')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    rerender(<TonightMenuCard recipeId="two" recipeName="New supper" ingredients={['Peas']} />);
    expect(screen.getByTestId('tonight-ingredients-toggle')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByText('Carrot')).not.toBeInTheDocument();
    expect(screen.queryByText('Peas')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(screen.getByText('Peas')).toBeVisible();
  });

  it('uses equivalent French disclosure and empty feedback', () => {
    setLocale('fr');
    render(<TonightMenuCard recipeId="one" recipeName="Souper" />);
    const toggle = screen.getByTestId('tonight-ingredients-toggle');
    expect(toggle).toHaveAccessibleName('Voir les ingrédients');
    fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('Masquer les ingrédients');
    expect(screen.getByText('Aucun ingrédient listé')).toBeVisible();
  });
});

describe('Tonight planned image availability', () => {
  it('removes a failed image, retains actions and retries only for a new source or identity', () => {
    const props = { ...recipe, imageUrl: '/first.jpg' };
    const { rerender } = render(<TonightMenuCard {...props} />);
    fireEvent.error(screen.getByRole('img', { name: recipe.recipeName }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: recipe.recipeName })).toBeVisible();
    expect(screen.getByTestId('cook-mode-btn')).toBeVisible();
    rerender(<TonightMenuCard {...props} description="Hydrated" />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    rerender(<TonightMenuCard {...props} imageUrl="/second.jpg" />);
    expect(screen.getByRole('img')).toHaveAttribute('src', '/second.jpg');
    fireEvent.error(screen.getByRole('img'));
    rerender(<TonightMenuCard {...props} recipeId="two" imageUrl="/second.jpg" />);
    expect(screen.getByRole('img')).toHaveAttribute('src', '/second.jpg');
  });
});

it('handles a cached failure that completed before the image handler attached', () => {
  const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  try {
    render(<TonightMenuCard {...recipe} imageUrl="/already-failed.jpg" />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByTestId('cook-mode-btn')).toBeVisible();
  } finally {
    complete.mockRestore();
  }
});

const assigned = {
  context: 'assigned' as const,
  supperDate: '2026-05-04',
  occurrenceId: 'occurrence-one',
};
const projected = (quantity = 600, extra = {}) => ({
  version: 'version-one',
  recipeId: 'one',
  ...assigned,
  originalServings: 2,
  targetServings: 6,
  factor: 3,
  status: 'complete',
  lines: [
    { originalText: '200 g pasta', name: 'pasta', quantity, unitText: 'g', status: 'scaled' },
  ],
  ...extra,
});

describe('Tonight captured dated ingredients', () => {
  it('reads only on disclosure and shows the dated six portions instead of original two', async () => {
    projectionMocks.read.mockResolvedValue(projected());
    render(
      <TonightMenuCard {...recipe} ingredients={['200 g pasta']} ingredientContext={assigned} />
    );
    expect(projectionMocks.read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(screen.queryByText('200 g pasta')).not.toBeInTheDocument();
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    expect(screen.getByTestId('ingredients-info-title')).toHaveTextContent('6 portions');
    expect(projectionMocks.read).toHaveBeenCalledExactlyOnceWith('one', assigned);
  });

  it('keeps partial/unknown lines verbatim and the existing review feedback', async () => {
    projectionMocks.read.mockResolvedValue(
      projected(600, {
        status: 'partial',
        lines: [...projected().lines, { originalText: 'salt to taste', status: 'unresolved' }],
      })
    );
    render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    expect(screen.getByText('salt to taste')).toBeVisible();
    expect(
      screen.getByText('Some amounts need review. Consult the original recipe.')
    ).toBeVisible();
  });

  it('honestly shows pending, failed and retry states without original fallback', async () => {
    let fail!: (error: Error) => void;
    projectionMocks.read.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        })
    );
    render(
      <TonightMenuCard {...recipe} ingredients={['200 g pasta']} ingredientContext={assigned} />
    );
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(screen.getByRole('status')).toHaveTextContent('Loading ingredients for this date');
    expect(screen.queryByText('200 g pasta')).not.toBeInTheDocument();
    await act(async () => fail(new Error('changed occurrence')));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not confirm ingredients for this supper.'
    );
    expect(screen.queryByText('No ingredients listed')).not.toBeInTheDocument();
    projectionMocks.read.mockResolvedValue(projected());
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('600 g pasta')).toBeVisible();
  });

  it('does not fetch or label originals current when assigned identity is unavailable', () => {
    render(<TonightMenuCard {...recipe} ingredients={['200 g pasta']} ingredientContext={null} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not confirm ingredients');
    expect(screen.queryByText('200 g pasta')).not.toBeInTheDocument();
    expect(projectionMocks.read).not.toHaveBeenCalled();
  });

  it('rejects late responses from the same recipe on another occurrence and invalidation', async () => {
    let finishOld!: (value: unknown) => void;
    projectionMocks.read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        })
    );
    const { rerender } = render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    const next = { ...assigned, occurrenceId: 'replacement-occurrence' };
    projectionMocks.read.mockResolvedValue(projected(800));
    rerender(<TonightMenuCard {...recipe} ingredientContext={next} />);
    expect(await screen.findByText('800 g pasta')).toBeVisible();
    await act(async () => finishOld(projected()));
    expect(screen.queryByText('600 g pasta')).not.toBeInTheDocument();
    projectionMocks.read.mockResolvedValue(projected(1000));
    act(() => projectionMocks.invalidate?.());
    expect(await screen.findByText('1,000 g pasta')).toBeVisible();
    expect(projectionMocks.read).toHaveBeenLastCalledWith('one', next);
  });

  it('invalidates an in-flight same-key read before an old result can settle', async () => {
    let finishOld!: (value: unknown) => void;
    let finishNew!: (value: unknown) => void;
    projectionMocks.read
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishNew = resolve;
          })
      );
    render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    await act(async () => {
      projectionMocks.invalidate?.();
      finishOld(projected());
      await Promise.resolve();
    });
    expect(screen.getByRole('status')).toHaveTextContent('Loading ingredients for this date');
    expect(screen.queryByText('600 g pasta')).not.toBeInTheDocument();
    await act(async () => finishNew(projected(800)));
    expect(screen.getByText('800 g pasta')).toBeVisible();
  });

  it('refreshes an opened list honestly instead of exposing cached dated amounts', async () => {
    projectionMocks.read.mockResolvedValueOnce(projected());
    render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    projectionMocks.read.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(screen.getByRole('status')).toHaveTextContent('Loading ingredients for this date');
    expect(screen.queryByText('600 g pasta')).not.toBeInTheDocument();
  });

  it('keeps an unknown basis and target as original evidence without inventing a portion count', async () => {
    projectionMocks.read.mockResolvedValue(
      projected(600, {
        originalServings: null,
        targetServings: null,
        factor: null,
        status: 'unresolved',
        lines: [{ originalText: '200 g pasta', status: 'unresolved' }],
      })
    );
    render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(await screen.findByText('200 g pasta')).toBeVisible();
    expect(screen.getByTestId('ingredients-info-title')).toHaveTextContent(/^Ingredients & info$/);
    expect(screen.queryByText('600 g pasta')).not.toBeInTheDocument();
  });

  it.each([
    { id: 'one', context: { ...assigned, supperDate: '2026-05-05' } },
    { id: 'two', context: assigned },
  ])(
    'rejects delayed amounts after recipe/date identity changes: $id $context.supperDate',
    async ({ id, context }) => {
      let finishOld!: (value: unknown) => void;
      projectionMocks.read.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          })
      );
      const { rerender } = render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
      fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
      projectionMocks.read.mockResolvedValue(projected(800));
      rerender(<TonightMenuCard {...recipe} recipeId={id} ingredientContext={context} />);
      if (id !== recipe.recipeId) fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
      expect(await screen.findByText('800 g pasta')).toBeVisible();
      await act(async () => finishOld(projected()));
      expect(screen.queryByText('600 g pasta')).not.toBeInTheDocument();
      expect(projectionMocks.read).toHaveBeenLastCalledWith(id, context);
    }
  );

  it('renders frozen prepared seven from the projection without recalculating', async () => {
    projectionMocks.read.mockResolvedValue(projected(700, { targetServings: 7, factor: 3.5 }));
    render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    expect(await screen.findByText('700 g pasta')).toBeVisible();
    expect(screen.getByTestId('ingredients-info-title')).toHaveTextContent('7 portions');
  });

  it('shows Hosting · <Title> above the recipe when hostingTitle is provided while preserving Cook, Change plan, and Ingredients', () => {
    render(
      <TonightMenuCard
        {...recipe}
        hostingTitle="Grandma's Birthday"
        onCookMode={vi.fn()}
        onSkip={vi.fn()}
      />
    );
    expect(screen.getByTestId('tonight-hosting-badge')).toHaveTextContent(
      "Hosting · Grandma's Birthday"
    );
    expect(screen.getByTestId('cook-mode-btn')).toBeVisible();
    expect(screen.getByTestId('skip-tonight-btn')).toBeVisible();
    expect(screen.getByTestId('tonight-ingredients-toggle')).toBeVisible();
  });

  it('places headline ingredients toggle before secondary dishes and exposes per-dish ingredient disclosures without triggering onCookMode', async () => {
    const onCookMode = vi.fn();
    projectionMocks.read.mockImplementation(async (id: string) => {
      if (id === 'side-1') {
        return projected(1, {
          targetServings: 4,
          lines: [
            {
              originalText: '1 head romaine',
              formattedQuantity: '1',
              ingredientName: 'romaine',
              unit: 'head',
              scaledText: '1 head romaine',
            },
          ],
        });
      }
      return projected(500, {
        lines: [
          {
            originalText: '500 g pasta',
            formattedQuantity: '500',
            ingredientName: 'pasta',
            unit: 'g',
            scaledText: '500 g pasta',
          },
        ],
      });
    });

    render(
      <TonightMenuCard
        {...recipe}
        ingredientContext={assigned}
        dishes={[
          {
            role: 'main',
            recipe: { id: 'one', name: 'Garden supper', image: '' },
          },
          {
            role: 'side',
            recipe: { id: 'side-1', name: 'Caesar Salad', image: '' },
          },
        ]}
        onCookMode={onCookMode}
      />
    );

    const headlineToggle = screen.getByTestId('tonight-ingredients-toggle');
    const otherDishesList = screen.getByTestId('tonight-other-dishes');
    expect(
      Boolean(
        headlineToggle.compareDocumentPosition(otherDishesList) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);

    const sideToggle = screen.getByTestId('tonight-dish-ingredients-toggle-side-1');
    expect(sideToggle.className).toContain('min-h-12');
    expect(sideToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(sideToggle);

    expect(onCookMode).not.toHaveBeenCalled();
    expect(sideToggle).toHaveAttribute('aria-expanded', 'true');
    const sideList = await screen.findByTestId('tonight-dish-ingredients-list-side-1');
    expect(sideList).toHaveTextContent('1 head romaine');
    expect(projectionMocks.read).toHaveBeenCalledWith('side-1', assigned);

    fireEvent.click(screen.getByTestId('tonight-dish-row-side-1'));
    expect(onCookMode).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('tonight-dish-cook-side-1'));
    expect(onCookMode).toHaveBeenCalledExactlyOnceWith('side-1');
  });
});

describe('Tonight ingredient checklist continuity and A-Z order', () => {
  it('renders scaled ingredients as flat A-Z checkboxes, writes cookGathered for CooksMode continuity, and shows ready counts', async () => {
    projectionMocks.read.mockResolvedValue(
      projected(4, {
        targetServings: 4,
        lines: [
          {
            originalText: '2 tbsp olive oil',
            name: 'olive oil',
            quantity: 4,
            unitText: 'tbsp',
            status: 'scaled',
          },
          {
            originalText: '250 g chicken thighs',
            name: 'chicken thighs',
            quantity: 500,
            unitText: 'g',
            status: 'scaled',
          },
          {
            originalText: '2 cloves garlic',
            name: 'garlic',
            quantity: 4,
            unitText: 'cloves',
            status: 'scaled',
          },
        ],
      })
    );

    render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    const toggle = screen.getByTestId('tonight-ingredients-toggle');
    expect(screen.queryByTestId('tonight-ingredients-ready-count')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    const checkboxes = await screen.findAllByRole('checkbox');
    expect(checkboxes.map((el) => el.textContent)).toEqual([
      '500 g chicken thighs',
      '4 cloves garlic',
      '4 tbsp olive oil',
    ]);
    expect(screen.queryByTestId('cooks-mode-amounts-toggle')).not.toBeInTheDocument();

    const firstCheckbox = checkboxes[0]!;
    fireEvent.click(firstCheckbox);
    expect(firstCheckbox).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('tonight-ingredients-ready-count')).toHaveTextContent('· 1/3 ready');

    const progressKey = buildCookProgressKey('one', assigned);
    expect(usePlannerStore.getState().cookGathered[progressKey]).toEqual({
      '1:250 g chicken thighs': true,
    });

    fireEvent.click(firstCheckbox);
    expect(firstCheckbox).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('tonight-ingredients-ready-count')).not.toBeInTheDocument();
  });

  it('keeps main and secondary dish checklists isolated with independent ready counts and supports returning collapsed counts in EN and FR', async () => {
    const mainKey = buildCookProgressKey('one', assigned);
    const sideKey = buildCookProgressKey('side-1', assigned);
    usePlannerStore.setState({
      cookGathered: {
        [mainKey]: { '0:200 g pasta': true },
        [sideKey]: { '0:1 tbsp butter': true, '1:300 g carrots': true },
      },
    });

    projectionMocks.read.mockImplementation(async (id: string) => {
      if (id === 'side-1') {
        return projected(2, {
          recipeId: 'side-1',
          targetServings: 4,
          lines: [
            {
              originalText: '1 tbsp butter',
              name: 'butter',
              quantity: 2,
              unitText: 'tbsp',
              status: 'scaled',
            },
            {
              originalText: '300 g carrots',
              name: 'carrots',
              quantity: 600,
              unitText: 'g',
              status: 'scaled',
            },
            {
              originalText: '1 tsp thyme',
              name: 'thyme',
              quantity: 1,
              unitText: 'tsp',
              status: 'scaled',
            },
          ],
        });
      }
      return projected(600);
    });

    setLocale('fr');
    render(
      <TonightMenuCard
        {...recipe}
        ingredientContext={assigned}
        dishes={[
          { role: 'main', recipe: { id: 'one', name: 'Garden supper', image: '' } },
          { role: 'side', recipe: { id: 'side-1', name: 'Honey-Glazed Carrots', image: '' } },
        ]}
      />
    );

    expect(screen.getByTestId('tonight-ingredients-ready-count')).toHaveTextContent('· 1 prêt');
    expect(screen.getByTestId('tonight-dish-ingredients-ready-count-side-1')).toHaveTextContent(
      '· 2 prêts'
    );
    expect(projectionMocks.read).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('tonight-dish-ingredients-toggle-side-1'));
    const sideList = await screen.findByTestId('tonight-dish-ingredients-list-side-1');
    const sideChecks = await within(sideList).findAllByRole('checkbox');
    expect(sideChecks.map((el) => el.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'false',
    ]);
    expect(screen.getByTestId('tonight-dish-ingredients-ready-count-side-1')).toHaveTextContent(
      '· 2/3 prêts'
    );
  });

  it('keeps existing checklist rows mounted and preserves checks during background SSE projection reload', async () => {
    projectionMocks.read.mockResolvedValueOnce(projected(600));
    render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);
    fireEvent.click(screen.getByTestId('tonight-ingredients-toggle'));
    const checkbox = await screen.findByRole('checkbox', { name: '600 g pasta' });
    fireEvent.click(checkbox);
    expect(checkbox).toHaveAttribute('aria-checked', 'true');

    let finishRefresh!: (value: unknown) => void;
    projectionMocks.read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        })
    );
    act(() => projectionMocks.invalidate?.());
    expect(screen.getByRole('checkbox', { name: '600 g pasta' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    await act(async () => finishRefresh(projected(900)));
    expect(screen.getByRole('checkbox', { name: '900 g pasta' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
  });
});

describe('TonightMenuCard adaptive tablet spread', () => {
  const createMatchMediaMock = (initialMatches: boolean) => {
    let matches = initialMatches;
    const listeners = new Set<(e: MediaQueryListEvent) => void>();
    const mql = {
      get matches() {
        return matches;
      },
      media: '(min-width: 768px)',
      onchange: null,
      addEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    };
    return {
      mql,
      setMatches(next: boolean) {
        matches = next;
        for (const listener of listeners) {
          listener({ matches: next, media: '(min-width: 768px)' } as MediaQueryListEvent);
        }
      },
    };
  };

  it('opens prep column automatically at >= 768px, names headline dish for 2+ dishes, and keeps checked items across resize', async () => {
    const mm = createMatchMediaMock(true);
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation(() => mm.mql);
    projectionMocks.read.mockResolvedValue(projected(400));

    try {
      render(
        <TonightMenuCard
          {...recipe}
          ingredientContext={assigned}
          dishes={[
            { role: 'main', recipe: { id: 'one', name: 'Garden supper', image: '' } },
            { role: 'side', recipe: { id: 'side-1', name: 'Caesar Salad', image: '' } },
          ]}
        />
      );

      expect(screen.queryByTestId('tonight-ingredients-toggle')).not.toBeInTheDocument();
      expect(screen.getByTestId('tonight-prep-headline-name')).toHaveTextContent('Garden supper');

      const checkbox = await screen.findByRole('checkbox', { name: '400 g pasta' });
      fireEvent.click(checkbox);
      expect(checkbox).toHaveAttribute('aria-checked', 'true');

      await act(async () => {
        mm.setMatches(false);
      });
      expect(screen.getByTestId('tonight-ingredients-toggle')).toBeInTheDocument();
      expect(screen.getByTestId('tonight-ingredients-ready-count')).toHaveTextContent('1/1 ready');

      await act(async () => {
        mm.setMatches(true);
      });
      expect(await screen.findByRole('checkbox', { name: '400 g pasta' })).toHaveAttribute(
        'aria-checked',
        'true'
      );
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('uses role="status" on passive mount failure and escalates to role="alert" after Retry', async () => {
    const mm = createMatchMediaMock(true);
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation(() => mm.mql);
    projectionMocks.read.mockRejectedValue(new Error('network down'));

    try {
      render(<TonightMenuCard {...recipe} ingredientContext={assigned} />);

      const errorBox = await screen.findByTestId('tonight-ingredients-error');
      expect(errorBox).toHaveAttribute('role', 'status');

      fireEvent.click(screen.getByTestId('tonight-ingredients-retry'));
      await waitFor(() => {
        expect(screen.getByTestId('tonight-ingredients-error')).toHaveAttribute('role', 'alert');
      });
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
