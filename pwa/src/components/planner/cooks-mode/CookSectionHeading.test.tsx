import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CookingStep } from '@/lib/cooking/stepParser';
import { CooksModeIngredientsPrep } from './CooksModeIngredientsPrep';
import { CooksModeStepByStepView } from './CooksModeStepByStepView';

function makeStep(overrides: Partial<CookingStep> & { index: number }): CookingStep {
  return {
    title: '',
    instruction: `Instruction ${overrides.index}`,
    ...overrides,
  };
}

describe('CooksModeStepByStepView section headers', () => {
  it('renders sectionHeading as h3 when step title is empty', () => {
    render(
      <CooksModeStepByStepView
        currentStepData={makeStep({ index: 1, title: '' })}
        sectionHeading={{ number: 1, title: 'Prep and marinate chicken' }}
        isEditing={false}
        editingValue=""
        editPending={false}
        editError={false}
        onChangeEditingValue={vi.fn()}
        onSaveEdit={vi.fn()}
        onCancelEdit={vi.fn()}
      />
    );

    const heading = screen.getByRole('heading', { level: 3 });
    expect(heading).toHaveTextContent('1Prep and marinate chicken');
    expect(heading.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('renders sectionHeading as eyebrow above h3 when step title is present', () => {
    render(
      <CooksModeStepByStepView
        currentStepData={makeStep({ index: 2, title: 'Step 2' })}
        sectionHeading={{ number: 2, title: 'Cook rice' }}
        isEditing={false}
        editingValue=""
        editPending={false}
        editError={false}
        onChangeEditingValue={vi.fn()}
        onSaveEdit={vi.fn()}
        onCancelEdit={vi.fn()}
      />
    );

    const heading = screen.getByRole('heading', { level: 3 });
    expect(heading).toHaveTextContent('Step 2');
    expect(screen.getByText('Cook rice').closest('p')).toHaveTextContent('2Cook rice');
  });

  it('omits header wrapper when both sectionHeading and title are empty', () => {
    const { container } = render(
      <CooksModeStepByStepView
        currentStepData={makeStep({ index: 1, title: '' })}
        sectionHeading={null}
        isEditing={false}
        editingValue=""
        editPending={false}
        editError={false}
        onChangeEditingValue={vi.fn()}
        onSaveEdit={vi.fn()}
        onCancelEdit={vi.fn()}
      />
    );

    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
    expect(container.querySelector('.border-b')).not.toBeInTheDocument();
  });
});

describe('CooksModeIngredientsPrep section headers', () => {
  it('renders numbered section headings instead of Step 1 / Step 2 when steps have section titles', () => {
    render(
      <CooksModeIngredientsPrep
        ingredients={[
          { key: '1', text: '640 g chicken breast', stepNumbers: [1] },
          { key: '2', text: '2 1/2 cups water', stepNumbers: [2] },
          { key: '3', text: '1 lemon' },
        ]}
        steps={[
          makeStep({ index: 1, sectionTitle: 'Prep and marinate chicken' }),
          makeStep({ index: 2, sectionTitle: 'Cook rice' }),
        ]}
        gathered={{}}
        onToggleIngredient={vi.fn()}
      />
    );

    const headers = screen.getAllByTestId('ingredient-step-group-header');
    expect(headers.map((el) => el.textContent)).toEqual([
      '1Prep and marinate chicken',
      '2Cook rice',
      'Other',
    ]);
    expect(headers[0]).toHaveClass('text-hearth-ink');
    expect(headers[2]).toHaveClass('text-ink-muted');
  });

  it('falls back to Step N for unsectioned steps without custom titles', () => {
    render(
      <CooksModeIngredientsPrep
        ingredients={[{ key: '1', text: '640 g chicken breast', stepNumbers: [1] }]}
        steps={[makeStep({ index: 1, title: 'Step 1' })]}
        gathered={{}}
        onToggleIngredient={vi.fn()}
      />
    );

    const headers = screen.getAllByTestId('ingredient-step-group-header');
    expect(headers.map((el) => el.textContent)).toEqual(['Step 1']);
  });
});
