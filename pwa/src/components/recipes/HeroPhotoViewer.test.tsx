import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));

import { HeroPhotoViewer } from './HeroPhotoViewer';

describe('HeroPhotoViewer', () => {
  it('spans the phone width uncropped and caps wide screens at 640 CSS px with rounded corners', () => {
    render(<HeroPhotoViewer src="/hero.webp" alt="Pasta" onClose={vi.fn()} />);

    const image = screen.getByTestId('hero-photo-viewer-image');
    expect(image).toHaveClass('w-full', 'object-contain');
    expect(image).not.toHaveClass('object-cover');
    expect(image.className).toContain('sm:size-[min(100vw,100vh,640px)]');
    expect(image).toHaveClass('sm:rounded-2xl');
  });

  it('shows only the photo and a 48 px Close control', () => {
    render(<HeroPhotoViewer src="/hero.webp" alt="Pasta" onClose={vi.fn()} />);

    const viewer = screen.getByTestId('hero-photo-viewer');
    expect(viewer.querySelectorAll('button')).toHaveLength(1);
    expect(screen.getByTestId('hero-photo-viewer-close')).toHaveClass('h-12', 'w-12');
    expect(viewer).toHaveTextContent('');
  });

  it('closes once per tap, including on the Close control', () => {
    const onClose = vi.fn();
    render(<HeroPhotoViewer src="/hero.webp" alt="Pasta" onClose={onClose} />);

    fireEvent.click(screen.getByTestId('hero-photo-viewer-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('hero-photo-viewer-image'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes when the image fails to load', () => {
    const onClose = vi.fn();
    render(<HeroPhotoViewer src="/hero.webp" alt="Pasta" onClose={onClose} />);

    fireEvent.error(screen.getByTestId('hero-photo-viewer-image'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
