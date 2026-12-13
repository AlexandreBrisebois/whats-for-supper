import type { Recipe } from '@/lib/api/recipes';
import type { UpdateRecipeDto } from '@/lib/api/generated/models';

type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as RecordValue)
    : {};

// Editor content is always original. Canonical input contains identities/text only,
// never caller-authored binding proofs.
export function originalInstructions(recipe: Recipe): unknown[] {
  return (recipe.instructionSections ?? []).map((section) => ({
    id: section.id,
    name: section.name ?? null,
    steps: (section.steps ?? []).map((step) => ({ id: step.id, text: step.text ?? '' })),
  }));
}
export interface InstructionStepDraftRow {
  path: [number, number];
  stepNumber: number;
  text: string;
}

export interface InstructionSectionDraft {
  sectionIndex: number;
  key: string;
  name: string;
  steps: InstructionStepDraftRow[];
}

export function instructionRows(content: unknown[]) {
  return content.flatMap((entry, outer) =>
    ((object(entry).steps as unknown[]) ?? []).map((step, inner) => ({
      path: [outer, inner] as [number, number],
      text: String(object(step).text ?? ''),
    }))
  );
}

export function instructionSections(content: unknown[]): InstructionSectionDraft[] {
  let stepNumber = 1;
  return content.map((entry, outer) => {
    const section = object(entry);
    const key =
      typeof section.id === 'string'
        ? section.id
        : typeof section.clientId === 'string'
          ? section.clientId
          : `section-${outer}`;
    return {
      sectionIndex: outer,
      key,
      name: typeof section.name === 'string' ? section.name : '',
      steps: ((section.steps as unknown[]) ?? []).map((step, inner) => ({
        path: [outer, inner] as [number, number],
        stepNumber: stepNumber++,
        text: String(object(step).text ?? ''),
      })),
    };
  });
}

export function changeInstructionSectionName(
  content: unknown[],
  sectionIndex: number,
  name: string
): unknown[] {
  return content.map((entry, index) =>
    index === sectionIndex ? { ...object(entry), name } : entry
  );
}

export function addInstructionSection(content: unknown[]): unknown[] {
  return [
    ...content,
    {
      clientId: crypto.randomUUID(),
      name: null,
      steps: [{ clientId: crypto.randomUUID(), text: '' }],
    },
  ];
}

export function removeInstructionSection(content: unknown[], sectionIndex: number): unknown[] {
  return content.filter((_, index) => index !== sectionIndex);
}

export function changeInstruction(
  content: unknown[],
  [outer, inner]: [number, number],
  text: string | null
): unknown[] {
  return content.map((entry, index) => {
    if (index !== outer) return entry;
    const section = object(entry);
    return {
      ...section,
      steps: (section.steps as unknown[]).flatMap((step, index) =>
        index !== inner ? [step] : text === null ? [] : [{ ...object(step), text }]
      ),
    };
  });
}

export function addInstruction(content: unknown[], sectionIndex?: number): unknown[] {
  const step = { clientId: crypto.randomUUID(), text: '' };
  if (!content.length) return [{ clientId: crypto.randomUUID(), name: null, steps: [step] }];
  const target = sectionIndex ?? content.length - 1;
  return content.map((entry, index) =>
    index === target
      ? { ...object(entry), steps: [...(object(entry).steps as unknown[]), step] }
      : entry
  );
}
export function structuredInstructionInput(content: unknown[]) {
  return content.map((entry) => {
    const section = object(entry);
    const trimmed = typeof section.name === 'string' ? section.name.trim() : '';
    return {
      ...section,
      name: trimmed ? trimmed : null,
    };
  }) as UpdateRecipeDto['instructionSections'];
}
export function restoreDeletedInstructionIds(content: unknown[], current: unknown[]): unknown[] {
  const sections = new Set(current.map((section) => object(section).id));
  const steps = new Set(
    current.flatMap((section) =>
      ((object(section).steps as unknown[]) ?? []).map((step) => object(step).id)
    )
  );
  return content.map((entry) => {
    const section = object(entry);
    const { id, ...rest } = section;
    return {
      ...rest,
      ...(typeof id === 'string' && sections.has(id)
        ? { id }
        : {
            clientId: typeof section.clientId === 'string' ? section.clientId : crypto.randomUUID(),
          }),
      steps: ((section.steps as unknown[]) ?? []).map((entry) => {
        const step = object(entry);
        const { id, ...rest } = step;
        return {
          ...rest,
          ...(typeof id === 'string' && steps.has(id)
            ? { id }
            : {
                clientId: typeof step.clientId === 'string' ? step.clientId : crypto.randomUUID(),
              }),
        };
      }),
    };
  });
}
