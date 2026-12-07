'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronRight, Smartphone, Star, UserPlus } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import {
  GuestPlusOneThrottledError,
  HostingGuestApiError,
  type HostingGuestOtherGuest,
  type HostingHandoffGrant,
} from '@/lib/api/hosting-guest';
import { t, tWithVars } from '@/locales';
import { Button } from '@/components/ui/button';
import {
  countUnicodeScalars,
  HostingDietaryRestrictionsField,
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from './HostingDietaryRestrictionsField';

const MAX_GUEST_NAME_SCALARS = 60;

function createMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getEnabledFocusables(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), [href], select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute('disabled'));
}

function trapDialogTab(event: React.KeyboardEvent, container: HTMLElement | null) {
  if (event.key !== 'Tab') return;
  const focusables = getEnabledFocusables(container);
  if (focusables.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export interface HostingPassThePhoneProps {
  ownerName: string;
  otherGuests: HostingGuestOtherGuest[];
  locale: Locale;
  onBack: () => void;
  onRequestHandoff: (participantId: string) => Promise<HostingHandoffGrant>;
  onCreatePlusOne: (input: {
    name: string;
    dietaryRestrictions: string | null;
    mutationId: string;
  }) => Promise<HostingHandoffGrant>;
  onConfirmTurn: (grant: HostingHandoffGrant, dietaryRestrictions: string | null) => void;
}

interface CurtainState {
  targetParticipantId: string;
  targetName: string;
  grant: HostingHandoffGrant | null;
  isPreparing: boolean;
  failed: boolean;
}

export function HostingPassThePhone({
  ownerName,
  otherGuests,
  locale,
  onBack,
  onRequestHandoff,
  onCreatePlusOne,
  onConfirmTurn,
}: HostingPassThePhoneProps) {
  const plusOneInputId = useId();
  const plusOneErrorId = useId();
  const curtainHeadingId = useId();

  const [plusOneName, setPlusOneName] = useState('');
  const [plusOneDietary, setPlusOneDietary] = useState('');
  const [plusOneNameError, setPlusOneNameError] = useState<string | null>(null);
  const [plusOneDietaryError, setPlusOneDietaryError] = useState<string | null>(null);
  const [plusOneSubmitError, setPlusOneSubmitError] = useState<string | null>(null);
  const [isCreatingPlusOne, setIsCreatingPlusOne] = useState(false);

  const [curtain, setCurtain] = useState<CurtainState | null>(null);
  const [curtainDietary, setCurtainDietary] = useState('');
  const [curtainDietaryError, setCurtainDietaryError] = useState<string | null>(null);

  const plusOneMutationIdRef = useRef<string>(createMutationId());
  const curtainDialogRef = useRef<HTMLDivElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!curtain) return;
    if (curtain.grant && !curtain.grant.hasDietaryRestrictions) {
      const input = curtainDialogRef.current?.querySelector<HTMLInputElement>('input');
      if (input) {
        input.focus();
        return;
      }
    }
    if (confirmBtnRef.current && !confirmBtnRef.current.disabled) {
      confirmBtnRef.current.focus();
      return;
    }
    curtainDialogRef.current?.focus();
  }, [curtain]);

  const closeCurtain = useCallback(() => {
    setCurtain(null);
    setCurtainDietary('');
    setCurtainDietaryError(null);
    previousFocusRef.current?.focus();
  }, []);

  const fetchGrantForGuest = useCallback(
    async (participantId: string, name: string) => {
      setCurtain({
        targetParticipantId: participantId,
        targetName: name,
        grant: null,
        isPreparing: true,
        failed: false,
      });

      try {
        const grant = await onRequestHandoff(participantId);
        setCurtain((prev) =>
          prev && prev.targetParticipantId === participantId
            ? {
                ...prev,
                grant,
                isPreparing: false,
                failed: false,
              }
            : prev
        );
      } catch {
        setCurtain((prev) =>
          prev && prev.targetParticipantId === participantId
            ? {
                ...prev,
                grant: null,
                isPreparing: false,
                failed: true,
              }
            : prev
        );
      }
    },
    [onRequestHandoff]
  );

  const handleSelectGuest = (guest: HostingGuestOtherGuest) => {
    if (guest.voted) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setCurtainDietary('');
    setCurtainDietaryError(null);
    void fetchGrantForGuest(guest.participantId, guest.name);
  };

  const handleConfirmCurtain = () => {
    if (!curtain || curtain.isPreparing) return;

    if (curtain.failed || !curtain.grant) {
      void fetchGrantForGuest(curtain.targetParticipantId, curtain.targetName);
      return;
    }

    if (!curtain.grant.hasDietaryRestrictions && !isDietaryRestrictionsValid(curtainDietary)) {
      setCurtainDietaryError(
        t(
          'hostingGuest.complete.dietaryTooLong',
          'Keep dietary restrictions under 200 characters',
          locale
        )
      );
      return;
    }

    const dietary = curtain.grant.hasDietaryRestrictions
      ? null
      : normalizeDietaryRestrictions(curtainDietary);

    const activeGrant = curtain.grant;
    setCurtain(null);
    setCurtainDietary('');
    setCurtainDietaryError(null);
    onConfirmTurn(activeGrant, dietary);
  };

  const handlePlusOneSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isCreatingPlusOne) return;

    const trimmedName = plusOneName.trim();
    const nameLen = countUnicodeScalars(trimmedName);

    if (nameLen < 1 || nameLen > MAX_GUEST_NAME_SCALARS) {
      setPlusOneNameError(
        t('hostingGuest.passThePhone.plusOneInvalid', 'Enter a name (1-60 characters)', locale)
      );
      return;
    }

    const existingNames = [ownerName, ...otherGuests.map((g) => g.name)];
    const duplicate = existingNames.find(
      (existing) => existing.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      setPlusOneNameError(
        tWithVars(
          'hostingGuest.passThePhone.plusOneDuplicate',
          '{{name}} is already on the list',
          { name: duplicate.trim() },
          locale
        )
      );
      return;
    }

    if (!isDietaryRestrictionsValid(plusOneDietary)) {
      setPlusOneDietaryError(
        t(
          'hostingGuest.complete.dietaryTooLong',
          'Keep dietary restrictions under 200 characters',
          locale
        )
      );
      return;
    }

    setPlusOneNameError(null);
    setPlusOneDietaryError(null);
    setPlusOneSubmitError(null);
    setIsCreatingPlusOne(true);

    try {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      const grant = await onCreatePlusOne({
        name: trimmedName,
        dietaryRestrictions: normalizeDietaryRestrictions(plusOneDietary),
        mutationId: plusOneMutationIdRef.current,
      });

      plusOneMutationIdRef.current = createMutationId();
      setPlusOneName('');
      setPlusOneDietary('');
      setCurtainDietary('');
      setCurtainDietaryError(null);
      setCurtain({
        targetParticipantId: grant.targetParticipantId,
        targetName: grant.targetName || trimmedName,
        grant,
        isPreparing: false,
        failed: false,
      });
    } catch (err) {
      if (
        err instanceof GuestPlusOneThrottledError ||
        (err instanceof HostingGuestApiError && err.status === 429)
      ) {
        setPlusOneSubmitError(
          t(
            'hostingGuest.passThePhone.plusOneThrottled',
            'Slow down — try again in a moment',
            locale
          )
        );
      } else if (err instanceof HostingGuestApiError && err.status === 409) {
        setPlusOneNameError(
          tWithVars(
            'hostingGuest.passThePhone.plusOneDuplicate',
            '{{name}} is already on the list',
            { name: trimmedName },
            locale
          )
        );
      } else if (err instanceof HostingGuestApiError && err.status === 400) {
        setPlusOneNameError(
          t('hostingGuest.passThePhone.plusOneInvalid', 'Enter a name (1-60 characters)', locale)
        );
      } else {
        setPlusOneSubmitError(
          t('hostingGuest.passThePhone.plusOneError', "Couldn't add plus-one right now.", locale)
        );
      }
    } finally {
      setIsCreatingPlusOne(false);
    }
  };

  const trimmedPlusOneName = plusOneName.trim();

  const curtainNode = curtain ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={curtainHeadingId}
      data-testid="hosting-handoff-curtain"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !curtain.isPreparing) {
          event.preventDefault();
          closeCurtain();
          return;
        }
        trapDialogTab(event, curtainDialogRef.current);
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-cream px-4 py-6 sm:px-6 sm:py-8"
    >
      <div
        ref={curtainDialogRef}
        tabIndex={-1}
        className="flex w-full max-w-sm min-w-0 flex-col items-center gap-5 rounded-[2.5rem] border border-chrome-line bg-white p-5 text-center shadow-card outline-none sm:p-8"
      >
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-sunlight-line bg-ochre-100 text-sunlight-ink">
          <Smartphone size={32} aria-hidden="true" />
        </div>

        <h2
          id={curtainHeadingId}
          className="max-w-full break-words font-heading text-2xl font-extrabold leading-tight text-ink-body sm:text-3xl"
        >
          {tWithVars(
            'hostingGuest.passThePhone.curtainHeading',
            'Hand the phone to {{name}}',
            { name: curtain.targetName },
            locale
          )}
        </h2>

        {curtain.failed && (
          <div
            role="alert"
            data-testid="hosting-handoff-error"
            className="w-full min-w-0 break-words rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-left text-sm text-hearth-ink"
          >
            <p className="font-bold">
              {tWithVars(
                'hostingGuest.passThePhone.switchError',
                "Couldn't switch to {{name}} just now.",
                { name: curtain.targetName },
                locale
              )}
            </p>
            <p className="mt-0.5">
              {tWithVars(
                'hostingGuest.passThePhone.stillSelected',
                '{{name}} is still selected.',
                { name: ownerName },
                locale
              )}
            </p>
          </div>
        )}

        {curtain.grant && !curtain.grant.hasDietaryRestrictions && (
          <div className="w-full text-left">
            <HostingDietaryRestrictionsField
              value={curtainDietary}
              onChange={(next) => {
                setCurtainDietary(next);
                if (curtainDietaryError && isDietaryRestrictionsValid(next)) {
                  setCurtainDietaryError(null);
                }
              }}
              label={t('hostingGuest.complete.dietaryPrompt', 'Any dietary restrictions?', locale)}
              placeholder={t(
                'hostingGuest.complete.dietaryPlaceholder',
                'e.g. no peanuts, easy on the spice',
                locale
              )}
              helperText={t(
                'hostingGuest.complete.dietaryHelper',
                'Only the hosts see this.',
                locale
              )}
              error={curtainDietaryError}
              testId="hosting-curtain-dietary-field"
            />
          </div>
        )}

        <div className="flex w-full min-w-0 flex-col gap-3">
          <button
            ref={confirmBtnRef}
            type="button"
            disabled={curtain.isPreparing}
            aria-busy={curtain.isPreparing}
            data-testid="hosting-handoff-confirm"
            onClick={handleConfirmCurtain}
            className="min-h-14 w-full min-w-0 break-words rounded-full bg-hearth-fill px-4 py-3.5 text-base font-bold text-cream-100 shadow-sm transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active disabled:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body sm:px-6"
          >
            {curtain.isPreparing
              ? tWithVars(
                  'hostingGuest.passThePhone.curtainBusy',
                  "Getting {{name}}'s cards ready…",
                  { name: curtain.targetName },
                  locale
                )
              : curtain.failed
                ? t('hostingGuest.tryAgain', 'Try again', locale)
                : tWithVars(
                    'hostingGuest.passThePhone.curtainConfirm',
                    "Let's go, {{name}}!",
                    { name: curtain.targetName },
                    locale
                  )}
          </button>

          <button
            type="button"
            disabled={curtain.isPreparing}
            data-testid="hosting-handoff-cancel"
            onClick={closeCurtain}
            className="min-h-12 w-full min-w-0 break-words rounded-full border border-chrome-line bg-white px-4 py-3 text-sm font-semibold text-ink-body transition-colors hover:bg-charcoal-50 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body sm:px-6"
          >
            {t('hostingGuest.passThePhone.curtainCancel', 'Cancel', locale)}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <section
      data-testid="hosting-pass-the-phone-chooser"
      className="flex w-full min-w-0 flex-col gap-4 rounded-[1.75rem] border border-chrome-line bg-white p-5 shadow-card sm:p-6"
    >
      <div>
        <button
          type="button"
          onClick={onBack}
          data-testid="hosting-pass-back"
          className="inline-flex min-h-12 items-center gap-1.5 rounded-xl pr-3 text-sm font-bold text-ink-muted hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{t('hostingGuest.passThePhone.back', 'Back', locale)}</span>
        </button>

        <h1 className="mt-1 font-heading text-xl font-extrabold text-ink-body break-words">
          {t('hostingGuest.passThePhone.chooserHeading', "Who's voting next?", locale)}
        </h1>
      </div>

      <div className="flex flex-col gap-2" data-testid="hosting-pass-guest-list">
        {otherGuests.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-chrome-line bg-cream/60 px-4 py-3 text-sm text-ink-muted">
            {t(
              'hostingGuest.passThePhone.noOtherGuests',
              'No other guests on this invite yet.',
              locale
            )}
          </p>
        ) : (
          otherGuests.map((guest) =>
            guest.voted ? (
              <button
                key={guest.participantId}
                type="button"
                disabled
                data-testid={`hosting-pass-guest-${guest.participantId}`}
                className="flex min-h-12 w-full min-w-0 cursor-not-allowed items-center justify-between gap-3 rounded-2xl border border-dashed border-chrome-line bg-cream/60 px-4 py-3 text-left text-ink-muted"
              >
                <span className="min-w-0 truncate text-sm font-bold">{guest.name}</span>
                <span className="shrink-0 text-xs font-bold">
                  {t('hostingGuest.passThePhone.voted', 'Voted ✓', locale)}
                </span>
              </button>
            ) : (
              <button
                key={guest.participantId}
                type="button"
                onClick={() => handleSelectGuest(guest)}
                data-testid={`hosting-pass-guest-${guest.participantId}`}
                className="flex min-h-12 w-full min-w-0 items-center justify-between gap-3 rounded-2xl border border-chrome-line bg-white px-4 py-3 text-left text-ink-body transition-colors hover:bg-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                <span className="min-w-0 truncate text-sm font-bold">{guest.name}</span>
                <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-ink-muted" />
              </button>
            )
          )
        )}
      </div>

      <form
        onSubmit={(e) => void handlePlusOneSubmit(e)}
        noValidate
        data-testid="hosting-plus-one-form"
        className="space-y-3 rounded-2xl border border-sunlight-line bg-white p-4"
      >
        <div className="flex items-center gap-2 text-ink-body">
          <UserPlus size={18} aria-hidden="true" className="shrink-0 text-sunlight-ink" />
          <label htmlFor={plusOneInputId} className="font-heading text-base font-extrabold">
            {t('hostingGuest.passThePhone.plusOneHeading', 'Add a plus-one', locale)}
          </label>
        </div>

        <div className="space-y-1.5">
          <input
            id={plusOneInputId}
            type="text"
            value={plusOneName}
            disabled={isCreatingPlusOne}
            onChange={(e) => {
              setPlusOneName(e.target.value);
              setPlusOneNameError(null);
              setPlusOneSubmitError(null);
              plusOneMutationIdRef.current = createMutationId();
            }}
            placeholder={t('hostingGuest.passThePhone.plusOnePlaceholder', 'Guest name', locale)}
            aria-invalid={Boolean(plusOneNameError) || undefined}
            aria-describedby={plusOneNameError ? plusOneErrorId : undefined}
            data-testid="hosting-plus-one-name-input"
            className={`min-h-12 w-full rounded-2xl border bg-white px-3.5 py-2.5 text-sm text-ink-body placeholder:text-ink-muted/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-60 ${
              plusOneNameError ? 'border-hearth-line bg-terracotta-50/40' : 'border-chrome-line'
            }`}
          />
          {plusOneNameError && (
            <p
              id={plusOneErrorId}
              role="alert"
              data-testid="hosting-plus-one-name-error"
              className="text-xs font-semibold text-hearth-ink"
            >
              {plusOneNameError}
            </p>
          )}
        </div>

        <HostingDietaryRestrictionsField
          value={plusOneDietary}
          onChange={(next) => {
            setPlusOneDietary(next);
            setPlusOneSubmitError(null);
            plusOneMutationIdRef.current = createMutationId();
            if (plusOneDietaryError && isDietaryRestrictionsValid(next)) {
              setPlusOneDietaryError(null);
            }
          }}
          label={t(
            'hostingGuest.complete.dietaryOptionalPrompt',
            'Any dietary restrictions? (optional)',
            locale
          )}
          placeholder={t(
            'hostingGuest.complete.dietaryPlaceholder',
            'e.g. no peanuts, easy on the spice',
            locale
          )}
          helperText={t('hostingGuest.complete.dietaryHelper', 'Only the hosts see this.', locale)}
          error={plusOneDietaryError}
          disabled={isCreatingPlusOne}
          testId="hosting-plus-one-dietary-field"
        />

        {plusOneSubmitError && (
          <p
            role="alert"
            data-testid="hosting-plus-one-submit-error"
            className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
          >
            {plusOneSubmitError}
          </p>
        )}

        <Button
          type="submit"
          variant="primary"
          fullWidth
          disabled={isCreatingPlusOne}
          data-testid="hosting-plus-one-submit"
          className="gap-2"
        >
          <Smartphone size={16} aria-hidden="true" className="shrink-0" />
          <span className="break-words">
            {isCreatingPlusOne
              ? t('hostingGuest.passThePhone.plusOneBusy', 'Adding…', locale)
              : trimmedPlusOneName
                ? tWithVars(
                    'hostingGuest.passThePhone.plusOneAction',
                    'Add & pass phone to {{name}}',
                    { name: trimmedPlusOneName },
                    locale
                  )
                : t('hostingGuest.passThePhone.plusOneActionDefault', 'Add & pass phone', locale)}
          </span>
        </Button>
      </form>

      {curtainNode &&
        (typeof document !== 'undefined' ? createPortal(curtainNode, document.body) : curtainNode)}
    </section>
  );
}

export interface HostingBorrowedTurnDockProps {
  guestName: string;
  ownerName: string;
  hasRemainingDishes: boolean;
  locale: Locale;
  onReturnToOwner: () => void;
}

export function HostingBorrowedTurnDock({
  guestName,
  ownerName,
  hasRemainingDishes,
  locale,
  onReturnToOwner,
}: HostingBorrowedTurnDockProps) {
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const exitHeadingId = useId();
  const returnBtnRef = useRef<HTMLButtonElement>(null);
  const exitDialogRef = useRef<HTMLDivElement>(null);
  const exitConfirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (showExitConfirm) {
      exitConfirmBtnRef.current?.focus();
    }
  }, [showExitConfirm]);

  const handleDockClick = () => {
    if (hasRemainingDishes) {
      setShowExitConfirm(true);
    } else {
      onReturnToOwner();
    }
  };

  const handleCloseExitConfirm = () => {
    setShowExitConfirm(false);
    returnBtnRef.current?.focus();
  };

  const exitModal = showExitConfirm ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={exitHeadingId}
      data-testid="hosting-borrowed-exit-modal"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          handleCloseExitConfirm();
          return;
        }
        trapDialogTab(event, exitDialogRef.current);
      }}
      className="fixed inset-0 z-[70] flex items-end justify-center bg-charcoal/45 px-4 py-6 backdrop-blur-sm sm:items-center"
    >
      <div
        ref={exitDialogRef}
        className="w-full max-w-sm rounded-3xl border border-chrome-line bg-cream p-6 shadow-card"
      >
        <h2
          id={exitHeadingId}
          className="font-heading text-lg font-extrabold text-ink-body break-words"
        >
          {tWithVars(
            'hostingGuest.passThePhone.exitConfirmTitle',
            'Return to {{name}}?',
            { name: ownerName },
            locale
          )}
        </h2>
        <p className="mt-2 text-sm text-ink-muted break-words">
          {tWithVars(
            'hostingGuest.passThePhone.exitConfirmBody',
            "{{name}}'s votes so far are saved.",
            { name: guestName },
            locale
          )}
        </p>

        <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          <button
            ref={exitConfirmBtnRef}
            type="button"
            data-testid="hosting-borrowed-exit-confirm"
            onClick={() => {
              setShowExitConfirm(false);
              onReturnToOwner();
            }}
            className="min-h-12 w-full min-w-0 break-words rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-cream-100 transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body sm:flex-1"
          >
            {tWithVars(
              'hostingGuest.passThePhone.exitConfirmAction',
              'Back to {{name}}',
              { name: ownerName },
              locale
            )}
          </button>

          <button
            type="button"
            data-testid="hosting-borrowed-exit-keep-voting"
            onClick={handleCloseExitConfirm}
            className="min-h-12 w-full min-w-0 break-words rounded-2xl border border-chrome-line bg-white px-4 py-3 text-sm font-semibold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body sm:flex-1"
          >
            {t('hostingGuest.passThePhone.exitKeepVoting', 'Keep voting', locale)}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <div data-testid="hosting-borrowed-dock" className="border-b border-chrome-line bg-white">
        <div className="mx-auto flex w-full max-w-md flex-wrap items-center justify-between gap-2 px-4 py-1.5">
          <span
            data-testid="hosting-borrowed-dock-turn"
            className="min-w-0 break-words text-sm font-bold text-ink-body"
          >
            {tWithVars(
              'hostingGuest.passThePhone.dockTurn',
              "{{name}}'s turn",
              { name: guestName },
              locale
            )}
          </span>
          <button
            ref={returnBtnRef}
            type="button"
            onClick={handleDockClick}
            data-testid="hosting-borrowed-dock-return"
            aria-label={tWithVars(
              'hostingGuest.passThePhone.dockReturnAria',
              'Back to {{name}}',
              { name: ownerName },
              locale
            )}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-full px-3 text-sm font-semibold text-ink-muted transition-colors hover:bg-cream hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            {tWithVars(
              'hostingGuest.passThePhone.dockReturn',
              '← Back to {{name}}',
              { name: ownerName },
              locale
            )}
          </button>
        </div>
      </div>

      {exitModal &&
        (typeof document !== 'undefined' ? createPortal(exitModal, document.body) : exitModal)}
    </>
  );
}

export interface HostingBorrowedTurnCompleteProps {
  guestName: string;
  savingBanner?: boolean;
  locale: Locale;
}

export function HostingBorrowedTurnComplete({
  guestName,
  savingBanner = false,
  locale,
}: HostingBorrowedTurnCompleteProps) {
  return (
    <section
      data-testid="hosting-borrowed-complete"
      className="flex w-full min-w-0 flex-col items-center justify-center rounded-[2rem] border border-chrome-line bg-white px-6 py-10 text-center shadow-card"
    >
      <div className="mb-5 flex h-20 w-20 shrink-0 items-center justify-center rounded-full border border-sunlight-line bg-ochre-100">
        <Star size={36} fill="#E1AD01" stroke="#E1AD01" aria-hidden="true" />
      </div>
      <h1 className="max-w-full break-words font-heading text-2xl font-extrabold text-ink-body">
        {tWithVars(
          'hostingGuest.passThePhone.kidWrapUpTitle',
          'Nice picks, {{name}}!',
          { name: guestName },
          locale
        )}
      </h1>
      {savingBanner && (
        <div
          role="status"
          aria-live="polite"
          data-testid="hosting-saving-banner"
          className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-sunlight-line bg-ochre-100 px-4 py-1.5 text-xs font-semibold text-sunlight-ink"
        >
          <Check size={14} aria-hidden="true" />
          <span>
            {t('hostingGuest.voting.savingBanner', "Saving your picks… we'll keep trying", locale)}
          </span>
        </div>
      )}
    </section>
  );
}
