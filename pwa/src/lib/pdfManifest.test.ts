import { describe, it, expect } from 'vitest';
import { pdfManifest } from './pdfManifest';
describe('always-on PDF share manifest', () => {
  it('advertises compatible multipart sharing without deployment configuration', () => {
    const manifest = pdfManifest();
    expect(manifest.id).toBe('/');
    expect(manifest.shortcuts).toEqual([
      {
        name: 'Vote Together',
        short_name: 'Vote',
        description: 'Vote on supper ideas with your family',
        url: '/discovery',
        icons: [{ src: '/android-chrome-192x192.png', sizes: '192x192' }],
      },
      {
        name: 'Search',
        short_name: 'Search',
        description: 'Search your recipe library',
        url: '/recipes?focus=search',
        icons: [{ src: '/android-chrome-192x192.png', sizes: '192x192' }],
      },
      {
        name: 'Capture Meal',
        short_name: 'Capture',
        description: 'Capture a new meal idea',
        url: '/capture',
        icons: [{ src: '/android-chrome-192x192.png', sizes: '192x192' }],
      },
    ]);
    expect(manifest.share_target.method).toBe('POST');
    expect(manifest.share_target.action).toBe('/share-target');
    expect(manifest.share_target).toMatchObject({
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [{ name: 'files', accept: ['application/pdf', '.pdf', 'image/*'] }],
      },
    });
  });
});
