import { describe, expect, it } from 'vitest';
import { sliceStepBlocksWithSpans, sliceStepParagraphsWithSpans } from './stepSpans';

describe('sliceStepParagraphsWithSpans', () => {
  it('returns plain paragraph segments when spans are omitted or empty', () => {
    expect(sliceStepParagraphsWithSpans('Add 200 g pasta.\n\nSimmer 10 min.')).toEqual([
      { text: 'Add 200 g pasta.\n\n', segments: [{ text: 'Add 200 g pasta.\n\n', kind: null }] },
      { text: 'Simmer 10 min.', segments: [{ text: 'Simmer 10 min.', kind: null }] },
    ]);
    expect(sliceStepParagraphsWithSpans('Mix well.', [])).toEqual([
      { text: 'Mix well.', segments: [{ text: 'Mix well.', kind: null }] },
    ]);
  });

  it('slices and rebases scaled and unscaled spans across paragraphs', () => {
    const instruction = 'Add 4 cloves garlic.\n\nStir in half the oil and 300 g pasta.';
    const paragraphs = sliceStepParagraphsWithSpans(instruction, [
      { start: 4, end: 12, kind: 'scaled' },
      { start: 30, end: 42, kind: 'unscaled' },
      { start: 47, end: 52, kind: 'scaled' },
    ]);

    expect(paragraphs).toEqual([
      {
        text: 'Add 4 cloves garlic.\n\n',
        segments: [
          { text: 'Add ', kind: null },
          { text: '4 cloves', kind: 'scaled' },
          { text: ' garlic.\n\n', kind: null },
        ],
      },
      {
        text: 'Stir in half the oil and 300 g pasta.',
        segments: [
          { text: 'Stir in ', kind: null },
          { text: 'half the oil', kind: 'unscaled' },
          { text: ' and ', kind: null },
          { text: '300 g', kind: 'scaled' },
          { text: ' pasta.', kind: null },
        ],
      },
    ]);
  });

  it('drops invalid, negative, empty, or overlapping spans and clamps out-of-bounds end', () => {
    const instruction = 'Add 200 g pasta.';
    const paragraphs = sliceStepParagraphsWithSpans(instruction, [
      { start: -2, end: 3, kind: 'scaled' },
      { start: 4, end: 4, kind: 'scaled' },
      { start: 4, end: 9, kind: 'scaled' },
      { start: 7, end: 12, kind: 'unscaled' },
      { start: 10, end: 99, kind: 'unscaled' },
    ]);

    expect(paragraphs).toEqual([
      {
        text: 'Add 200 g pasta.',
        segments: [
          { text: 'Add ', kind: null },
          { text: '200 g', kind: 'scaled' },
          { text: ' ', kind: null },
          { text: 'pasta.', kind: 'unscaled' },
        ],
      },
    ]);
  });
});

describe('sliceStepBlocksWithSpans', () => {
  it('parses multiline bullet lists and preserves scaled span offsets', () => {
    const instruction = 'Season well:\n• 1 tsp kosher salt\n• 2 tbsp olive oil';
    const saltStart = instruction.indexOf('1 tsp');
    const oilStart = instruction.indexOf('2 tbsp');
    const blocks = sliceStepBlocksWithSpans(instruction, [
      { start: saltStart, end: saltStart + 5, kind: 'scaled' },
      { start: oilStart, end: oilStart + 6, kind: 'scaled' },
    ]);

    expect(blocks).toEqual([
      { kind: 'paragraph', segments: [{ text: 'Season well:', kind: null }] },
      {
        kind: 'list',
        items: [
          [
            { text: '1 tsp', kind: 'scaled' },
            { text: ' kosher salt', kind: null },
          ],
          [
            { text: '2 tbsp', kind: 'scaled' },
            { text: ' olive oil', kind: null },
          ],
        ],
      },
    ]);
  });

  it('splits inline dotted bullet lists into list items while preserving spans', () => {
    const instruction = 'Prepare:\u0020• Pat thighs dry • Rub with 1 tsp salt';
    const tspStart = instruction.indexOf('1 tsp');
    const blocks = sliceStepBlocksWithSpans(instruction, [
      { start: tspStart, end: tspStart + 5, kind: 'scaled' },
    ]);

    expect(blocks).toEqual([
      { kind: 'paragraph', segments: [{ text: 'Prepare:', kind: null }] },
      {
        kind: 'list',
        items: [
          [{ text: 'Pat thighs dry', kind: null }],
          [
            { text: 'Rub with ', kind: null },
            { text: '1 tsp', kind: 'scaled' },
            { text: ' salt', kind: null },
          ],
        ],
      },
    ]);
  });
});
