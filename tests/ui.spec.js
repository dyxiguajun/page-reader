import { test, expect } from '@playwright/test';
import { extractPage } from '../src/extractor.js';

async function openPopup(page, { delayed = false } = {}) {
  await page.addInitScript(({ delayed }) => {
    const preferences = {};
    globalThis.chrome = {
      tabs: { query: async () => [{ id: 1, url: 'https://example.com/reading' }] },
      scripting: { executeScript: () => delayed
        ? new Promise((resolve, reject) => {
          globalThis.pendingCapture = { resolve: snapshot => resolve([{ frameId: 0, result: snapshot }]), reject };
        })
        : Promise.reject(new Error('Synthetic access failure')) },
      storage: { local: { get: async () => preferences, set: async values => Object.assign(preferences, values) } }
    };
    globalThis.testClipboard = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => testClipboard.push(text) } });
  }, { delayed });
  await page.goto('/src/popup.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}

async function expectNoHorizontalOverflow(page) {
  const widths = await page.evaluate(() => [document.documentElement, document.body,
    ...document.querySelectorAll('.settings-card, .editor-stack, .copy-bar, #links, #warnings')]
    .filter(element => element.getClientRects().length)
    .map(element => ({ name: element.id || element.className || element.tagName, client: element.clientWidth, scroll: element.scrollWidth })));
  for (const width of widths) expect(width.scroll, `${width.name} has horizontal overflow`).toBeLessThanOrEqual(width.client + 1);
}

for (const colorScheme of ['light', 'dark']) {
  for (const width of [760, 360]) {
    test(`UI layout: ${width}px ${colorScheme}, privacy and expanded long content stay usable`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 760 ? 600 : 640 });
      await page.emulateMedia({ colorScheme });
      await openPopup(page);
      const requests = [];
      page.on('request', request => requests.push(request.url()));
      await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? 'dark' : '');
      await expectNoHorizontalOverflow(page);
      await page.locator('#mode').selectOption('privacy');
      await expect(page.locator('#privacy-options')).toBeVisible();
      if (width === 760) {
        const sidebar = await page.locator('.settings-card').evaluate(element => ({ height: element.clientHeight, content: element.scrollHeight }));
        expect(sidebar.content, 'all privacy settings fit in the standard popup').toBeLessThanOrEqual(sidebar.height + 1);
      }
      await page.locator('#preview').fill('[Very long URL](https://example.com/' + 'resource-'.repeat(150) + ')\n' + 'Editable content. '.repeat(100));
      await page.locator('#capture').click();
      await expect(page.locator('#status')).toHaveText('读取失败');
      // Add content after the failed capture to exercise warnings and URL audit together.
      await page.locator('#preview').fill('[Very long URL](https://example.com/' + 'resource-'.repeat(150) + ')\n' + 'Editable content. '.repeat(100));
      for (const id of ['diagnostic-box', 'warning-box', 'link-box', 'chunk-check']) {
        const summary = page.locator(`#${id} > summary`);
        if (!(await page.locator(`#${id}`).evaluate(element => element.open))) await summary.click();
      }
      await page.locator('#parts').fill('Unrecognized fragment '.repeat(40));
      await page.locator('#verify-parts').click();
      await expect(page.locator('#parts-result')).not.toHaveText('');
      await expectNoHorizontalOverflow(page);
      for (const id of ['capture', 'preview', 'copy', 'chunk', 'copy-chunk', 'verify-parts']) {
        const control = page.locator(`#${id}`);
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport();
        await expect(control).toBeEnabled();
      }
      await page.locator('#copy').click();
      await expect(page.locator('#status')).toContainText('请检查后再次点击复制');
      expect(await page.evaluate(() => testClipboard.length)).toBe(0);
      await page.locator('#copy').click();
      await expect(page.locator('#status')).toHaveText('已复制全部 Markdown');
      expect(await page.evaluate(() => testClipboard.length)).toBe(1);
      expect(requests.every(url => url.startsWith('http://127.0.0.1:4173/'))).toBe(true);
    });
  }
}

test('UI keyboard: native settings, editor, disclosure and copy have visible focus', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 600 });
  await openPopup(page);
  const visited = [];
  for (let index = 0; index < 15; index++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => ({ id: document.activeElement.id, tag: document.activeElement.tagName,
      outline: getComputedStyle(document.activeElement).outlineStyle, width: getComputedStyle(document.activeElement).outlineWidth }));
    if (focused.tag === 'BODY') continue;
    expect(focused.outline).toBe('solid');
    expect(parseFloat(focused.width)).toBeGreaterThanOrEqual(2);
    visited.push(focused.id);
    if (focused.id === 'preview') break;
  }
  expect(visited).toEqual(['scope', 'mode', 'translation', 'capture', 'capture-copy', 'preview']);
  await page.keyboard.insertText('Keyboard edited Markdown');
  await page.keyboard.press('Tab'); // Reading details summary.
  await expect(page.locator('#diagnostic-box > summary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#diagnostics')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('#copy')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#status')).toHaveText('已复制全部 Markdown');
  expect(await page.evaluate(() => testClipboard.at(-1))).toBe('Keyboard edited Markdown');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('#chunk-check > summary')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('#parts')).toBeVisible();
  await page.locator('#mode').selectOption('privacy');
  await page.locator('#mode').selectOption('full');
  await expect(page.locator('#privacy-options')).toBeHidden();
  const focusIds = [];
  for (let index = 0; index < 20; index++) {
    await page.keyboard.press('Tab');
    focusIds.push(await page.evaluate(() => document.activeElement.id));
  }
  for (const id of ['email', 'personalId', 'phone', 'address', 'redact']) expect(focusIds).not.toContain(id);
});

test('UI async: busy controls, failure recovery, retry icons and reduced motion', async ({ page, context }) => {
  const target = await context.newPage();
  await target.goto('/tests/fixtures/workspace.html');
  const snapshot = await target.evaluate(extractPage);
  await target.close();
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await openPopup(page, { delayed: true });
  await page.locator('#preview').fill('Old content must disappear');
  await page.locator('#capture').click();
  await expect(page.locator('#preview')).toHaveValue('');
  for (const id of ['capture', 'capture-copy', 'scope', 'mode', 'translation', 'preview', 'copy', 'copy-chunk', 'clear']) await expect(page.locator(`#${id}`)).toBeDisabled();
  await expect(page.locator('#status')).toHaveText('正在本地读取…');
  await expect(page.locator('#capture')).toContainText('正在读取');
  expect(await page.locator('.status-dot').evaluate(element => getComputedStyle(element).animationName)).toBe('none');
  await page.evaluate(() => pendingCapture.reject(new Error('Private URL must not leak: https://example.com/?token=TEST_SECRET')));
  await expect(page.locator('#status')).toHaveText('读取失败');
  await expect(page.locator('body')).not.toContainText('TEST_SECRET');
  await expect(page.locator('#capture')).toBeEnabled();
  await expect(page.locator('#preview')).toBeEnabled();
  await expect(page.locator('#copy')).toBeDisabled();
  await page.locator('#capture').click();
  await page.evaluate(value => pendingCapture.resolve(value), snapshot);
  await expect(page.locator('#status')).toHaveText('已读取');
  await expect(page.locator('#capture')).toContainText('重新读取页面');
  await expect(page.locator('#capture svg use')).toHaveCount(1);
  await expect(page.locator('#copy')).toBeEnabled();
  expect(await page.locator('#preview').inputValue()).toContain('TASK-161');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveClass('');
});

test('one-click read/copy: replaces stale drafts and copies fresh full or privacy Markdown', async ({ page, context }) => {
  const target = await context.newPage();
  await target.goto('/tests/fixtures/workspace.html');
  const snapshot = await target.evaluate(extractPage);
  await target.close();
  await openPopup(page, { delayed: true });
  for (const mode of ['full', 'privacy']) {
    await page.locator('#mode').selectOption(mode);
    await page.locator('#preview').fill('STALE DRAFT MUST NOT BE COPIED');
    await page.locator('#capture-copy').click();
    await expect(page.locator('#preview')).toHaveValue('');
    await expect(page.locator('#capture-copy')).toBeDisabled();
    await expect(page.locator('#capture')).toBeDisabled();
    await page.evaluate(value => pendingCapture.resolve(value), snapshot);
    await expect(page.locator('#status')).toHaveText('已读取并复制全部 Markdown');
    const markdown = await page.locator('#preview').inputValue();
    expect(await page.evaluate(() => testClipboard.at(-1))).toBe(markdown);
    expect(markdown).not.toContain('STALE DRAFT');
    expect(markdown).toContain('TASK-161');
    if (mode === 'full') expect(markdown).toContain('912345678');
    else expect(markdown).not.toContain('912345678');
    await expect(page.locator('#capture-copy')).toBeEnabled();
  }
  expect(await page.evaluate(() => testClipboard.length)).toBe(2);
});

test('one-click read/copy: read failure leaves clipboard alone; clipboard failure preserves selectable preview', async ({ page, context }) => {
  const target = await context.newPage();
  await target.goto('/tests/fixtures/workspace.html');
  const snapshot = await target.evaluate(extractPage);
  await target.close();
  await openPopup(page, { delayed: true });
  await page.locator('#preview').fill('Old draft');
  await page.locator('#capture-copy').click();
  await page.evaluate(() => pendingCapture.reject(new Error('Synthetic read failure')));
  await expect(page.locator('#status')).toHaveText('读取失败');
  expect(await page.evaluate(() => testClipboard)).toEqual([]);
  await expect(page.locator('#preview')).toHaveValue('');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied'); }; });
  await page.locator('#capture-copy').click();
  await page.evaluate(value => pendingCapture.resolve(value), snapshot);
  await expect(page.locator('#status')).toContainText('手动复制');
  await expect(page.locator('#preview')).toBeFocused();
  const selection = await page.locator('#preview').evaluate(element => ({ start: element.selectionStart, end: element.selectionEnd, length: element.value.length }));
  expect(selection.length).toBeGreaterThan(0);
  expect(selection.start).toBe(0);
  expect(selection.end).toBe(selection.length);
  await expect(page.locator('#capture-copy')).toBeEnabled();
  await expect(page.locator('#copy')).toBeEnabled();
});

for (const colorScheme of ['light', 'dark']) {
  test(`UI contrast: enabled controls and key text in ${colorScheme} meet AA ratios`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openPopup(page);
    await page.locator('#mode').selectOption('privacy');
    await page.locator('#capture').click();
    await expect(page.locator('#status')).toHaveText('读取失败');
    await page.locator('#preview').fill('A short anonymous preview');
    await page.locator('#copy').click();
    await expect(page.locator('#status')).toHaveText('已复制全部 Markdown');
    const results = await page.evaluate(() => {
      const rgb = value => value.match(/[\d.]+/g).map(Number);
      const luminance = color => color.slice(0, 3).map(value => {
        value /= 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const contrast = (a, b) => {
        const first = luminance(a), second = luminance(b);
        return (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
      };
      const background = element => {
        for (let current = element; current; current = current.parentElement) {
          const color = rgb(getComputedStyle(current).backgroundColor);
          if (color.length < 4 || color[3] === 1) return color;
        }
        return [255, 255, 255];
      };
      const text = ['h1', '#capture', '#capture-copy', '#copy', '#status',
        '.privacy-options legend', '#redact', '#warning-title', '#stats', '#scope', '#mode', '#translation']
        .map(selector => {
          const element = document.querySelector(selector);
          return { selector, ratio: contrast(rgb(getComputedStyle(element).color), background(element)), minimum: 4.5 };
        });
      const controls = ['#scope', '#mode', '#translation', '.editor-panel'].map(selector => {
        const element = document.querySelector(selector);
        return { selector: selector + ' border', ratio: contrast(rgb(getComputedStyle(element).borderTopColor), background(element)), minimum: 3 };
      });
      return [...text, ...controls];
    });
    for (const result of results) expect(result.ratio, result.selector).toBeGreaterThanOrEqual(result.minimum);
  });
}
