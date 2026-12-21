import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWeekStore } from '@/store/weekStore';
import { UnlistedMealIngredientsNotice } from './UnlistedMealIngredientsNotice';

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: 'en', setLocale: vi.fn() }),
}));

describe('UnlistedMealIngredientsNotice', () => {
  beforeEach(() => {
    useWeekStore.setState({ schedule: [] });
  });

  it('renders nothing when all planned meals have ingredients', () => {
    useWeekStore.setState({
      schedule: [
        {
          _uiId: 'd-1',
          date: '2026-04-06',
          recipe: {
            id: 'r-1',
            name: 'Pasta',
            ingredients: ['200g spaghetti'],
          },
        } as never,
      ],
    });

    const { container } = render(<UnlistedMealIngredientsNotice />);
    expect(container.firstChild).toBeNull();
  });

  it('lists planned meals with zero ingredients and links to their recipe editor', () => {
    useWeekStore.setState({
      schedule: [
        {
          _uiId: 'd-1',
          date: '2026-04-06',
          recipe: {
            id: 'r-manual-1',
            name: 'Grandma Stew',
            ingredients: [],
          },
        } as never,
        {
          _uiId: 'd-2',
          date: '2026-04-07',
          recipe: {
            id: 'r-manual-1',
            name: 'Grandma Stew',
            ingredients: [],
          },
        } as never,
      ],
    });

    render(<UnlistedMealIngredientsNotice />);

    const notice = screen.getByTestId('unlisted-meal-ingredients-notice');
    expect(notice).toBeInTheDocument();
    expect(screen.getByText('Grandma Stew')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: /add ingredients/i });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/recipes?open=r-manual-1');
  });
});
