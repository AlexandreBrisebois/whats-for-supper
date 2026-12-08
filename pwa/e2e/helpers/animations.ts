import { type Locator, type Page } from '@playwright/test';

function isPage(target: Page | Locator): target is Page {
  return 'evaluate' in target && !('page' in target);
}

/**
 * Waits for fonts, active Web Animations (CSS transitions/animations) within the
 * target subtree, and two animation frames so computed styles reflect settled state.
 */
export async function waitForAnimationsToSettle(target: Page | Locator): Promise<void> {
  if (isPage(target)) {
    await target.evaluate(async () => {
      await document.fonts.ready;
      const animations = document.getAnimations();
      await Promise.all(animations.map((animation) => animation.finished.catch(() => {})));
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    });
    return;
  }

  await target.evaluate(async (root) => {
    await document.fonts.ready;
    const animations =
      typeof root.getAnimations === 'function' ? root.getAnimations({ subtree: true }) : [];
    await Promise.all(animations.map((animation) => animation.finished.catch(() => {})));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
}
