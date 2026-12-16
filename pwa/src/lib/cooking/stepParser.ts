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
  marginalia?: string;
}

interface HowToDirection {
  '@type'?: string;
  text?: string;
}

interface HowToStep {
  '@type'?: string;
  name?: string;
  text?: string;
  url?: string;
  itemListElement?: HowToDirection[];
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
  'étapes',
]);

function normalizeSectionTitle(name?: string | null): string | undefined {
  const trimmed = name?.trim() ?? '';
  if (!trimmed || GENERIC_SECTION_NAMES.has(trimmed.toLowerCase())) {
    return undefined;
  }
  return trimmed;
}

function extractHowToStepText(step: HowToStep): string {
  const direct = step.text?.trim();
  if (direct) return direct;
  if (Array.isArray(step.itemListElement)) {
    const joined = step.itemListElement
      .map((item) => (typeof item?.text === 'string' ? item.text.trim() : ''))
      .filter(Boolean)
      .join('\n\n');
    if (joined) return joined;
  }
  return step.name?.trim() || '';
}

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

        const sectionTitle = normalizeSectionTitle(section.name);

        for (const [stepIndex, step] of (section.itemListElement ?? []).entries()) {
          const text = extractHowToStepText(step);
          if (!text) continue;

          const instruction = sectionTitle ? `${sectionTitle}: ${text}` : text;

          steps.push({
            index: globalIndex++,
            title: step.name?.trim() || `Step ${globalIndex - 1}`,
            instruction,
            editableInstruction: text,
            ...(sectionTitle ? { sectionTitle } : {}),
            sourcePath: [sectionIndex, stepIndex] as [number, number],
          });
        }
      }

      return steps;
    }

    const flatSteps: CookingStep[] = [];
    (instructions as HowToStep[]).forEach((step, sourceIndex) => {
      if (typeof step !== 'object' || step === null) return;
      const text = extractHowToStepText(step);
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

export function projectionHasScaledStepSpans(
  projection:
    | Pick<import('@/lib/api/generated/models').IngredientProjection, 'instructionProjection'>
    | null
    | undefined
): boolean {
  return Boolean(
    projection?.instructionProjection?.sections?.some((section) =>
      section.steps?.some((step) =>
        step.projectedSpans
          ? step.projectedSpans.some((span) => span.kind === 'scaled')
          : (projection.instructionProjection?.validatedUses == null ||
              projection.instructionProjection.validatedUses > 0) &&
            step.text != null &&
            step.originalText != null &&
            step.text !== step.originalText
      )
    )
  );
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
    .flatMap((section, sectionIndex) => {
      const sectionTitle = normalizeSectionTitle(section.name);
      return (section.steps ?? []).map((step, stepIndex) => {
        const trimmedMarginalia = step.marginalia?.trim();
        return {
          ...(sectionTitle ? { sectionTitle } : {}),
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
          ...(trimmedMarginalia ? { marginalia: trimmedMarginalia } : {}),
        };
      });
    })
    .map((step, index) => ({ ...step, index: index + 1, title: `Step ${index + 1}` }));
}
