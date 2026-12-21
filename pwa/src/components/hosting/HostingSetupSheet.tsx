'use client';

import { Check } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { HostingFullScreenShell } from '@/components/hosting/HostingFullScreenShell';
import { HostingPastGuestsSheet } from '@/components/hosting/HostingPastGuestsSheet';
import { displayHostingTitle } from '@/lib/api/hosting';
import { t } from '@/locales';
import { HostingDisplacedMealPrompt } from './setup/HostingDisplacedMealPrompt';
import { HostingParticipantsSection } from './setup/HostingParticipantsSection';
import { HostingShortlistSection } from './setup/HostingShortlistSection';
import { buildHostingAddDishUrl, type HostingSetupSheetProps } from './setup/types';
import { useHostingSetupController } from './setup/useHostingSetupController';

export { buildHostingAddDishUrl, type HostingSetupSheetProps };

export function HostingSetupSheet(props: HostingSetupSheetProps) {
  const { locale } = useLocale();
  const { isOpen, occasionId, onClose } = props;
  const c = useHostingSetupController(props);
  if (!c) return null;
  const isEditMode = Boolean(occasionId);

  return (
    <>
      <HostingFullScreenShell
        title={t('hostingHost.setupEyebrow', "We're hosting", locale)}
        subtitle={
          c.dateLabel ? <time dateTime={String(c.effectiveDate)}>{c.dateLabel}</time> : undefined
        }
        onClose={onClose}
        pending={c.pending}
        childOverlayOpen={c.pastGuestsOpen}
        panelTestId="hosting-setup-sheet"
        headerTestId="hosting-setup-header"
        closeTestId="hosting-setup-close"
        footerTestId={c.showFooter ? 'hosting-setup-footer' : undefined}
        zIndexClass="z-[80]"
        footer={
          c.showFooter ? (
            <div className="space-y-2">
              {c.saveError && (
                <p
                  role="alert"
                  className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
                >
                  {c.saveError}
                </p>
              )}
              {isEditMode ? (
                <>
                  <div
                    data-testid="hosting-setup-status"
                    aria-live="polite"
                    className="flex min-h-5 items-center justify-center gap-1.5 text-xs font-semibold"
                  >
                    {c.editSaveStatus === 'saving' ? (
                      <span className="text-ink-muted">
                        {t('hostingHost.saving', 'Saving…', locale)}
                      </span>
                    ) : c.editSaveStatus === 'saved' ? (
                      <span className="inline-flex items-center gap-1.5 text-garden-ink">
                        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('hostingHost.saved', 'Changes saved', locale)}</span>
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => void c.handleSave()}
                    disabled={c.pending}
                    data-testid="hosting-setup-done"
                    className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-50"
                  >
                    {c.savingAction === 'save'
                      ? t('hostingHost.saving', 'Saving…', locale)
                      : t('hostingHost.done', 'Done', locale)}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void c.handleSave()}
                  disabled={c.pending || c.missingDisplacedChoice}
                  data-testid="hosting-setup-save"
                  className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-50"
                >
                  {c.savingAction === 'save'
                    ? t('hostingHost.saving', 'Saving…', locale)
                    : t('hostingHost.save', 'Save', locale)}
                </button>
              )}
            </div>
          ) : undefined
        }
      >
        {c.loading ? (
          <div className="py-8 text-center text-sm font-medium text-ink-muted">
            {t('common.loading', 'Loading…', locale)}
          </div>
        ) : c.loadError ? (
          <div className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4">
            <p role="alert" className="text-sm font-medium text-hearth-ink">
              {c.loadError}
            </p>
            <button
              type="button"
              onClick={() => c.setReloadSeq((n) => n + 1)}
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white"
            >
              {t('hostingHost.tryAgain', 'Try again', locale)}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {(c.isDisplacedMeal || c.isDisplacedNonCooking) && c.displacedPlan && (
              <HostingDisplacedMealPrompt
                displacedPlan={c.displacedPlan}
                isDisplacedMeal={c.isDisplacedMeal}
                dateLabel={c.dateLabel}
                displacedAction={c.displacedAction}
                pending={c.pending}
                onSelectAction={(action) => {
                  c.setDisplacedAction(action);
                  if (c.saveError) c.setSaveError(null);
                }}
              />
            )}

            <div>
              <label htmlFor={c.nameInputId} className="block text-xs font-bold text-ink-body">
                {t('hostingHost.nameLabel', 'Name', locale)}
              </label>
              <input
                id={c.nameInputId}
                type="text"
                value={c.titleInput}
                onChange={(event) => {
                  c.setTitleInput(event.target.value);
                  if (c.titleError) c.setTitleError(null);
                }}
                onBlur={() => {
                  if (occasionId) {
                    void c.commitTitleIfDirty().catch(() => {});
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && occasionId) {
                    event.preventDefault();
                    void c.commitTitleIfDirty().catch(() => {});
                  }
                }}
                placeholder={displayHostingTitle(null, locale)}
                aria-invalid={Boolean(c.titleError)}
                aria-describedby={c.titleError ? c.nameErrorId : undefined}
                data-testid="hosting-setup-name"
                className="mt-1.5 min-h-12 w-full rounded-2xl border border-chrome-line bg-white px-4 text-sm font-medium text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none focus:ring-2 focus:ring-terracotta/30"
              />
              {c.titleError && (
                <p
                  id={c.nameErrorId}
                  role="alert"
                  className="mt-1.5 text-xs font-semibold text-hearth-ink"
                >
                  {c.titleError}
                </p>
              )}
            </div>

            <HostingShortlistSection
              occasionId={occasionId}
              existingOverview={c.existingOverview}
              shortlist={c.shortlist}
              isChosen={c.isChosen}
              pendingRemoveDishId={c.pendingRemoveDishId}
              setPendingRemoveDishId={c.setPendingRemoveDishId}
              mutating={c.mutating}
              savingAction={c.savingAction}
              missingDisplacedChoice={c.missingDisplacedChoice}
              dishError={c.dishError}
              onExecuteRemoveDish={c.executeRemoveDish}
              onAddDish={c.handleAddDish}
            />

            <HostingParticipantsSection
              occasionId={occasionId}
              members={c.members}
              guests={c.guests}
              guestDraft={c.guestDraft}
              setGuestDraft={c.setGuestDraft}
              guestError={c.guestError}
              setGuestError={c.setGuestError}
              guestInputId={c.guestInputId}
              guestErrorId={c.guestErrorId}
              expandedDietaryKeys={c.expandedDietaryKeys}
              expandDietaryField={c.expandDietaryField}
              mutating={c.mutating}
              savingAction={c.savingAction}
              pendingRemoveGuestId={c.pendingRemoveGuestId}
              setPendingRemoveGuestId={c.setPendingRemoveGuestId}
              onToggleMember={c.handleToggleMember}
              onAddGuest={c.handleAddGuest}
              onRemoveGuest={c.handleRemoveGuest}
              onMemberDietaryChange={c.handleMemberDietaryChange}
              onGuestDietaryChange={c.handleGuestDietaryChange}
              onCommitParticipantDietary={c.commitParticipantDietary}
              onOpenPastGuests={() => c.setPastGuestsOpen(true)}
            />
          </div>
        )}
      </HostingFullScreenShell>

      {isOpen && (
        <HostingPastGuestsSheet
          isOpen={c.pastGuestsOpen}
          excludeOccasionId={occasionId ?? null}
          existingNames={c.existingNamesForPastGuests}
          onClose={() => c.setPastGuestsOpen(false)}
          onConfirm={c.handleConfirmPastGuests}
        />
      )}
    </>
  );
}
