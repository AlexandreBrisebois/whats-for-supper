import { expect, type Locator, type Page } from '@playwright/test';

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

/**
 * Polls a locator's bounding box until two consecutive samples match, which handles
 * JS-driven spring animations (such as Framer Motion) that do not use Web Animations API.
 */
export async function waitForStableBox(locator: Locator): Promise<void> {
  let previous = '';
  let stableCount = 0;

  await expect
    .poll(
      async () => {
        const box = await locator.boundingBox();
        if (!box) {
          previous = '';
          stableCount = 0;
          return false;
        }
        const current = `${Math.round(box.x * 10)},${Math.round(box.y * 10)},${Math.round(box.width * 10)},${Math.round(box.height * 10)}`;
        if (current === previous) {
          stableCount += 1;
        } else {
          previous = current;
          stableCount = 0;
        }
        return stableCount >= 2;
      },
      { intervals: [16, 32, 50] }
    )
    .toBe(true);
}
