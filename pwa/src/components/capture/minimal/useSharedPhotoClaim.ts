'use client';

import { useEffect, useRef, useState } from 'react';
import { claimSharedPhotos, discardSharedPhotos } from '@/lib/pdfShare';
import { t } from '@/locales';

interface UseSharedPhotoClaimOptions {
  photoShareToken: string | null;
  photoShareErrorParam: string | null;
  preparedOnly: boolean;
  locale: 'en' | 'fr';
  addImage: (file: File) => void;
  onCleanUrl: () => void;
}

export function useSharedPhotoClaim({
  photoShareToken,
  photoShareErrorParam,
  preparedOnly,
  locale,
  addImage,
  onCleanUrl,
}: UseSharedPhotoClaimOptions) {
  const processedTokenRef = useRef<string | null>(null);
  const [photoShareError, setPhotoShareError] = useState<string | null>(() =>
    !preparedOnly && photoShareErrorParam
      ? t(
          'capture.photoShareRestart',
          'Couldn’t load the shared photo. Choose or share it again.',
          locale
        )
      : null
  );

  useEffect(() => {
    if (!photoShareToken || processedTokenRef.current === photoShareToken) return;
    processedTokenRef.current = photoShareToken;

    if (preparedOnly) {
      void discardSharedPhotos(photoShareToken);
      onCleanUrl();
      return;
    }

    let active = true;
    void (async () => {
      try {
        const shared = await claimSharedPhotos(photoShareToken);
        if (!active) return;
        if (!shared || shared.files.length === 0) {
          throw new Error('Share expired.');
        }
        shared.files.forEach((file) => addImage(file));
        setPhotoShareError(null);
      } catch {
        if (active) {
          setPhotoShareError(
            t(
              'capture.photoShareRestart',
              'Couldn’t load the shared photo. Choose or share it again.',
              locale
            )
          );
        }
      } finally {
        if (active) {
          onCleanUrl();
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [photoShareToken, preparedOnly, locale, addImage, onCleanUrl]);

  return {
    photoShareError,
    clearPhotoShareError: () => setPhotoShareError(null),
  };
}
