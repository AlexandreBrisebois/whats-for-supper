'use client';

import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { usePrefersReducedMotion } from '@/components/ui/PivotSheetShell';
import { cn } from '@/lib/utils';
import { t } from '@/locales';

export interface HostingFullScreenShellProps {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  pending?: boolean;
  childOverlayOpen?: boolean;
  zIndexClass?: string;
  panelTestId: string;
  headerTestId: string;
  closeTestId: string;
  footerTestId?: string;
  footer?: ReactNode;
  fillBody?: boolean;
  children: ReactNode;
}

/**
 * Full-viewport modal dialog shell for mobile-first hosting host flows,
 * providing a sticky header, scrollable content area, optional sticky footer,
 * Escape dismissal, Tab focus trapping, and focus restoration.
 */
export function HostingFullScreenShell({
  title,
  subtitle,
  onClose,
  pending = false,
  childOverlayOpen = false,
  zIndexClass = 'z-[80]',
  panelTestId,
  headerTestId,
  closeTestId,
  footerTestId,
  footer,
  fillBody = false,
  children,
}: HostingFullScreenShellProps) {
  const reducedMotion = usePrefersReducedMotion();
  const titleId = useId();
  const subtitleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (previous?.isConnected) {
        previous.focus();
      }
    };
  }, []);

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !pending && !childOverlayOpen) {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = panelRef.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'
    );
    if (!controls?.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <motion.div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={subtitle ? `${titleId} ${subtitleId}` : titleId}
      aria-busy={pending}
      data-testid={panelTestId}
      onKeyDown={handleDialogKeyDown}
      initial={reducedMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.18, ease: 'easeOut' }}
      className={cn(
        'fixed inset-0 flex h-dvh w-full flex-col overflow-hidden bg-cream overscroll-contain',
        zIndexClass
      )}
    >
      <header
        data-testid={headerTestId}
        className="sticky top-0 z-10 shrink-0 border-b border-chrome-line bg-cream/95 px-3 min-[360px]:px-4 py-3 backdrop-blur-sm pt-[max(0.75rem,env(safe-area-inset-top))]"
      >
        <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h1
              id={titleId}
              className="break-words [overflow-wrap:anywhere] font-heading text-base font-extrabold leading-tight text-hearth-ink"
            >
              {title}
            </h1>
            {subtitle && (
              <div
                id={subtitleId}
                className="mt-0.5 break-words [overflow-wrap:anywhere] text-xs font-medium leading-tight text-ink-muted"
              >
                {subtitle}
              </div>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            disabled={pending}
            onClick={pending ? undefined : onClose}
            data-testid={closeTestId}
            aria-label={t('common.close', 'Close')}
            title={t('common.close', 'Close')}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-muted hover:bg-charcoal-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-40 transition-colors motion-reduce:transition-none"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div
        className={cn(
          'min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 min-[360px]:px-4 py-4',
          fillBody && 'flex flex-col'
        )}
      >
        <div className={cn('mx-auto w-full max-w-lg', fillBody && 'flex min-h-0 flex-1 flex-col')}>
          {children}
        </div>
      </div>

      {footer && (
        <footer
          data-testid={footerTestId}
          className="sticky bottom-0 z-10 shrink-0 border-t border-chrome-line bg-cream/95 px-3 min-[360px]:px-4 py-3 backdrop-blur-sm pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <div className="mx-auto w-full max-w-lg">{footer}</div>
        </footer>
      )}
    </motion.div>
  );
}
