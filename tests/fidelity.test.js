import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeURL, sanitizeSnapshotLinks } from '../src/links.js';
import { redact, redactSnapshot, protectDraft } from '../src/redact.js';
import { toMarkdown } from '../src/markdown.js';
import { loadPreferences, savePreferences, normalizePreferences, PREFERENCES_KEY } from '../src/settings.js';

const job = 'https://jobs.example/listings/Software-Engineering_JobIdentifier0123456789ABCD';
const meeting = 'https://meet.example/j/90000000000?pwd=SyntheticMeetingPass0123456789ABCD&x=%252F#success';
const resource = 'http://library.example/resources/archive/SyntheticPublicResourceIdentifier0123456789ABCD/overview';
const source = 'https://outlook.cloud.microsoft/mail/inbox/id/SyntheticMailIdentifier0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ?view=all#success';
const wrap = target => 'https://nam04.safelinks.protection.outlook.com/?url=' + encodeURIComponent(target) + '&data=synthetic-wrapper-data';

test('FF-URL: default preserves long resource paths, meeting links, fragments and source IDs', () => {
  for (const href of [job, meeting, resource, source, 'https://example.com/?access_token=VISIBLE_TOKEN&name=Example&email=member%40example.com']) {
    const result = analyzeURL(href);
    assert.equal(result.href, href);
    assert.deepEqual(result.redactedParameterNames, []);
    assert.equal(result.status, 'intact');
  }
});

test('FF-SL: Safe Links decoding stays local, preserving full target bytes', () => {
  for (const target of [job, meeting, resource, 'https://example.com/?tag=A&tag=B&empty=&x=%252F#success']) {
    const result = analyzeURL(wrap(target));
    assert.equal(result.href, target);
    assert.equal(result.status, 'unwrapped');
    assert.equal(result.targetDomain, new URL(target).hostname);
    assert.ok(!JSON.stringify(result).includes('synthetic-wrapper-data'));
  }
});

test('FF-TEXT: personal data and visible password/token text are unchanged by default', () => {
  const text = 'Name: Example Member\nCustomer ID: 900000001\nmember@example.com\n(541) 555-0100\nHome address: 123 Fictional Street\npassword: VISIBLE_PASSWORD\naccess_token=VISIBLE_TOKEN';
  assert.equal(redact(text).text, text);
  assert.equal(protectDraft(text).text, text);
  assert.deepEqual(redact(text).counts, {});
});

test('FF-SNAPSHOT: Source URL and Markdown retain content without redaction notices', () => {
  const snapshot = { title: 'Example Member', url: source, capturedAt: '2026-10-14T12:00:00Z', scope: 'main', warnings: [], blocks: [{ type: 'paragraph', text: 'member@example.com password: VISIBLE_PASSWORD', runs: [{ text: 'member@example.com password: VISIBLE_PASSWORD' }] }], links: [] };
  const result = redactSnapshot(snapshot);
  const markdown = toMarkdown(result.snapshot);
  assert.equal(result.snapshot.url, source);
  assert.ok(markdown.includes('member@example.com'));
  assert.ok(markdown.includes('VISIBLE\\_PASSWORD'));
  assert.ok(markdown.includes('Full Fidelity'));
  assert.ok(!markdown.includes('已遮盖'));
  assert.ok(!markdown.includes('隐藏敏感'));
  assert.equal(sanitizeSnapshotLinks(snapshot).sourceLink.href, source);
});

test('FF-PROTOCOL: mailto/tel allowed, executable and file schemes still blocked', () => {
  for (const href of ['mailto:support@example.com?subject=Project%20help', 'tel:+15551234567']) assert.equal(analyzeURL(href).href, href);
  for (const href of ['javascript:alert(1)', 'data:text/html,hello', 'file:///private']) assert.equal(analyzeURL(href).status, 'blocked');
});

test('FF-BYTES: preserve target encoding, case, repeated/empty parameters and credentials verbatim', () => {
  const href = 'https://EXAMPLE.com:443/Path/%2f?pwd=Ab%2Bc%2F%3D&tag=A&tag=B&empty=&x=%252F&access_token=VISIBLE_TOKEN#success';
  const record = analyzeURL(wrap(href));
  assert.equal(record.href, href);
  assert.equal(record.originalHref, href);
  assert.equal(protectDraft(`[Meeting](${href})`).text, `[Meeting](${href})`);
  assert.equal(new URL(record.href).searchParams.get('pwd'), 'Ab+c/=');
});

test('FF-PRIVACY: opt-in keeps old redaction separate from decoding and protocol checks', () => {
  const input = wrap(meeting);
  const result = analyzeURL(input, undefined, { mode: 'privacy' });
  assert.equal(result.unwrapped, true);
  assert.equal(result.status, 'redacted');
  assert.ok(!result.href.includes('SyntheticMeetingPass'));
  assert.ok(!('originalHref' in result));
  assert.ok(!redact('password: VISIBLE_PASSWORD member@example.com', { mode: 'privacy' }).text.includes('VISIBLE_PASSWORD'));
  for (const href of ['mailto:support@example.com', 'tel:+15551234567']) assert.equal(analyzeURL(href, undefined, { mode: 'privacy' }).status, 'redacted');
});

test('FF-SETTINGS: persist only allowlisted enums/booleans and default to full on empty/corrupt storage', async () => {
  const persisted = {};
  const calls = [];
  const storage = {
    setAccessLevel: async value => calls.push(value),
    get: async key => { assert.equal(key, PREFERENCES_KEY); return persisted; },
    set: async value => Object.assign(persisted, value)
  };
  assert.equal((await loadPreferences(storage)).preferences.mode, 'full');
  assert.deepEqual(calls[0], { accessLevel: 'TRUSTED_CONTEXTS' });
  await savePreferences({ mode: 'privacy', email: false, url: meeting, preview: 'DO-NOT-SAVE', token: 'DO-NOT-SAVE' }, storage);
  assert.equal((await loadPreferences(storage)).preferences.mode, 'privacy');
  assert.equal((await loadPreferences(storage)).preferences.email, false);
  assert.deepEqual(Object.keys(persisted), [PREFERENCES_KEY]);
  assert.ok(!JSON.stringify(persisted).includes('DO-NOT-SAVE'));
  assert.ok(!JSON.stringify(persisted).includes('meeting'));
  assert.equal(normalizePreferences({ mode: 'invalid', email: 'invalid' }).mode, 'full');
  assert.equal(normalizePreferences({ studentId: false }).personalId, false);
  assert.equal(normalizePreferences({ studentId: false, personalId: true }).personalId, true);
  const failing = { get: async () => { throw new Error('unavailable'); }, set: async () => { throw new Error('unavailable'); } };
  assert.equal((await loadPreferences(failing)).preferences.mode, 'full');
  assert.equal(await savePreferences({ mode: 'privacy' }, failing), false);
});
