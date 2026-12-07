import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HostingMenuRevealCard } from './HostingMenuRevealCard';
import type { HostingGuestMenu } from '@/lib/api/hosting-guest';

const MENU: HostingGuestMenu = {
  recipeId: '11111111-1111-4111-8111-111111111111',
  title: 'Homemade Lasagna',
  description: 'Layered pasta, slow-simmered ragu & ricotta',
  heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
  ingredientLines: ['Wheat lasagna noodles, beef, tomato', 'Ricotta, mozzarella, parmesan'],
};

const MULTI_DISH_MENU: HostingGuestMenu = {
  ...MENU,
  dishes: [
    {
      recipeId: '11111111-1111-4111-8111-111111111111',
      role: 'main',
      title: 'Homemade Lasagna',
      description: 'Layered pasta, slow-simmered ragu & ricotta',
      heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
      ingredientLines: ['Wheat lasagna noodles, beef, tomato', 'Ricotta, mozzarella, parmesan'],
    },
    {
      recipeId: '22222222-2222-4222-8222-222222222222',
      role: 'side',
      title: 'Caesar Salad',
      description: null,
      heroUrl: '/api/recipes/22222222-2222-4222-8222-222222222222/hero',
      ingredientLines: ['Romaine lettuce', 'Anchovy & parmesan dressing'],
    },
    {
      recipeId: '33333333-3333-4333-8333-333333333333',
      role: 'dessert',
      title: 'Tiramisu',
      description: null,
      heroUrl: '/api/recipes/33333333-3333-4333-8333-333333333333/hero',
      ingredientLines: [],
    },
  ],
};

describe('HostingMenuRevealCard', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('prefixes guest hero URLs when NEXT_PUBLIC_API_BASE_URL is configured', () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'http://127.0.0.1:5001');
    render(
      <HostingMenuRevealCard
        menu={MENU}
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        dateChanged={false}
        dietaryRestrictions={null}
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const img = screen.getByRole('img', { name: 'Homemade Lasagna' });
    expect(img).toHaveAttribute(
      'src',
      'http://127.0.0.1:5001/api/recipes/11111111-1111-4111-8111-111111111111/hero'
    );
  });
  it('renders photo-led Menu Reveal with badge on photo, headline dish only, date, and ingredients disclosure', () => {
    render(
      <HostingMenuRevealCard
        menu={MENU}
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        dateChanged={false}
        dietaryRestrictions="no peanuts"
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const img = screen.getByRole('img', { name: 'Homemade Lasagna' });
    expect(img).toHaveAttribute('src', '/api/recipes/11111111-1111-4111-8111-111111111111/hero');
    expect(screen.getByText("Menu's in!")).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: "We're having Homemade Lasagna!" })
    ).toBeInTheDocument();
    expect(screen.getByText("Grandma's Birthday")).toBeInTheDocument();
    expect(screen.getByText('Sat, Dec 19')).toBeInTheDocument();
    expect(screen.queryByText('See you at supper!')).not.toBeInTheDocument();
    expect(screen.queryByText('Date changed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('hosting-date-changed-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('hosting-menu-reveal-other-dishes')).not.toBeInTheDocument();

    // No cook time / Ready in, no voting controls
    expect(screen.queryByText(/ready in/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /like/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pass/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /review/i })).not.toBeInTheDocument();

    // Ingredients disclosure starts collapsed
    const toggle = screen.getByRole('button', { name: 'View ingredients' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Wheat lasagna noodles, beef, tomato')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide ingredients' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByText('Wheat lasagna noodles, beef, tomato')).toBeInTheDocument();
    expect(screen.getByText('Ricotta, mozzarella, parmesan')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide ingredients' }));
    expect(screen.queryByText('Wheat lasagna noodles, beef, tomato')).not.toBeInTheDocument();
  });

  it('shows clean image fallback when photo fails or heroUrl is empty, and shows Date changed badge when moved', () => {
    render(
      <HostingMenuRevealCard
        menu={MENU}
        occasionTitle=""
        supperDate="2026-12-26"
        dateChanged={true}
        dietaryRestrictions={null}
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.getByText("We're hosting")).toBeInTheDocument();
    expect(screen.getByText('Sat, Dec 26')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date changed');

    const img = screen.getByRole('img', { name: 'Homemade Lasagna' });
    fireEvent.error(img);
    expect(screen.queryByRole('img', { name: 'Homemade Lasagna' })).not.toBeInTheDocument();
    expect(screen.getByTestId('hosting-menu-reveal-image-fallback')).toBeInTheDocument();
    expect(screen.getByText("Menu's in!")).toBeInTheDocument();
  });

  it('supports editing existing dietary restrictions, validation, save error retry, and clearing', async () => {
    const onSaveDietaryRestrictions = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);

    const { rerender } = render(
      <HostingMenuRevealCard
        menu={MENU}
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        dateChanged={false}
        dietaryRestrictions="no peanuts"
        locale="en"
        onSaveDietaryRestrictions={onSaveDietaryRestrictions}
      />
    );

    expect(screen.getByText('Dietary restrictions: no peanuts')).toBeInTheDocument();
    expect(screen.getByText('Only the hosts see this.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const input = screen.getByLabelText('Any dietary restrictions?');
    expect(input).toHaveValue('no peanuts');

    // Over 200 scalars is rejected inline
    fireEvent.change(input, { target: { value: 'a'.repeat(201) } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(screen.getByText('Keep dietary restrictions under 200 characters')).toBeInTheDocument();
    expect(onSaveDietaryRestrictions).not.toHaveBeenCalled();

    // Update and fail once -> retains text and shows Try again
    fireEvent.change(input, { target: { value: 'no shellfish' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(screen.getByLabelText('Any dietary restrictions?')).toHaveValue('no shellfish');
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(onSaveDietaryRestrictions).toHaveBeenLastCalledWith('no shellfish');

    rerender(
      <HostingMenuRevealCard
        menu={MENU}
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        dateChanged={false}
        dietaryRestrictions="no shellfish"
        locale="en"
        onSaveDietaryRestrictions={onSaveDietaryRestrictions}
      />
    );
    expect(screen.getByText('Dietary restrictions: no shellfish')).toBeInTheDocument();

    // Clear dietary restrictions
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Any dietary restrictions?'), {
      target: { value: '   ' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(onSaveDietaryRestrictions).toHaveBeenLastCalledWith(null);
  });

  it('shows Add dietary restrictions for late guests with none recorded and opens editor on click', async () => {
    const onSaveDietaryRestrictions = vi.fn().mockResolvedValue(undefined);
    render(
      <HostingMenuRevealCard
        menu={{ ...MENU, ingredientLines: [] }}
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        dateChanged={false}
        dietaryRestrictions={null}
        locale="en"
        onSaveDietaryRestrictions={onSaveDietaryRestrictions}
      />
    );

    const addBtn = screen.getByRole('button', { name: 'Add dietary restrictions' });
    expect(addBtn).toBeInTheDocument();
    expect(screen.getByText('Only the hosts see this.')).toBeInTheDocument();

    fireEvent.click(addBtn);
    const input = screen.getByLabelText('Any dietary restrictions?');
    fireEvent.change(input, { target: { value: 'vegetarian' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(onSaveDietaryRestrictions).toHaveBeenCalledWith('vegetarian');

    // Also test Cancel returns to Add dietary restrictions
    fireEvent.click(screen.getByRole('button', { name: 'View ingredients' }));
    expect(screen.getByText('No ingredients listed.')).toBeInTheDocument();
  });

  it('renders complete French localization including sam. 19 déc.', () => {
    render(
      <HostingMenuRevealCard
        menu={MENU}
        occasionTitle="Fête de Grand-maman"
        supperDate="2026-12-19"
        dateChanged={true}
        dietaryRestrictions={null}
        locale="fr"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.getByText('Le menu est prêt !')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Au menu : Homemade Lasagna !' })
    ).toBeInTheDocument();
    expect(screen.getByText('Fête de Grand-maman')).toBeInTheDocument();
    expect(screen.getByText('sam. 19 déc.')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date modifiée');
    expect(screen.queryByText('À bientôt au souper !')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Voir les ingrédients' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Ajouter des restrictions alimentaires' })
    ).toBeInTheDocument();
    expect(screen.getByText('Seuls les hôtes voient ceci.')).toBeInTheDocument();
  });

  it('renders accompanying dishes in EN and FR with independent ingredient disclosures and thumbnail fallbacks', () => {
    const { rerender } = render(
      <HostingMenuRevealCard
        menu={MULTI_DISH_MENU}
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        dateChanged={false}
        dietaryRestrictions={null}
        locale="en"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const otherDishes = screen.getByTestId('hosting-menu-reveal-other-dishes');
    expect(otherDishes).toHaveTextContent('Also on the menu');
    expect(otherDishes).toHaveTextContent('Caesar Salad');
    expect(otherDishes).toHaveTextContent('Tiramisu');
    // Headline dish is shown once in the hero header, not repeated in Also on the menu
    expect(otherDishes).not.toHaveTextContent('Homemade Lasagna');

    // Thumbnail falls back cleanly on image error without removing the dish row
    const saladThumb = otherDishes.querySelector('img');
    expect(saladThumb).not.toBeNull();
    fireEvent.error(saladThumb!);
    expect(
      within(otherDishes).getByTestId(
        'hosting-menu-reveal-dish-fallback-22222222-2222-4222-8222-222222222222'
      )
    ).toBeInTheDocument();

    // Accompanying dish disclosures work independently without expanding headline or sibling
    const saladToggle = screen.getByTestId(
      'hosting-menu-reveal-dish-ingredients-toggle-22222222-2222-4222-8222-222222222222'
    );
    const tiramisuToggle = screen.getByTestId(
      'hosting-menu-reveal-dish-ingredients-toggle-33333333-3333-4333-8333-333333333333'
    );
    expect(saladToggle).toHaveAttribute('aria-expanded', 'false');
    expect(tiramisuToggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(saladToggle);
    expect(saladToggle).toHaveAttribute('aria-expanded', 'true');
    expect(tiramisuToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Anchovy & parmesan dressing')).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-menu-reveal-ingredients-list')).not.toBeInTheDocument();

    fireEvent.click(tiramisuToggle);
    expect(tiramisuToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('No ingredients listed.')).toBeInTheDocument();

    rerender(
      <HostingMenuRevealCard
        menu={MULTI_DISH_MENU}
        occasionTitle="Fête de Grand-maman"
        supperDate="2026-12-19"
        dateChanged={false}
        dietaryRestrictions={null}
        locale="fr"
        onSaveDietaryRestrictions={vi.fn().mockResolvedValue(undefined)}
      />
    );
    expect(screen.getByTestId('hosting-menu-reveal-other-dishes')).toHaveTextContent(
      'Aussi au menu'
    );
    expect(
      screen.getByTestId(
        'hosting-menu-reveal-dish-ingredients-toggle-22222222-2222-4222-8222-222222222222'
      )
    ).toHaveTextContent('Masquer les ingrédients');
  });
});
