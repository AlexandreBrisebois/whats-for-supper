import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CaptureSaveDock } from './CaptureSaveDock';

vi.mock('@/locales', () => ({
  t: (_key: string, defaultValue: string, localeArg?: 'en' | 'fr') =>
    localeArg === 'fr' ? `fr:${_key}:${defaultValue}` : defaultValue,
}));

describe('CaptureSaveDock', () => {
  it('renders opt-in Need this tonight? checkbox above full-width Save with no + Add button', () => {
    const onSave = vi.fn();
    const onPrepareNowChange = vi.fn();

    render(
      <CaptureSaveDock
        onSave={onSave}
        isPrepareNow={false}
        onPrepareNowChange={onPrepareNowChange}
        locale="en"
      />
    );

    const saveBtn = screen.getByTestId('capture-save-btn');
    const checkbox = screen.getByRole('checkbox', { name: /need this tonight\?/i });

    expect(screen.queryByTestId('capture-add-another-btn')).not.toBeInTheDocument();
    expect(saveBtn).toHaveClass('min-h-12', 'w-full', 'bg-hearth-fill');
    expect(saveBtn).toHaveTextContent('Save');
    expect(checkbox).not.toBeChecked();
    expect(screen.getByTestId('capture-prepare-now-hint')).toHaveTextContent(
      'Prepares now (~2 min). Otherwise ready overnight.'
    );

    expect(
      checkbox.compareDocumentPosition(saveBtn) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    const checkboxLabel = checkbox.closest('label');
    expect(checkboxLabel).toHaveClass('min-h-12', 'border-chrome-line', 'bg-warm-paper');

    fireEvent.click(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);

    fireEvent.click(checkbox);
    expect(onPrepareNowChange).toHaveBeenCalledWith(true);
  });

  it('uses Garden green tokens when Need this tonight? is checked', () => {
    render(
      <CaptureSaveDock onSave={vi.fn()} isPrepareNow onPrepareNowChange={vi.fn()} locale="en" />
    );

    const checkbox = screen.getByTestId('capture-prepare-now-checkbox');
    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveClass('accent-garden-fill');
    const label = checkbox.closest('label');
    expect(label).toHaveClass('border-garden-line', 'bg-sage-50');
  });

  it('keeps fixed Save label without spinner and deactivates button when loading', () => {
    const onSave = vi.fn();

    render(
      <CaptureSaveDock
        onSave={onSave}
        isPrepareNow={false}
        onPrepareNowChange={vi.fn()}
        isLoading
        locale="en"
      />
    );

    const saveBtn = screen.getByTestId('capture-save-btn');
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveAttribute('aria-busy', 'true');
    expect(saveBtn).toHaveTextContent('Save');
    expect(saveBtn.querySelector('.animate-spin')).toBeNull();
    expect(screen.getByTestId('capture-prepare-now-checkbox')).toBeDisabled();

    fireEvent.click(saveBtn);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('renders French copy without billing or API jargon', () => {
    render(
      <CaptureSaveDock onSave={vi.fn()} isPrepareNow onPrepareNowChange={vi.fn()} locale="fr" />
    );

    expect(screen.getByTestId('capture-save-btn')).toHaveTextContent('fr:capture.save:Save');
    expect(screen.getByTestId('capture-prepare-now-hint')).toHaveTextContent(
      'fr:capture.prepareNowHint:Prepares now (~2 min). Otherwise ready overnight.'
    );
  });
});
