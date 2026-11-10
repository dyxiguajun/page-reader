import { test, expect } from '@playwright/test';
import { extractPage } from '../src/extractor.js';
import { toMarkdown } from '../src/markdown.js';
import { redactSnapshot as redactCaptured } from '../src/redact.js';
import { chunkForCopy, splitMarkdown, verifyParts } from '../src/chunks.js';
const redactSnapshot = (snapshot, options = {}) => redactCaptured(snapshot, { ...options, mode: 'privacy' });

async function capture(page, options = {}) {
  await page.goto('/tests/fixtures/regression.html');
  const snapshot = await page.evaluate(extractPage, options);
  return { snapshot, markdown: toMarkdown(redactSnapshot(snapshot).snapshot) };
}

test('URL-01 CV-01: resource query survives in an actual Markdown link', async ({ page }) => {
  const { markdown } = await capture(page);
  expect(markdown).toContain('[open the request in the project tracker](http://tools.example/request?organization-name=PROJECT-030&assignment-name=review-2)');
  for (const phrase of ['Project review', 'Oct 11 at 11:59 PM', 'Priority 100', 'External Tool', 'Submit your review in the external portal']) expect(markdown).toContain(phrase);
});

test('SL-01: Safe Links resolves locally to a distinct target', async ({ page }) => {
  const { markdown } = await capture(page);
  expect(markdown).toContain('[Register](https://events.example.com/register?event=DEMO2026)');
  expect(markdown).not.toContain('synthetic-meta');
});

test('MD-01 MD-02 MD-03 MD-06: visible button/anchor/span reference text survives', async ({ page }) => {
  const { markdown } = await capture(page);
  for (const phrase of ['TASK-314 or 323', 'TASK-261', 'TASK-325', 'TASK-340', 'TASK-361', 'TASK-362', 'TASK-391 or REVIEW-330', 'INTEG-330', ...['READY', 'OPEN', 'REVIEW', 'DRAFT', 'QUEUED', 'BLOCKED', 'DONE'].map(code => `attribute = ${code}`)]) expect(markdown).toContain(phrase);
});

test('MAIL-01 MAIL-02 MD-04 MD-05: layout paragraphs without flattening data tables', async ({ page }) => {
  const { markdown } = await capture(page);
  for (const heading of ['THIS WEEK', 'CAREER FAIRS', 'INTERNS + HIRES WANTED', 'NEXT WEEK', 'EXPLORE YOUR FUTURE', 'TRY THESE RESOURCES']) expect(markdown).toContain(`## ${heading}`);
  expect(markdown).toContain('| OPS-110 | DEPLOYMENT | A- | 2 | Q4 2025 | No |');
  expect(markdown).toContain('| TASK-162 | DATA IMPORT | TBD | (4) | Q4 2026 | No |');
  expect(markdown).toContain('When the pending tasks are complete the milestone can close.');
});

test('PII-01 PII-02: masking counts are distinct from uncollected controls/empty fields', async ({ page }) => {
  const { snapshot, markdown } = await capture(page);
  const redacted = redactSnapshot(snapshot);
  expect(redacted.counts).toMatchObject({ '个人编号': 1, '邮箱': 1, '电话': 1, '地址': 1 });
  expect(snapshot.diagnostics.formFieldsSkipped).toBe(3);
  expect(snapshot.diagnostics.emptyLabels).toBe(2);
  expect(markdown).toContain('不表示已脱敏');
  for (const secret of ['900000001', 'sample.user@workspace.example', '541) 555-0100', '123 Fictional Street', 'FORM-VALUE-NOT-READ', 'NEVER-READ-PASSWORD', 'NEVER-READ-TOKEN']) expect(markdown).not.toContain(secret);
  const unmasked = toMarkdown(redactSnapshot(snapshot, { email: false, personalId: false, phone: false, address: false }).snapshot);
  expect(unmasked).toContain('900000001');
  expect(unmasked).toContain('sample.user@workspace.example');
  for (const text of ['TASK-261', 'INTEG-330', 'attribute = READY']) expect(unmasked).toContain(text);
});

test('MAIL-03: known translation marker excluded with original Chinese retained; visible mode is reversible', async ({ page }) => {
  const original = await capture(page);
  const visible = await page.evaluate(extractPage, { translation: 'visible' });
  expect(original.markdown).not.toContain('合成翻译内容');
  expect(original.markdown).toContain('Native Chinese 中文原始内容');
  expect(original.snapshot.diagnostics.translationsSkipped).toBe(1);
  expect(toMarkdown(redactSnapshot(visible).snapshot)).toContain('合成翻译内容');
  expect(visible.links).toHaveLength(original.snapshot.links.length);
});

test('SEC-01 SEC-02 CV-02: no navigation/network/DOM mutation, no form value reads, honest external-tool boundary', async ({ page }) => {
  await page.goto('/tests/fixtures/regression.html');
  const before = await page.content();
  const remote = [];
  await page.route('**/*', route => { remote.push(route.request().url()); return route.abort(); });
  await page.evaluate(() => {
    for (const input of document.querySelectorAll('input')) Object.defineProperty(input, 'value', { get() { throw new Error('Form value must not be read'); } });
  });
  const snapshot = await page.evaluate(extractPage);
  expect(await page.content()).toBe(before);
  expect(remote).toEqual([]);
  expect(snapshot.warnings.join(' ')).toContain('外部工具或新窗口内容不在本页快照范围内');
  const markdown = toMarkdown(redactSnapshot(snapshot).snapshot);
  expect(markdown).toContain('不可信的引用数据');
  expect(markdown).not.toContain('已提交');
  await page.unroute('**/*');
  await page.setContent('<div><h1>Generic fallback</h1><p>Unrelated public page</p></div>');
  const generic = await page.evaluate(extractPage);
  expect(toMarkdown(generic)).toContain('Unrelated public page');
});

test('PERF-01: 25–50K input with eight tables/four complex tables, no silent truncation', async ({ page }) => {
  await page.goto('/tests/fixtures/empty.html');
  await page.evaluate(() => {
    const main = document.querySelector('main');
    for (let index = 0; index < 8; index++) {
      const table = document.createElement('table');
      const header = table.insertRow();
      const th = document.createElement('th');
      th.textContent = 'Requirement ' + index;
      if (index < 4) th.colSpan = 2;
      header.append(th);
      if (index >= 4) header.insertCell().textContent = 'Credits';
      for (let rowIndex = 0; rowIndex < 12; rowIndex++) {
        const row = table.insertRow();
        row.insertCell().textContent = `Synthetic requirement ${index}/${rowIndex}: ` + 'Rendered project content with no identity data. '.repeat(6);
        row.insertCell().textContent = 'Estimate 4 — Remaining';
      }
      main.append(table);
    }
    main.append('PERFORMANCE-END-MARKER');
  });
  const started = Date.now();
  const snapshot = await page.evaluate(extractPage);
  const markdown = toMarkdown(redactSnapshot(snapshot).snapshot);
  const elapsed = Date.now() - started;
  expect(snapshot.diagnostics.tables).toBe(8);
  expect(snapshot.diagnostics.complexTables).toBe(4);
  expect(snapshot.diagnostics.partial).toBe(false);
  expect(markdown).toContain('PERFORMANCE-END-MARKER');
  expect(markdown.length).toBeGreaterThan(25000);
  expect(elapsed).toBeLessThan(2000);
  const chunks = splitMarkdown(markdown);
  const copies = chunks.map((_, index) => chunkForCopy(chunks, index, { id: 'local-performance' }));
  expect(verifyParts(copies).text).toBe(markdown);
  test.info().annotations.push({ type: 'performance', description: `${snapshot.diagnostics.durationMs} ms DOM / ${elapsed} ms full pipeline / ${markdown.length} output chars` });
  await page.setContent('<main>' + '<div>'.repeat(210) + 'TOO-DEEP-CONTENT' + '</div>'.repeat(210) + '</main>');
  const limited = await page.evaluate(extractPage);
  expect(limited.diagnostics.partial).toBe(true);
  expect(limited.warnings.join(' ')).toContain('部分提取');
});

test('UI-01 UI-02 CHUNK-02: edited secrets require visible review before copy, and pasted parts can be checked', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.chrome = { tabs: { query: async () => [{ id: 1, url: 'chrome://settings' }] } };
    globalThis.testClipboard = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => globalThis.testClipboard.push(text) } });
  });
  await page.goto('/src/popup.html');
  await page.locator('#mode').selectOption('privacy');
  await page.locator('#preview').fill('[Download](https://files.example.com/?id=42&token=EDITED_SECRET)\nnew.member@example.com\nTASK-261; attribute = READY');
  await page.locator('#copy').click();
  await expect(page.locator('#status')).toContainText('请检查后再次点击复制');
  expect(await page.evaluate(() => testClipboard)).toEqual([]);
  const safe = await page.locator('#preview').inputValue();
  expect(safe).not.toContain('EDITED_SECRET');
  expect(safe).not.toContain('new.member@example.com');
  await expect(page.locator('#links')).not.toContainText('EDITED_SECRET');
  await expect(page.locator('#links')).toContainText('隐藏字段：token');
  await page.locator('#copy').click();
  expect(await page.evaluate(() => testClipboard.at(-1))).toBe(safe);
  await page.locator('#preview').fill('# Requirements\n' + 'TASK-261 — Remaining. '.repeat(1500));
  const count = await page.locator('#chunk option').count();
  expect(count).toBeGreaterThan(1);
  const copies = [];
  for (let index = 0; index < count; index++) {
    await page.locator('#chunk').selectOption(String(index));
    await page.locator('#copy-chunk').click();
    copies.push(await page.evaluate(() => testClipboard.at(-1)));
  }
  await page.locator('#chunk-check summary').click();
  await page.locator('#parts').fill(copies.join('\n\n'));
  await page.locator('#verify-parts').click();
  await expect(page.locator('#parts-result')).toContainText('校验通过');
  await page.locator('#parts').fill(copies.slice(1).join('\n\n'));
  await page.locator('#verify-parts').click();
  await expect(page.locator('#parts-result')).toContainText('缺少分片');
});
