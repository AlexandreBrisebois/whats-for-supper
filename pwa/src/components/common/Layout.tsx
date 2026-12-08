import { Suspense, type ReactNode } from 'react';

import { IdentityHint } from '@/components/identity/IdentityHint';
import { DemoContext } from '@/components/identity/DemoContext';
import { Header } from './Header';
import { Navigation } from './Navigation';
import { BackgroundBlobs } from '../ui/BackgroundBlobs';

interface LayoutProps {
  children: ReactNode;
  /** Page title shown in the Header */
  title?: string;
  /** Optional action element rendered on the left of the Header */
  leftAction?: ReactNode;
  /** Optional action element rendered on the right of the Header */
  rightAction?: ReactNode;
  /** Whether to hide the bottom navigation (e.g. for modal screens) */
  hideNavigation?: boolean;
  /** Whether to hide the top header */
  hideHeader?: boolean;
  /** Whether the main content should be full-width without default padding/max-width */
  isFluid?: boolean;
  /** Additional classes for the main element */
  mainClassName?: string;
  /** Additional classes for the root container */
  className?: string;
  /** Whether to show animated background blobs */
  showBackgroundBlobs?: boolean;
  /** Whether to lock the root container to 100dvh with overflow-hidden for inner-scroll views */
  lockViewportHeight?: boolean;
}

export function Layout({
  children,
  title,
  leftAction,
  rightAction,
  hideNavigation = false,
  hideHeader = false,
  isFluid = false,
  mainClassName = '',
  className = '',
  showBackgroundBlobs = false,
  lockViewportHeight = false,
}: LayoutProps) {
  return (
    <div
      className={`relative flex ${lockViewportHeight ? 'h-dvh overflow-hidden' : 'min-h-dvh'} flex-col bg-cream overflow-x-hidden ${className}`}
    >
      <Suspense fallback={null}>
        <DemoContext />
      </Suspense>
      {showBackgroundBlobs && <BackgroundBlobs />}
      {hideHeader && (
        <IdentityHint appShell className="right-1 top-[calc(env(safe-area-inset-top)+1px)] z-30" />
      )}
      {/* Header */}
      {!hideHeader && <Header title={title} leftAction={leftAction} rightAction={rightAction} />}

      <main
        className={`relative flex flex-col flex-1 ${lockViewportHeight ? 'min-h-0' : ''} ${hideHeader ? 'safe-top' : ''} ${isFluid ? '' : 'px-4 py-8 md:px-6'} ${hideNavigation ? 'safe-bottom' : 'pb-[calc(6rem+env(safe-area-inset-bottom))]'} ${mainClassName}`}
      >
        <div
          className={
            isFluid
              ? `flex-1 flex flex-col ${lockViewportHeight ? 'min-h-0' : ''}`
              : 'mx-auto min-w-0 max-w-[min(100%,80rem)]'
          }
        >
          {children}
        </div>
      </main>

      {/* Mobile & Tablet Navigation */}
      {!hideNavigation && <Navigation className={hideHeader ? '' : 'md:hidden'} />}
    </div>
  );
}
