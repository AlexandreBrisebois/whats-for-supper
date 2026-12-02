import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/components/home/HomeCommandCenter', () => ({
  HomeCommandCenter: () => <div data-testid="home-command-center-stub">Home Command Center</div>,
}));

import HomePage from './page';

describe('HomePage (client)', () => {
  it('renders HomeCommandCenter synchronously as a client page without serverFetch', () => {
    render(<HomePage />);
    expect(screen.getByTestId('home-command-center-stub')).toBeInTheDocument();
  });
});
