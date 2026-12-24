vi.mock('next/navigation', () => ({ usePathname: () => '/planner' }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { setLocale } from '@/locales';
beforeEach(() => setLocale('en'));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { PlanningPivotSheet } from './PlanningPivotSheet';

function renderSheet({
  hasRecipe = true,
  onPlanLater = vi.fn(),
}: {
  hasRecipe?: boolean;
  onPlanLater?: () => void;
} = {}) {
  const onClose = vi.fn();
  const props = {
    isOpen: true,
    onClose,
    dayIndex: 2,
    onQuickFind: vi.fn(),
    onSearchLibrary: vi.fn(),
    onRemoveRecipe: vi.fn(),
    onPlanLater,
    hasRecipe,
  };

  render(<PlanningPivotSheet {...props} />);
  return { onClose, props };
}

describe('PlanningPivotSheet', () => {
  it.each([
    { hasRecipe: false, isNonCooking: false },
    { hasRecipe: true, isNonCooking: false },
    { hasRecipe: true, isNonCooking: true },
  ])('orders the final actions for slot state %j', ({ hasRecipe, isNonCooking }) => {
    setLocale('en');
    render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={0}
        hasRecipe={hasRecipe}
        isNonCooking={isNonCooking}
        onNoCooking={vi.fn()}
        onPlanLater={vi.fn()}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
      />
    );

    const otherPlans = screen.getByTestId('pivot-no-cooking');
    if (isNonCooking) {
      const remove = screen.getByTestId('pivot-remove-recipe');
      expect(remove.parentElement?.lastElementChild).toBe(remove);
      expect(remove.previousElementSibling).toBe(otherPlans);
    } else {
      expect(otherPlans.parentElement?.lastElementChild).toBe(otherPlans);
    }
  });

  it.each([false, true])('uses supper context for an empty or marked day (%s)', (isNonCooking) => {
    setLocale('en');
    render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={0}
        date="2026-10-12"
        hasRecipe={isNonCooking}
        isNonCooking={isNonCooking}
        onNoCooking={vi.fn()}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
      />
    );
    expect(
      screen.getByText(isNonCooking ? 'Change supper plans' : 'Plan supper')
    ).toBeInTheDocument();
    expect(screen.getByText('Monday, October 12')).toBeInTheDocument();
    expect(screen.queryByText('Change this recipe')).not.toBeInTheDocument();
    if (isNonCooking) {
      expect(
        screen.getByRole('button', { name: 'Remove supper plan Leave this day unplanned' })
      ).toBeInTheDocument();
      expect(screen.queryByText('Remove recipe')).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('pivot-no-cooking')).toHaveTextContent(
      isNonCooking ? 'Edit supper plan' : 'Other plans'
    );
  });
  it('renders explicit recipe-change copy in English', () => {
    setLocale('en');
    renderSheet();

    expect(screen.getByText('Planner options')).toBeInTheDocument();
    expect(screen.getByText('Change this recipe')).toBeInTheDocument();
    expect(screen.getByText('Choose how to replace or remove this recipe')).toBeInTheDocument();
    expect(screen.getByText('Suggestions')).toBeInTheDocument();
    expect(screen.getByText('Search library')).toBeInTheDocument();
    expect(screen.getByText('Remove recipe')).toBeInTheDocument();
  });

  it('renders Add a dish option for occupied cooking meals in EN and FR and omits it for empty/non-cooking days', () => {
    const onAddDish = vi.fn();
    setLocale('en');
    const { rerender } = render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={2}
        hasRecipe
        onAddDish={onAddDish}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
      />
    );

    const addDishBtn = screen.getByTestId('pivot-add-dish');
    expect(addDishBtn).toHaveTextContent('Add a dish');
    expect(addDishBtn).toHaveTextContent('Add a side, salad, dessert, or another dish');
    fireEvent.click(addDishBtn);
    expect(onAddDish).toHaveBeenCalledTimes(1);

    setLocale('fr');
    rerender(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={2}
        hasRecipe
        onAddDish={onAddDish}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
      />
    );
    expect(screen.getByTestId('pivot-add-dish')).toHaveTextContent('Ajouter un plat');

    rerender(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={2}
        hasRecipe={false}
        onAddDish={onAddDish}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
      />
    );
    expect(screen.queryByTestId('pivot-add-dish')).toBeNull();

    rerender(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={2}
        hasRecipe
        isNonCooking
        onAddDish={onAddDish}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
      />
    );
    expect(screen.queryByTestId('pivot-add-dish')).toBeNull();
  });

  it('renders explicit recipe-change copy in French', () => {
    setLocale('fr');
    renderSheet();

    expect(screen.getByText('Changer cette recette')).toBeInTheDocument();
    expect(
      screen.getByText('Choisissez comment remplacer ou retirer cette recette')
    ).toBeInTheDocument();
    expect(screen.getByText('Suggestions')).toBeInTheDocument();
    expect(screen.getByText('Chercher dans la bibliothèque')).toBeInTheDocument();
    expect(screen.getByText('Retirer la recette')).toBeInTheDocument();
    expect(screen.queryByText(/repas/i)).not.toBeInTheDocument();
  });

  it.each(['en', 'fr'] as const)('uses real %s copy for empty and occupied days', (locale) => {
    setLocale(locale);
    const { props } = renderSheet({ hasRecipe: false });
    expect(
      screen.getByText(
        locale === 'fr'
          ? 'Parcourez jusqu’à 5 suggestions de recettes'
          : 'Browse up to 5 recipe suggestions'
      )
    ).toBeVisible();
    expect(screen.getByText('Suggestions')).toBeVisible();
    expect(screen.getByTestId('pivot-search-library')).toHaveTextContent(
      locale === 'fr' ? 'Chercher dans la bibliothèque' : 'Search library'
    );
    fireEvent.click(screen.getByTestId('pivot-quick-find'));
    expect(props.onQuickFind).toHaveBeenCalledOnce();
  });

  it('renders an explicit close button', () => {
    renderSheet();

    expect(screen.getByRole('button', { name: /close/i })).toBeInTheDocument();
  });

  it('calls onClose when the close button is pressed', () => {
    const { onClose } = renderSheet();

    fireEvent.click(screen.getByRole('button', { name: /close/i }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when the backdrop is pressed', () => {
    const { onClose } = renderSheet();

    fireEvent.click(screen.getByTestId('pivot-sheet-backdrop'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders slot actions without whole-week voting controls', () => {
    renderSheet();

    expect(screen.getByTestId('pivot-quick-find')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-search-library')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-remove-recipe')).toBeInTheDocument();
    expect(screen.queryByTestId('pivot-ask-family')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pivot-nudge-family')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pivot-nudge-dialog')).not.toBeInTheDocument();
  });

  it('hides remove recipe when the selected slot has no recipe', () => {
    renderSheet({ hasRecipe: false });

    expect(screen.queryByTestId('pivot-remove-recipe')).not.toBeInTheDocument();
  });

  it('renders plan-later option when hasRecipe is true', () => {
    setLocale('en');
    const onPlanLater = vi.fn();
    renderSheet({ hasRecipe: true, onPlanLater });

    const planLaterBtn = screen.getByTestId('pivot-plan-later');
    expect(planLaterBtn).toBeInTheDocument();
    expect(screen.getByText('Save for Next Week')).toBeInTheDocument();
    expect(screen.getByText('Moves to the first open slot')).toBeInTheDocument();

    fireEvent.click(planLaterBtn);
    expect(onPlanLater).toHaveBeenCalledTimes(1);
  });

  it('hides plan-later option when hasRecipe is false', () => {
    renderSheet({ hasRecipe: false });

    expect(screen.queryByTestId('pivot-plan-later')).not.toBeInTheDocument();
  });

  it('uses the compact Era 3 opaque shell and non-clickable terracotta-bar recipe context when a recipe is planned', () => {
    setLocale('en');
    render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-11-21"
        recipeName="Grilled Cilantro Lime Chicken"
        hasRecipe
        onPlanLater={vi.fn()}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onNoCooking={vi.fn()}
        onRemoveRecipe={vi.fn()}
      />
    );

    const sheet = screen.getByTestId('pivot-sheet');
    expect(sheet).toHaveClass('bg-cream', 'p-5', 'rounded-[2rem]');
    expect(sheet.className).not.toContain('backdrop-blur');
    const context = screen.getByTestId('pivot-meal-context');
    expect(context.tagName).not.toBe('BUTTON');
    expect(context).not.toHaveClass('bg-white');
    expect(context).toHaveTextContent('Grilled Cilantro Lime Chicken');
    expect(screen.getByText('Saturday, November 21')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('h-12', 'w-12');
  });

  it('uses meal-level multi-dish copy and Clear <Day> meal (<n> dishes) in English and French', () => {
    setLocale('en');
    const enView = render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-11-21"
        recipeName="Homemade Lasagna"
        dishCount={3}
        hasRecipe
        onPlanLater={vi.fn()}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onRemoveRecipe={vi.fn()}
      />
    );

    expect(screen.getByText('Change supper plans')).toBeInTheDocument();
    expect(screen.getByText('Choose how to replace or clear this meal')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-meal-context')).toHaveTextContent(
      'Homemade Lasagna + 2 dishes'
    );
    expect(screen.getByTestId('pivot-remove-recipe')).toHaveTextContent(
      "Clear Saturday's meal (3 dishes)"
    );
    enView.unmount();

    setLocale('fr');
    render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-11-21"
        recipeName="Homemade Lasagna"
        dishCount={3}
        hasRecipe
        onPlanLater={vi.fn()}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onRemoveRecipe={vi.fn()}
      />
    );

    expect(screen.getByText('Changer les plans du souper')).toBeInTheDocument();
    expect(
      screen.getByText('Choisissez comment remplacer ou effacer ce souper')
    ).toBeInTheDocument();
    expect(screen.getByTestId('pivot-meal-context')).toHaveTextContent(
      'Homemade Lasagna + 2 plats'
    );
    expect(screen.getByTestId('pivot-remove-recipe')).toHaveTextContent(
      'Effacer le souper de samedi (3 plats)'
    );
  });

  it("renders We're hosting between Search library and Other plans on empty slots in EN and FR", () => {
    const onHosting = vi.fn();
    setLocale('en');
    const { rerender } = render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-12-19"
        hasRecipe={false}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onHosting={onHosting}
        onNoCooking={vi.fn()}
      />
    );

    const searchBtn = screen.getByTestId('pivot-search-library');
    const hostingBtn = screen.getByTestId('pivot-hosting');
    const otherPlansBtn = screen.getByTestId('pivot-no-cooking');
    expect(searchBtn.nextElementSibling).toBe(hostingBtn);
    expect(hostingBtn.nextElementSibling).toBe(otherPlansBtn);
    expect(hostingBtn).toHaveTextContent("We're hosting");
    expect(hostingBtn).toHaveTextContent('Invite guests to vote on a menu');

    fireEvent.click(hostingBtn);
    expect(onHosting).toHaveBeenCalledTimes(1);

    setLocale('fr');
    rerender(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-12-19"
        hasRecipe={false}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onHosting={onHosting}
        onNoCooking={vi.fn()}
      />
    );
    expect(screen.getByTestId('pivot-hosting')).toHaveTextContent('On reçoit');
    expect(screen.getByTestId('pivot-hosting')).toHaveTextContent(
      'Invitez vos convives à voter pour le menu'
    );
  });

  it("shows We're hosting whenever onHosting is provided (including occupied days) and hides it when omitted", () => {
    const { rerender } = render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        hasRecipe
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onHosting={vi.fn()}
        onNoCooking={vi.fn()}
      />
    );
    expect(screen.getByTestId('pivot-hosting')).toBeInTheDocument();

    rerender(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        hasRecipe
        isNonCooking
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onHosting={vi.fn()}
        onNoCooking={vi.fn()}
      />
    );
    expect(screen.getByTestId('pivot-hosting')).toBeInTheDocument();

    rerender(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        hasRecipe={false}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onNoCooking={vi.fn()}
      />
    );
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
  });
});

it('retains pivot open, dismissal and reopening', async () => {
  const props = {
    isOpen: false,
    onClose: vi.fn(),
    dayIndex: 1,
    date: '2026-10-12',
    onQuickFind: vi.fn(),
    onSearchLibrary: vi.fn(),
    hasRecipe: true,
  };
  const view = render(<PlanningPivotSheet {...props} />);
  try {
    view.rerender(<PlanningPivotSheet {...props} isOpen />);
    fireEvent.click(screen.getByTestId('pivot-quick-find'));
    view.rerender(<PlanningPivotSheet {...props} isOpen dayIndex={3} date="2026-10-14" />);

    fireEvent.click(screen.getByTestId('pivot-sheet-backdrop'));
    expect(props.onClose).toHaveBeenCalledOnce();
    view.rerender(<PlanningPivotSheet {...props} />);
    await Promise.resolve();
    view.rerender(<PlanningPivotSheet {...props} isOpen />);
  } finally {
    view.unmount();
  }
});

describe('PlanningPivotSheet hosting mode', () => {
  it('renders only Manage guests & votes and Cancel hosting for Open hosting', () => {
    const onManage = vi.fn();
    const onCancelHosting = vi.fn();
    render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-12-19"
        hasRecipe={false}
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        onRemoveRecipe={vi.fn()}
        onPlanLater={vi.fn()}
        onNoCooking={vi.fn()}
        onHosting={vi.fn()}
        hosting={{
          title: "Grandma's Birthday",
          status: 'open',
          onManage,
          onCancelHosting,
        }}
      />
    );

    expect(screen.getByText('Hosting options')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-hosting-manage')).toHaveTextContent('Manage guests & votes');
    expect(screen.getByTestId('pivot-hosting-cancel')).toHaveTextContent('Cancel hosting');
    expect(screen.queryByTestId('pivot-add-dish')).toBeNull();
    expect(screen.queryByTestId('pivot-hosting-change-dish')).toBeNull();
    expect(screen.queryByTestId('pivot-remove-recipe')).toBeNull();
    expect(screen.queryByTestId('pivot-no-cooking')).toBeNull();
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
    expect(screen.queryByTestId('pivot-quick-find')).toBeNull();
    expect(screen.queryByTestId('pivot-search-library')).toBeNull();
    expect(screen.queryByTestId('pivot-plan-later')).toBeNull();

    fireEvent.click(screen.getByTestId('pivot-hosting-manage'));
    expect(onManage).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('pivot-hosting-cancel'));
    expect(onCancelHosting).toHaveBeenCalledTimes(1);
  });

  it('renders Add a dish, Manage guests & votes, Change main dish, and Cancel hosting for Chosen hosting', () => {
    const onAddDish = vi.fn();
    const onChangeDish = vi.fn();
    render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-12-19"
        hasRecipe
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        hosting={{
          title: "Grandma's Birthday",
          status: 'chosen',
          headlineDishName: 'Homemade Lasagna',
          onManage: vi.fn(),
          onAddDish,
          onChangeDish,
          onCancelHosting: vi.fn(),
        }}
      />
    );

    expect(screen.getByText('Hosting options')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-add-dish')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-hosting-manage')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-hosting-change-dish')).toHaveTextContent('Change main dish');
    expect(screen.getByTestId('pivot-hosting-cancel')).toBeInTheDocument();
    expect(screen.queryByTestId('pivot-remove-recipe')).toBeNull();

    fireEvent.click(screen.getByTestId('pivot-add-dish'));
    expect(onAddDish).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('pivot-hosting-change-dish'));
    expect(onChangeDish).toHaveBeenCalledTimes(1);
  });

  it('shows multi-dish summary in Chosen hosting subtitle in EN and FR', () => {
    setLocale('en');
    const { rerender } = render(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-12-19"
        hasRecipe
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        hosting={{
          title: "Grandma's Birthday",
          status: 'chosen',
          headlineDishName: 'Homemade Lasagna',
          dishCount: 3,
          onManage: vi.fn(),
          onCancelHosting: vi.fn(),
        }}
      />
    );

    expect(screen.getByText("We're hosting · Homemade Lasagna + 2 dishes")).toBeInTheDocument();

    setLocale('fr');
    rerender(
      <PlanningPivotSheet
        isOpen
        onClose={vi.fn()}
        dayIndex={5}
        date="2026-12-19"
        hasRecipe
        onQuickFind={vi.fn()}
        onSearchLibrary={vi.fn()}
        hosting={{
          title: "Grandma's Birthday",
          status: 'chosen',
          headlineDishName: 'Homemade Lasagna',
          dishCount: 3,
          onManage: vi.fn(),
          onCancelHosting: vi.fn(),
        }}
      />
    );

    expect(screen.getByText('On reçoit · Homemade Lasagna + 2 plats')).toBeInTheDocument();
  });
});
