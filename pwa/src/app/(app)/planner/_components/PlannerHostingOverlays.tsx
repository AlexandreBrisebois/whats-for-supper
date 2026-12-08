'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams, type useRouter } from 'next/navigation';
import { HostingCancelConfirmDialog } from '@/components/hosting/HostingCancelConfirmDialog';
import { HostingChangeDishSheet } from '@/components/hosting/HostingChangeDishSheet';
import { HostingFindDateSheet } from '@/components/hosting/HostingFindDateSheet';
import { HostingGuestInviteDialog } from '@/components/hosting/HostingGuestInviteDialog';
import { HostingOverviewSheet } from '@/components/hosting/HostingOverviewSheet';
import { HostingSetupSheet } from '@/components/hosting/HostingSetupSheet';
import { displayHostingTitle, type HostingOverviewDto } from '@/lib/api/hosting';
import { civilDate } from '@/lib/deployment-calendar';
import type { usePlannerOverlay } from '@/lib/planner/plannerOverlay';
import { useWeekStore } from '@/store/weekStore';

export type PlannerHostingOverlayControllerProp = Pick<
  ReturnType<typeof usePlannerOverlay>,
  | 'overlay'
  | 'openHostingSetup'
  | 'openHostingOverview'
  | 'setHostingInviteParticipant'
  | 'openHostingChangeDish'
  | 'openHostingFindDate'
  | 'close'
>;

interface PlannerHostingOverlaysProps {
  overlayController: PlannerHostingOverlayControllerProp;
  currentWeekOffset: number;
  referenceWeekStartDate: string | undefined;
  router: ReturnType<typeof useRouter>;
}

export function PlannerHostingOverlays({
  overlayController,
  currentWeekOffset,
  referenceWeekStartDate,
  router,
}: PlannerHostingOverlaysProps) {
  const {
    overlay,
    openHostingSetup,
    openHostingOverview,
    setHostingInviteParticipant,
    openHostingChangeDish,
    openHostingFindDate,
    close: closeOverlay,
  } = overlayController;
  const searchParams = useSearchParams();
  const [inviteContext, setInviteContext] = useState<{
    occasionId: string;
    occasionTitle: string;
    supperDate: unknown;
  } | null>(null);
  const consumedHostingReturnRef = useRef<string | null>(null);

  const returnHostingOccasion = searchParams?.get('hostingOccasion') ?? null;
  const returnHostingSheet = searchParams?.get('hostingSheet') ?? null;

  useEffect(() => {
    if (
      !returnHostingOccasion ||
      (returnHostingSheet !== 'setup' && returnHostingSheet !== 'overview')
    ) {
      return;
    }
    const key = `${returnHostingOccasion}:${returnHostingSheet}`;
    if (consumedHostingReturnRef.current === key) return;
    consumedHostingReturnRef.current = key;
    if (returnHostingSheet === 'setup') {
      openHostingSetup({ occasionId: returnHostingOccasion, supperDate: null });
    } else {
      openHostingOverview({ occasionId: returnHostingOccasion });
    }
    const cleaned = new URLSearchParams(searchParams?.toString() ?? '');
    cleaned.delete('hostingOccasion');
    cleaned.delete('hostingSheet');
    const query = cleaned.toString();
    router.replace(query ? `/planner?${query}` : '/planner');
  }, [
    returnHostingOccasion,
    returnHostingSheet,
    searchParams,
    router,
    openHostingSetup,
    openHostingOverview,
  ]);

  const resolvedReferenceWeekStartDate =
    referenceWeekStartDate ?? useWeekStore.getState().calendar?.referenceWeekStartDate;

  return (
    <>
      {overlay.kind === 'hostingSetup' && (
        <HostingSetupSheet
          isOpen
          occasionId={overlay.occasionId}
          supperDate={overlay.supperDate}
          displacedSlot={overlay.displacedSlot ?? null}
          weekOffset={currentWeekOffset}
          referenceWeekStartDate={resolvedReferenceWeekStartDate}
          onClose={closeOverlay}
          onSaved={(saved) =>
            openHostingOverview({
              occasionId: String(saved.id),
              initialOverview: saved,
            })
          }
        />
      )}

      {overlay.kind === 'hostingOverview' && (
        <>
          <HostingOverviewSheet
            isOpen
            occasionId={overlay.occasionId}
            initialOverview={overlay.initialOverview}
            weekOffset={currentWeekOffset}
            referenceWeekStartDate={resolvedReferenceWeekStartDate}
            onClose={closeOverlay}
            onEdit={(overview) =>
              openHostingSetup({
                occasionId: String(overview.id),
                supperDate: overview.supperDate ? String(overview.supperDate) : null,
              })
            }
            onChangeDish={(overview) =>
              openHostingChangeDish({
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                currentRecipeId: overview.chosenRecipeId ? String(overview.chosenRecipeId) : null,
                returnToOverview: true,
              })
            }
            onFindNewDate={(overview) =>
              openHostingFindDate({
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                currentDate: civilDate(overview.supperDate) ?? '',
                returnToOverview: true,
              })
            }
            onCancelled={closeOverlay}
            onInvite={(participant, overview) => {
              setInviteContext({
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                supperDate: overview.supperDate,
              });
              setHostingInviteParticipant(participant);
            }}
          />
          <HostingGuestInviteDialog
            isOpen={Boolean(overlay.inviteParticipant)}
            occasionId={inviteContext?.occasionId ?? overlay.occasionId}
            occasionTitle={inviteContext?.occasionTitle ?? displayHostingTitle(null)}
            supperDate={inviteContext?.supperDate ?? ''}
            participant={overlay.inviteParticipant ?? null}
            onClose={() => setHostingInviteParticipant(null)}
          />
        </>
      )}

      {overlay.kind === 'hostingCancel' && (
        <HostingCancelConfirmDialog
          isOpen
          dishes={overlay.dishes}
          overview={
            overlay.overview ?? {
              id: overlay.occasionId,
              title: overlay.title,
              status: overlay.status ?? 'open',
              supperDate: (overlay.supperDate ??
                undefined) as unknown as HostingOverviewDto['supperDate'],
              chosenRecipeId: overlay.chosenRecipe?.id ?? null,
              shortlist: overlay.chosenRecipe
                ? [
                    {
                      recipeId: overlay.chosenRecipe.id,
                      title: overlay.chosenRecipe.name,
                      heroUrl: overlay.chosenRecipe.image ?? null,
                      ingredientLines: [],
                      voteCount: 0,
                    },
                  ]
                : [],
              tally: [],
              myVotes: {},
              participants: [],
              headcount: overlay.headcount ?? 1,
              portions: overlay.headcount ?? 1,
              version: 1,
              canShare: false,
            }
          }
          onClose={closeOverlay}
          onCancelled={closeOverlay}
        />
      )}

      {overlay.kind === 'hostingFindDate' && (
        <HostingFindDateSheet
          isOpen
          occasionId={overlay.occasionId}
          occasionTitle={overlay.occasionTitle}
          currentDate={overlay.currentDate}
          weekOffset={currentWeekOffset}
          referenceWeekStartDate={resolvedReferenceWeekStartDate}
          initialTargetDate={overlay.initialTargetDate ?? null}
          onClose={() =>
            overlay.returnToOverview
              ? openHostingOverview({ occasionId: overlay.occasionId })
              : closeOverlay()
          }
          onMoved={async (result) => {
            await useWeekStore.getState().init?.(currentWeekOffset, resolvedReferenceWeekStartDate);
            if (overlay.returnToOverview) {
              openHostingOverview({
                occasionId: String(result.overview.id ?? overlay.occasionId),
                initialOverview: result.overview,
              });
            } else {
              closeOverlay();
            }
          }}
        />
      )}

      {overlay.kind === 'hostingChangeDish' && (
        <HostingChangeDishSheet
          occasionId={overlay.occasionId}
          occasionTitle={overlay.occasionTitle}
          currentRecipeId={overlay.currentRecipeId}
          onClose={() =>
            overlay.returnToOverview
              ? openHostingOverview({ occasionId: overlay.occasionId })
              : closeOverlay()
          }
          onChanged={(updated) => {
            if (overlay.returnToOverview) {
              openHostingOverview({
                occasionId: String(updated.id ?? overlay.occasionId),
                initialOverview: updated,
              });
            } else {
              closeOverlay();
            }
          }}
        />
      )}
    </>
  );
}
