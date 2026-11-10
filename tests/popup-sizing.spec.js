import { test, expect, chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { openToolbarPopup } from './helpers/toolbar-popup.js';

let context, controller;
test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, viewport: null,
    args: ['--screen-info={1280x900}', '--window-size=1280,900', `--disable-extensions-except=${resolve('.')}`, `--load-extension=${resolve('.')}`]
  });
  const id = Array.from(createHash('sha256').update(resolve('.')).digest().subarray(0, 16), byte => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('');
  controller = await context.newPage();
  await controller.goto(`chrome-extension://${id}/src/popup.html`);
  await expect(controller.locator('body')).toHaveAttribute('data-ready', 'true');
});
test.afterAll(async () => { await context?.close(); });

for (const theme of ['light', 'dark']) {
  test(`native toolbar popup: intrinsic size and visible actions in ${theme}`, async () => {
    const popup = await openToolbarPopup(controller);
    try {
      await expect.poll(() => popup.evaluate(() => document.body?.dataset.ready)).toBe('true');
      await popup.setColorScheme(theme);
      await expect.poll(() => popup.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
      await popup.evaluate(() => { document.getElementById('mode').value = 'full'; document.getElementById('mode').dispatchEvent(new Event('change')); });
      for (const mode of ['full', 'privacy']) {
        await popup.evaluate(value => { document.getElementById('mode').value = value; document.getElementById('mode').dispatchEvent(new Event('change')); }, mode);
        const layout = await popup.evaluate(() => ({
          surface: document.documentElement.dataset.surface,
          width: innerWidth, height: innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight,
          display: getComputedStyle(document.querySelector('main')).display,
          controls: ['scope', 'capture', 'capture-copy', 'preview', 'copy', 'chunk', 'copy-chunk'].map(id => {
            const bounds = document.getElementById(id).getBoundingClientRect();
            return { id, x: bounds.x, y: bounds.y, right: bounds.right, bottom: bounds.bottom, width: bounds.width, height: bounds.height };
          })
        }));
        expect(layout.surface).toBe('popup');
        expect(layout.width).toBe(780);
        expect(layout.height).toBe(600);
        expect(layout.display).toBe('grid');
        expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
        expect(layout.scrollHeight).toBeLessThanOrEqual(layout.height);
        for (const bounds of layout.controls) {
          expect(bounds.x, bounds.id).toBeGreaterThanOrEqual(0);
          expect(bounds.y, bounds.id).toBeGreaterThanOrEqual(0);
          expect(bounds.right, bounds.id).toBeLessThanOrEqual(layout.width);
          expect(bounds.bottom, bounds.id).toBeLessThanOrEqual(layout.height);
          expect(bounds.width, bounds.id).toBeGreaterThan(0);
          expect(bounds.height, bounds.id).toBeGreaterThan(0);
        }
        await popup.screenshot(`test-results/ui-screenshots/popup-toolbar-${mode}-${theme}.png`);
        test.info().annotations.push({ type: 'native-popup', description: `${theme}/${mode}: ${layout.width}x${layout.height}, controls within popup, no page scroll` });
      }
    } finally { await popup.close(); }
  });
}
