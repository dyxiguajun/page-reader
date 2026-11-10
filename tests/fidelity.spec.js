import { test, expect, chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { extractPage } from '../src/extractor.js';
import { redactSnapshot } from '../src/redact.js';
import { toMarkdown } from '../src/markdown.js';
import { splitMarkdown, chunkForCopy, verifyParts } from '../src/chunks.js';

test('FF-A/B: default output retains profile data, reference codes and table relationships', async ({ page }) => {
  await page.goto('/tests/fixtures/regression.html');
  const snapshot = await page.evaluate(extractPage);
  const output = redactSnapshot(snapshot);
  const markdown = toMarkdown(output.snapshot);
  for (const phrase of ['900000001', 'sample.user@workspace.example', '541) 555-0100', '123 Fictional Street', 'TASK-314 or 323', 'TASK-261', 'TASK-325', 'TASK-340', 'TASK-361', 'TASK-362', 'TASK-391 or REVIEW-330', 'INTEG-330', ...['READY', 'OPEN', 'REVIEW', 'DRAFT', 'QUEUED', 'BLOCKED', 'DONE'].map(code => `attribute = ${code}`)]) expect(markdown).toContain(phrase);
  expect(markdown).toContain('| OPS-110 | DEPLOYMENT | A- | 2 | Q4 2025 | No |');
  expect(markdown).toContain('| TASK-162 | DATA IMPORT | TBD | (4) | Q4 2026 | No |');
  expect(markdown).toContain('http://tools.example/request?organization-name=PROJECT-030&assignment-name=review-2');
  for (const phrase of ['Project review', 'Oct 11 at 11:59 PM', 'Priority 100', 'External Tool', 'Submit your review in the external portal', '不表示已脱敏']) expect(markdown).toContain(phrase);
  expect(output.counts).toEqual({});
  expect(snapshot.diagnostics.formFieldsSkipped).toBe(3);
  expect(markdown).not.toContain('FORM-VALUE-NOT-READ');
  expect(markdown).not.toContain('[REDACTED]');
  await page.goto('/tests/fixtures/complex.html');
  const complex = await page.evaluate(extractPage);
  const complexMD = toMarkdown(redactSnapshot(complex).snapshot);
  for (const phrase of ['rowspan=2；colspan=1', 'rowspan=1；colspan=2', 'rowspan=0；colspan=1', '| TASK-162 | estimate 4 |']) expect(complexMD).toContain(phrase);
});

test('FF-C: workspace invitation retains addresses, local Safe Links target, mailto and tel', async ({ page }) => {
  await page.goto('/tests/fixtures/workspace-invitation.html');
  const snapshot = await page.evaluate(extractPage);
  const markdown = toMarkdown(redactSnapshot(snapshot).snapshot);
  expect(markdown).toContain('instructor@example.com');
  expect(markdown).toContain('sample.user@workspace.example');
  expect(markdown).toContain('[Open project](https://projects.example/workspaces/123456)');
  expect(markdown).toContain('[Contact Support](mailto:support@example.com?subject=Project%20help)');
  expect(markdown).toContain('[Call](tel:+15551234567)');
  expect(markdown).not.toContain('链接已阻止');
});

test('FF-D: 69 synthetic Safe Links preserve target URLs and the full source URL', async ({ page }) => {
  const content = await readFile(resolve('tests/fixtures/fidelity-mail.html'), 'utf8');
  const source = 'https://outlook.cloud.microsoft/mail/inbox/id/SyntheticMailIdentifier0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ?view=all#success';
  const extraRequests = [];
  // Serve the fabricated page at a realistic URL entirely in the local test
  // route. No mail server or external link is contacted.
  await page.route('**/*', route => {
    if (route.request().url() === source.replace('#success', '')) return route.fulfill({ contentType: 'text/html', body: content });
    extraRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto(source);
  await expect(page.locator('#mail-links a')).toHaveCount(69);
  const targets = await page.locator('#mail-links a').evaluateAll(anchors => anchors.map(anchor => new URL(anchor.href).searchParams.get('url')));
  const before = await page.content();
  const captured = await page.evaluate(extractPage);
  expect(await page.content()).toBe(before);
  const output = redactSnapshot(captured);
  expect(output.snapshot.url).toBe(source);
  expect(output.snapshot.links).toHaveLength(69);
  expect(output.snapshot.links.every(link => link.unwrapped && link.status === 'unwrapped')).toBe(true);
  expect(output.snapshot.links.map(link => link.href)).toEqual(targets);
  const markdown = toMarkdown(output.snapshot);
  expect(markdown).toContain('Source URL: ' + source);
  for (const target of targets) expect(markdown).toContain(`](${target})`);
  expect(markdown).toContain('SYNTHETIC\\_VISIBLE\\_PASSWORD');
  expect(markdown).toContain('## THIS WEEK');
  expect(markdown).toContain('## NEXT WEEK');
  expect(markdown).not.toContain('REDACTED');
  expect(markdown).not.toContain('已遮盖');
  expect(extraRequests).toEqual([]);
  const chunks = splitMarkdown(markdown);
  const copies = chunks.map((_, index) => chunkForCopy(chunks, index, { id: 'local-fidelity', mode: 'full' }));
  expect(copies.every(copy => copy.includes('privacy_mode: full-fidelity'))).toBe(true);
  expect(verifyParts(copies).text).toBe(markdown);
});

test('FF-UI: default full capture/edit/copy preserves credentials; privacy remains explicit and reversible by recapture', async ({ page, context }) => {
  const target = await context.newPage();
  await target.goto('http://127.0.0.1:4173/tests/fixtures/workspace.html');
  await page.exposeFunction('captureFixture', options => target.evaluate(extractPage, options));
  await page.addInitScript(() => {
    const preferences = {};
    globalThis.chrome = {
      tabs: { query: async () => [{ id: 1, url: 'http://127.0.0.1:4173/tests/fixtures/workspace.html' }] },
      scripting: { executeScript: async ({ args }) => [{ frameId: 0, result: await captureFixture(args[0]) }] },
      storage: { local: { get: async () => ({ ...preferences }), set: async values => Object.assign(preferences, values) } }
    };
    globalThis.testClipboard = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => testClipboard.push(text) } });
  });
  await page.goto('/src/popup.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#mode')).toHaveValue('full');
  await expect(page.locator('#privacy-options')).toBeHidden();
  await page.locator('#capture').click();
  await expect(page.locator('#status')).toHaveText('已读取');
  const full = await page.locator('#preview').inputValue();
  expect(full).toContain('912345678');
  expect(full).toContain('fixture-password');
  expect(full).toContain('fixture-secret-token');
  await page.locator('#copy').click();
  expect(await page.evaluate(() => testClipboard.at(-1))).toBe(full);
  await page.setViewportSize({ width: 760, height: 600 });
  await page.screenshot({ path: 'test-results/ui-screenshots/popup-full.png' });
  const edited = 'member@example.com\npassword: EDITED_PASSWORD\n[Meeting](https://meet.example/j/90000000000?pwd=EDITED_PWD#success)';
  await page.locator('#preview').fill(edited);
  await page.locator('#copy').click();
  await expect(page.locator('#preview')).toHaveValue(edited);
  expect(await page.evaluate(() => testClipboard.at(-1))).toBe(edited);
  await expect(page.locator('#link-title')).not.toContainText('隐私处理');
  await page.locator('#mode').selectOption('privacy');
  await expect(page.locator('#privacy-options')).toBeVisible();
  const previousCopies = await page.evaluate(() => testClipboard.length);
  await page.locator('#copy').click();
  expect(await page.evaluate(() => testClipboard.length)).toBe(previousCopies);
  await expect(page.locator('#status')).toContainText('请检查后再次点击复制');
  const privateText = await page.locator('#preview').inputValue();
  expect(privateText).not.toContain('EDITED_PASSWORD');
  expect(privateText).not.toContain('EDITED_PWD');
  await page.locator('#mode').selectOption('full');
  await page.locator('#capture').click();
  await expect(page.locator('#status')).toHaveText('已读取');
  expect(await page.locator('#preview').inputValue()).toContain('fixture-password');
  await target.close();
});

test('FF-SETTINGS: actual MV3 popup remembers preferences after reopening, without saving any page content', async () => {
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${resolve('.')}`, `--load-extension=${resolve('.')}`] });
  try {
    const id = Array.from(createHash('sha256').update(resolve('.')).digest().subarray(0, 16), byte => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('');
    const url = `chrome-extension://${id}/src/popup.html`;
    let popup = await context.newPage();
    await popup.goto(url);
    await expect(popup.locator('body')).toHaveAttribute('data-ready', 'true');
    await expect(popup.locator('#mode')).toHaveValue('full');
    await popup.locator('#mode').selectOption('privacy');
    await popup.locator('#email').uncheck();
    await popup.locator('#scope').selectOption('page');
    await popup.locator('#translation').selectOption('visible');
    await expect.poll(() => popup.evaluate(async () => (await chrome.storage.local.get('preferencesV1')).preferencesV1)).toEqual({ mode: 'privacy', scope: 'page', translation: 'visible', email: false, personalId: true, phone: true, address: true });
    await popup.locator('#preview').fill('DO-NOT-PERSIST page text https://example.com/?token=LOCAL_ONLY');
    await popup.close();
    popup = await context.newPage();
    await popup.goto(url);
    await expect(popup.locator('body')).toHaveAttribute('data-ready', 'true');
    await expect(popup.locator('#mode')).toHaveValue('privacy');
    await expect(popup.locator('#email')).not.toBeChecked();
    await expect(popup.locator('#scope')).toHaveValue('page');
    await expect(popup.locator('#translation')).toHaveValue('visible');
    await expect(popup.locator('#preview')).toHaveValue('');
    const stored = await popup.evaluate(() => chrome.storage.local.get(null));
    expect(Object.keys(stored)).toEqual(['preferencesV1']);
    expect(JSON.stringify(stored)).not.toContain('LOCAL_ONLY');
    expect(JSON.stringify(stored)).not.toContain('DO-NOT-PERSIST');
    await popup.close();
  } finally { await context.close(); }
});
