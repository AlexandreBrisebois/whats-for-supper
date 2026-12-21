import { Check } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { formatMealDishLine } from '@/components/recipes/addOrReplace';
import { nonCookingLabel } from '@/lib/planner/nonCooking';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';

export function HostingDisplacedMealPrompt({
  displacedPlan,
  isDisplacedMeal,
  dateLabel,
  displacedAction,
  pending,
  onSelectAction,
}: {
  displacedPlan: SupperPlan;
  isDisplacedMeal: boolean;
  dateLabel: string;
  displacedAction: 'tomorrow' | 'next_week' | 'drop' | null;
  pending: boolean;
  onSelectAction: (action: 'tomorrow' | 'next_week' | 'drop') => void;
}) {
  const { locale } = useLocale();

  return (
    <div
      data-testid="hosting-setup-displaced"
      className="space-y-2.5 rounded-2xl border border-sunlight-line bg-ochre-50/70 p-3.5"
    >
      {isDisplacedMeal ? (
        <>
          <p className="text-xs font-semibold text-ink-body">
            {tWithVars(
              'hostingHost.findNewDateDisplacedPrompt',
              '{{date}} has {{supper}}. What should happen to it?',
              {
                date: dateLabel,
                supper:
                  formatMealDishLine(displacedPlan) ||
                  t('recipes.emptySupper', 'No supper planned', locale),
              },
              locale
            )}
          </p>
          <div className="grid grid-cols-1 gap-2">
            {(
              [
                {
                  id: 'tomorrow',
                  label: t(
                    'hostingHost.findNewDateDisplacedTomorrow',
                    'Move existing supper to tomorrow',
                    locale
                  ),
                },
                {
                  id: 'next_week',
                  label: t(
                    'hostingHost.findNewDateDisplacedNextWeek',
                    'Save for next week',
                    locale
                  ),
                },
                {
                  id: 'drop',
                  label: t('hostingHost.findNewDateDisplacedDrop', 'Clear that supper', locale),
                },
              ] as const
            ).map((choice) => {
              const selected = displacedAction === choice.id;
              return (
                <button
                  key={choice.id}
                  type="button"
                  disabled={pending}
                  aria-pressed={selected}
                  onClick={() => onSelectAction(choice.id)}
                  data-testid={`hosting-setup-displaced-${choice.id}`}
                  className={cn(
                    'flex min-h-12 w-full items-center justify-between rounded-xl border px-3.5 py-2 text-left text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                    selected
                      ? 'border-garden-fill bg-sage-50 text-garden-ink'
                      : 'border-chrome-line bg-white text-ink-body hover:bg-charcoal-50'
                  )}
                >
                  <span>{choice.label}</span>
                  {selected && <Check size={15} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <p className="text-xs font-semibold text-ink-body">
          {displacedPlan.kind === 'mystery'
            ? tWithVars(
                'hostingHost.findNewDateMysteryNotice',
                '{{date}} is a mystery night — moving here will replace it.',
                { date: dateLabel },
                locale
              )
            : tWithVars(
                'hostingHost.findNewDateNoCookNotice',
                '{{date}} is marked {{plan}} — moving here will replace it.',
                {
                  date: dateLabel,
                  plan: nonCookingLabel(displacedPlan, locale),
                },
                locale
              )}
        </p>
      )}
    </div>
  );
}
