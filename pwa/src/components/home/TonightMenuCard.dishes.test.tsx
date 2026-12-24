import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TonightMenuCard } from './TonightMenuCard';
import type { SupperDish } from '@/lib/planner/supperPlan';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';

const lasagnaDish: SupperDish = {
  role: 'main',
  recipe: {
    id: '00000000-0000-0000-0000-000000000001',
    name: 'Homemade Lasagna',
    image: '/lasagna.jpg',
  },
  preparation: null,
};

const caesarDish: SupperDish = {
  role: 'side',
  recipe: {
    id: '00000000-0000-0000-0000-000000000002',
    name: 'Caesar Salad',
    image: '/caesar.jpg',
  },
  preparation: null,
};

const tiramisuPreparedYesterday: SupperDish = {
  role: 'dessert',
  recipe: {
    id: '00000000-0000-0000-0000-000000000003',
    name: 'Tiramisu',
    image: '/tiramisu.jpg',
  },
  preparation: {
    preparedOn: '2026-10-16' as any,
    preparedAtUtc: new Date('2026-10-16T18:00:00Z'),
  },
};

describe('TonightMenuCard multi-dish supper', () => {
  it('renders extra dish rows in course order with Prepared <Day> and opens the clicked dish', () => {
    const onCookMode = vi.fn();
    render(
      <TonightMenuCard
        recipeId={lasagnaDish.recipe.id!}
        recipeName={lasagnaDish.recipe.name!}
        imageUrl={lasagnaDish.recipe.image!}
        dishes={[lasagnaDish, caesarDish, tiramisuPreparedYesterday]}
        onCookMode={onCookMode}
      />
    );

    const rows = screen.getAllByTestId(/^tonight-dish-row-/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Caesar Salad');
    expect(rows[1]).toHaveTextContent('Tiramisu');
    expect(rows[1]).toHaveTextContent(`Prepared ${formatSupperPlanDate('2026-10-16')}`);

    fireEvent.click(rows[0]!);
    expect(onCookMode).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId(`tonight-dish-cook-${caesarDish.recipe.id}`));
    expect(onCookMode).toHaveBeenCalledWith(caesarDish.recipe.id);
  });

  it('Cook button opens the first unprepared dish in order', () => {
    const onCookMode = vi.fn();
    const preparedLasagna: SupperDish = {
      ...lasagnaDish,
      preparation: {
        preparedOn: '2026-10-16' as any,
        preparedAtUtc: new Date('2026-10-16T17:00:00Z'),
      },
    };
    render(
      <TonightMenuCard
        recipeId={preparedLasagna.recipe.id!}
        recipeName={preparedLasagna.recipe.name!}
        dishes={[preparedLasagna, caesarDish, tiramisuPreparedYesterday]}
        onCookMode={onCookMode}
      />
    );

    fireEvent.click(screen.getByTestId('cook-mode-btn'));
    expect(onCookMode).toHaveBeenCalledWith(caesarDish.recipe.id);
  });

  it('omits extra dish rows for a single-dish supper', () => {
    render(
      <TonightMenuCard
        recipeId={lasagnaDish.recipe.id!}
        recipeName={lasagnaDish.recipe.name!}
        dishes={[lasagnaDish]}
      />
    );

    expect(screen.queryAllByTestId(/^tonight-dish-row-/)).toHaveLength(0);
  });

  it('falls back to the warm cream utensil icon when a side dish image fails to load', () => {
    const { container } = render(
      <TonightMenuCard
        recipeId={lasagnaDish.recipe.id!}
        recipeName={lasagnaDish.recipe.name!}
        dishes={[lasagnaDish, caesarDish]}
      />
    );

    const sideRow = screen.getByTestId(`tonight-dish-row-${caesarDish.recipe.id}`);
    const img = container.querySelector('img[src="/caesar.jpg"]');
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(sideRow.querySelector('img')).toBeNull();
    expect(sideRow.querySelector('svg')).not.toBeNull();
  });
});
