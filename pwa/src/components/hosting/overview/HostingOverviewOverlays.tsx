'use client';

import type { HostingOverviewDto } from '@/lib/api/hosting';
import { civilDate } from '@/lib/deployment-calendar';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { HostingCancelConfirmDialog } from '../HostingCancelConfirmDialog';
import { HostingChooseWinnerDialog } from '../HostingChooseWinnerDialog';
import { HostingFamilyVoteSheet } from '../HostingFamilyVoteSheet';
import { HostingFindDateSheet } from '../HostingFindDateSheet';
import type { ChooseTargetDish } from './types';

interface HostingOverviewOverlaysProps {
  occasionId: string;
  overview: HostingOverviewDto | null;
  weekOffset: number;
  referenceWeekStartDate?: string | null;
  findDateOpen: boolean;
  hasCustomFindNewDate: boolean;
  voteSheetOpen: boolean;
  chooseTarget: ChooseTargetDish | null;
  cancelDialogOpen: boolean;
  onCloseFindDate: () => void;
  onCloseVoteSheet: () => void;
  onCloseChooseTarget: () => void;
  onCloseCancelDialog: () => void;
  onUpdatedOverview: (updated: HostingOverviewDto) => void;
  onRefreshOverview: () => Promise<void>;
  onCancelled?: () => void;
  onCloseSheet: () => void;
}

export function HostingOverviewOverlays({
  occasionId,
  overview,
  weekOffset,
  referenceWeekStartDate,
  findDateOpen,
  hasCustomFindNewDate,
  voteSheetOpen,
  chooseTarget,
  cancelDialogOpen,
  onCloseFindDate,
  onCloseVoteSheet,
  onCloseChooseTarget,
  onCloseCancelDialog,
  onUpdatedOverview,
  onRefreshOverview,
  onCancelled,
  onCloseSheet,
}: HostingOverviewOverlaysProps) {
  if (!overview) return null;

  return (
    <>
      {findDateOpen && !hasCustomFindNewDate && (
        <HostingFindDateSheet
          isOpen
          occasionId={String(overview.id ?? occasionId)}
          occasionTitle={overview.title}
          currentDate={civilDate(overview.supperDate) ?? ''}
          weekOffset={weekOffset}
          referenceWeekStartDate={referenceWeekStartDate}
          onClose={onCloseFindDate}
          onMoved={(result) => {
            onCloseFindDate();
            onUpdatedOverview(result.overview);
          }}
        />
      )}

      {voteSheetOpen && (
        <HostingFamilyVoteSheet
          isOpen
          overview={overview}
          onClose={onCloseVoteSheet}
          onUpdated={onUpdatedOverview}
        />
      )}

      {chooseTarget && (
        <HostingChooseWinnerDialog
          isOpen
          overview={overview}
          dish={chooseTarget}
          onClose={onCloseChooseTarget}
          onSuccess={(updated) => {
            onCloseChooseTarget();
            onUpdatedOverview(updated);
          }}
          onConflictRefresh={async () => {
            await onRefreshOverview();
            await syncHostingWeek([overview.supperDate], occasionId);
          }}
        />
      )}

      {cancelDialogOpen && (
        <HostingCancelConfirmDialog
          isOpen
          overview={overview}
          onClose={onCloseCancelDialog}
          onCancelled={() => {
            onCloseCancelDialog();
            if (onCancelled) {
              onCancelled();
            } else {
              onCloseSheet();
            }
          }}
          onConflictRefresh={async () => {
            await onRefreshOverview();
            await syncHostingWeek([overview.supperDate], occasionId);
          }}
        />
      )}
    </>
  );
}
