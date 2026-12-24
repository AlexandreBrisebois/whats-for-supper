import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getHostingOverview: vi.fn(),
  changeHostingDish: vi.fn(),
  searchRecipes: vi.fn(),
  syncHostingWeek: vi.fn(),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    getHostingOverview: mocks.getHostingOverview,
    changeHostingDish: mocks.changeHostingDish,
  };
});

vi.mock('@/lib/api/recipes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/recipes')>();
  return {
    ...actual,
    searchRecipes: mocks.searchRecipes,
  };
});

vi.mock('@/lib/planner/syncHostingWeek', () => ({
  syncHostingWeek: mocks.syncHostingWeek,
}));

import { DateOnly } from '@microsoft/kiota-abstractions';
import { setLocale } from '@/locales';
import { HostingChangeDishSheet } from './HostingChangeDishSheet';

describe('HostingChangeDishSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    mocks.syncHostingWeek.mockResolvedValue(undefined);
  });

  it('shows shortlist-first options and expands inline library search on Add a menu idea, filtering out current and shortlisted dishes', async () => {
    const onChanged = vi.fn();
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-1',
      status: 'chosen',
      chosenRecipeId: 'r-1',
      title: "Grandma's Birthday",
      supperDate: DateOnly.parse('2026-12-19'),
      shortlist: [
        { recipeId: 'r-1', title: 'Homemade Lasagna', heroUrl: null },
        { recipeId: 'r-2', title: 'Roast Chicken', heroUrl: '/img/chicken.jpg' },
      ],
    });
    mocks.searchRecipes.mockResolvedValue({
      results: [
        { id: 'r-1', name: 'Homemade Lasagna', imageUrl: '' },
        { id: 'r-2', name: 'Roast Chicken', imageUrl: '' },
        { id: 'r-3', name: 'Garlic Butter Salmon', imageUrl: '/img/salmon.jpg' },
      ],
    });
    const updatedOverview = {
      id: 'occ-1',
      chosenRecipeId: 'r-3',
      supperDate: DateOnly.parse('2026-12-19'),
    };
    mocks.changeHostingDish.mockResolvedValue(updatedOverview);

    render(
      <HostingChangeDishSheet
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentRecipeId="r-1"
        onClose={vi.fn()}
        onChanged={onChanged}
      />
    );

    expect(await screen.findByText('Menu ideas')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-change-dish-option-r-2')).toHaveTextContent('Roast Chicken');
    expect(screen.queryByTestId('hosting-change-dish-option-r-1')).toBeNull();
    expect(screen.queryByTestId('hosting-change-dish-search-input')).toBeNull();
    expect(mocks.searchRecipes).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('hosting-change-dish-add-menu-idea'));

    const searchInput = await screen.findByTestId('hosting-change-dish-search-input');
    expect(searchInput).toHaveAttribute('placeholder', 'Search your recipes…');

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledWith({ query: '', limit: 12 }));

    fireEvent.change(searchInput, { target: { value: '  salmon  ' } });
    await waitFor(() =>
      expect(mocks.searchRecipes).toHaveBeenCalledWith({ query: 'salmon', limit: 12 })
    );

    expect(screen.queryByTestId('hosting-change-dish-library-option-r-1')).toBeNull();
    expect(screen.queryByTestId('hosting-change-dish-library-option-r-2')).toBeNull();

    const libraryOption = await screen.findByTestId('hosting-change-dish-library-option-r-3');
    expect(libraryOption).toHaveTextContent('Garlic Butter Salmon');
    expect(libraryOption).toHaveClass('min-h-12');

    fireEvent.click(libraryOption);

    await waitFor(() =>
      expect(mocks.changeHostingDish).toHaveBeenCalledWith('occ-1', { recipeId: 'r-3' })
    );
    await waitFor(() =>
      expect(mocks.syncHostingWeek).toHaveBeenCalledWith([updatedOverview.supperDate], 'occ-1')
    );
    expect(onChanged).toHaveBeenCalledWith(updatedOverview);
  });

  it('promotes inline library search automatically when 0 shortlist alternatives exist', async () => {
    const onChanged = vi.fn();
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-1',
      status: 'chosen',
      chosenRecipeId: 'r-1',
      title: "Grandma's Birthday",
      supperDate: DateOnly.parse('2026-12-19'),
      shortlist: [{ recipeId: 'r-1', title: 'Homemade Lasagna', heroUrl: null }],
    });
    mocks.searchRecipes.mockResolvedValue({
      results: [
        { id: 'r-1', name: 'Homemade Lasagna', imageUrl: '' },
        { id: 'r-4', name: 'Mushroom Risotto', imageUrl: '/img/risotto.jpg' },
      ],
    });
    const updatedOverview = {
      id: 'occ-1',
      chosenRecipeId: 'r-4',
      supperDate: DateOnly.parse('2026-12-19'),
    };
    mocks.changeHostingDish.mockResolvedValue(updatedOverview);

    render(
      <HostingChangeDishSheet
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        onClose={vi.fn()}
        onChanged={onChanged}
      />
    );

    expect(await screen.findByText('No menu ideas in this occasion')).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-change-dish-add-menu-idea')).toBeNull();
    expect(screen.getByTestId('hosting-change-dish-search-input')).toBeInTheDocument();

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledWith({ query: '', limit: 12 }));

    expect(screen.queryByTestId('hosting-change-dish-library-option-r-1')).toBeNull();
    const risottoOption = await screen.findByTestId('hosting-change-dish-library-option-r-4');
    fireEvent.click(risottoOption);

    await waitFor(() =>
      expect(mocks.changeHostingDish).toHaveBeenCalledWith('occ-1', { recipeId: 'r-4' })
    );
    expect(onChanged).toHaveBeenCalledWith(updatedOverview);
  });

  it('shows empty state when library search returns no non-excluded recipes', async () => {
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-1',
      status: 'chosen',
      chosenRecipeId: 'r-1',
      title: "Grandma's Birthday",
      shortlist: [{ recipeId: 'r-1', title: 'Homemade Lasagna', heroUrl: null }],
    });
    mocks.searchRecipes.mockResolvedValue({
      results: [{ id: 'r-1', name: 'Homemade Lasagna', imageUrl: '' }],
    });

    render(
      <HostingChangeDishSheet
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentRecipeId="r-1"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />
    );

    expect(await screen.findByText('No matching recipes')).toBeInTheDocument();
  });

  it('shows error state when library search fails', async () => {
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-1',
      status: 'chosen',
      chosenRecipeId: 'r-1',
      title: "Grandma's Birthday",
      shortlist: [],
    });
    mocks.searchRecipes.mockRejectedValue(new Error('Network error'));

    render(
      <HostingChangeDishSheet
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentRecipeId="r-1"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load recipes. Try again.');
  });
});
