'use client';

import { Link2 } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import type { HostingOverviewDto, HostingParticipantDto } from '@/lib/api/hosting';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import { HostingLateGuestForm } from './HostingLateGuestForm';

interface HostingOverviewParticipantsSectionProps {
  occasionId: string;
  overview: HostingOverviewDto;
  includedParticipants: HostingParticipantDto[];
  householdNamesLower: Set<string>;
  votersCount: number;
  notVotedCount: number;
  isChosen: boolean;
  canShare: boolean;
  onInvite: (participant: HostingParticipantDto, overview: HostingOverviewDto) => void;
  onGuestAdded: (updated: HostingOverviewDto) => void;
}

export function HostingOverviewParticipantsSection({
  occasionId,
  overview,
  includedParticipants,
  householdNamesLower,
  votersCount,
  notVotedCount,
  isChosen,
  canShare,
  onInvite,
  onGuestAdded,
}: HostingOverviewParticipantsSectionProps) {
  const { locale } = useLocale();

  return (
    <div data-testid="hosting-at-the-table">
      <h4 className="font-heading text-sm font-extrabold text-ink-body">
        {tWithVars(
          'hostingHost.atTheTable',
          'At the table ({{count}})',
          {
            count: votersCount,
          },
          locale
        )}
      </h4>
      {votersCount > 0 && !isChosen && (
        <p className="mt-0.5 text-xs font-medium text-garden-ink">
          {notVotedCount === 0
            ? t('hostingHost.everyoneVotedHint', 'Everyone has voted — ready to choose', locale)
            : notVotedCount === 1
              ? t('hostingHost.notVotedHintOne', "1 hasn't voted yet — share their link", locale)
              : tWithVars(
                  'hostingHost.notVotedHint',
                  "{{count}} haven't voted yet — share their links",
                  { count: notVotedCount },
                  locale
                )}
        </p>
      )}

      <ul className="mt-2 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white">
        {includedParticipants.map((participant) => {
          const pid = String(participant.id ?? '');
          const rawName = participant.displayName ?? '';
          const hasCollision =
            participant.kind === 'guest' && householdNamesLower.has(rawName.trim().toLowerCase());
          const shownName = hasCollision
            ? tWithVars(
                'hostingHost.guestCollisionTag',
                '{{name}} (guest)',
                {
                  name: rawName,
                },
                locale
              )
            : rawName;
          const isVoted = participant.status === 'voted';
          const statusLabel = isVoted
            ? t('hostingHost.statusVoted', 'Voted', locale)
            : participant.status === 'opened'
              ? t('hostingHost.statusOpened', 'Opened', locale)
              : t('hostingHost.statusNotYet', 'Not yet', locale);

          return (
            <li
              key={pid}
              data-testid={`hosting-participant-row-${pid}`}
              className="flex min-h-14 items-center justify-between gap-2 px-3.5 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-bold text-ink-body">
                  {shownName}
                  {participant.kind === 'household' && (
                    <span className="font-medium text-ink-muted">
                      {' '}
                      · {t('hostingHost.familyTag', 'Family', locale)}
                    </span>
                  )}
                </p>
                {participant.addedByName && (
                  <p className="text-xs font-medium text-ink-muted">
                    {tWithVars(
                      'hostingHost.plusOneVia',
                      '+1 via {{name}}',
                      {
                        name: participant.addedByName,
                      },
                      locale
                    )}
                  </p>
                )}
              </div>

              <span
                className={cn(
                  'shrink-0 text-xs font-bold',
                  isVoted ? 'text-garden-ink' : 'text-ink-muted'
                )}
              >
                {statusLabel}
              </span>

              <button
                type="button"
                disabled={!canShare}
                onClick={() => onInvite(participant, overview)}
                aria-label={tWithVars(
                  'hostingHost.inviteAction',
                  'Invite {{name}}',
                  {
                    name: rawName,
                  },
                  locale
                )}
                data-testid={`hosting-invite-button-${pid}`}
                className={cn(
                  'flex h-12 w-12 min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                  !canShare
                    ? 'cursor-not-allowed border-chrome-line bg-charcoal-200 text-ink-muted opacity-60'
                    : isVoted
                      ? 'border-chrome-line bg-white text-icon-affordance hover:bg-charcoal-50'
                      : 'border-garden-line bg-sage-50 text-garden-ink hover:bg-sage-100'
                )}
              >
                <Link2 size={18} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      {isChosen && (
        <HostingLateGuestForm
          occasionId={occasionId}
          participants={overview.participants ?? []}
          onGuestAdded={onGuestAdded}
        />
      )}
    </div>
  );
}
