vi.mock('next/navigation', () => ({ usePathname: () => '/planner' }));
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NonCookingDaySheet } from './NonCookingDaySheet';

describe('NonCookingDaySheet', () => {
  it('puts Mystery night first and defaults to it for a new plan without a textbox', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<NonCookingDaySheet date="2026-10-12" onSave={onSave} onClose={vi.fn()} />);
    const choices = screen.getByRole('group', { name: 'Supper plan' });
    expect(choices.querySelector('button')).toBe(screen.getByTestId('non-cooking-mystery'));
    expect(screen.getByTestId('non-cooking-mystery')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(onSave).toHaveBeenCalledWith({ kind: 'mystery', customLabel: null });
  });

  it('saves Mystery night without typing and preserves the custom draft', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<NonCookingDaySheet date="2026-10-12" onSave={onSave} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'We made plans' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    const input = screen.getByLabelText('Tell the family the plan');
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'Supper at Grandma’s' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mystery night' }));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByText('We’ll figure out supper that day.')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(onSave).toHaveBeenCalledWith({ kind: 'mystery', customLabel: null });
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    expect(screen.getByLabelText('Tell the family the plan')).toHaveValue('Supper at Grandma’s');
  });

  it('offers leaving the day unplanned without a Cancel button and only clears the day', async () => {
    const onClear = vi.fn().mockResolvedValue(undefined);
    const onSave = vi.fn();
    render(
      <NonCookingDaySheet
        date="2026-10-12"
        plan={{ kind: 'order_in' }}
        onSave={onSave}
        onClear={onClear}
        onClose={vi.fn()}
      />
    );
    const remove = screen.getByRole('button', { name: 'Leave this day unplanned' });
    expect(remove).toHaveClass('min-h-12');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    await act(async () => fireEvent.click(remove));
    expect(onClear).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('renders >= 48px Plan a recipe instead exit when onPlanRecipe is provided and disables while saving', async () => {
    let finishSave!: () => void;
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        })
    );
    const onPlanRecipe = vi.fn();
    render(
      <NonCookingDaySheet
        date="2026-10-12"
        plan={{ kind: 'order_in' }}
        onSave={onSave}
        onClear={vi.fn()}
        onPlanRecipe={onPlanRecipe}
        onClose={vi.fn()}
      />
    );
    const planRecipeBtn = screen.getByTestId('non-cooking-plan-recipe');
    expect(planRecipeBtn).toHaveAccessibleName('Plan a recipe instead');
    expect(planRecipeBtn).toHaveClass('min-h-12');
    expect(screen.getByTestId('non-cooking-clear')).toHaveAccessibleName(
      'Leave this day unplanned'
    );

    fireEvent.click(planRecipeBtn);
    expect(onPlanRecipe).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('non-cooking-save'));
    expect(planRecipeBtn).toBeDisabled();
    expect(screen.getByTestId('non-cooking-clear')).toBeDisabled();
    await act(async () => finishSave());
  });

  it('localizes the sheet, choices, exits and date in French', () => {
    localStorage.setItem('locale', 'fr');
    try {
      render(
        <NonCookingDaySheet
          date="2026-10-12"
          onSave={vi.fn()}
          onClear={vi.fn()}
          onPlanRecipe={vi.fn()}
          onClose={vi.fn()}
        />
      );
      expect(screen.getByRole('dialog')).toHaveAccessibleName('Quel est le plan? lundi 12 octobre');
      expect(screen.getByRole('button', { name: 'À emporter' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Souper mystère' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'On a des plans' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Prévoir une recette à la place' })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Laisser cette journée sans plan' })
      ).toBeInTheDocument();
    } finally {
      localStorage.removeItem('locale');
    }
  });
  it('has a readable date-specific title and explicit saving feedback', async () => {
    let finish!: () => void;
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    render(<NonCookingDaySheet date="2026-10-12" onSave={onSave} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('What’s the plan? Monday, October 12');
    expect(screen.getByRole('button', { name: 'Mystery night' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Eating out' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    await act(async () => finish());
  });

  it('closes with the top X without saving and restores focus to the trigger', () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    const onSave = vi.fn();
    const onClose = vi.fn();
    const view = render(<NonCookingDaySheet date="2026-10-12" onSave={onSave} onClose={onClose} />);
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
    view.unmount();
    expect(trigger).toHaveFocus();
    trigger.remove();
  });
  it('shows four choices and preserves custom typing while saving only the selected preset', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<NonCookingDaySheet date="2026-10-12" onSave={onSave} onClose={vi.fn()} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    fireEvent.change(screen.getByTestId('non-cooking-custom-label'), {
      target: { value: 'Supper at Grandma’s' },
    });
    fireEvent.click(screen.getByTestId('non-cooking-eating-out'));
    expect(screen.getByLabelText('Tell the family the plan')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    expect(screen.getByTestId('non-cooking-custom-label')).toHaveValue('Supper at Grandma’s');
    fireEvent.click(screen.getByTestId('non-cooking-order-in'));
    await act(async () => fireEvent.click(screen.getByTestId('non-cooking-save')));
    expect(onSave).toHaveBeenCalledWith({ kind: 'order_in', customLabel: 'Supper at Grandma’s' });
  });

  it.each(['order_in', 'eating_out'] as const)(
    'edits and clears the optional %s message using the same field',
    async (kind) => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <NonCookingDaySheet
          date="2026-10-12"
          plan={{ kind, customLabel: 'Luigi’s' }}
          onSave={onSave}
          onClose={vi.fn()}
        />
      );
      const input = screen.getByLabelText('Tell the family the plan');
      expect(
        screen.getByTestId(`non-cooking-${kind === 'order_in' ? 'order-in' : 'eating-out'}`)
      ).toHaveAttribute('aria-pressed', 'true');
      expect(input).toHaveValue('Luigi’s');
      expect(input).not.toHaveFocus();
      fireEvent.change(input, { target: { value: 'x'.repeat(81) } });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent('1–80');
      fireEvent.change(input, { target: { value: '  Try the new café  ' } });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
      expect(onSave).toHaveBeenLastCalledWith({ kind, customLabel: 'Try the new café' });
      fireEvent.change(input, { target: { value: '  ' } });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
      expect(onSave).toHaveBeenLastCalledWith({ kind, customLabel: null });
    }
  );

  it('requires a custom message and retains it after a failed save', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('offline'));
    render(<NonCookingDaySheet date="2026-10-12" onSave={onSave} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    await act(async () => fireEvent.click(screen.getByTestId('non-cooking-save')));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('non-cooking-custom-label'), {
      target: { value: '  Emma’s birthday supper  ' },
    });
    await act(async () => fireEvent.click(screen.getByTestId('non-cooking-save')));
    expect(onSave).toHaveBeenCalledWith({ kind: 'custom', customLabel: 'Emma’s birthday supper' });
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByTestId('non-cooking-custom-label')).toHaveValue(
      '  Emma’s birthday supper  '
    );
  });

  it('uses an opaque Era 3 shell with 48px Close and optional top-right Back without mutating', () => {
    const onBack = vi.fn();
    const onSave = vi.fn();
    const { rerender } = render(
      <NonCookingDaySheet date="2026-11-21" onSave={onSave} onClose={vi.fn()} onBack={onBack} />
    );

    const sheet = screen.getByTestId('non-cooking-sheet');
    expect(sheet).toHaveClass('bg-cream', 'p-5', 'rounded-[2rem]');
    expect(sheet.className).not.toContain('backdrop-blur');
    expect(sheet.className).not.toContain('bg-cream/90');

    const closeBtn = screen.getByTestId('non-cooking-close');
    expect(closeBtn).toHaveClass('h-12', 'w-12');

    const backBtn = screen.getByTestId('non-cooking-back');
    expect(backBtn).toHaveClass('min-h-12', 'text-sm', 'text-hearth-ink');
    fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();

    rerender(<NonCookingDaySheet date="2026-11-21" onSave={onSave} onClose={vi.fn()} />);
    expect(screen.queryByTestId('non-cooking-back')).not.toBeInTheDocument();
  });
});

// Run the real declaration/coordinator path rather than mocking the observation hook.

it('retains non-cooking draft edits, failed save and cancel/reopen', async () => {
  const props = {
    date: '2026-10-12',
    onSave: vi.fn().mockRejectedValue(new Error('offline')),
    onClose: vi.fn(),
  };
  let view = render(<NonCookingDaySheet {...props} />);
  try {
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    fireEvent.change(screen.getByTestId('non-cooking-custom-label'), {
      target: { value: 'PRIVATE_PLAN_NOTE' },
    });
    await act(async () => fireEvent.click(screen.getByTestId('non-cooking-save')));
    expect(screen.getByTestId('non-cooking-custom-label')).toHaveValue('PRIVATE_PLAN_NOTE');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledOnce();
    view.unmount();
    await Promise.resolve();
    view = render(<NonCookingDaySheet {...props} />);
  } finally {
    view.unmount();
  }
});

it('preserves saved multiline custom content when editing and saving', async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const message = 'Supper at Grandma’s\nBring dessert';
  render(
    <NonCookingDaySheet
      date="2026-10-12"
      plan={{ kind: 'custom', customLabel: message }}
      onSave={onSave}
      onClose={vi.fn()}
    />
  );
  expect(screen.getByRole('textbox')).toHaveValue(message);
  fireEvent.click(screen.getByTestId('non-cooking-save'));
  await waitFor(() =>
    expect(onSave).toHaveBeenCalledWith({ kind: 'custom', customLabel: message })
  );
});
