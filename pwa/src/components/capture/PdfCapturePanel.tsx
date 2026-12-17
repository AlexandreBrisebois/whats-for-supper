'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFamilyStore } from '@/store/familyStore';
import { usePdfCaptureStore } from '@/store/pdfCaptureStore';
import { useCaptureStore } from '@/store/captureStore';
import { createPdfRecipe } from '@/lib/api/recipes';
import { claimSharedPdf, discardSharedPdf } from '@/lib/pdfShare';
import { PdfCaptureConfirmation } from './PdfCaptureConfirmation';
import { resolveSafeReturnTo } from './minimal/useMinimalCaptureController';
import { useSharedRapidCaptureSession } from './minimal/useRapidCaptureSession';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';

export function PdfCapturePanel({
  isGoto,
  resetPhotos,
  initialReturnTo,
}: {
  isGoto: boolean;
  resetPhotos: () => void;
  initialReturnTo?: string;
}) {
  const { locale } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const returnTarget = resolveSafeReturnTo(initialReturnTo ?? params.get('returnTo'));
  const session = useSharedRapidCaptureSession();
  const selection = usePdfCaptureStore((state) => state.selection);
  const memberId = useFamilyStore((state) => state.selectedFamilyMemberId);
  const [hasShareError, setHasShareError] = useState(false);
  const token = params.get('share');
  const processedToken = useRef<string | null>(null);
  const mounted = useRef(true);
  const deliveryEpoch = useRef(0);
  const currentToken = useRef(token);
  const ownedGeneration = useRef<number | undefined>(undefined);
  const previousMember = useRef(memberId);
  const navigation = params.toString();
  const previousNavigation = useRef(navigation);
  useEffect(() => {
    currentToken.current = token;
    if (selection) ownedGeneration.current = selection.generation;
  }, [token, selection]);
  const reset = useCallback(() => {
    const current = usePdfCaptureStore.getState().selection;
    if (!current || current.generation !== ownedGeneration.current) return;
    if (current?.shareToken) void discardSharedPdf(current.shareToken);
    usePdfCaptureStore.getState().reset(current?.generation);
    resetPhotos();
  }, [resetPhotos]);

  useEffect(() => {
    mounted.current = true;
    const epochRef = deliveryEpoch;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (mounted.current) return;
        epochRef.current++;
        reset();
        if (currentToken.current) void discardSharedPdf(currentToken.current);
      });
    };
  }, [reset]);
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        deliveryEpoch.current++;
        reset();
        if (token) void discardSharedPdf(token);
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, [reset, token]);
  useEffect(() => {
    if (previousMember.current !== memberId) {
      deliveryEpoch.current++;
      if (token) void discardSharedPdf(token);
    }
    previousMember.current = memberId;
    if (selection && (selection.memberId !== memberId || isGoto)) reset();
  }, [memberId, selection, isGoto, reset, token]);
  useEffect(() => {
    if (previousNavigation.current !== navigation) {
      deliveryEpoch.current++;
      reset();
      queueMicrotask(() => {
        if (mounted.current && previousNavigation.current === navigation) setHasShareError(false);
      });
    }
    previousNavigation.current = navigation;
  }, [navigation, reset]);
  useEffect(() => {
    if (!token || processedToken.current === token) return;
    processedToken.current = token;
    const epoch = deliveryEpoch.current;
    void (async () => {
      try {
        if (!memberId || isGoto) {
          await discardSharedPdf(token);
          return;
        }
        const shared = await claimSharedPdf(token);
        if (
          !mounted.current ||
          deliveryEpoch.current !== epoch ||
          currentToken.current !== token ||
          document.visibilityState === 'hidden' ||
          useFamilyStore.getState().selectedFamilyMemberId !== memberId
        )
          return;
        if (!shared) throw new Error('Share expired.');
        resetPhotos();
        usePdfCaptureStore.getState().select(shared.file, memberId, token);
        ownedGeneration.current = usePdfCaptureStore.getState().selection?.generation;
        setHasShareError(false);
      } catch {
        if (mounted.current && deliveryEpoch.current === epoch && currentToken.current === token)
          setHasShareError(true);
      }
    })();
  }, [token, memberId, isGoto, resetPhotos]);

  if (!selection)
    return hasShareError || params.get('pdfShareError') ? (
      <p data-testid="pdf-share-error" role="alert" className="text-sm font-medium text-hearth-ink">
        {t('capture.pdf.restart', 'Choose or share the PDF again.', locale)}
      </p>
    ) : null;
  if (isGoto || selection.memberId !== memberId) return null;
  const submitPdf = async (
    rating: Parameters<typeof createPdfRecipe>[1],
    notes: string,
    stayOnCapture: boolean
  ) => {
    if (!selection) return;
    const submitted = selection;
    const pace = session.processingPace;
    const id = await createPdfRecipe(submitted.file, rating, notes, submitted.memberId, pace);
    useCaptureStore.getState().addPending({ recipeId: id });
    session.recordSaved(pace, stayOnCapture);
    const current = usePdfCaptureStore.getState().selection;
    if (
      mounted.current &&
      current?.generation === submitted.generation &&
      current.memberId === useFamilyStore.getState().selectedFamilyMemberId
    ) {
      reset();
      if (!stayOnCapture) {
        router.push(returnTarget as any);
      }
    }
  };

  return (
    <PdfCaptureConfirmation
      key={selection.generation}
      file={selection.file}
      enabled
      savedCount={session.savedCount}
      isNoRush={session.isNoRush}
      showPrepareNowHint={session.showPrepareNowHint}
      onNoRushChange={session.setNoRush}
      onCancel={() => {
        session.flushIfNeeded();
        reset();
        router.push(returnTarget as any);
      }}
      onSave={(rating, notes) => submitPdf(rating, notes, false)}
      onSaveAndAddAnother={(rating, notes) => submitPdf(rating, notes, true)}
    />
  );
}
