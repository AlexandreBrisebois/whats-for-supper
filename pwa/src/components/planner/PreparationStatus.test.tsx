import { DateOnly } from '@microsoft/kiota-abstractions';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PreparationStatus } from './PreparationStatus';

describe('PreparationStatus', () => {
  afterEach(() => {
    localStorage.removeItem('locale');
  });

  it('renders full default status text for detailed contexts', () => {
    render(<PreparationStatus preparation={{ preparedOn: DateOnly.parse('2026-11-25') }} />);

    const status = screen.getByTestId('preparation-status');
    expect(status).toHaveTextContent('Prepared');
    expect(status).not.toHaveTextContent('Already prepared');
    expect(status).toHaveTextContent('Prepared Wednesday, Nov 25');
  });

  it.each([
    { locale: 'en', expected: 'Cooked' },
    { locale: 'fr', expected: 'Cuisiné' },
  ])(
    'renders Cooked without prepared-on date when prepared on supperDate ($locale)',
    ({ locale, expected }) => {
      localStorage.setItem('locale', locale);
      render(
        <PreparationStatus
          preparation={{ preparedOn: DateOnly.parse('2026-11-25') }}
          supperDate="2026-11-25"
        />
      );

      const status = screen.getByTestId('preparation-status');
      expect(status.textContent).toBe(expected);

      render(
        <PreparationStatus
          preparation={{ preparedOn: DateOnly.parse('2026-11-25') }}
          supperDate="2026-11-25"
          variant="compact"
        />
      );
      const pills = screen.getAllByTestId('preparation-status');
      expect(pills[1]?.textContent).toBe(expected);
      expect(pills[1]).not.toHaveAttribute('title');
    }
  );

  it.each([
    {
      locale: 'en',
      preparedOn: '2026-11-23',
      supperDate: '2026-11-25',
      expected: 'Prepared',
      dateMatch: 'Prepared Monday, Nov 23',
    },
    {
      locale: 'fr',
      preparedOn: '2026-11-23',
      supperDate: '2026-11-25',
      expected: 'Préparé',
      dateMatch: 'Préparé lundi 23 nov.',
    },
  ])(
    'renders Prepared with date when prepared ahead of supperDate ($locale)',
    ({ locale, preparedOn, supperDate, expected, dateMatch }) => {
      localStorage.setItem('locale', locale);
      render(
        <PreparationStatus
          preparation={{ preparedOn: DateOnly.parse(preparedOn) }}
          supperDate={supperDate}
        />
      );

      const status = screen.getByTestId('preparation-status');
      expect(status).toHaveTextContent(expected);
      expect(status).toHaveTextContent(dateMatch);
      expect(status).not.toHaveTextContent(/Already|Déjà/);
    }
  );

  it.each([
    {
      locale: 'en',
      preparedOn: '2026-11-25',
      expected: 'Prepared',
      titleMatch: 'Prepared Wednesday, Nov 25',
    },
    {
      locale: 'fr',
      preparedOn: '2026-11-25',
      expected: 'Préparé',
      titleMatch: 'Préparé mercredi 25 nov.',
    },
    {
      locale: 'en',
      preparedOn: '2026-05-05',
      expected: 'Prepared',
      titleMatch: 'Prepared Tuesday, May 5',
    },
    {
      locale: 'fr',
      preparedOn: '2026-05-05',
      expected: 'Préparé',
      titleMatch: 'Préparé mardi 5 mai',
    },
  ])(
    'renders compact pill without weekday ($locale, $preparedOn)',
    ({ locale, preparedOn, expected, titleMatch }) => {
      localStorage.setItem('locale', locale);
      render(
        <PreparationStatus
          preparation={{ preparedOn: DateOnly.parse(preparedOn) }}
          variant="compact"
        />
      );

      const status = screen.getByTestId('preparation-status');
      expect(status.textContent).toBe(expected);
      expect(status).toHaveAttribute('title', titleMatch);
    }
  );
});
