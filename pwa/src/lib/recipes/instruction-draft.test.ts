import { describe, expect, it } from 'vitest';
import {
  addInstruction,
  addInstructionSection,
  changeInstruction,
  changeInstructionSectionName,
  instructionRows,
  instructionSections,
  originalInstructions,
  removeInstructionSection,
  structuredInstructionInput,
} from './instruction-draft';
import type { Recipe } from '@/lib/api/recipes';

describe('original instruction editing', () => {
  it('keeps structured identities and original text without exporting binding proof', () => {
    const original = originalInstructions({
      instructionSections: [
        {
          id: 'section',
          name: 'Sauce',
          steps: [{ id: 'step', text: 'Stir 100 ml.', bindings: [{ status: 'validated' }] }],
        },
      ],
    } as unknown as Recipe);
    expect(changeInstruction(original, [0, 0], 'Stir and taste.')).toEqual([
      { id: 'section', name: 'Sauce', steps: [{ id: 'step', text: 'Stir and taste.' }] },
    ]);
    expect(original).toEqual([
      { id: 'section', name: 'Sauce', steps: [{ id: 'step', text: 'Stir 100 ml.' }] },
    ]);
    const added = addInstruction(original);
    expect(instructionRows(added).map((row) => row.text)).toEqual(['Stir 100 ml.', '']);
    expect(changeInstruction(added, [0, 0], null)).toEqual([
      {
        id: 'section',
        name: 'Sauce',
        steps: [expect.objectContaining({ clientId: expect.any(String), text: '' })],
      },
    ]);
  });
  it('allows filling initially missing instructions', () => {
    const added = addInstruction([]);
    expect(instructionRows(changeInstruction(added, [0, 0], 'Taste and serve.'))[0]?.text).toBe(
      'Taste and serve.'
    );
  });

  it('projects section-grouped structured drafts and preserves identities across section/step edits', () => {
    const original = originalInstructions({
      instructionSections: [
        {
          id: 'sec-1',
          name: 'Sauce',
          steps: [
            { id: 'step-1', text: 'Simmer.' },
            { id: 'step-2', text: 'Season.' },
          ],
        },
        {
          id: 'sec-2',
          name: null,
          steps: [{ id: 'step-3', text: 'Plate.' }],
        },
      ],
    } as unknown as Recipe);

    expect(instructionSections(original)).toEqual([
      {
        sectionIndex: 0,
        key: 'sec-1',
        name: 'Sauce',
        steps: [
          { path: [0, 0], stepNumber: 1, text: 'Simmer.' },
          { path: [0, 1], stepNumber: 2, text: 'Season.' },
        ],
      },
      {
        sectionIndex: 1,
        key: 'sec-2',
        name: '',
        steps: [{ path: [1, 0], stepNumber: 3, text: 'Plate.' }],
      },
    ]);

    const renamed = changeInstructionSectionName(original, 1, '  Plating  ');
    expect(instructionSections(renamed)[1]?.name).toBe('  Plating  ');
    expect(structuredInstructionInput(renamed)).toEqual([
      {
        id: 'sec-1',
        name: 'Sauce',
        steps: [
          { id: 'step-1', text: 'Simmer.' },
          { id: 'step-2', text: 'Season.' },
        ],
      },
      {
        id: 'sec-2',
        name: 'Plating',
        steps: [{ id: 'step-3', text: 'Plate.' }],
      },
    ]);

    const cleared = changeInstructionSectionName(renamed, 0, '   ');
    expect(structuredInstructionInput(cleared)?.[0]).toMatchObject({
      id: 'sec-1',
      name: null,
      steps: [
        { id: 'step-1', text: 'Simmer.' },
        { id: 'step-2', text: 'Season.' },
      ],
    });

    const addedToFirst = addInstruction(original, 0);
    expect(instructionSections(addedToFirst)).toMatchObject([
      {
        sectionIndex: 0,
        steps: [
          { path: [0, 0], stepNumber: 1, text: 'Simmer.' },
          { path: [0, 1], stepNumber: 2, text: 'Season.' },
          { path: [0, 2], stepNumber: 3, text: '' },
        ],
      },
      {
        sectionIndex: 1,
        steps: [{ path: [1, 0], stepNumber: 4, text: 'Plate.' }],
      },
    ]);

    const withNewSection = addInstructionSection(original);
    expect(instructionSections(withNewSection)).toHaveLength(3);
    expect(withNewSection[2]).toEqual({
      clientId: expect.any(String),
      name: null,
      steps: [{ clientId: expect.any(String), text: '' }],
    });

    const removedSection = removeInstructionSection(withNewSection, 0);
    expect(instructionSections(removedSection)).toMatchObject([
      { sectionIndex: 0, key: 'sec-2', steps: [{ path: [0, 0], stepNumber: 1, text: 'Plate.' }] },
      { sectionIndex: 1, steps: [{ path: [1, 0], stepNumber: 2, text: '' }] },
    ]);
  });
});
