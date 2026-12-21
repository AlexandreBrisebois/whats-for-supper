'use client';

import { useState, useCallback } from 'react';

import { createRecipe } from '@/lib/api/recipes';
import type { CapturePace } from '@/lib/api/settings';
import { validateImage, validateImageCount } from '@/lib/imageUtils';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export type CaptureRating = 0 | 1 | 2 | 3;

export interface UseCaptureReturn {
  images: File[];
  selectedDishPhotoIndex: number | null;
  rating: CaptureRating;
  notes: string;
  isSubmitting: boolean;
  error: string | null;
  addImage: (file: File) => void;
  removeImage: (index: number) => void;
  setSelectedDishPhotoIndex: (index: number | null) => void;
  setNotes: (notes: string) => void;
  setRating: (rating: CaptureRating) => void;
  submitRecipe: (processingPace?: CapturePace) => Promise<string | null>;
  submitUrl: (url: string, processingPace?: CapturePace) => Promise<string>;
  reset: () => void;
  clearError: () => void;
}

export function useCapture(): UseCaptureReturn {
  const { locale } = useLocale();
  const [images, setImages] = useState<File[]>([]);
  const [selectedDishPhotoIndex, setSelectedDishPhotoIndex] = useState<number | null>(null);
  const [rating, setRatingState] = useState<CaptureRating>(0);
  const [notes, setNotesState] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const addImage = useCallback(
    (file: File) => {
      setError(null);
      const validation = validateImage(file);
      if (!validation.valid) {
        setError(validation.error ?? t('capture.invalidImage', 'Invalid image.', locale));
        return;
      }
      setImages((prev) => {
        const next = [...prev, file];
        const countValidation = validateImageCount(next.length);
        if (!countValidation.valid) {
          setError(countValidation.error ?? t('capture.tooManyImages', 'Too many images.', locale));
          return prev;
        }
        if (prev.length === 0) {
          setSelectedDishPhotoIndex(0);
        }
        return next;
      });
    },
    [locale]
  );

  const removeImage = useCallback((index: number) => {
    let newImages: File[] = [];
    setImages((prev) => {
      newImages = prev.filter((_, i) => i !== index);
      return newImages;
    });

    setSelectedDishPhotoIndex((prev) => {
      if (newImages.length === 0) return null;
      if (prev === null) return 0;

      if (index === prev) {
        return 0;
      }

      if (index < prev) {
        return prev - 1;
      }

      return Math.min(prev, newImages.length - 1);
    });
  }, []);

  const setSelectedDishPhotoIndexFn = useCallback((index: number | null) => {
    setSelectedDishPhotoIndex((prev) => (prev === index ? null : index));
  }, []);

  const setNotes = useCallback((newNotes: string) => {
    setNotesState(newNotes);
  }, []);

  const setRating = useCallback((r: CaptureRating) => {
    setRatingState(r);
  }, []);

  const submitRecipe = useCallback(
    async (processingPace?: CapturePace): Promise<string | null> => {
      setError(null);

      const countValidation = validateImageCount(images.length);
      if (!countValidation.valid) {
        setError(
          countValidation.error ??
            t('capture.addAtLeastOnePhoto', 'Please add at least one photo.', locale)
        );
        return null;
      }

      const finishedDishImageIndex = selectedDishPhotoIndex ?? -1;
      if (
        finishedDishImageIndex !== -1 &&
        (finishedDishImageIndex < 0 || finishedDishImageIndex >= images.length)
      ) {
        setError(
          t('capture.invalidDishPhoto', 'Invalid dish photo selection. Please try again.', locale)
        );
        return null;
      }

      if (rating < 0 || rating > 3) {
        setError(
          t(
            'capture.invalidRating',
            'Invalid rating. Please select a value between 0 and 3.',
            locale
          )
        );
        return null;
      }

      setIsSubmitting(true);
      try {
        const formData = new FormData();
        images.forEach((img) => formData.append('files', img));
        formData.append('rating', String(rating));
        formData.append('finishedDishImageIndex', String(finishedDishImageIndex));
        if (notes.trim()) {
          formData.append('notes', notes.trim());
        }
        if (processingPace) {
          formData.append('processingPace', processingPace);
        }

        const result = await createRecipe(formData);
        return result.id;
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : t('capture.saveFailed', 'Failed to save recipe. Please try again.', locale);
        setError(message);
        return null;
      } finally {
        setIsSubmitting(false);
      }
    },
    [images, rating, selectedDishPhotoIndex, notes, locale]
  );

  const submitUrl = useCallback(
    async (url: string, processingPace?: CapturePace): Promise<string> => {
      setError(null);
      setIsSubmitting(true);
      try {
        const { captureUrl } = await import('@/lib/api/recipes');
        const result = await captureUrl(
          url.trim(),
          notes.trim() || undefined,
          rating,
          processingPace
        );
        if (!result.id) {
          throw new Error(
            t('capture.urlCaptureFailed', 'Failed to capture URL. Please try again.', locale)
          );
        }
        return result.id;
      } catch {
        const message = t(
          'capture.urlCaptureFailed',
          'Failed to capture URL. Please try again.',
          locale
        );
        setError(message);
        throw new Error(message);
      } finally {
        setIsSubmitting(false);
      }
    },
    [rating, notes, locale]
  );

  const reset = useCallback(() => {
    setImages([]);
    setSelectedDishPhotoIndex(null);
    setRatingState(0);
    setNotesState('');
    setError(null);
    setIsSubmitting(false);
  }, []);

  return {
    images,
    selectedDishPhotoIndex,
    rating,
    notes,
    isSubmitting,
    error,
    addImage,
    removeImage,
    setSelectedDishPhotoIndex: setSelectedDishPhotoIndexFn,
    setNotes,
    setRating,
    submitRecipe,
    submitUrl,
    reset,
    clearError,
  };
}
