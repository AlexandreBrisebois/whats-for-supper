import {
  useRef,
  useState,
  useEffect,
  useMemo,
  type ChangeEvent,
  type DragEvent,
  type MutableRefObject,
} from 'react';
import { useCaptureStore } from '@/store/captureStore';
import type { CapturePace } from '@/lib/api/settings';
import type { Locale } from '@/lib/i18n';
import { t } from '@/locales';

const PHOTO_UPLOAD_OVERLAY_DELAY_MS = 800;

function buildPhotoEntries(images: File[]) {
  const counts = new Map<string, number>();
  return images.map((file) => {
    const base = `${file.name}:${file.size}:${file.type}`;
    const occ = counts.get(base) ?? 0;
    counts.set(base, occ + 1);
    return { file, key: `${base}#${occ}` };
  });
}

interface UsePhotoCaptureFlowOptions {
  locale: Locale;
  mode?: string;
  preparedOnly: boolean;
  isGoto: boolean;
  bundlePickerRequested: MutableRefObject<boolean>;
  images: File[];
  addImage: (file: File) => void;
  isSubmitting: boolean;
  submitRecipe: (processingPace?: CapturePace) => Promise<string | null>;
  processingPace: CapturePace;
  appendGotoItem: (description: string, recipeId: string | undefined) => Promise<void>;
  returnTarget: string;
  onNavigate: (target: string) => void;
}

export function usePhotoCaptureFlow({
  locale,
  mode,
  preparedOnly,
  isGoto,
  bundlePickerRequested,
  images,
  addImage,
  isSubmitting,
  submitRecipe,
  processingPace,
  appendGotoItem,
  returnTarget,
  onNavigate,
}: UsePhotoCaptureFlowOptions) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const photoSubmitLockRef = useRef(false);
  const photoUploadOverlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const photoUrlsRef = useRef<Map<string, string>>(new Map());

  const [isPhotoSubmitPending, setIsPhotoSubmitPending] = useState(false);
  const [showPhotoUploadOverlay, setShowPhotoUploadOverlay] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [photoUrlMap, setPhotoUrlMap] = useState<Record<string, string>>({});

  const photoEntries = useMemo(() => buildPhotoEntries(images), [images]);

  useEffect(() => {
    const currentMap = photoUrlsRef.current;
    const nextKeys = new Set(photoEntries.map((entry) => entry.key));
    let changed = currentMap.size !== nextKeys.size;

    for (const [key, url] of Array.from(currentMap.entries())) {
      if (!nextKeys.has(key)) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
        currentMap.delete(key);
        changed = true;
      }
    }

    for (const { file, key } of photoEntries) {
      if (!currentMap.has(key)) {
        currentMap.set(key, URL.createObjectURL(file));
        changed = true;
      }
    }

    if (changed) {
      setPhotoUrlMap(Object.fromEntries(currentMap));
    }
  }, [photoEntries]);

  useEffect(() => {
    const currentMap = photoUrlsRef.current;
    return () => {
      for (const url of currentMap.values()) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
      currentMap.clear();
    };
  }, []);

  useEffect(() => {
    if (!isPhotoSubmitPending) {
      if (photoUploadOverlayTimerRef.current) {
        clearTimeout(photoUploadOverlayTimerRef.current);
        photoUploadOverlayTimerRef.current = null;
      }
      return;
    }

    photoUploadOverlayTimerRef.current = setTimeout(() => {
      setShowPhotoUploadOverlay(true);
      photoUploadOverlayTimerRef.current = null;
    }, PHOTO_UPLOAD_OVERLAY_DELAY_MS);

    return () => {
      if (photoUploadOverlayTimerRef.current) {
        clearTimeout(photoUploadOverlayTimerRef.current);
        photoUploadOverlayTimerRef.current = null;
      }
    };
  }, [isPhotoSubmitPending]);

  useEffect(() => {
    if (mode === 'photo' && !preparedOnly && !bundlePickerRequested.current) {
      fileInputRef.current?.click();
    }
  }, [mode, preparedOnly, bundlePickerRequested]);

  const handleCapture = () => {
    fileInputRef.current?.click();
  };

  const handleGallery = () => {
    galleryInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    files.forEach((file) => addImage(file));
    e.target.value = '';
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      files.forEach((file) => {
        if (file.type.startsWith('image/')) {
          addImage(file);
        }
      });
    }
  };

  const handleSave = async () => {
    if (photoSubmitLockRef.current || isPhotoSubmitPending || isSubmitting) {
      return;
    }

    photoSubmitLockRef.current = true;
    setShowPhotoUploadOverlay(false);
    setIsPhotoSubmitPending(true);
    try {
      const id = await submitRecipe(processingPace);
      if (id) {
        if (isGoto) {
          await appendGotoItem(t('capture.gotoCapturedRecipe', 'Your captured recipe', locale), id);
        }
        useCaptureStore.getState().addPending({ recipeId: id });
        onNavigate(returnTarget);
      }
    } finally {
      photoSubmitLockRef.current = false;
      setShowPhotoUploadOverlay(false);
      setIsPhotoSubmitPending(false);
    }
  };

  return {
    fileInputRef,
    galleryInputRef,
    photoEntries,
    photoUrlMap,
    isPhotoSubmitPending,
    showPhotoUploadOverlay,
    isDragging,
    handleCapture,
    handleGallery,
    handleFileChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleSave,
  };
}
