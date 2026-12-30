import test from 'node:test';
import assert from 'node:assert/strict';
import { toMarkdown, assessIntegrity } from '../src/markdown.js';
import { redact as redactContent, redactSnapshot as redactCaptured, protectDraft as checkDraft } from '../src/redact.js';
import { splitMarkdown, chunkForCopy, verifyParts, parsePastedParts } from '../src/chunks.js';
import { analyzeURL as analyzeWithPolicy, markdownDestination } from '../src/links.js';

// Legacy privacy-policy regressions explicitly opt in. Default Full Fidelity
// and its no-redaction guarantees are exercised separately in fidelity.test.js.
const redact = (text, options = {}) => redactContent(text, { ...options, mode: 'privacy' });
const redactSnapshot = (snapshot, options = {}) => redactCaptured(snapshot, { ...options, mode: 'privacy' });
const protectDraft = (text, options = {}) => checkDraft(text, { ...options, mode: 'privacy' });
const analyzeURL = (value, base) => analyzeWithPolicy(value, base, { mode: 'privacy' });

const snapshot = blocks => ({ title: 'Audit', url: 'https://example.com/audit', capturedAt: '2026-10-12T12:00:00Z', scope: 'main', warnings: ['Only rendered content'], blocks });
const cell = (text, header = false, rowSpan = 1, colSpan = 1) => ({ text, header, rowSpan, colSpan, nested: [] });

test('Markdown retains item-estimate relationships and escapes table pipes', () => {
  const result = toMarkdown(snapshot([{ type: 'table', rows: [[cell('Item', true), cell('Estimate', true)], [cell('TASK-121 | Writing'), cell('3')]], complex: false }]));
  assert.ok(result.includes('| TASK-121 \\| Writing | 3 |'));
  assert.ok(result.includes('Source URL: https://example.com/audit'));
  assert.ok(result.includes('不可信的引用数据'));
});

test('headerless table keeps first data row and supplies neutral column names', () => {
  const result = toMarkdown(snapshot([{ type: 'table', rows: [[cell('TASK-161'), cell('4')], [cell('TASK-121'), cell('3')]], complex: false }]));
  assert.ok(result.includes('| 列 1 | 列 2 |'));
  assert.ok(result.includes('| TASK-161 | 4 |'));
});

test('complex table labels original cell spans instead of guessing a grid', () => {
  const result = toMarkdown(snapshot([{ type: 'table', complex: true, rows: [[cell('Science', false, 2), cell('8')], [cell('Complete', false, 1, 2)]] }]));
  assert.match(result, /rowspan=2；colspan=1/);
  assert.match(result, /rowspan=1；colspan=2/);
  assert.match(result, /第 2 行/);
});

test('privacy masks labeled personal IDs and leaves unrelated numbers intact', () => {
  const result = redact('Employee ID: 812345678\n会员编号：M-420\nOrder: 912345678\nsample_user@example.com (541) 555-0123\nHome address: 123 Test Street\nTASK-161 | estimate 4 | Ready | score 3.75 | 2026-10-12');
  for (const secret of ['812345678', 'M-420', 'sample_user@example.com', '555-0123', '123 Test Street']) assert.ok(!result.text.includes(secret));
  assert.ok(result.text.includes('Order: 912345678'));
  assert.equal(result.counts['个人编号'], 2);
  assert.ok(result.text.includes('TASK-161 | estimate 4 | Ready | score 3.75 | 2026-10-12'));
});

test('credentials remain masked when personal-data rules are disabled', () => {
  const result = redact('access_token=secret-value password: secret-pass\nBearer ABCD1234==\nmember@example.com\neyJabcdefghijk.abcdefghijk.abcdefghijk', { email: false, personalId: false, phone: false, address: false });
  assert.ok(result.text.includes('member@example.com'));
  for (const secret of ['secret-value', 'secret-pass', 'ABCD1234', 'eyJabcdefghijk']) assert.ok(!result.text.includes(secret));
});

test('snapshot redaction occurs before Markdown escaping and does not mutate input', () => {
  const input = snapshot([{ type: 'paragraph', text: 'sample_user@example.com access_token=private-secret' }]);
  const result = redactSnapshot(input);
  const markdown = toMarkdown(result.snapshot);
  assert.ok(!markdown.includes('private-secret'));
  assert.ok(!markdown.includes('sample_user'));
  assert.ok(input.blocks[0].text.includes('private-secret'));
  assert.equal(result.counts['邮箱'], 1);
});

test('edited escaped Markdown can be redacted again', () => {
  const result = redact('sample\\_user@example.com access\\_token=private-secret');
  assert.ok(!result.text.includes('sample'));
  assert.ok(!result.text.includes('private-secret'));
});

test('chunking is lossless for long paragraphs, tables and Unicode', () => {
  const text = '😀'.repeat(130) + '\n\n' + '| TASK-161 | 4 |\n'.repeat(200) + '末尾';
  const chunks = splitMarkdown(text, 101);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every(chunk => chunk.length <= 101));
  assert.ok(chunks.every(chunk => !/[\uD800-\uDBFF]$/.test(chunk)));
  assert.match(chunkForCopy(chunks, 0), /分片 1\//);
  assert.ok(chunkForCopy(chunks, chunks.length - 1).includes('末尾'));
});

test('long unspaced paragraphs split at grapheme boundaries and verify after copying', () => {
  const text = '正文'.repeat(5999) + '👩‍👩‍👧‍👦' + '后文'.repeat(7000);
  const chunks = splitMarkdown(text);
  assert.equal(chunks.length, 3);
  assert.ok(chunks.every(chunk => chunk.length <= 12000));
  assert.ok(chunks.some(chunk => chunk.includes('👩‍👩‍👧‍👦')));
  assert.equal(verifyParts(chunks.map((_, index) => chunkForCopy(chunks, index))).text, text);
});

test('a single long line of short words does not overflow the argument stack', () => {
  const text = 'word '.repeat(200000);
  const chunks = splitMarkdown(text);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every(chunk => chunk.length <= 12000));
});

test('empty output yields no chunks and invalid limits fail clearly', () => {
  assert.deepEqual(splitMarkdown(''), []);
  assert.throws(() => splitMarkdown('data', 0));
});

test('URL-01 URL-02: preserve repeated, empty, case-sensitive and encoded query semantics', () => {
  const value = 'https://courses.example.com/cloud?organization-name=PROJECT-030&assignment-name=review-2&tag=A&tag=B&empty=&x=%26%3D&value=%252F&lang=%E4%B8%AD%E6%96%87&Page=2';
  assert.equal(analyzeURL(value).href, value);
  assert.equal(new URL(analyzeURL(value).href).searchParams.get('value'), '%2F');
  assert.ok(markdownDestination('https://example.com/x(a)?x=1&empty=').includes('x%28a%29?x=1&empty='));
});

test('URL-03 URL-05 URL-08: query, fragment, signed credentials and identities are protected', () => {
  const input = 'https://files.example.com/download?id=42&access_token=SYNTHETIC_SECRET&X-Amz-Signature=SYNTHETIC_SIGNATURE&email=member%40example.com#access_token=HASH_SECRET';
  const result = analyzeURL(input);
  assert.equal(result.status, 'redacted');
  for (const secret of ['SYNTHETIC_SECRET', 'SYNTHETIC_SIGNATURE', 'member%40example.com', 'HASH_SECRET']) assert.ok(!JSON.stringify(result).includes(secret));
  assert.ok(result.href.includes('id=42'));
  assert.ok(result.redactedParameterNames.includes('fragment:access_token'));
  assert.ok(result.reasons.join(' ').includes('可能不可访问'));
});

test('URL-04 URL-06 URL-07: route/relative resolution and dangerous scheme refusal', () => {
  assert.equal(analyzeURL('../files/1?download=1#module/assignment/2', 'https://example.com/courses/3/').href, 'https://example.com/courses/files/1?download=1#module/assignment/2');
  for (const raw of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///private/profile.txt']) assert.equal(analyzeURL(raw).status, 'blocked');
});

test('URL-03: encoding, userinfo, path credentials and high entropy cannot bypass protection', () => {
  const values = [
    'https://user:secret@example.com/?%61ccess%5Ftoken=SYNTHETIC_SECRET',
    'https://example.com/token/PATH_SECRET',
    'https://example.com/?x=eyJabcdefghijk.abcdefghijk.abcdefghijk',
    'https://example.com/?x=AbCdEf0123456789AbCdEf0123456789',
    'https://example.com/?x=access%255Ftoken%253DENCODED_SECRET',
    'https://example.com/?member_id=900000001'
  ];
  for (const raw of values) {
    const output = analyzeURL(raw);
    assert.equal(output.status, 'redacted');
    for (const secret of ['SYNTHETIC_SECRET', 'PATH_SECRET', 'ENCODED_SECRET', 'eyJabcdefghijk', 'AbCdEf0123456789', '900000001', 'user:secret']) assert.ok(!JSON.stringify(output).includes(secret));
  }
});

const wrap = (target, host = 'nam04.safelinks.protection.outlook.com') => `https://${host}/?url=${encodeURIComponent(target)}&data=SYNTHETIC_TRACKING`;
test('SL-01 SL-02: unwrap local Safe Links variants, protect the target and discard wrapper data', () => {
  for (const host of ['nam04.safelinks.protection.outlook.com', 'eur01.safelinks.protection.outlook.com', 'safelinks.protection.outlook.com']) {
    const target = 'https://events.example.com/register?event=DEMO2026&x=%252F&empty=&tag=A&tag=B';
    const result = analyzeURL(wrap(target, host));
    assert.equal(result.href, target);
    assert.equal(result.status, 'unwrapped');
    assert.equal(result.sourceDomain, host);
    assert.equal(result.targetDomain, 'events.example.com');
    assert.ok(!JSON.stringify(result).includes('SYNTHETIC_TRACKING'));
  }
  const privateResult = analyzeURL(wrap('https://files.example.com/download?token=SYNTHETIC_SECRET'));
  assert.equal(privateResult.status, 'redacted');
  assert.equal(privateResult.unwrapped, true);
  assert.ok(!JSON.stringify(privateResult).includes('SYNTHETIC_SECRET'));
  assert.ok(analyzeURL(wrap('http://events.example.com/?event=1')).reasons.join('').includes('HTTP'));
});

test('SL-03: missing, duplicate, dangerous, excessive and spoofed wrappers are bounded', () => {
  for (const raw of [
    'https://nam04.safelinks.protection.outlook.com/?data=private',
    wrap('javascript:alert(1)'), wrap('data:text/plain,test'), wrap('file:///private'),
    wrap('not a URL'), wrap('https://example.com') + '&url=https%3A%2F%2Fother.example.com',
    wrap(wrap(wrap(wrap('https://example.com')))),
    'https://example.com/' + 'x'.repeat(17000)
  ]) assert.equal(analyzeURL(raw).status, 'blocked');
  const nested = analyzeURL(wrap(wrap('https://events.example.com/?event=2')));
  assert.equal(nested.href, 'https://events.example.com/?event=2');
  const spoof = analyzeURL(wrap('https://example.com/', 'nam04.safelinks.protection.outlook.com.evil.example'));
  assert.equal(spoof.unwrapped, false);
});

test('PII-01: count DOM occurrences once despite derived text and split inline spans', () => {
  const input = snapshot([{ type: 'paragraph', text: 'sample.user@workspace.example', runs: [{ text: 'sample.user' }, { text: '@workspace.example' }] }]);
  const result = redactSnapshot(input);
  assert.equal(result.counts['邮箱'], 1);
  assert.ok(!toMarkdown(result.snapshot).includes('sample.user'));
  assert.equal(protectDraft(toMarkdown(result.snapshot)).changed, false);
});

test('UI-01 UI-02: edited Markdown credentials/URLs rechecked and safe text stays idempotent', () => {
  const edited = '[Download](https://files.example.com/?id=42&token=EDITED_SECRET)\naccess_token=TEXT_SECRET\nmember@example.com\nTASK-261; attribute = READY';
  const result = protectDraft(edited);
  for (const secret of ['EDITED_SECRET', 'TEXT_SECRET', 'member@example.com']) assert.ok(!result.text.includes(secret));
  assert.ok(result.text.includes('id=42'));
  assert.ok(result.text.includes('TASK-261; attribute = READY'));
  assert.equal(protectDraft(result.text).changed, false);
  const escaped = toMarkdown(redactSnapshot(snapshot([{ type: 'paragraph', text: 'Home address: 123 Test Street\npassword: SECRET' }])).snapshot);
  assert.equal(protectDraft(escaped).changed, false);
});

test('CHUNK-01: lossless semantic chunks keep long links, table rows and grapheme sequences intact', () => {
  const row = '| TASK-261 | ' + 'x'.repeat(150) + ' |\n';
  const url = '[Resource](https://example.com/?assignment-name=' + 'a'.repeat(150) + ')\n';
  const text = '# Requirements\n' + '👩‍👩‍👧‍👦'.repeat(20) + '\n' + row + url + 'Ordinary words. '.repeat(100);
  const chunks = splitMarkdown(text, 101);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.some(chunk => chunk.includes(row)));
  assert.ok(chunks.some(chunk => chunk.includes(url)));
  const copies = chunks.map((_, index) => chunkForCopy(chunks, index, { id: 'local-synthetic', capturedAt: '2026-10-13T12:00:00Z' }));
  assert.equal(verifyParts(copies).text, text);
  assert.equal(verifyParts(parsePastedParts(copies.join('\n\n'))).text, text);
});

test('CHUNK-02: missing, duplicate, reordered, edited and mixed-revision parts are rejected', () => {
  const chunks = splitMarkdown('row '.repeat(200), 101);
  const copies = chunks.map((_, index) => chunkForCopy(chunks, index, { id: 'local-synthetic' }));
  for (const broken of [copies.filter((_, index) => index !== 1), [...copies, copies[1]], [...copies].reverse(), [copies[0].replace('row ', 'bad '), ...copies.slice(1)], [copies[0].replace('local-synthetic', 'local-other'), ...copies.slice(1)]]) assert.ok(verifyParts(broken).errors.length > 0);
});

test('CHUNK-01: a 25,771-character snapshot has three lossless parts with one random identity', () => {
  const text = 'Row words. '.repeat(2400).slice(0, 25771);
  const chunks = splitMarkdown(text);
  assert.equal(chunks.length, 3);
  const copies = chunks.map((_, index) => chunkForCopy(chunks, index, { id: 'local-synthetic-three' }));
  assert.equal(verifyParts(copies).text, text);
});

test('MD-06: reference baseline mismatch is explicit instead of dictionary-based completion', () => {
  const input = { ...snapshot([{ type: 'paragraph', text: 'Requires' }]), referenceCandidates: ['TASK-499', 'attribute = TEST'] };
  assert.deepEqual(assessIntegrity(input).missing, ['TASK-499', 'attribute = TEST']);
  assert.ok(toMarkdown(input).includes('有 2 个页面编号或属性片段未在输出中找到'));
  assert.ok(!toMarkdown(input).includes('Requires TASK-499'));
});

test('URL-03: PII/secrets in URL-shaped anchor labels are safe in the audit too', () => {
  const secretURL = 'https://example.com/?token=LABEL_SECRET';
  const input = { ...snapshot([{ type: 'paragraph', text: secretURL, runs: [{ text: secretURL, linkId: 0 }] }]), links: [{ label: secretURL, href: secretURL }] };
  const output = redactSnapshot(input);
  assert.ok(!JSON.stringify(output).includes('LABEL_SECRET'));
  assert.ok(!toMarkdown(output.snapshot).includes('LABEL_SECRET'));
});

test('PERF-01: long non-email tokens do not cause quadratic email scanning', () => {
  const start = Date.now();
  const output = redact('A'.repeat(100000) + ' member@example.com ' + 'B'.repeat(1000) + '@example.com');
  assert.ok(!output.text.includes('member@example.com'));
  assert.ok(output.text.includes('[超长邮箱候选已遮盖]'));
  assert.ok(Date.now() - start < 1000);
});


test('repeated copies keep partial headings local to each revision', () => {
  const source = ['# Main\n## ', 'First', ' heading\nBody\n', '#### ', 'End\n', 'tail'];
  for (const chunks of [source, Object.freeze([...source])]) {
    const copies = chunks.map((_, i) => chunkForCopy(chunks, i));
    assert.equal(verifyParts(copies).text, chunks.join(''));
    const labels = copies.map(copy => /context_only: (.*?)（/.exec(copy)[1]);
    assert.deepEqual(labels, ['快照起始', 'Main', 'First', 'First heading', 'First heading', 'End']);
  }
  const before = chunkForCopy(source, 1);
  source[0] = '# Edited\n';
  assert.notEqual(chunkForCopy(source, 1), before);
  assert.match(chunkForCopy(source, 1), /context_only: Edited/);
});


test('pasted Windows line endings preserve LF snapshot content', () => {
  const parts = Object.freeze(['# Title\n', 'Hello\nWorld\n']);
  const input = parts.map((_, i) => chunkForCopy(parts, i)).join('\n\n').replaceAll('\n', '\r\n');
  assert.deepEqual(verifyParts(parsePastedParts(input)), { text: parts.join(''), errors: [] });
});

test('sequential parts beyond the declared total are invalid', () => {
  const parts = ['one', 'two'];
  const copies = parts.map((_, i) => chunkForCopy(parts, i).replace(`part: ${i+1}/2`, `part: ${i+1}/1`));
  assert.equal(verifyParts(copies).text, null);
});
