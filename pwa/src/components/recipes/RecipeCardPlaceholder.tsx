'use client';

import { UtensilsCrossed } from 'lucide-react';
import { cn } from '@/lib/utils';

interface RecipeCardPlaceholderProps {
  className?: string;
  iconSize?: number;
}

export function RecipeCardPlaceholder({ className, iconSize = 36 }: RecipeCardPlaceholderProps) {
  return (
    <div
      data-testid="recipe-card-placeholder"
      aria-hidden="true"
      className={cn(
        'flex h-full w-full items-center justify-center bg-cream text-garden-ink',
        className
      )}
    >
      <UtensilsCrossed size={iconSize} strokeWidth={1.75} aria-hidden="true" />
    </div>
  );
}
