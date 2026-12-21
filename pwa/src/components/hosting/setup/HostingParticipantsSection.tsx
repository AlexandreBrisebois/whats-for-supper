import { Check, History, Plus, Trash2, UserPlus } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { HostingDietaryRestrictionsField } from '@/components/hosting/HostingDietaryRestrictionsField';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import type { SetupGuestRow, SetupMemberRow } from './types';

export function HostingParticipantsSection({
  occasionId,
  members,
  guests,
  guestDraft,
  setGuestDraft,
  guestError,
  setGuestError,
  guestInputId,
  guestErrorId,
  expandedDietaryKeys,
  expandDietaryField,
  mutating,
  savingAction,
  pendingRemoveGuestId,
  setPendingRemoveGuestId,
  onToggleMember,
  onAddGuest,
  onRemoveGuest,
  onMemberDietaryChange,
  onGuestDietaryChange,
  onCommitParticipantDietary,
  onOpenPastGuests,
}: {
  occasionId?: string | null;
  members: SetupMemberRow[];
  guests: SetupGuestRow[];
  guestDraft: string;
  setGuestDraft: (v: string) => void;
  guestError: string | null;
  setGuestError: (v: string | null) => void;
  guestInputId: string;
  guestErrorId: string;
  expandedDietaryKeys: Record<string, boolean>;
  expandDietaryField: (key: string, testId: string) => void;
  mutating: boolean;
  savingAction: 'save' | 'addDish' | null;
  pendingRemoveGuestId: string | null;
  setPendingRemoveGuestId: (id: string | null) => void;
  onToggleMember: (familyMemberId: string) => Promise<void>;
  onAddGuest: () => Promise<void>;
  onRemoveGuest: (guest: SetupGuestRow) => Promise<void>;
  onMemberDietaryChange: (familyMemberId: string, nextValue: string) => void;
  onGuestDietaryChange: (localId: string, nextValue: string) => void;
  onCommitParticipantDietary: (
    participantId: string | undefined,
    rawValue: string,
    savedValue: string,
    kind: 'member' | 'guest',
    key: string
  ) => Promise<unknown>;
  onOpenPastGuests: () => void;
}) {
  const { locale } = useLocale();

  return (
    <>
      {members.length > 0 && (
        <div>
          <h3 className="text-xs font-bold text-ink-body">
            {t('hostingHost.familyHeading', 'Family', locale)}
          </h3>
          <div className="mt-1.5 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white">
            {members.map((member) => (
              <div key={member.familyMemberId} className="px-3.5 py-2">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={member.included}
                  disabled={mutating || Boolean(savingAction)}
                  onClick={() => void onToggleMember(member.familyMemberId)}
                  data-testid={`hosting-setup-member-${member.familyMemberId}`}
                  className="flex min-h-12 w-full items-center gap-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-60"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border',
                      member.included
                        ? 'border-garden-line bg-garden-fill text-white'
                        : 'border-chrome-line bg-white text-transparent'
                    )}
                  >
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <span
                    className={cn(
                      'min-w-0 flex-1 break-words text-sm',
                      member.included ? 'font-bold text-ink-body' : 'font-medium text-ink-muted'
                    )}
                  >
                    {member.displayName}
                  </span>
                </button>
                {member.included &&
                  (() => {
                    const dietaryKey = `member:${member.familyMemberId}`;
                    const dietaryTestId = `hosting-dietary-member-${member.familyMemberId}`;
                    const showDietaryInput =
                      Boolean(expandedDietaryKeys[dietaryKey]) ||
                      member.dietaryRestrictions.length > 0 ||
                      Boolean(member.dietaryError);
                    if (!showDietaryInput) {
                      return (
                        <div className="pl-9">
                          <button
                            type="button"
                            disabled={mutating || Boolean(savingAction)}
                            onClick={() => expandDietaryField(dietaryKey, dietaryTestId)}
                            aria-label={tWithVars(
                              'hostingHost.addDietaryNoteAria',
                              'Add dietary note for {{name}}',
                              { name: member.displayName },
                              locale
                            )}
                            data-testid={`hosting-dietary-toggle-member-${member.familyMemberId}`}
                            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl px-1 text-xs font-semibold text-ink-muted transition-colors hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                          >
                            <Plus size={14} aria-hidden="true" />
                            <span>{t('hostingHost.addDietaryNote', 'Dietary note', locale)}</span>
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div
                        className="mt-1.5 pb-1 pl-9"
                        onBlur={() => {
                          if (occasionId) {
                            void onCommitParticipantDietary(
                              member.participantId,
                              member.dietaryRestrictions,
                              member.savedDietaryRestrictions,
                              'member',
                              member.familyMemberId
                            ).catch(() => {});
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && occasionId) {
                            event.preventDefault();
                            void onCommitParticipantDietary(
                              member.participantId,
                              member.dietaryRestrictions,
                              member.savedDietaryRestrictions,
                              'member',
                              member.familyMemberId
                            ).catch(() => {});
                          }
                        }}
                      >
                        <HostingDietaryRestrictionsField
                          value={member.dietaryRestrictions}
                          onChange={(next) => onMemberDietaryChange(member.familyMemberId, next)}
                          label={t(
                            'hostingHost.dietaryLabel',
                            'Dietary restrictions (optional)',
                            locale
                          )}
                          placeholder={t(
                            'hostingHost.dietaryPlaceholder',
                            'e.g. no peanuts, vegetarian',
                            locale
                          )}
                          fromLabel={
                            member.dietaryRestrictionsFrom
                              ? tWithVars(
                                  'hostingHost.fromHosting',
                                  'From {{title}}',
                                  {
                                    title: member.dietaryRestrictionsFrom,
                                  },
                                  locale
                                )
                              : null
                          }
                          error={member.dietaryError}
                          testId={dietaryTestId}
                        />
                      </div>
                    );
                  })()}
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <h3 className="text-xs font-bold text-ink-body">
          {tWithVars(
            'hostingHost.guestsHeading',
            'Guests ({{count}})',
            {
              count: guests.length,
            },
            locale
          )}
        </h3>
        <div className="mt-1.5 flex items-stretch gap-2">
          <div className="relative min-w-0 flex-1">
            <UserPlus
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-icon-affordance"
            />
            <input
              id={guestInputId}
              type="text"
              value={guestDraft}
              onChange={(event) => {
                setGuestDraft(event.target.value);
                if (guestError) setGuestError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void onAddGuest();
                }
              }}
              placeholder={t('hostingHost.guestNamePlaceholder', 'Guest name', locale)}
              aria-label={t('hostingHost.guestNamePlaceholder', 'Guest name', locale)}
              aria-invalid={Boolean(guestError)}
              aria-describedby={guestError ? guestErrorId : undefined}
              data-testid="hosting-setup-guest-input"
              className="min-h-12 w-full rounded-2xl border border-chrome-line bg-white pl-10 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none focus:ring-2 focus:ring-terracotta/30"
            />
          </div>
          <button
            type="button"
            disabled={mutating || Boolean(savingAction)}
            onClick={() => void onAddGuest()}
            data-testid="hosting-setup-guest-add"
            className="inline-flex min-h-12 shrink-0 items-center justify-center gap-1 rounded-2xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
          >
            <Plus size={16} aria-hidden="true" />
            <span>{t('hostingHost.addGuest', 'Add', locale)}</span>
          </button>
        </div>
        {guestError && (
          <p
            id={guestErrorId}
            role="alert"
            className="mt-1.5 text-xs font-semibold text-hearth-ink"
          >
            {guestError}
          </p>
        )}

        <button
          type="button"
          disabled={mutating || Boolean(savingAction)}
          onClick={onOpenPastGuests}
          data-testid="hosting-setup-bring-back-guests"
          className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-garden-line bg-sage-50 px-4 py-2.5 text-sm font-bold text-garden-ink transition-colors hover:bg-sage-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
        >
          <History size={16} aria-hidden="true" />
          <span>{t('hostingHost.bringBackPastGuests', 'Bring back past guests', locale)}</span>
        </button>

        {guests.length > 0 && (
          <ul
            data-testid="hosting-setup-guest-list"
            className="mt-2 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white"
          >
            {guests.map((guest) => {
              const guestKeyId = guest.participantId ?? guest.localId;
              const confirmingRemove = pendingRemoveGuestId === guestKeyId;
              return (
                <li key={guest.localId} className="space-y-2 px-3.5 py-2.5">
                  <div className="flex min-h-12 items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 break-words text-sm font-bold text-ink-body">
                      {guest.name}
                    </span>
                    <button
                      type="button"
                      disabled={mutating || Boolean(savingAction)}
                      onClick={() => {
                        if (occasionId && guest.hasVoted) {
                          setPendingRemoveGuestId(guestKeyId);
                        } else {
                          void onRemoveGuest(guest);
                        }
                      }}
                      aria-label={tWithVars(
                        'hostingHost.removeGuestAria',
                        'Remove {{name}}',
                        {
                          name: guest.name,
                        },
                        locale
                      )}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-icon-affordance transition-colors hover:bg-charcoal-100 hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-40"
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </div>
                  {confirmingRemove && (
                    <div
                      data-testid={`hosting-setup-remove-guest-confirm-${guestKeyId}`}
                      className="space-y-2.5 rounded-2xl border border-hearth-line bg-terracotta-50 p-3"
                    >
                      <div>
                        <p className="font-heading text-sm font-extrabold text-ink-body">
                          {tWithVars(
                            'hostingHost.removeGuestConfirmTitle',
                            'Remove {{name}}?',
                            {
                              name: guest.name,
                            },
                            locale
                          )}
                        </p>
                        <p className="mt-0.5 text-xs font-medium text-ink-muted">
                          {t(
                            'hostingHost.removeGuestVotedBody',
                            'Their invite link will stop working and their votes will be cleared.',
                            locale
                          )}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={mutating}
                          onClick={() => void onRemoveGuest(guest)}
                          className="inline-flex min-h-12 flex-1 items-center justify-center rounded-2xl bg-hearth-fill px-3.5 text-sm font-bold text-white transition-colors hover:bg-hearth-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                        >
                          {t('hostingHost.removeGuestConfirm', 'Remove guest', locale)}
                        </button>
                        <button
                          type="button"
                          disabled={mutating}
                          onClick={() => setPendingRemoveGuestId(null)}
                          className="inline-flex min-h-12 items-center justify-center rounded-2xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                        >
                          {t('hostingHost.keepGuest', 'Keep guest', locale)}
                        </button>
                      </div>
                    </div>
                  )}
                  {(() => {
                    const dietaryKey = `guest:${guest.localId}`;
                    const dietaryTestId = `hosting-dietary-guest-${guestKeyId}`;
                    const showDietaryInput =
                      Boolean(expandedDietaryKeys[dietaryKey]) ||
                      guest.dietaryRestrictions.length > 0 ||
                      Boolean(guest.dietaryError);
                    if (!showDietaryInput) {
                      return (
                        <div>
                          <button
                            type="button"
                            disabled={mutating || Boolean(savingAction)}
                            onClick={() => expandDietaryField(dietaryKey, dietaryTestId)}
                            aria-label={tWithVars(
                              'hostingHost.addDietaryNoteAria',
                              'Add dietary note for {{name}}',
                              { name: guest.name },
                              locale
                            )}
                            data-testid={`hosting-dietary-toggle-guest-${guestKeyId}`}
                            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl px-1 text-xs font-semibold text-ink-muted transition-colors hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                          >
                            <Plus size={14} aria-hidden="true" />
                            <span>{t('hostingHost.addDietaryNote', 'Dietary note', locale)}</span>
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div
                        onBlur={() => {
                          if (occasionId) {
                            void onCommitParticipantDietary(
                              guest.participantId,
                              guest.dietaryRestrictions,
                              guest.savedDietaryRestrictions,
                              'guest',
                              guest.localId
                            ).catch(() => {});
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && occasionId) {
                            event.preventDefault();
                            void onCommitParticipantDietary(
                              guest.participantId,
                              guest.dietaryRestrictions,
                              guest.savedDietaryRestrictions,
                              'guest',
                              guest.localId
                            ).catch(() => {});
                          }
                        }}
                      >
                        <HostingDietaryRestrictionsField
                          value={guest.dietaryRestrictions}
                          onChange={(next) => onGuestDietaryChange(guest.localId, next)}
                          label={t(
                            'hostingHost.dietaryLabel',
                            'Dietary restrictions (optional)',
                            locale
                          )}
                          placeholder={t(
                            'hostingHost.dietaryPlaceholder',
                            'e.g. no peanuts, vegetarian',
                            locale
                          )}
                          fromLabel={
                            guest.dietaryRestrictionsFrom
                              ? tWithVars(
                                  'hostingHost.fromHosting',
                                  'From {{title}}',
                                  {
                                    title: guest.dietaryRestrictionsFrom,
                                  },
                                  locale
                                )
                              : null
                          }
                          error={guest.dietaryError}
                          testId={dietaryTestId}
                        />
                      </div>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
