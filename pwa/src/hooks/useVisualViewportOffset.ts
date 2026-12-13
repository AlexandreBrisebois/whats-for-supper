'use client';

import { useEffect, useState } from 'react';

export function useVisualViewportOffset() {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setOffset(viewport.offsetTop);
    update();
    viewport.addEventListener('scroll', update);
    viewport.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('scroll', update);
      viewport.removeEventListener('resize', update);
    };
  }, []);
  return offset;
}
