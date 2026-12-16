import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CookingStep } from '@/lib/cooking/stepParser';
import { CooksModeAllStepsView } from './CooksModeAllStepsView';

function makeStep(overrides: Partial<CookingStep> & { index: number }): CookingStep {
  return {
    title: `Step ${overrides.index}`,
    instruction: `Instruction ${overrides.index}`,
    ...overrides,
  };
}

function renderAllSteps(steps: CookingStep[]) {
  return render(
    <CooksModeAllStepsView
      steps={steps}
      projectedSteps={null}
      isEditing={false}
      editingStepIndex={null}
      editingValue=""
      editPending={false}
      editError={false}
      onChangeEditingValue={vi.fn()}
      onSaveEdit={vi.fn()}
      onCancelEdit={vi.fn()}
    />
  );
}

describe('CooksModeAllStepsView section headers', () => {
  it('numbers multiple named sections sequentially with a decorative separator', () => {
    renderAllSteps([
      makeStep({ index: 1, sectionTitle: 'Prep and marinate chicken' }),
      makeStep({ index: 2, sectionTitle: 'Cook rice' }),
    ]);

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(2);
    expect(headings[0]).toHaveTextContent('1Prep and marinate chicken');
    expect(headings[1]).toHaveTextContent('2Cook rice');
    expect(headings[0]?.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
    expect(headings[1]?.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('strips existing numbering prefixes so pre-numbered sections do not double-number', () => {
    renderAllSteps([
      makeStep({ index: 1, sectionTitle: '1 | Prep and marinate chicken' }),
      makeStep({ index: 2, sectionTitle: '2. Cook rice' }),
    ]);

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(2);
    expect(headings[0]).toHaveTextContent('1Prep and marinate chicken');
    expect(headings[1]).toHaveTextContent('2Cook rice');
  });

  it('renders section headings only on the first step of multi-step sections and numbers by section', () => {
    renderAllSteps([
      makeStep({ index: 1, sectionTitle: 'Prep' }),
      makeStep({ index: 2, sectionTitle: 'Prep' }),
      makeStep({ index: 3, sectionTitle: 'Cook' }),
      makeStep({ index: 4, sectionTitle: 'Cook' }),
    ]);

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(2);
    expect(headings[0]).toHaveTextContent('1Prep');
    expect(headings[1]).toHaveTextContent('2Cook');
  });

  it('omits the number prefix when there is only one named section', () => {
    renderAllSteps([makeStep({ index: 1 }), makeStep({ index: 2, sectionTitle: 'To serve' })]);

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('To serve');
    expect(headings[0]?.querySelector('[aria-hidden="true"]')).not.toBeInTheDocument();
  });

  it('renders no section headings when steps are unsectioned or empty', () => {
    const { rerender } = renderAllSteps([makeStep({ index: 1 }), makeStep({ index: 2 })]);
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);

    rerender(
      <CooksModeAllStepsView
        steps={[]}
        projectedSteps={null}
        isEditing={false}
        editingStepIndex={null}
        editingValue=""
        editPending={false}
        editError={false}
        onChangeEditingValue={vi.fn()}
        onSaveEdit={vi.fn()}
        onCancelEdit={vi.fn()}
      />
    );
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
  });

  it('falls back safely on numeric-only section titles without rendering a blank number prefix', () => {
    renderAllSteps([
      makeStep({ index: 1, sectionTitle: '1 |' }),
      makeStep({ index: 2, sectionTitle: '1.' }),
    ]);

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(2);
    expect(headings[0]).toHaveTextContent('1 |');
    expect(headings[0]?.querySelector('[aria-hidden="true"]')).not.toBeInTheDocument();
    expect(headings[1]).toHaveTextContent('1.');
    expect(headings[1]?.querySelector('[aria-hidden="true"]')).not.toBeInTheDocument();
  });

  it('renders dotted bullet steps as a semantic bullet list instead of a flat string', () => {
    renderAllSteps([
      makeStep({
        index: 1,
        sectionTitle: 'Season',
        instruction: 'Combine:\n• Pat thighs dry\n• Rub with salt',
      }),
    ]);

    const body = screen.getByTestId('single-page-step-body-1');
    const items = body.querySelectorAll('ul > li');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Pat thighs dry');
    expect(items[1]).toHaveTextContent('Rub with salt');
  });
});
