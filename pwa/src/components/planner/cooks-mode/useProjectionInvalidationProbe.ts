import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { getIngredientProjection } from '@/lib/api/recipes';
import type { IngredientContext } from '@/lib/api/recipes';
import type { IngredientProjection } from '@/lib/api/generated/models';
import { subscribeIngredientProjectionInvalidation } from '@/lib/ingredient-projection-invalidation';
import type { ProjectionReadState, QuantityNoticeState } from './types';

export interface UseProjectionInvalidationProbeOptions {
  contextKey: string | null;
  projection: IngredientProjection | undefined;
  appliedProjection: RefObject<IngredientProjection | undefined>;
  quantityRequest: RefObject<number>;
  quantityRefreshInFlight: RefObject<boolean>;
  gathered: Record<string, boolean>;
  currentStep: number;
  isEditing: boolean;
  setProjectionRead: Dispatch<SetStateAction<ProjectionReadState | null>>;
  setQuantityNotice: Dispatch<SetStateAction<QuantityNoticeState | null>>;
}

function readDocumentScrollTop(): number {
  if (typeof window !== 'undefined' && window.scrollY > 0) return window.scrollY;
  if (typeof document !== 'undefined') {
    return Math.max(
      document.scrollingElement?.scrollTop ?? 0,
      document.documentElement?.scrollTop ?? 0,
      document.body?.scrollTop ?? 0
    );
  }
  return 0;
}

function isAnyCookingSurfaceScrolled(
  instructionScrollElement: HTMLDivElement | null,
  baselineDocumentScrollTop: number
): boolean {
  if ((instructionScrollElement?.scrollTop ?? 0) > 0) return true;
  if (Math.abs(readDocumentScrollTop() - baselineDocumentScrollTop) > 0) return true;
  if (typeof document !== 'undefined') {
    const spreadIngredients = document.querySelector<HTMLElement>(
      '[data-testid="cooks-mode-spread-ingredients"]'
    );
    if ((spreadIngredients?.scrollTop ?? 0) > 0) return true;
    const sheetScroll = document.querySelector<HTMLElement>(
      '[data-testid="cooks-mode-ingredients-sheet"] [data-testid="cooks-mode-ingredients-sheet-scroll"]'
    );
    if ((sheetScroll?.scrollTop ?? 0) > 0) return true;
  }
  return false;
}

export function useProjectionInvalidationProbe(
  instructionScrollRef: RefObject<HTMLDivElement | null>,
  {
    contextKey,
    projection,
    appliedProjection,
    quantityRequest,
    quantityRefreshInFlight,
    gathered,
    currentStep,
    isEditing,
    setProjectionRead,
    setQuantityNotice,
  }: UseProjectionInvalidationProbeOptions
) {
  const quantityInvalidated = useRef(false);
  const gatheredRef = useRef(gathered);
  const currentStepRef = useRef(currentStep);
  const isEditingRef = useRef(isEditing);

  useLayoutEffect(() => {
    gatheredRef.current = gathered;
    currentStepRef.current = currentStep;
    isEditingRef.current = isEditing;
  }, [gathered, currentStep, isEditing]);

  const probeRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    if (!contextKey) {
      probeRef.current = null;
      return;
    }
    let active = true;
    let probeRequest = 0;
    const baselineDocumentScrollTop = readDocumentScrollTop();
    const [id, context] = JSON.parse(contextKey) as [string, IngredientContext];
    const probe = async () => {
      if (!appliedProjection.current || quantityRefreshInFlight.current) {
        quantityInvalidated.current = true;
        return;
      }
      quantityInvalidated.current = false;
      const wasScrolledAtStart = isAnyCookingSurfaceScrolled(
        instructionScrollRef.current,
        baselineDocumentScrollTop
      );
      const generation = quantityRequest.current;
      const probeGeneration = ++probeRequest;
      try {
        const current = await getIngredientProjection(id, context);
        if (!active || generation !== quantityRequest.current || probeGeneration !== probeRequest)
          return;
        const hasCookingProgress =
          Object.values(gatheredRef.current).some(Boolean) ||
          currentStepRef.current > 0 ||
          isEditingRef.current ||
          wasScrolledAtStart ||
          isAnyCookingSurfaceScrolled(instructionScrollRef.current, baselineDocumentScrollTop);
        const changed =
          current.version !== appliedProjection.current!.version ||
          current.contentRevision !== appliedProjection.current!.contentRevision;
        if (!changed || !hasCookingProgress) {
          setProjectionRead({ key: contextKey, data: current });
          setQuantityNotice({ key: contextKey, error: false, available: false });
        } else {
          setQuantityNotice({ key: contextKey, error: false, available: true });
        }
      } catch {
        if (active && generation === quantityRequest.current && probeGeneration === probeRequest)
          setQuantityNotice((previous) => ({
            key: contextKey,
            error: true,
            available: Boolean(previous?.key === contextKey && previous.available),
          }));
      }
    };
    probeRef.current = probe;
    const unsubscribe = subscribeIngredientProjectionInvalidation(context, () => void probe());
    if (quantityInvalidated.current) void probe();
    return () => {
      active = false;
      probeRef.current = null;
      unsubscribe();
    };
  }, [
    contextKey,
    instructionScrollRef,
    appliedProjection,
    quantityRequest,
    quantityRefreshInFlight,
    setProjectionRead,
    setQuantityNotice,
  ]);

  useEffect(() => {
    if (projection && quantityInvalidated.current) void probeRef.current?.();
  }, [projection]);
}
