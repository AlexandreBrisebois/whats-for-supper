import type { RecipeDto } from '../src/lib/api/generated/models';
import { builders } from './mock-api';

type Instruction = { text?: string | null; itemListElement?: { text?: string | null }[] };

/** Gives a fixture recipe the current content shape that step and ingredient editing require. */
export function asCurrentRecipe(recipe: unknown): RecipeDto {
  const source = builders.recipe(recipe as Partial<RecipeDto>) as any;
  const instructions = (source.recipeInstructions ?? []) as Instruction[];
  const steps = instructions.flatMap((entry) => entry.itemListElement ?? [entry]);
  return {
    ...source,
    contentSchemaVersion: 2,
    contentRevision: 'current',
    ingredientLines: ((source.ingredients ?? []) as string[]).map((text) => ({
      id: crypto.randomUUID(),
      description: text,
      amount: null,
      amountText: null,
      unit: null,
      scaling: 'proportional',
      package: null,
      shopping: { name: text, foodId: null, mappingRevision: null },
      provenance: { origin: 'source', sourceRef: null, protectedFields: [] },
    })),
    instructionSections: [
      {
        id: crypto.randomUUID(),
        name: null,
        steps: steps.map((step) => ({
          id: crypto.randomUUID(),
          text: step.text ?? '',
          textRevision: 'current',
          bindings: [],
        })),
      },
    ],
  };
}
