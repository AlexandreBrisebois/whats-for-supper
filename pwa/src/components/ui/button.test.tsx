import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from './button';

describe('Button primitive (Family Cookbook Era 3)', () => {
  it('keeps disabled and loading states accessible and non-interactive', () => {
    const { rerender } = render(<Button disabled>Save</Button>);
    let button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button.className).toContain('disabled:opacity-50');

    rerender(
      <Button isLoading loadingText="Saving...">
        Save
      </Button>
    );
    button = screen.getByRole('button', { name: 'Saving...' });
    expect(button).toBeDisabled();
  });
});
