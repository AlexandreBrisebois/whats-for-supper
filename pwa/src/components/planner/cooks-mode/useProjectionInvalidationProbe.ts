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

/** Subscribes to ingredient projection invalidation events and probes when safe. */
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
    const [id, context] = JSON.parse(contextKey) as [string, IngredientContext];
    const probe = async () => {
      if (!appliedProjection.current || quantityRefreshInFlight.current) {
        quantityInvalidated.current = true;
        return;
      }
      quantityInvalidated.current = false;
      // A background hint can retire another probe, but cannot supersede an
      // explicit Save or refresh. Foreground work still retires older probes.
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
          (instructionScrollRef.current?.scrollTop ?? 0) > 0;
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
