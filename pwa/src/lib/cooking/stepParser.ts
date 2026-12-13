import type { StepHighlightSpan } from './stepSpans';

export interface CookingStep {
  index: number;
  title: string;
  instruction: string;
  sourcePath?: [number, number?];
  editableInstruction?: string;
  sectionTitle?: string;
  projectedSpans?: StepHighlightSpan[];
  originalSpans?: StepHighlightSpan[];
  activeSpans?: StepHighlightSpan[];
}

interface HowToStep {
  '@type'?: string;
  name?: string;
  text?: string;
  url?: string;
}

interface HowToSection {
  '@type'?: string;
  name?: string;
  itemListElement?: HowToStep[];
}

const GENERIC_SECTION_NAMES = new Set([
  'preparation',
  'instructions',
  'steps',
  'directions',
  'method',
  'préparation',
  'instructions',
  'étapes',
  'directions',
]);

function isHowToSection(item: unknown): item is HowToSection {
  return (
    typeof item === 'object' &&
    item !== null &&
    'itemListElement' in item &&
    Array.isArray((item as HowToSection).itemListElement)
  );
}

export function parseRecipeSteps(recipeInstructions?: unknown): CookingStep[] {
  if (!recipeInstructions) return [];

  try {
    const instructions = Array.isArray(recipeInstructions) ? recipeInstructions : [];

    if (instructions.length === 0) return [];

    const firstItem = instructions[0];

    if (typeof firstItem === 'string') {
      const steps: CookingStep[] = [];
      instructions.forEach((value, sourceIndex) => {
        if (typeof value !== 'string' || !value.trim()) return;
        const index = steps.length + 1;
        steps.push({
          index,
          title: `Step ${index}`,
          instruction: value.trim(),
          editableInstruction: value.trim(),
          sourcePath: [sourceIndex],
        });
      });
      return steps;
    }

    if (typeof firstItem !== 'object' || firstItem === null) return [];

    if (isHowToSection(firstItem)) {
      const steps: CookingStep[] = [];
      let globalIndex = 1;

      for (const [sectionIndex, section] of (instructions as HowToSection[]).entries()) {
        if (!isHowToSection(section)) continue;

        const sectionName = section.name?.trim() ?? '';
        const isGeneric = GENERIC_SECTION_NAMES.has(sectionName.toLowerCase());

        for (const [stepIndex, step] of (section.itemListElement ?? []).entries()) {
          const text = step.text?.trim() || step.name?.trim() || '';
          if (!text) continue;

          const instruction = !isGeneric && sectionName ? `${sectionName}: ${text}` : text;

          steps.push({
            index: globalIndex++,
            title: step.name?.trim() || `Step ${globalIndex - 1}`,
            instruction,
            editableInstruction: text,
            ...(!isGeneric && sectionName ? { sectionTitle: sectionName } : {}),
            sourcePath: [sectionIndex, stepIndex] as [number, number],
          });
        }
      }

      return steps;
    }

    const flatSteps: CookingStep[] = [];
    (instructions as HowToStep[]).forEach((step, sourceIndex) => {
      if (typeof step !== 'object' || step === null) return;
      const text = step.text?.trim() || step.name?.trim() || '';
      if (!text) return;
      const index = flatSteps.length + 1;
      flatSteps.push({
        index,
        title: step.name?.trim() || `Step ${index}`,
        instruction: text,
        editableInstruction: text,
        sourcePath: [sourceIndex],
      });
    });
    return flatSteps;
  } catch (error) {
    console.error('Error parsing recipe steps:', error);
  }

  return [];
}

export function projectedCookingSteps(
  projection:
    | Pick<import('@/lib/api/generated/models').IngredientProjection, 'instructionProjection'>
    | null
    | undefined
): CookingStep[] | null {
  const sections = projection?.instructionProjection?.sections;
  if (!Array.isArray(sections)) return null;
  return sections
    .flatMap((section, sectionIndex) =>
      (section.steps ?? []).map((step, stepIndex) => ({
        sectionTitle: section.name ?? undefined,
        index: 0,
        title: '',
        instruction: step.text ?? step.originalText ?? '',
        editableInstruction: step.originalText ?? '',
        sourcePath: [sectionIndex, stepIndex] as [number, number],
        projectedSpans: (step.projectedSpans ?? [])
          .filter(
            (span): span is { start: number; end: number; kind: 'scaled' | 'unscaled' } =>
              typeof span.start === 'number' &&
              typeof span.end === 'number' &&
              (span.kind === 'scaled' || span.kind === 'unscaled')
          )
          .map((span) => ({ start: span.start, end: span.end, kind: span.kind })),
        originalSpans: (step.originalSpans ?? [])
          .filter(
            (span): span is { start: number; end: number } =>
              typeof span.start === 'number' && typeof span.end === 'number'
          )
          .map((span) => ({ start: span.start, end: span.end, kind: 'unscaled' as const })),
      }))
    )
    .map((step, index) => ({ ...step, index: index + 1, title: `Step ${index + 1}` }));
}
