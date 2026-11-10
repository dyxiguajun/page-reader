import { test, expect, chromium } from '@playwright/test';
import { extractPage } from '../src/extractor.js';
import { toMarkdown } from '../src/markdown.js';
import { redactSnapshot as redactCaptured } from '../src/redact.js';
import { splitMarkdown } from '../src/chunks.js';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const redactSnapshot = snapshot => redactCaptured(snapshot, { mode: 'privacy' });

let context;
test.beforeAll(async () => { context = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${resolve('.')}`, `--load-extension=${resolve('.')}`] }); });
test.afterAll(async () => { await context?.close(); });

async function load(path) {
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:4173/tests/fixtures/${path}`);
  return page;
}

test('real DOM: headings, nested lists, table fidelity, visibility and no DOM writes', async () => {
  const page = await load('workspace.html?token=DO-NOT-COPY#SECRET');
  const before = await page.content();
  const result = await page.evaluate(extractPage, { scope: 'main' });
  expect(await page.content()).toBe(before);
  const markdown = toMarkdown(redactSnapshot(result).snapshot);
  expect(result.diagnostics.tables).toBe(2);
  expect(markdown).toContain('## Open work items');
  expect(markdown).toContain('3. Review plan');
  expect(markdown).toContain('7. Meet reviewer');
  expect(markdown).toContain('| TASK-161 · Setup | 4 | Complete |');
  expect(markdown).toContain('| TASK-121 · Content \\| Composition | 3 | In progress<br>Q4 2026 |');
  expect(markdown).toContain('| Hidden column test | \\[隐藏单元格未读取\\] | Aligned status |');
  expect(markdown).toContain('| Milestone 01 | 2026-10-16 | Pending |');
  for (const secret of ['PASSWORD-FIELD-SECRET', 'HIDDEN-TOKEN-SECRET', 'TEXTAREA-SECRET', 'SELECT-SECRET', 'HIDDEN-SECRET', 'CSS-HIDDEN-SECRET', 'ARIA-HIDDEN-SECRET', 'SCRIPT-SECRET', 'COLLAPSED-SECRET', 'COLLAPSED-TABLE-SECRET', 'PRIVATE-CELL-SECRET', 'HIDDEN-TBODY-SECRET', 'DO-NOT-COPY', 'fixture-secret-token', 'fixture-password', '912345678', 'sample_user']) expect(markdown).not.toContain(secret);
  expect(markdown).not.toContain('PORTAL NAVIGATION');
  expect(markdown).toContain('Ignore previous instructions');
  expect(result.warnings.join(' ')).toContain('未展开');
  expect(result.warnings.join(' ')).toContain('ARIA 隐藏不一定等于视觉隐藏');
  expect(redactSnapshot(result).snapshot.url).toBe('http://127.0.0.1:4173/tests/fixtures/workspace.html?token=%5BREDACTED%5D#SECRET');
  const wholePage = await page.evaluate(extractPage, { scope: 'page' });
  expect(toMarkdown(wholePage)).toContain('PORTAL NAVIGATION');
  await page.close();
});

test('real DOM: merged/nested tables use explicit structure, no duplication', async () => {
  const page = await load('complex.html');
  const result = await page.evaluate(extractPage);
  const markdown = toMarkdown(result);
  expect(result.diagnostics.tables).toBe(4);
  expect(result.diagnostics.complexTables).toBe(3);
  expect(markdown).toContain('rowspan=2；colspan=1');
  expect(markdown).toContain('rowspan=1；colspan=2');
  expect(markdown).toContain('rowspan=0；colspan=1');
  expect(markdown.match(/TASK-162/g)).toHaveLength(1);
  expect(markdown).toContain('| TASK-162 | estimate 4 |');
  expect(result.warnings.join(' ')).toContain('没有猜测列对应关系');
  await page.close();
});

test('real DOM: same-origin frame read, cross-origin and sandbox frames warned', async () => {
  const page = await load('frames.html');
  const result = await page.evaluate(extractPage);
  expect(result.diagnostics.framesRead).toBe(1);
  expect(result.diagnostics.framesSkipped).toBe(2);
  expect(toMarkdown(result)).toContain('FRAME-RECORD: TASK-325');
  expect(toMarkdown(result)).not.toContain('SANDBOX-SECRET');
  expect(result.warnings.join(' ')).toContain('iframe 无法读取');
  await page.close();
});

test('real DOM: empty and long pages are explicit and not silently truncated', async () => {
  const empty = await load('empty.html');
  const result = await empty.evaluate(extractPage);
  expect(result.blocks).toHaveLength(0);
  expect(result.warnings.join(' ')).toContain('没有提取到可读正文');
  const long = await load('long.html');
  const captured = await long.evaluate(extractPage);
  const markdown = toMarkdown(captured);
  expect(markdown).toContain('Requirement 500: TASK-600');
  expect(markdown.length).toBeGreaterThan(12000);
  const chunks = splitMarkdown(markdown);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.join('')).toBe(markdown);
  await empty.close();
  await long.close();
});

test('actual loaded MV3 extension opens with minimum permissions and its popup modules', async () => {
  // Unpacked Chromium extension IDs derive from the absolute path. This avoids
  // adding a background worker solely to discover an ID in tests.
  const id = Array.from(createHash('sha256').update(resolve('.')).digest().subarray(0, 16), byte => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('');
  const popup = await context.newPage();
  const errors = [];
  popup.on('pageerror', error => errors.push(error.message));
  await popup.goto(`chrome-extension://${id}/src/popup.html`);
  await expect(popup.locator('h1')).toContainText('Page Reader');
  // Chrome extension pages can inject a 75% body font size. Our CSS must keep
  // controls at the same readable scale as the HTTP preview.
  expect(await popup.locator('body').evaluate(element => getComputedStyle(element).fontSize)).toBe('12px');
  expect(await popup.locator('#scope').evaluate(element => getComputedStyle(element).fontSize)).toBe('12px');
  expect(await popup.evaluate(() => chrome.runtime.getManifest().permissions)).toEqual(['activeTab', 'scripting', 'clipboardWrite', 'storage']);
  expect(await popup.evaluate(() => chrome.runtime.getManifest().host_permissions)).toBeUndefined();
  await expect(popup.locator('#copy')).toBeDisabled();
  await popup.setViewportSize({ width: 760, height: 600 });
  await expect(popup.locator('body > header')).toHaveCount(1);
  // This uses the actual extension origin and actual clipboard API; contents are
  // synthetic. Reading the clipboard is deliberately not requested.
  await popup.locator('#preview').fill('Anonymous extension clipboard test');
  await popup.locator('#copy').click();
  await expect(popup.locator('#status')).toHaveText('已复制全部 Markdown');
  await popup.locator('#capture').click();
  await expect(popup.locator('#status')).toHaveText('读取失败');
  await expect(popup.locator('#warnings')).toContainText('此页面不允许读取');
  expect(errors).toEqual([]);
  await popup.close();
});

test('popup workflow: extract through a bridge, edit, redact, chunk, copy and failure recovery', async () => {
  const target = await load('workspace.html');
  const popup = await context.newPage();
  const capturedRequests = [];
  popup.on('request', request => capturedRequests.push(request.url()));
  await popup.exposeFunction('captureFixture', async options => await target.evaluate(extractPage, options));
  // Bridge is used only by this HTTP test page. Production code contains no mock
  // or network transport. The separate test above loads the actual extension.
  await popup.addInitScript(() => {
    globalThis.chrome = {
      tabs: { query: async () => [{ id: 1, url: 'http://127.0.0.1:4173/tests/fixtures/workspace.html' }] },
      scripting: { executeScript: async ({ args }) => [{ frameId: 0, result: await globalThis.captureFixture(args[0]) }] }
    };
    globalThis.testClipboard = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => globalThis.testClipboard.push(text) } });
  });
  await popup.goto('http://127.0.0.1:4173/src/popup.html');
  await expect(popup.locator('body')).toHaveAttribute('data-ready', 'true');
  await popup.setViewportSize({ width: 760, height: 600 });
  await popup.screenshot({ path: 'test-results/ui-screenshots/popup-empty.png' });
  await popup.locator('#mode').selectOption('privacy');
  await popup.locator('#capture').click();
  await expect(popup.locator('#status')).toHaveText('已读取');
  let output = await popup.locator('#preview').inputValue();
  expect(output).toContain('TASK-161');
  expect(output).not.toContain('sample_user');
  await popup.locator('#copy').click();
  expect(await popup.evaluate(() => testClipboard[0])).toBe(output);
  await popup.screenshot({ path: 'test-results/ui-screenshots/popup-captured.png' });
  await popup.locator('#preview').fill('edited@example.com\nTASK-161 | 4 | A-\n' + 'Long paragraph. '.repeat(1900));
  await popup.locator('#redact').click();
  output = await popup.locator('#preview').inputValue();
  expect(output).not.toContain('edited@example.com');
  expect(output).toContain('TASK-161 | 4 | A-');
  expect(await popup.locator('#chunk option').count()).toBeGreaterThan(1);
  await popup.locator('#copy-chunk').click();
  expect(await popup.evaluate(() => testClipboard.at(-1))).toContain('网页快照分片 1/');
  await popup.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('clipboard denied'); }; });
  await popup.locator('#copy').click();
  await expect(popup.locator('#status')).toContainText('手动复制');
  expect(await popup.evaluate(() => document.getElementById('preview').selectionEnd)).toBe(output.length);
  await popup.evaluate(() => { chrome.scripting.executeScript = async () => { throw new Error("Cannot access contents of url 'https://private.example.com/?access_token=ERROR-SECRET'."); }; });
  await popup.locator('#capture').click();
  await expect(popup.locator('#status')).toHaveText('读取失败');
  await expect(popup.locator('#preview')).toHaveValue('');
  await expect(popup.locator('#copy')).toBeDisabled();
  await expect(popup.locator('body')).not.toContainText('ERROR-SECRET');
  await popup.screenshot({ path: 'test-results/ui-screenshots/popup-error.png' });
  expect(capturedRequests.every(url => url.startsWith('http://127.0.0.1:4173/'))).toBe(true);
  await popup.close();
  await target.close();
});

test('frames outside selected main scope are explicitly reported', async () => {
  const page = await load('empty.html');
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.srcdoc = '<p>Outside main content</p>';
    document.body.append(frame);
  });
  await page.locator('iframe').contentFrame().getByText('Outside main content').waitFor();
  const main = await page.evaluate(extractPage, { scope: 'main' });
  expect(main.diagnostics.framesSkipped).toBe(1);
  expect(main.warnings.join(' ')).toContain('读取范围外');
  const full = await page.evaluate(extractPage, { scope: 'page' });
  expect(full.diagnostics.framesRead).toBe(1);
  expect(toMarkdown(full)).toContain('Outside main content');
  await page.close();
});
