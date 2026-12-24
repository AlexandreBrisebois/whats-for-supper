'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { requestPortionsDeparture } from '@/lib/planner/portionsNavigation';
import { Home, UserCircle, BookOpen, Calendar, Compass, Check, LucideIcon } from 'lucide-react';
import type { Route } from 'next';

import { ROUTES } from '@/lib/constants/routes';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { absoluteMonday } from '@/lib/deployment-calendar';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore } from '@/store/weekStore';
import { useFamily } from '@/hooks/useFamily';
import { useHandoffLock } from '@/lib/discovery/passThePhone';
import { t } from '@/locales';
import { useLocale } from './LocaleProvider';
import { NavigationHandoffDock } from './NavigationHandoffDock';

interface NavItem {
  href: Route;
  label: string;
  icon: LucideIcon;
  isPrimary?: boolean;
}

interface NavigationProps {
  className?: string;
}

export function Navigation({ className = '' }: NavigationProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale } = useLocale();
  const { session } = useDiscoveryStore();
  const { selectedFamilyMemberId } = useFamily();
  const handoffLock = useHandoffLock();
  const prefetchedRef = useRef(new Set<string>());
  const prefetchRoute = (href: Route) => {
    if (prefetchedRef.current.has(href)) return;
    prefetchedRef.current.add(href);
    router.prefetch(href);
  };

  const converged = session?.phase === 'converged' && Boolean(session.roundId);
  const convergedMonday = converged ? absoluteMonday(session?.weekStartDate) : null;
  const memberHasPendingDiscovery = Boolean(
    selectedFamilyMemberId &&
    session?.phase === 'collecting' &&
    session.pendingDiscoveryMemberIds?.some(
      (id) => id.toLowerCase() === selectedFamilyMemberId.toLowerCase()
    )
  );
  const collecting = memberHasPendingDiscovery && pathname !== ROUTES.DISCOVERY;
  const weekDays = useWeekStore((s) => s.pinnedCurrentWeek?.days ?? s.schedule);
  const hasPlannedSupper = weekDays.some((day) => day.plan && day.plan.kind !== 'empty');
  const elevateDiscoverySunlight =
    !converged && (session?.phase === 'collecting' || !hasPlannedSupper);
  const convergedHref = convergedMonday
    ? (`/planner?${new URLSearchParams({ weekOffset: '0', referenceWeekStartDate: convergedMonday })}` as Route)
    : (ROUTES.DISCOVERY as Route);

  const phase = session?.phase;
  const [observedPhase, setObservedPhase] = useState(phase);
  const [arrived, setArrived] = useState(false);
  if (observedPhase !== phase) {
    setObservedPhase(phase);
    setArrived(
      phase === 'converged' && (observedPhase === 'collecting' || observedPhase === 'unowned')
    );
  }

  const navItems: NavItem[] = [
    { href: ROUTES.HOME as Route, label: t('navigation.home', 'Home', locale), icon: Home },
    {
      href: '/recipes' as Route,
      label: t('navigation.recipes', 'Recipes', locale),
      icon: BookOpen,
    },
    {
      href: ROUTES.DISCOVERY as Route,
      label: converged
        ? t('navigation.menuReady', "Menu's in", locale)
        : t('navigation.discover', 'Discovery', locale),
      icon: converged ? Check : Compass,
      isPrimary: true,
    },
    {
      href: ROUTES.PLANNER as Route,
      label: t('navigation.planner', 'Planner', locale),
      icon: Calendar,
    },
    {
      href: ROUTES.PROFILE as Route,
      label: t('navigation.profile', 'Profile', locale),
      icon: UserCircle,
    },
  ];

  if (handoffLock) {
    return (
      <NavigationHandoffDock
        handoffLock={handoffLock}
        memberHasPendingDiscovery={memberHasPendingDiscovery}
        className={className}
      />
    );
  }

  return (
    <nav
      data-testid="app-bottom-navigation"
      className={[
        'fixed bottom-0 left-0 right-0 z-30 flex items-end justify-around pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-1 glass-nav md:bottom-[calc(1rem+env(safe-area-inset-bottom))] md:left-1/2 md:right-auto md:w-[min(calc(100vw-2rem),36rem)] md:-translate-x-1/2 md:rounded-full md:border md:border-chrome-line md:px-4 md:pb-1.5 md:pt-1.5',
        className,
      ].join(' ')}
    >
      {navItems.map((item) => {
        const active = pathname === item.href;
        const Icon = item.icon;

        if (item.isPrimary) {
          const target = converged ? convergedHref : item.href;
          const primaryActive = pathname === ROUTES.DISCOVERY;
          return (
            <Link
              key={item.href}
              href={target}
              prefetch={false}
              onPointerEnter={() => prefetchRoute(target)}
              onTouchStart={() => prefetchRoute(target)}
              onFocus={() => prefetchRoute(target)}
              onNavigate={(event) => {
                if (converged && convergedMonday) {
                  event.preventDefault();
                  const go = () => {
                    usePlannerStore.getState().setActiveTab('planner');
                    router.push(target);
                  };
                  if (!requestPortionsDeparture(go)) go();
                  return;
                }
                if (requestPortionsDeparture(() => router.push(target))) event.preventDefault();
              }}
              aria-label={
                converged
                  ? t('navigation.menuReadyAria', "Menu's in — open meal plan matches", locale)
                  : collecting
                    ? t('navigation.discoverVotingAria', 'Discovery — family is voting', locale)
                    : undefined
              }
              data-testid={`nav-item-${item.href.replace('/', '') || 'home'}`}
              className="relative -top-3 flex min-h-12 min-w-12 flex-col items-center justify-center gap-1 transition-transform hover:scale-105 active:scale-95 z-40 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
              aria-current={primaryActive ? 'page' : undefined}
            >
              <div
                className={[
                  'relative flex h-16 w-16 items-center justify-center rounded-full ring-4 ring-cream-100',
                  converged
                    ? 'bg-garden-fill text-white border border-garden-fill-deep shadow-sm'
                    : elevateDiscoverySunlight
                      ? 'bg-ochre-100 text-sunlight-ink border border-sunlight-line shadow-ochre-floating'
                      : primaryActive
                        ? 'bg-terracotta-50 text-hearth-ink border border-hearth-line shadow-sm'
                        : 'bg-white text-ink-body border border-chrome-line shadow-sm',
                  collecting ? 'animate-pulse-ochre' : '',
                  converged && arrived ? 'animate-arrive-garden' : '',
                ].join(' ')}
              >
                <Icon size={28} strokeWidth={2.5} aria-hidden="true" />
              </div>
              <span
                className={[
                  'min-w-0 text-center text-xs font-semibold leading-tight',
                  converged
                    ? 'text-garden-ink'
                    : elevateDiscoverySunlight
                      ? 'text-sunlight-ink'
                      : primaryActive
                        ? 'text-hearth-ink'
                        : 'text-ink-muted',
                ].join(' ')}
              >
                {item.label}
              </span>
            </Link>
          );
        }

        return (
          <Link
            key={item.href}
            href={item.href}
            prefetch={false}
            onPointerEnter={() => prefetchRoute(item.href)}
            onTouchStart={() => prefetchRoute(item.href)}
            onFocus={() => prefetchRoute(item.href)}
            onNavigate={(event) => {
              if (requestPortionsDeparture(() => router.push(item.href))) event.preventDefault();
            }}
            data-testid={`nav-item-${item.href.replace('/', '') || 'home'}`}
            className={[
              'flex flex-1 min-h-12 min-w-12 flex-col items-center justify-center gap-1 py-1 text-xs font-semibold leading-tight z-40 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body',
              active ? 'text-hearth-ink' : 'text-ink-muted hover:text-hearth-ink',
            ].join(' ')}
            aria-current={active ? 'page' : undefined}
          >
            <div className="relative">
              <Icon size={24} strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
            </div>
            <span className="min-w-0 text-center">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
