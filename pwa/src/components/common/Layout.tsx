import { Suspense, type ReactNode } from 'react';

import { IdentityHint } from '@/components/identity/IdentityHint';
import { DemoContext } from '@/components/identity/DemoContext';
import { Header } from './Header';
import { Navigation } from './Navigation';
import { BackgroundBlobs } from '../ui/BackgroundBlobs';

interface LayoutProps {
  children: ReactNode;
  title?: string;
  leftAction?: ReactNode;
  rightAction?: ReactNode;
  hideNavigation?: boolean;
  hideHeader?: boolean;
  isFluid?: boolean;
  mainClassName?: string;
  className?: string;
  showBackgroundBlobs?: boolean;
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

      {!hideNavigation && <Navigation className={hideHeader ? '' : 'md:hidden'} />}
    </div>
  );
}
