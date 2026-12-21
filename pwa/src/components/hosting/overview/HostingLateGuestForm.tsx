'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import {
  addHostingParticipant,
  type HostingOverviewDto,
  type HostingParticipantDto,
} from '@/lib/api/hosting';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { t, tWithVars } from '@/locales';
import {
  HostingDietaryRestrictionsField,
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from '../HostingDietaryRestrictionsField';

interface HostingLateGuestFormProps {
  occasionId: string;
  participants: HostingParticipantDto[];
  onGuestAdded: (updated: HostingOverviewDto) => void;
}

export function HostingLateGuestForm({
  occasionId,
  participants,
  onGuestAdded,
}: HostingLateGuestFormProps) {
  const { locale } = useLocale();
  const [lateGuestOpen, setLateGuestOpen] = useState(false);
  const [lateGuestName, setLateGuestName] = useState('');
  const [lateGuestDietary, setLateGuestDietary] = useState('');
  const [lateGuestError, setLateGuestError] = useState<string | null>(null);
  const [lateGuestDietaryError, setLateGuestDietaryError] = useState<string | null>(null);
  const [lateGuestSubmitting, setLateGuestSubmitting] = useState(false);

  const handleAddLateGuest = async () => {
    if (lateGuestSubmitting || !occasionId) return;
    const trimmed = lateGuestName.trim();
    if (trimmed.length === 0 || trimmed.length > 60) {
      setLateGuestError(
        t('hostingHost.guestNameInvalid', 'Enter a name (1-60 characters)', locale)
      );
      return;
    }
    const existingLower = new Set(
      participants
        .filter((p) => p.included !== false)
        .map((p) => (p.displayName ?? '').trim().toLowerCase())
    );
    if (existingLower.has(trimmed.toLowerCase())) {
      setLateGuestError(
        tWithVars(
          'hostingHost.guestNameDuplicate',
          '{{name}} is already on the list',
          {
            name: trimmed,
          },
          locale
        )
      );
      return;
    }
    if (!isDietaryRestrictionsValid(lateGuestDietary)) {
      setLateGuestDietaryError(
        t('hostingHost.dietaryTooLong', 'Keep dietary restrictions under 200 characters', locale)
      );
      return;
    }
    setLateGuestError(null);
    setLateGuestDietaryError(null);
    setLateGuestSubmitting(true);
    try {
      const updated = await addHostingParticipant(occasionId, {
        name: trimmed,
        dietaryRestrictions: normalizeDietaryRestrictions(lateGuestDietary),
      });
      onGuestAdded(updated);
      await syncHostingWeek([updated.supperDate], occasionId);
      setLateGuestName('');
      setLateGuestDietary('');
      setLateGuestOpen(false);
    } catch {
      setLateGuestError(
        t('hostingHost.guestModifyError', 'Could not update guest list. Try again.', locale)
      );
    } finally {
      setLateGuestSubmitting(false);
    }
  };

  return (
    <div className="mt-2.5">
      {!lateGuestOpen ? (
        <button
          type="button"
          onClick={() => {
            setLateGuestError(null);
            setLateGuestDietaryError(null);
            setLateGuestOpen(true);
          }}
          data-testid="hosting-late-guest-toggle"
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          <Plus size={16} aria-hidden="true" />
          <span>{t('hostingHost.addLateGuest', 'Add a late guest', locale)}</span>
        </button>
      ) : (
        <div
          data-testid="hosting-late-guest-form"
          className="space-y-3 rounded-2xl border border-chrome-line bg-white p-3.5"
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={lateGuestName}
              onChange={(e) => {
                setLateGuestName(e.target.value);
                if (lateGuestError) setLateGuestError(null);
              }}
              placeholder={t('hostingHost.guestNamePlaceholder', 'Guest name', locale)}
              aria-label={t('hostingHost.guestNamePlaceholder', 'Guest name', locale)}
              className="min-h-12 flex-1 rounded-xl border border-chrome-line bg-white px-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none"
            />
          </div>
          {lateGuestError && (
            <p role="alert" className="text-xs font-semibold text-hearth-ink">
              {lateGuestError}
            </p>
          )}
          <HostingDietaryRestrictionsField
            value={lateGuestDietary}
            onChange={(nextValue) => {
              setLateGuestDietary(nextValue);
              if (lateGuestDietaryError) setLateGuestDietaryError(null);
            }}
            error={lateGuestDietaryError}
            testId="hosting-late-guest-dietary"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={lateGuestSubmitting}
              onClick={() => void handleAddLateGuest()}
              data-testid="hosting-late-guest-submit"
              className="flex min-h-12 flex-1 items-center justify-center rounded-xl bg-hearth-fill px-4 text-sm font-bold text-white transition-colors hover:bg-hearth-fill-hover disabled:opacity-60"
            >
              {lateGuestSubmitting
                ? t('hostingHost.lateGuestAdding', 'Adding…', locale)
                : t('hostingHost.addGuest', 'Add', locale)}
            </button>
            <button
              type="button"
              disabled={lateGuestSubmitting}
              onClick={() => {
                setLateGuestOpen(false);
                setLateGuestError(null);
                setLateGuestDietaryError(null);
              }}
              className="flex min-h-12 items-center justify-center rounded-xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body"
            >
              {t('hostingHost.cancel', 'Cancel', locale)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
