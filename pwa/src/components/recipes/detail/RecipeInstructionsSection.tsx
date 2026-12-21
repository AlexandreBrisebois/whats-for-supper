import { Trash2 } from 'lucide-react';
import { StepInstructionBlocks, StepMarginalia } from '@/components/cooking/StepCues';
import {
  CookSectionHeading,
  resolveStepSectionHeadings,
} from '@/components/planner/cooks-mode/CookSectionHeading';
import { Button } from '@/components/ui/button';
import {
  originalInstructions,
  instructionSections,
  changeInstruction,
  changeInstructionSectionName,
  addInstruction,
  addInstructionSection,
  removeInstructionSection,
} from '@/lib/recipes/instruction-draft';
import {
  parseRecipeSteps,
  projectedCookingSteps,
  projectionHasScaledStepSpans,
} from '@/lib/cooking/stepParser';
import { sliceStepBlocksWithSpans } from '@/lib/cooking/stepSpans';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import type { Recipe } from '@/lib/api/recipes';
import type { IngredientPreview, IngredientProjection } from '@/lib/api/generated/models/index';

export interface RecipeInstructionsSectionProps {
  recipe: Recipe;
  isEditing: boolean;
  isSavingRecipe: boolean;
  draftInstructions: unknown[] | undefined;
  setDraftInstructions: React.Dispatch<React.SetStateAction<unknown[] | undefined>>;
  displayedProjection?: IngredientPreview | IngredientProjection;
}

const INITIAL_EMPTY_INSTRUCTIONS = [
  {
    clientId: 'initial-empty-section',
    name: null,
    steps: [{ clientId: 'initial-empty-step', text: '' }],
  },
];

export function RecipeInstructionsSection({
  recipe,
  isEditing,
  isSavingRecipe,
  draftInstructions,
  setDraftInstructions,
  displayedProjection,
}: RecipeInstructionsSectionProps) {
  const { locale } = useLocale();
  const projectedSteps = projectedCookingSteps(displayedProjection);
  const hasScaledStepSpans = projectionHasScaledStepSpans(displayedProjection);
  const steps = projectedSteps ?? parseRecipeSteps(recipe.recipeInstructions);
  const stepSectionHeadings = resolveStepSectionHeadings(steps);

  return (
    <section role="region" aria-labelledby="recipe-instructions-heading" className="min-w-0">
      <h3 id="recipe-instructions-heading" className="mb-4 text-xl font-semibold text-ink-body">
        {t('recipes.instructions', 'Instructions', locale)}
      </h3>
      {!isEditing &&
        steps.length > 0 &&
        !hasScaledStepSpans &&
        displayedProjection?.factor != null &&
        displayedProjection.factor !== 1 &&
        displayedProjection.lines?.some((line) => line.status === 'scaled') && (
          <p data-testid="recipe-instruction-limitation" className="mb-4 text-sm text-ink-body">
            {t(
              'cook.originalAmounts',
              'Ingredients are adjusted; step amounts remain original.',
              locale
            )}
          </p>
        )}
      {isEditing ? (
        <div className="grid min-w-0 gap-4">
          {(() => {
            const currentInstructions = draftInstructions ?? originalInstructions(recipe);
            const showInitialStep =
              draftInstructions === undefined && currentInstructions.length === 0;
            const displayInstructions = showInitialStep
              ? INITIAL_EMPTY_INSTRUCTIONS
              : currentInstructions;
            const editableSections = instructionSections(displayInstructions);
            return (
              <>
                {editableSections.map((section) => (
                  <div
                    key={section.key}
                    data-testid={`recipe-edit-section-${section.sectionIndex}`}
                    className="grid min-w-0 gap-3 rounded-2xl border border-chrome-line p-3"
                  >
                    <div className="flex items-end gap-2">
                      <label className="grid min-w-0 flex-1 gap-2">
                        <span className="text-sm font-semibold text-ink-body">
                          {tWithVars(
                            'recipes.sectionHeader',
                            'Section {{number}} header',
                            {
                              number: section.sectionIndex + 1,
                            },
                            locale
                          )}
                        </span>
                        <input
                          type="text"
                          data-testid={`recipe-edit-section-header-${section.sectionIndex}`}
                          disabled={isSavingRecipe}
                          placeholder={t(
                            'recipes.sectionHeaderPlaceholder',
                            'Optional section header',
                            locale
                          )}
                          value={section.name}
                          onChange={(event) =>
                            setDraftInstructions(
                              changeInstructionSectionName(
                                displayInstructions,
                                section.sectionIndex,
                                event.target.value
                              )
                            )
                          }
                          className="min-h-12 min-w-0 w-full rounded-xl border border-chrome-line bg-white px-3 py-2 text-base font-semibold text-ink-body"
                        />
                      </label>
                      <button
                        type="button"
                        data-testid={`recipe-remove-section-${section.sectionIndex}`}
                        disabled={isSavingRecipe}
                        aria-label={tWithVars(
                          'recipes.removeSection',
                          'Remove section {{number}}',
                          {
                            number: section.sectionIndex + 1,
                          },
                          locale
                        )}
                        title={tWithVars(
                          'recipes.removeSection',
                          'Remove section {{number}}',
                          {
                            number: section.sectionIndex + 1,
                          },
                          locale
                        )}
                        onClick={() =>
                          setDraftInstructions(
                            removeInstructionSection(displayInstructions, section.sectionIndex)
                          )
                        }
                        className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-icon-affordance transition hover:bg-charcoal/5 hover:text-ink-body disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                      >
                        <Trash2 size={18} aria-hidden="true" />
                      </button>
                    </div>
                    {section.steps.map((row) => (
                      <div key={row.path.join(':')} className="grid min-w-0 gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`recipe-edit-step-${row.stepNumber - 1}-input`}
                            className="text-sm font-semibold text-ink-body"
                          >
                            {tWithVars(
                              'recipes.stepInstructions',
                              'Step {{number}} instructions',
                              {
                                number: row.stepNumber,
                              },
                              locale
                            )}
                          </label>
                          <button
                            type="button"
                            data-testid={`recipe-remove-step-${row.stepNumber - 1}`}
                            disabled={isSavingRecipe}
                            aria-label={tWithVars(
                              'recipes.removeStep',
                              'Remove step {{number}}',
                              {
                                number: row.stepNumber,
                              },
                              locale
                            )}
                            title={tWithVars(
                              'recipes.removeStep',
                              'Remove step {{number}}',
                              {
                                number: row.stepNumber,
                              },
                              locale
                            )}
                            onClick={() =>
                              setDraftInstructions(
                                changeInstruction(displayInstructions, row.path, null)
                              )
                            }
                            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-icon-affordance transition hover:bg-charcoal/5 hover:text-ink-body disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                          >
                            <Trash2 size={18} aria-hidden="true" />
                          </button>
                        </div>
                        <textarea
                          id={`recipe-edit-step-${row.stepNumber - 1}-input`}
                          rows={3}
                          data-testid={`recipe-edit-step-${row.stepNumber - 1}`}
                          disabled={isSavingRecipe}
                          value={row.text}
                          onChange={(event) =>
                            setDraftInstructions(
                              changeInstruction(displayInstructions, row.path, event.target.value)
                            )
                          }
                          className="min-w-0 w-full rounded-2xl border border-chrome-line bg-white p-3 text-base text-ink-body"
                        />
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      data-testid={`recipe-add-step-section-${section.sectionIndex}`}
                      disabled={isSavingRecipe}
                      aria-label={
                        editableSections.length > 1
                          ? tWithVars(
                              'recipes.addStepToSection',
                              'Add step to section {{number}}',
                              {
                                number: section.sectionIndex + 1,
                              },
                              locale
                            )
                          : undefined
                      }
                      onClick={() =>
                        setDraftInstructions(
                          addInstruction(displayInstructions, section.sectionIndex)
                        )
                      }
                      className="rounded-xl border-chrome-line px-4 text-sm font-semibold text-ink-body hover:bg-cream"
                    >
                      {t('recipes.addStep', 'Add step', locale)}
                    </Button>
                  </div>
                ))}
                {editableSections.length === 0 && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    disabled={isSavingRecipe}
                    onClick={() => setDraftInstructions(addInstruction(currentInstructions))}
                    className="rounded-xl border-chrome-line px-4 text-sm font-semibold text-ink-body hover:bg-cream"
                  >
                    {t('recipes.addStep', 'Add step', locale)}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  data-testid="recipe-add-section"
                  disabled={isSavingRecipe}
                  onClick={() =>
                    setDraftInstructions(
                      addInstructionSection(
                        showInitialStep ? currentInstructions : displayInstructions
                      )
                    )
                  }
                  className="rounded-xl border-chrome-line px-4 text-sm font-semibold text-ink-body hover:bg-cream"
                >
                  {t('recipes.addSection', 'Add section', locale)}
                </Button>
              </>
            );
          })()}
        </div>
      ) : steps.length ? (
        <ol className="list-none divide-y divide-chrome-line">
          {steps.map((step, index) => {
            const sectionEntry = stepSectionHeadings[index];
            const sectionHeading = sectionEntry?.isSectionStart ? sectionEntry.heading : null;
            return (
              <li
                key={step.index}
                value={step.index}
                className="py-4 text-base leading-relaxed text-ink-body first:pt-0 last:pb-0"
              >
                {sectionHeading && (
                  <CookSectionHeading
                    as="h4"
                    size="sm"
                    number={sectionHeading.number}
                    title={sectionHeading.title}
                    className="mb-2"
                  />
                )}
                <div className="min-w-0 space-y-3 whitespace-pre-wrap break-words">
                  <StepInstructionBlocks
                    blocks={sliceStepBlocksWithSpans(
                      projectedSteps
                        ? step.instruction
                        : (step.editableInstruction ?? step.instruction),
                      projectedSteps ? step.projectedSpans : undefined
                    )}
                  />
                  {projectedSteps && step.marginalia ? (
                    <StepMarginalia marginalia={step.marginalia} />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-base leading-relaxed text-ink-muted">
          {t(
            'recipes.instructionsUnavailable',
            'Instructions are unavailable for this recipe.',
            locale
          )}
        </p>
      )}
    </section>
  );
}
