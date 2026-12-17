import { builders } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import type { CaptureActivityItem } from '../../../src/lib/api/captures';
import type { MockCommonContext } from '../context';

export type CapturePaceValue = 'fast' | 'economy';
export type CaptureIntakeKind = 'photos' | 'pdf' | 'url' | 'describe';

export interface RecordedCaptureIntake {
  kind: CaptureIntakeKind;
  processingPace: string | null;
  resolvedPace: CapturePaceValue;
  recipeId: string;
  workflowInstanceId: string;
}

export interface MockCaptureState {
  capturePace: CapturePaceValue;
  captureActivity: CaptureActivityItem[];
  recordedCaptures: RecordedCaptureIntake[];
  batchFlushCalls: number;
  heroEtags: Map<string, string>;
  heroRegenerateRequests: string[];
  recordIntake: (
    kind: CaptureIntakeKind,
    explicitPace: string | null | undefined,
    imageCount: number,
    title?: string | null
  ) => { recipeId: string; workflowInstanceId: string };
  markCaptureReady: (idOrRecipeId: string) => void;
  emitHeroUpdated: (recipeId: string, etag?: string) => Promise<void>;
}

const INTAKE_SLOTS: ReadonlyArray<{ recipeId: string; workflowInstanceId: string }> = [
  {
    recipeId: MOCK_IDS.RECIPE_LASAGNA,
    workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
  },
  {
    recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_02,
    workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_02,
  },
  {
    recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_03,
    workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_03,
  },
  {
    recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_04,
    workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_04,
  },
];

export function createCaptureState(ctx: MockCommonContext): MockCaptureState {
  const captureActivity: CaptureActivityItem[] = structuredClone(
    ctx.recoveryOptions.captureActivity ?? []
  );
  const recordedCaptures: RecordedCaptureIntake[] = [];
  const heroEtags = new Map<string, string>();
  const heroRegenerateRequests: string[] = [];

  const state: MockCaptureState = {
    capturePace: ctx.recoveryOptions.capturePace ?? 'economy',
    captureActivity,
    recordedCaptures,
    batchFlushCalls: 0,
    heroEtags,
    heroRegenerateRequests,

    recordIntake: (kind, explicitPace, imageCount, title) => {
      const slot =
        INTAKE_SLOTS[Math.min(recordedCaptures.length, INTAKE_SLOTS.length - 1)] ??
        INTAKE_SLOTS[0]!;
      const resolvedPace: CapturePaceValue =
        explicitPace === 'fast' || explicitPace === 'economy' ? explicitPace : state.capturePace;

      recordedCaptures.push({
        kind,
        processingPace: explicitPace ?? null,
        resolvedPace,
        recipeId: slot.recipeId,
        workflowInstanceId: slot.workflowInstanceId,
      });

      const sourceType = kind === 'describe' ? 'description' : kind === 'pdf' ? 'photos' : kind;
      const sourceWorkflowId =
        kind === 'url' ? 'url-import' : kind === 'describe' ? 'goto-synthesis' : 'recipe-import';

      const existingIdx = captureActivity.findIndex(
        (item) =>
          item.workflowInstanceId === slot.workflowInstanceId || item.id === slot.workflowInstanceId
      );
      const nextItem = builders.captureActivityItem({
        id: slot.workflowInstanceId,
        workflowInstanceId: slot.workflowInstanceId,
        recipeId: slot.recipeId,
        stage: resolvedPace === 'economy' ? 'queued_batch' : 'preparing',
        batchSubstate: resolvedPace === 'economy' ? 'collecting' : null,
        canProcessNow: resolvedPace === 'economy',
        imageCount,
        title: title?.trim() || `Captured Recipe ${recordedCaptures.length}`,
        sourceWorkflowId,
        sourceType,
        stepName: resolvedPace === 'economy' ? null : 'extract_recipe',
        stepLabel: resolvedPace === 'economy' ? null : 'Reading recipe',
        isReady: false,
      });

      if (existingIdx >= 0) {
        captureActivity[existingIdx] = nextItem;
      } else {
        captureActivity.push(nextItem);
      }

      return slot;
    },

    markCaptureReady: (idOrRecipeId) => {
      for (let i = captureActivity.length - 1; i >= 0; i--) {
        const item = captureActivity[i];
        if (
          item &&
          (item.id === idOrRecipeId ||
            item.workflowInstanceId === idOrRecipeId ||
            item.recipeId === idOrRecipeId)
        ) {
          captureActivity.splice(i, 1);
        }
      }
    },

    emitHeroUpdated: async (recipeId, etag) => {
      const nextEtag = etag ?? `"hero-v${heroEtags.size + 2}"`;
      heroEtags.set(recipeId, nextEtag);
      const payload = {
        type: 'hero_updated',
        recipeId,
        etag: nextEtag,
        updatedAt: new Date().toISOString(),
      };
      await ctx.page.evaluate((data) => {
        const source = (window as unknown as Record<string, EventSource>).__sseSource;
        if (!source) throw new Error('__sseSource not found — useScheduleStream not mounted yet');
        source.dispatchEvent(new MessageEvent('hero_updated', { data: JSON.stringify(data) }));
      }, payload);
    },
  };

  return state;
}
