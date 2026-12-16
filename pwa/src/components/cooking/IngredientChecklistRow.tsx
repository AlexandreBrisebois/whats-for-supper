'use client';

import { Check } from 'lucide-react';
import type { ChecklistItemLike } from '@/lib/cooking/ingredientChecklist';

export interface IngredientChecklistRowProps {
  text: string;
  checked: boolean;
  onToggle: () => void;
}

export function IngredientChecklistRow({ text, checked, onToggle }: IngredientChecklistRowProps) {
  return (
    <button
      type="button"
      role="checkbox"
      data-testid="ingredient-toggle"
      aria-checked={checked}
      onClick={onToggle}
      className="group flex min-h-12 w-full min-w-0 items-center gap-3 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
    >
      <div
        aria-hidden="true"
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
          checked
            ? 'border border-garden-fill bg-garden-fill text-white'
            : 'border-[1.5px] border-chrome-line bg-white group-hover:border-icon-affordance'
        }`}
      >
        {checked ? <Check size={12} strokeWidth={3.5} /> : null}
      </div>
      <span className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-ink-body">
        {text}
      </span>
    </button>
  );
}

export interface FlatIngredientChecklistProps {
  items: readonly ChecklistItemLike[];
  gathered: Record<string, boolean>;
  onToggle: (key: string) => void;
  className?: string;
}

export function FlatIngredientChecklist({
  items,
  gathered,
  onToggle,
  className,
}: FlatIngredientChecklistProps) {
  return (
    <div
      className={`min-w-0 divide-y divide-chrome-line border-b border-chrome-line last:border-b-0 ${className ?? ''}`.trim()}
    >
      {items.map((item) => (
        <IngredientChecklistRow
          key={item.key}
          text={item.text}
          checked={Boolean(gathered[item.key])}
          onToggle={() => onToggle(item.key)}
        />
      ))}
    </div>
  );
}
