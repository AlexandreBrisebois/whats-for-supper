import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CaptureSaveDock } from './CaptureSaveDock';

vi.mock('@/locales', () => ({
  t: (_key: string, defaultValue: string, localeArg?: 'en' | 'fr') =>
    localeArg === 'fr' ? `fr:${_key}:${defaultValue}` : defaultValue,
}));

describe('CaptureSaveDock', () => {
  it('renders dominant Save, outlined + Add, and accessible No rush checkbox with min-h-12 targets', () => {
    const onSave = vi.fn();
    const onAddAnother = vi.fn();
    const onNoRushChange = vi.fn();

    render(
      <CaptureSaveDock
        onSave={onSave}
        onAddAnother={onAddAnother}
        isNoRush={false}
        showPrepareNowHint={false}
        onNoRushChange={onNoRushChange}
        locale="en"
      />
    );

    const saveBtn = screen.getByTestId('capture-save-btn');
    const addBtn = screen.getByTestId('capture-add-another-btn');
    const checkbox = screen.getByRole('checkbox', { name: /no rush \(ready overnight\)/i });

    expect(saveBtn).toHaveClass('min-h-12', 'bg-hearth-fill');
    expect(addBtn).toHaveClass('min-h-12', 'border-hearth-line', 'bg-white', 'text-hearth-ink');
    expect(saveBtn).toHaveTextContent('Save');
    expect(addBtn).toHaveTextContent('+ Add');
    expect(checkbox).not.toBeChecked();
    expect(screen.queryByTestId('capture-no-rush-hint')).not.toBeInTheDocument();

    const checkboxLabel = checkbox.closest('label');
    expect(checkboxLabel).toHaveClass('min-h-12');
    expect(checkboxLabel?.querySelector('.animate-spin')).toBeNull();

    fireEvent.click(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);

    fireEvent.click(addBtn);
    expect(onAddAnother).toHaveBeenCalledTimes(1);

    fireEvent.click(checkbox);
    expect(onNoRushChange).toHaveBeenCalledWith(true);
  });

  it('shows Uncheck to prepare now (~2 min) hint only when showPrepareNowHint is true', () => {
    render(
      <CaptureSaveDock
        onSave={vi.fn()}
        onAddAnother={vi.fn()}
        isNoRush
        showPrepareNowHint
        onNoRushChange={vi.fn()}
        locale="en"
      />
    );

    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByTestId('capture-no-rush-hint')).toHaveTextContent(
      'Uncheck to prepare now (~2 min)'
    );
  });

  it('disables both Save and + Add when loading or disabled', () => {
    const onSave = vi.fn();
    const onAddAnother = vi.fn();

    render(
      <CaptureSaveDock
        onSave={onSave}
        onAddAnother={onAddAnother}
        isNoRush={false}
        showPrepareNowHint={false}
        onNoRushChange={vi.fn()}
        isLoading
        loadingAction="addAnother"
        loadingText="Saving…"
        locale="en"
      />
    );

    const saveBtn = screen.getByTestId('capture-save-btn');
    const addBtn = screen.getByTestId('capture-add-another-btn');
    expect(saveBtn).toBeDisabled();
    expect(addBtn).toBeDisabled();

    fireEvent.click(saveBtn);
    fireEvent.click(addBtn);
    expect(onSave).not.toHaveBeenCalled();
    expect(onAddAnother).not.toHaveBeenCalled();
  });

  it('renders French copy without billing or API jargon', () => {
    render(
      <CaptureSaveDock
        onSave={vi.fn()}
        onAddAnother={vi.fn()}
        isNoRush
        showPrepareNowHint
        onNoRushChange={vi.fn()}
        locale="fr"
      />
    );

    expect(screen.getByTestId('capture-save-btn')).toHaveTextContent('fr:capture.save:Save');
    expect(screen.getByTestId('capture-add-another-btn')).toHaveTextContent(
      'fr:capture.addAnother:+ Add'
    );
    expect(screen.getByTestId('capture-no-rush-hint')).toHaveTextContent(
      'fr:capture.noRushUncheckHint:Uncheck to prepare now (~2 min)'
    );
  });
});
