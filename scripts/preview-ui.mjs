// Requires the local fixture server: node scripts/fixture-server.mjs
// Generates review screenshots using synthetic pages, never a signed-in site.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { extractPage } from '../src/extractor.js';

const origin = 'http://127.0.0.1:4173';
const version = JSON.parse(readFileSync('manifest.json', 'utf8')).version;
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 760, height: 600 }, reducedMotion: 'reduce' });
  const target = await context.newPage();
  await target.goto(`${origin}/tests/fixtures/workspace.html`);
  const page = await context.newPage();
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  await page.exposeFunction('captureFixture', options => target.evaluate(extractPage, options));
  await page.addInitScript(() => {
    const preferences = {};
    globalThis.chrome = {
      tabs: { query: async () => [{ id: 1, url: 'http://127.0.0.1:4173/tests/fixtures/workspace.html' }] },
      scripting: { executeScript: async ({ args }) => [{ frameId: 0, result: await captureFixture(args[0]) }] },
      storage: { local: { get: async () => preferences, set: async value => Object.assign(preferences, value) } }
    };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } });
  });
  const contrasts = [];
  mkdirSync('test-results/ui-screenshots', { recursive: true });
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${origin}/src/popup.html`);
    await page.waitForSelector('body[data-ready="true"]');
    await page.screenshot({ path: `test-results/ui-screenshots/popup-empty-${theme}.png` });
    await page.locator('#capture').click();
    await page.waitForFunction(() => document.getElementById('status').textContent === '已读取');
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/ui-screenshots/popup-full-${theme}.png` });
    await page.locator('#mode').selectOption('privacy');
    await page.locator('#capture').click();
    await page.waitForFunction(() => document.getElementById('status').textContent === '已读取');
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/ui-screenshots/popup-privacy-${theme}.png` });
    const colors = await page.evaluate(() => {
      const parse = color => color.match(/[\d.]+/g).map(Number);
      const luminance = color => color.slice(0, 3).map(value => {
        value /= 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const background = element => {
        for (let current = element; current; current = current.parentElement) {
          const color = parse(getComputedStyle(current).backgroundColor);
          if (color.length < 4 || color[3] === 1) return color;
        }
        return [255, 255, 255];
      };
      return ['h1', '#capture', '#capture-copy', '#copy', '#status',
        '.privacy-options legend', '#redact', '#warning-title', '#stats'].map(selector => {
        const element = document.querySelector(selector), foreground = parse(getComputedStyle(element).color), bg = background(element);
        const first = luminance(foreground), second = luminance(bg);
        return { selector, foreground, background: bg, ratio: Number(((Math.max(first, second) + .05) / (Math.min(first, second) + .05)).toFixed(2)) };
      });
    });
    assert.ok(colors.every(color => color.ratio >= 4.5), `${theme}: key text contrast below 4.5:1`);
    contrasts.push({ theme, colors });
    await page.setViewportSize({ width: 360, height: 640 });
    await page.screenshot({ path: `test-results/ui-screenshots/popup-narrow-${theme}.png`, fullPage: true });
    await page.setViewportSize({ width: 760, height: 600 });
  }
  assert.deepEqual(errors, []);
  assert.ok(requests.every(url => url.startsWith(origin + '/')));
  writeFileSync('test-results/ui-contrast.json', JSON.stringify({
    version, method: 'Chromium computed sRGB colors, WCAG relative luminance; selected key text only, not a full accessibility audit',
    themes: contrasts
  }, null, 2) + '\n');
  console.log('Saved light/dark, full/privacy and narrow screenshots; key text contrast passed.');
} finally {
  await browser.close();
}
