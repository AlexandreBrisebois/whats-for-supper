import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CookedSuccessCard, QuickCaptureTrigger } from './HomeSections';

vi.mock('@/locales', () => ({ t: (_key: string, fallback: string) => fallback }));
vi.mock('@/components/common/LocaleProvider', () => ({ useLocale: () => ({ locale: 'en' }) }));
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
    ...props
  }: React.PropsWithChildren<{ href: string; prefetch?: boolean }>) => (
    <a href={href} data-prefetch={prefetch === undefined ? 'default' : String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

describe('QuickCaptureTrigger', () => {
  it('disables automatic route prefetching on the quick-capture link', () => {
    render(<QuickCaptureTrigger />);
    const link = screen.getByTestId('quick-capture-trigger');
    expect(link).toHaveAttribute('href', '/capture');
    expect(link).toHaveAttribute('data-prefetch', 'false');
  });
});

describe('CookedSuccessCard', () => {
  it('preserves Home copy, markup, test IDs and local dismissal', () => {
    const dismiss = vi.fn();
    render(<CookedSuccessCard onDismiss={dismiss} />);
    const card = screen.getByTestId('cooked-success-card');
    expect(card).toHaveClass('bg-garden-fill', 'from-garden-fill', 'to-garden-fill-deep');
    expect(card).not.toHaveClass('bg-sage');
    expect(screen.getByTestId('cooked-success-title')).toBe(
      screen.getByRole('heading', { level: 3, name: 'Enjoy your meal!' })
    );
    expect(screen.getByText('Recipe marked as cooked')).toBeVisible();
    expect(screen.getByText('Recipe marked as cooked')).toHaveClass('text-cream-100', 'text-xs');
    const button = screen.getByTestId('cooked-success-dismiss');
    expect(button).toHaveAccessibleName('Dismiss');
    expect(button).toHaveClass(
      'bg-white',
      'border-garden-line',
      'text-garden-ink',
      'text-xs',
      'min-h-12'
    );
    expect(button).not.toHaveClass('text-sage', 'text-[10px]', 'text-sage-900');
    fireEvent.click(button);
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it('keeps the optional dismiss callback optional', () => {
    render(<CookedSuccessCard />);
    fireEvent.click(screen.getByTestId('cooked-success-dismiss'));
    expect(screen.getByTestId('cooked-success-card')).toBeVisible();
  });
});
