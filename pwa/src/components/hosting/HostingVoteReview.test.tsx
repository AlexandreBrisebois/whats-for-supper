import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HostingVoteReview } from './HostingVoteReview';
import type { HostingGuestDish } from '@/lib/api/hosting-guest';

const DISHES: HostingGuestDish[] = [
  {
    recipeId: '11111111-1111-4111-8111-111111111111',
    title: 'Homemade Lasagna',
    description: 'Layered pasta',
    heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
    ingredientLines: ['Wheat lasagna noodles, beef, tomato', 'Ricotta, mozzarella, parmesan'],
    myVote: 'like',
  },
  {
    recipeId: '22222222-2222-4222-8222-222222222222',
    title: 'Herb Roast Chicken',
    description: 'Crisp skin, lemon & thyme',
    heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
    ingredientLines: ['Whole chicken', 'Lemon, thyme, garlic'],
    myVote: 'pass',
  },
];

describe('HostingVoteReview', () => {
  it('renders wrap-up copy, dietary prompt when none recorded, review and pass-the-phone actions', () => {
    render(
      <HostingVoteReview
        guestName="Grandma"
        dietaryRestrictions={null}
        dishes={DISHES}
        newDishIds={[]}
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
        onUpdateVote={vi.fn()}
        onVoteNewDishes={vi.fn()}
        onPassThePhone={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Thanks, Grandma!' })).toBeInTheDocument();
    expect(
      screen.getByText('The hosts will pick the menu. Check back on this link to see it.')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Any dietary restrictions?')).toBeInTheDocument();
    expect(screen.getByText('Only the hosts see this.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review & edit my votes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pass the phone' })).toBeInTheDocument();
  });

  it('saves dietary restrictions, updates to summary row with Edit, and preserves text on save failure', async () => {
    const onSaveDietaryRestrictions = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(undefined);

    const { rerender } = render(
      <HostingVoteReview
        guestName="Grandma"
        dietaryRestrictions={null}
        dishes={DISHES}
        newDishIds={[]}
        locale="en"
        onSaveDietaryRestrictions={onSaveDietaryRestrictions}
        onUpdateVote={vi.fn()}
        onVoteNewDishes={vi.fn()}
        onPassThePhone={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Any dietary restrictions?');
    fireEvent.change(input, { target: { value: 'no peanuts, easy on the spice' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    // Save failure keeps entered text and shows inline retry/error
    expect(screen.getByLabelText('Any dietary restrictions?')).toHaveValue(
      'no peanuts, easy on the spice'
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    // Retry succeeds
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(onSaveDietaryRestrictions).toHaveBeenCalledTimes(2);
    expect(onSaveDietaryRestrictions).toHaveBeenLastCalledWith('no peanuts, easy on the spice');

    rerender(
      <HostingVoteReview
        guestName="Grandma"
        dietaryRestrictions="no peanuts, easy on the spice"
        dishes={DISHES}
        newDishIds={[]}
        locale="en"
        onSaveDietaryRestrictions={onSaveDietaryRestrictions}
        onUpdateVote={vi.fn()}
        onVoteNewDishes={vi.fn()}
        onPassThePhone={vi.fn()}
      />
    );

    expect(
      screen.getByText('Dietary restrictions: no peanuts, easy on the spice')
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Any dietary restrictions?')).not.toBeInTheDocument();

    // Tapping Edit reveals field to update or clear
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const editInput = screen.getByLabelText('Any dietary restrictions?');
    expect(editInput).toHaveValue('no peanuts, easy on the spice');

    fireEvent.change(editInput, { target: { value: '' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(onSaveDietaryRestrictions).toHaveBeenLastCalledWith(null);
  });

  it('shows singular and plural new-dish prompts and triggers onVoteNewDishes', () => {
    const onVoteNewDishes = vi.fn();
    const { rerender } = render(
      <HostingVoteReview
        guestName="Grandma"
        dietaryRestrictions={null}
        dishes={DISHES}
        newDishIds={['33333333-3333-4333-8333-333333333333']}
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
        onUpdateVote={vi.fn()}
        onVoteNewDishes={onVoteNewDishes}
        onPassThePhone={vi.fn()}
      />
    );

    expect(screen.getByText('1 new dish to vote on')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vote' }));
    expect(onVoteNewDishes).toHaveBeenCalledOnce();

    rerender(
      <HostingVoteReview
        guestName="Grandma"
        dietaryRestrictions={null}
        dishes={DISHES}
        newDishIds={[
          '33333333-3333-4333-8333-333333333333',
          '44444444-4444-4444-8444-444444444444',
        ]}
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
        onUpdateVote={vi.fn()}
        onVoteNewDishes={onVoteNewDishes}
        onPassThePhone={vi.fn()}
      />
    );
    expect(screen.getByText('2 new dishes to vote on')).toBeInTheDocument();
  });

  it('opens Review & edit with aria-pressed Like/Pass toggles, View/Hide ingredients, and Done', () => {
    const onUpdateVote = vi.fn();
    render(
      <HostingVoteReview
        guestName="Grandma"
        dietaryRestrictions={null}
        dishes={DISHES}
        newDishIds={[]}
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
        onUpdateVote={onUpdateVote}
        onVoteNewDishes={vi.fn()}
        onPassThePhone={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Review & edit my votes' }));
    expect(screen.getByRole('heading', { name: 'My votes · Grandma' })).toBeInTheDocument();

    const lasagnaLike = screen.getByTestId('review-like-11111111-1111-4111-8111-111111111111');
    const lasagnaPass = screen.getByTestId('review-pass-11111111-1111-4111-8111-111111111111');
    expect(lasagnaLike).toHaveAttribute('aria-pressed', 'true');
    expect(lasagnaPass).toHaveAttribute('aria-pressed', 'false');

    const chickenLike = screen.getByTestId('review-like-22222222-2222-4222-8222-222222222222');
    const chickenPass = screen.getByTestId('review-pass-22222222-2222-4222-8222-222222222222');
    expect(chickenLike).toHaveAttribute('aria-pressed', 'false');
    expect(chickenPass).toHaveAttribute('aria-pressed', 'true');

    // Toggle Herb Roast Chicken from Pass to Like
    fireEvent.click(chickenLike);
    expect(onUpdateVote).toHaveBeenCalledWith('22222222-2222-4222-8222-222222222222', 'like');

    // View ingredients disclosure on Homemade Lasagna
    const viewIngredientsBtns = screen.getAllByRole('button', { name: 'View ingredients' });
    expect(viewIngredientsBtns).toHaveLength(2);
    expect(screen.queryByText('Wheat lasagna noodles, beef, tomato')).not.toBeInTheDocument();

    fireEvent.click(viewIngredientsBtns[0]!);
    expect(screen.getByText('Wheat lasagna noodles, beef, tomato')).toBeInTheDocument();
    expect(screen.getByText('Ricotta, mozzarella, parmesan')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide ingredients' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Hide ingredients' }));
    expect(screen.queryByText('Wheat lasagna noodles, beef, tomato')).not.toBeInTheDocument();

    // Done returns to wrap-up
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('heading', { name: 'Thanks, Grandma!' })).toBeInTheDocument();
  });

  it('renders French copy cleanly', () => {
    render(
      <HostingVoteReview
        guestName="Grandma"
        dietaryRestrictions="sans arachides"
        dishes={DISHES}
        newDishIds={['33333333-3333-4333-8333-333333333333']}
        locale="fr"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
        onUpdateVote={vi.fn()}
        onVoteNewDishes={vi.fn()}
        onPassThePhone={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Merci, Grandma !' })).toBeInTheDocument();
    expect(screen.getByText('Restrictions alimentaires : sans arachides')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Modifier' })).toBeInTheDocument();
    expect(screen.getByText('1 nouveau plat à voter')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Revoir et modifier mes votes' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Passer le téléphone' })).toBeInTheDocument();
  });
});
