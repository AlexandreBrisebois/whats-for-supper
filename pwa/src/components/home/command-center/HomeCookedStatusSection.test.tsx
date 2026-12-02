import { DateOnly } from '@microsoft/kiota-abstractions';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomeCookedStatusSection } from './HomeCookedStatusSection';

describe('HomeCookedStatusSection', () => {
  afterEach(() => {
    localStorage.removeItem('locale');
  });

  it('renders nothing when isCooked is false', () => {
    const { container } = render(
      <HomeCookedStatusSection
        isCooked={false}
        preparation={null}
        today="2026-05-04"
        cookedDismissed={false}
        onCookMode={vi.fn()}
        onDismissCelebration={vi.fn()}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders cooked-success-card when cooked on its planned date and allows dismissal', () => {
    const onDismissCelebration = vi.fn();

    render(
      <HomeCookedStatusSection
        isCooked
        preparation={{ preparedOn: DateOnly.parse('2026-05-04') }}
        today="2026-05-04"
        cookedDismissed={false}
        onCookMode={vi.fn()}
        onDismissCelebration={onDismissCelebration}
      />
    );

    const card = screen.getByTestId('cooked-success-card');
    expect(card).toBeVisible();
    expect(card).toHaveTextContent('Enjoy your meal!');
    expect(card).toHaveTextContent('Recipe marked as cooked');
    expect(screen.queryByTestId('preparation-status')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('cooked-success-dismiss'));
    expect(onDismissCelebration).toHaveBeenCalledTimes(1);
  });

  it('renders cooked-compact-badge after dismissal when cooked on its planned date', () => {
    const onCookMode = vi.fn();

    render(
      <HomeCookedStatusSection
        isCooked
        preparation={{ preparedOn: DateOnly.parse('2026-05-04') }}
        today="2026-05-04"
        cookedDismissed
        onCookMode={onCookMode}
        onDismissCelebration={vi.fn()}
      />
    );

    const badge = screen.getByTestId('cooked-compact-badge');
    expect(badge).toBeVisible();
    expect(badge).toHaveTextContent('Cooked tonight!');
    expect(screen.queryByTestId('preparation-status')).not.toBeInTheDocument();

    fireEvent.click(badge);
    expect(onCookMode).toHaveBeenCalledTimes(1);
  });

  it('renders Prepared card when prepared ahead on an earlier date', () => {
    const onCookMode = vi.fn();

    render(
      <HomeCookedStatusSection
        isCooked
        preparation={{ preparedOn: DateOnly.parse('2026-05-05') }}
        today="2026-05-08"
        cookedDismissed={false}
        onCookMode={onCookMode}
        onDismissCelebration={vi.fn()}
      />
    );

    const status = screen.getByTestId('preparation-status');
    expect(status).toHaveTextContent('Prepared');
    expect(status).not.toHaveTextContent('Already');
    expect(status).toHaveTextContent('Prepared Tuesday, May 5');
    expect(screen.queryByTestId('cooked-success-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cooked-compact-badge')).not.toBeInTheDocument();

    fireEvent.click(status.closest('button')!);
    expect(onCookMode).toHaveBeenCalledTimes(1);
  });

  it('renders cooked-success-card and cooked-compact-badge for legacy cooked without preparation', () => {
    const { rerender } = render(
      <HomeCookedStatusSection
        isCooked
        preparation={null}
        today="2026-05-04"
        cookedDismissed={false}
        onCookMode={vi.fn()}
        onDismissCelebration={vi.fn()}
      />
    );

    expect(screen.getByTestId('cooked-success-card')).toBeVisible();

    rerender(
      <HomeCookedStatusSection
        isCooked
        preparation={null}
        today="2026-05-04"
        cookedDismissed
        onCookMode={vi.fn()}
        onDismissCelebration={vi.fn()}
      />
    );

    expect(screen.getByTestId('cooked-compact-badge')).toBeVisible();
  });
});
