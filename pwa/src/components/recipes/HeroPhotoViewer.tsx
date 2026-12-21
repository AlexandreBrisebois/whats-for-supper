'use client';

import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export interface HeroPhotoViewerProps {
  src: string;
  alt: string;
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
}

export function HeroPhotoViewer({ src, alt, onClose, returnFocus }: HeroPhotoViewerProps) {
  const { locale } = useLocale();
  const { panelRef, onKeyDown } = useDialogFocus(onClose, returnFocus);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  useOverlayBackDismiss({ onDismiss: onClose });

  return createPortal(
    <motion.div
      ref={panelRef as RefObject<HTMLDivElement>}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      data-testid="hero-photo-viewer"
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.12, ease: 'easeOut' }}
      onKeyDown={onKeyDown}
      onClick={onClose}
      className="fixed inset-0 z-[160] flex items-center justify-center bg-charcoal"
    >
      <img
        src={src}
        alt={alt}
        onError={onClose}
        data-testid="hero-photo-viewer-image"
        className="max-h-dvh w-full object-contain select-none sm:size-[min(100vw,100vh,640px)] sm:rounded-2xl"
      />
      <button
        type="button"
        data-testid="hero-photo-viewer-close"
        aria-label={t('common.close', 'Close', locale)}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        className="absolute right-3 top-[calc(0.75rem+env(safe-area-inset-top))] inline-flex h-12 w-12 items-center justify-center rounded-full border border-white/40 bg-charcoal/80 text-white shadow-md transition hover:bg-charcoal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <X size={22} aria-hidden="true" />
      </button>
    </motion.div>,
    document.body
  );
}
