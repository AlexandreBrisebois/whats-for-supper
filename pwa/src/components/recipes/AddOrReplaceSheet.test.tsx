import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/locales';
import { AddOrReplaceSheet } from './AddOrReplaceSheet';

// 2026-05-09 is a Saturday; 2026-05-13 is a Wednesday.
const SATURDAY = '2026-05-09';
const WEDNESDAY = '2026-05-13';

function renderSheet(props: Partial<React.ComponentProps<typeof AddOrReplaceSheet>> = {}) {
  const handlers = {
    onAdd: vi.fn(),
    onReplace: vi.fn(),
    onOpenDay: vi.fn(),
    onClose: vi.fn(),
  };
  render(
    <AddOrReplaceSheet
      date={SATURDAY}
      recipeName="Tiramisu"
      mealSummary="Lasagna · with Caesar Salad"
      primary="add"
      {...handlers}
      {...props}
    />
  );
  return handlers;
}

describe('AddOrReplaceSheet', () => {
  beforeEach(() => setLocale('en'));
  afterEach(() => setLocale('en'));

  it('shows Add to the meal first and primary for a dessert, Replace as secondary', () => {
    const handlers = renderSheet({ primary: 'add' });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent('Currently planned');
    expect(dialog).toHaveTextContent('Lasagna · with Caesar Salad');

    const add = screen.getByTestId('add-or-replace-add');
    const replace = screen.getByTestId('add-or-replace-replace');
    expect(add).toHaveTextContent('Add to the meal');
    expect(replace).toHaveTextContent("Replace Saturday's supper");
    expect(add).toHaveAttribute('data-emphasis', 'primary');
    expect(replace).toHaveAttribute('data-emphasis', 'secondary');
    expect(add.compareDocumentPosition(replace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(add);
    expect(handlers.onAdd).toHaveBeenCalledTimes(1);
    expect(handlers.onReplace).not.toHaveBeenCalled();
  });

  it('shows Replace Saturday’s supper first and primary for a main, Add as secondary', () => {
    const handlers = renderSheet({ primary: 'replace', recipeName: 'Roast Chicken' });
    const add = screen.getByTestId('add-or-replace-add');
    const replace = screen.getByTestId('add-or-replace-replace');
    expect(replace).toHaveAttribute('data-emphasis', 'primary');
    expect(add).toHaveAttribute('data-emphasis', 'secondary');
    expect(replace.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(replace);
    expect(handlers.onReplace).toHaveBeenCalledTimes(1);
    expect(handlers.onAdd).not.toHaveBeenCalled();
  });

  it('informs that the recipe is already in the meal, offers to open the day and saves nothing', () => {
    const handlers = renderSheet({ alreadyInMeal: true, recipeName: 'Caesar Salad' });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(
      "Caesar Salad is already in Saturday's supper. Manage it in Planner, or pick another day."
    );
    expect(screen.queryByTestId('add-or-replace-add')).toBeNull();
    expect(screen.queryByTestId('add-or-replace-replace')).toBeNull();
    fireEvent.click(within(dialog).getByTestId('add-or-replace-open-day'));
    expect(handlers.onOpenDay).toHaveBeenCalledTimes(1);
    expect(handlers.onAdd).not.toHaveBeenCalled();
    expect(handlers.onReplace).not.toHaveBeenCalled();
  });

  it('closes on Close without choosing', () => {
    const handlers = renderSheet();
    fireEvent.click(screen.getByTestId('add-or-replace-close'));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onAdd).not.toHaveBeenCalled();
    expect(handlers.onReplace).not.toHaveBeenCalled();
  });

  it('uses French souper wording with a lowercase weekday', () => {
    setLocale('fr');
    renderSheet({ date: WEDNESDAY });
    expect(screen.getByTestId('add-or-replace-add')).toHaveTextContent('Ajouter au repas');
    expect(screen.getByTestId('add-or-replace-replace')).toHaveTextContent(
      'Remplacer le souper de mercredi'
    );
  });

  it('calls onChooseAnotherDay when Choose another day is activated', () => {
    const onChooseAnotherDay = vi.fn();
    renderSheet({ onChooseAnotherDay });
    fireEvent.click(screen.getByTestId('add-or-replace-choose-day'));
    expect(onChooseAnotherDay).toHaveBeenCalledTimes(1);
  });

  it('shows an error without closing when a choice fails', () => {
    renderSheet({ error: 'Your plan changed. Review the selected day in Planner.' });
    expect(screen.getByRole('alert')).toHaveTextContent('Your plan changed');
  });

  it('announces pending state and marks buttons busy while submitting', () => {
    renderSheet({ submitting: true });
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Saving');
    expect(screen.getByTestId('add-or-replace-add')).toBeDisabled();
    expect(screen.getByTestId('add-or-replace-add')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('add-or-replace-replace')).toBeDisabled();
    expect(screen.getByTestId('add-or-replace-replace')).toHaveAttribute('aria-busy', 'true');
  });

  it('omits the Replace button when canReplace is false (e.g. Chosen hosting days)', () => {
    const handlers = renderSheet({ canReplace: false, primary: 'add' });
    const add = screen.getByTestId('add-or-replace-add');
    expect(add).toHaveAttribute('data-emphasis', 'primary');
    expect(screen.queryByTestId('add-or-replace-replace')).toBeNull();
    fireEvent.click(add);
    expect(handlers.onAdd).toHaveBeenCalledTimes(1);
    expect(handlers.onReplace).not.toHaveBeenCalled();
  });
});
