'use client';

import { useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
import { getImageUrl } from '@/lib/imageUtils';
import { cn } from '@/lib/utils';

export function RecipeThumb({
  image,
  size = 'md',
  className,
}: {
  image?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = getImageUrl(image);
  const showImage = Boolean(src && failedSrc !== src);

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden border border-chrome-line bg-charcoal-100 text-icon-affordance',
        size === 'sm' ? 'h-10 w-10 rounded-[10px]' : 'h-11 w-11 rounded-xl',
        className
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <UtensilsCrossed size={size === 'sm' ? 16 : 18} aria-hidden="true" />
      )}
    </span>
  );
}
