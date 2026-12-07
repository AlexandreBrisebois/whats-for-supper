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
import {
  subscribeHostingFindDateRequest,
  subscribeHostingOverviewRequest,
  type HostingOverlayState,
} from '@/lib/planner/plannerOverlay';
import { useWeekStore } from '@/store/weekStore';

interface PlannerHostingOverlaysProps {
  hostingOverlay: HostingOverlayState;
  setHostingOverlay: React.Dispatch<React.SetStateAction<HostingOverlayState>>;
  currentWeekOffset: number;
  referenceWeekStartDate: string | undefined;
  router: ReturnType<typeof useRouter>;
}

export function PlannerHostingOverlays({
  hostingOverlay,
  setHostingOverlay,
  currentWeekOffset,
  referenceWeekStartDate,
  router,
}: PlannerHostingOverlaysProps) {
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
    setHostingOverlay(
      returnHostingSheet === 'setup'
        ? { kind: 'setup', occasionId: returnHostingOccasion, supperDate: null }
        : { kind: 'overview', occasionId: returnHostingOccasion }
    );
    const cleaned = new URLSearchParams(searchParams?.toString() ?? '');
    cleaned.delete('hostingOccasion');
    cleaned.delete('hostingSheet');
    const query = cleaned.toString();
    router.replace(query ? `/planner?${query}` : '/planner');
  }, [returnHostingOccasion, returnHostingSheet, searchParams, router, setHostingOverlay]);

  useEffect(() => {
    return subscribeHostingOverviewRequest((occasionId) => {
      setHostingOverlay({ kind: 'overview', occasionId });
    });
  }, [setHostingOverlay]);

  useEffect(() => {
    return subscribeHostingFindDateRequest((request) => {
      setHostingOverlay({
        kind: 'findDate',
        occasionId: request.occasionId,
        occasionTitle: request.occasionTitle,
        currentDate: request.currentDate,
        initialTargetDate: request.targetDate ?? null,
        returnToOverview: false,
      });
    });
  }, [setHostingOverlay]);

  const resolvedReferenceWeekStartDate =
    referenceWeekStartDate ?? useWeekStore.getState().calendar?.referenceWeekStartDate;

  return (
    <>
      {hostingOverlay.kind === 'setup' && (
        <HostingSetupSheet
          isOpen
          occasionId={hostingOverlay.occasionId}
          supperDate={hostingOverlay.supperDate}
          displacedSlot={hostingOverlay.displacedSlot ?? null}
          weekOffset={currentWeekOffset}
          referenceWeekStartDate={resolvedReferenceWeekStartDate}
          onClose={() => setHostingOverlay({ kind: 'none' })}
          onSaved={(saved) =>
            setHostingOverlay({
              kind: 'overview',
              occasionId: String(saved.id),
              initialOverview: saved,
            })
          }
        />
      )}

      {hostingOverlay.kind === 'overview' && (
        <>
          <HostingOverviewSheet
            isOpen
            occasionId={hostingOverlay.occasionId}
            initialOverview={hostingOverlay.initialOverview}
            weekOffset={currentWeekOffset}
            referenceWeekStartDate={resolvedReferenceWeekStartDate}
            onClose={() => setHostingOverlay({ kind: 'none' })}
            onEdit={(overview) =>
              setHostingOverlay({
                kind: 'setup',
                occasionId: String(overview.id),
                supperDate: overview.supperDate ? String(overview.supperDate) : null,
              })
            }
            onChangeDish={(overview) =>
              setHostingOverlay({
                kind: 'changeDish',
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                currentRecipeId: overview.chosenRecipeId ? String(overview.chosenRecipeId) : null,
                returnToOverview: true,
              })
            }
            onFindNewDate={(overview) =>
              setHostingOverlay({
                kind: 'findDate',
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                currentDate: civilDate(overview.supperDate) ?? '',
                returnToOverview: true,
              })
            }
            onCancelled={() => setHostingOverlay({ kind: 'none' })}
            onInvite={(participant, overview) => {
              setInviteContext({
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                supperDate: overview.supperDate,
              });
              setHostingOverlay((current) =>
                current.kind === 'overview'
                  ? { ...current, inviteParticipant: participant }
                  : current
              );
            }}
          />
          <HostingGuestInviteDialog
            isOpen={Boolean(hostingOverlay.inviteParticipant)}
            occasionId={inviteContext?.occasionId ?? hostingOverlay.occasionId}
            occasionTitle={inviteContext?.occasionTitle ?? displayHostingTitle(null)}
            supperDate={inviteContext?.supperDate ?? ''}
            participant={hostingOverlay.inviteParticipant ?? null}
            onClose={() =>
              setHostingOverlay((current) =>
                current.kind === 'overview' ? { ...current, inviteParticipant: null } : current
              )
            }
          />
        </>
      )}

      {hostingOverlay.kind === 'cancel' && (
        <HostingCancelConfirmDialog
          isOpen
          dishes={hostingOverlay.dishes}
          overview={
            hostingOverlay.overview ?? {
              id: hostingOverlay.occasionId,
              title: hostingOverlay.title,
              status: hostingOverlay.status ?? 'open',
              supperDate: (hostingOverlay.supperDate ??
                undefined) as unknown as HostingOverviewDto['supperDate'],
              chosenRecipeId: hostingOverlay.chosenRecipe?.id ?? null,
              shortlist: hostingOverlay.chosenRecipe
                ? [
                    {
                      recipeId: hostingOverlay.chosenRecipe.id,
                      title: hostingOverlay.chosenRecipe.name,
                      heroUrl: hostingOverlay.chosenRecipe.image ?? null,
                      ingredientLines: [],
                      voteCount: 0,
                    },
                  ]
                : [],
              tally: [],
              myVotes: {},
              participants: [],
              headcount: hostingOverlay.headcount ?? 1,
              portions: hostingOverlay.headcount ?? 1,
              version: 1,
              canShare: false,
            }
          }
          onClose={() => setHostingOverlay({ kind: 'none' })}
          onCancelled={() => setHostingOverlay({ kind: 'none' })}
        />
      )}

      {hostingOverlay.kind === 'findDate' && (
        <HostingFindDateSheet
          isOpen
          occasionId={hostingOverlay.occasionId}
          occasionTitle={hostingOverlay.occasionTitle}
          currentDate={hostingOverlay.currentDate}
          weekOffset={currentWeekOffset}
          referenceWeekStartDate={resolvedReferenceWeekStartDate}
          initialTargetDate={hostingOverlay.initialTargetDate ?? null}
          onClose={() =>
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? { kind: 'overview', occasionId: hostingOverlay.occasionId }
                : { kind: 'none' }
            )
          }
          onMoved={async (result) => {
            await useWeekStore.getState().init?.(currentWeekOffset, resolvedReferenceWeekStartDate);
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? {
                    kind: 'overview',
                    occasionId: String(result.overview.id ?? hostingOverlay.occasionId),
                    initialOverview: result.overview,
                  }
                : { kind: 'none' }
            );
          }}
        />
      )}

      {hostingOverlay.kind === 'changeDish' && (
        <HostingChangeDishSheet
          occasionId={hostingOverlay.occasionId}
          occasionTitle={hostingOverlay.occasionTitle}
          currentRecipeId={hostingOverlay.currentRecipeId}
          onClose={() =>
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? { kind: 'overview', occasionId: hostingOverlay.occasionId }
                : { kind: 'none' }
            )
          }
          onChanged={(updated) => {
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? {
                    kind: 'overview',
                    occasionId: String(updated.id ?? hostingOverlay.occasionId),
                    initialOverview: updated,
                  }
                : { kind: 'none' }
            );
          }}
        />
      )}
    </>
  );
}
