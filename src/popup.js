import { extractPage } from './extractor.js';
import { toMarkdown, assessIntegrity } from './markdown.js';
import { redactSnapshot, protectDraft } from './redact.js';
import { summarizeLinks } from './links.js';
import { splitMarkdown, chunkForCopy, verifyParts, parsePastedParts } from './chunks.js';
import { loadPreferences, savePreferences } from './settings.js';

const $ = id => document.getElementById(id);
const preview = $('preview');
const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
const applyColorScheme = () => document.documentElement.classList.toggle('dark', colorScheme.matches);
applyColorScheme();
colorScheme.addEventListener('change', applyColorScheme);
let chunks = [];
let busy = false;
let captureState = 'idle';
const safeCaptureLinks = new Map();
let chunkMetadata = { id: `local-${crypto.randomUUID()}`, capturedAt: 'unknown', mode: 'full' };
const preferenceIds = ['mode', 'scope', 'translation', 'email', 'personalId', 'phone', 'address'];
const rules = () => ({ mode: $('mode').value, ...Object.fromEntries(['email', 'personalId', 'phone', 'address'].map(id => [id, $(id).checked])) });
let preferenceWrites = Promise.resolve();

function persistPreferences() {
  const preferences = { ...rules(), scope: $('scope').value, translation: $('translation').value };
  preferenceWrites = preferenceWrites.then(() => savePreferences(preferences)).then(saved => {
    if (!saved) status('设置未保存', 'error');
  });
}

function status(message, tone = '') {
  $('status').textContent = message;
  $('status').dataset.tone = tone;
}

function refresh() {
  document.body.dataset.busy = String(busy);
  document.body.dataset.mode = $('mode').value;
  preview.setAttribute('aria-busy', String(busy));
  $('capture-label').textContent = busy ? '正在读取…' : captureState === 'error' ? '重试读取页面' : captureState === 'idle' ? '读取当前页面' : '重新读取页面';
  $('capture-copy').disabled = busy;
  chunks = Object.freeze(splitMarkdown(preview.value));
  const prior = $('chunk').selectedIndex;
  $('chunk').replaceChildren(...chunks.map((chunk, index) => {
    const option = document.createElement('option');
    option.value = index;
    option.textContent = `分片 ${index + 1}/${chunks.length} · ${chunk.length} 字符`;
    return option;
  }));
  if (!chunks.length) {
    const option = document.createElement('option');
    option.textContent = '暂无分片';
    $('chunk').append(option);
  }
  $('chunk').selectedIndex = Math.max(0, Math.min(prior, chunks.length - 1));
  const empty = !preview.value.trim();
  for (const id of ['copy', 'copy-chunk', 'chunk', 'redact', 'clear']) $(id).disabled = busy || empty;
  $('privacy-options').hidden = $('mode').value !== 'privacy';
  $('redact').disabled = busy || empty || $('mode').value !== 'privacy';
  const oversized = chunks.some(chunk => chunk.length > 12000);
  $('stats').textContent = `${preview.value.length.toLocaleString()} 字符 · ${chunks.length} 分片${oversized ? ' · 超长整行保留，请检查长度' : ''}`;
  const audit = protectDraft(preview.value, rules());
  showLinks(audit.links.map(link => {
    const captured = safeCaptureLinks.get(link.href);
    return captured ? { ...link, label: protectDraft(captured.label, rules()).text, sourceDomain: captured.sourceDomain, targetDomain: captured.targetDomain, unwrapped: captured.unwrapped, status: captured.unwrapped && link.status === 'intact' ? 'unwrapped' : link.status } : link;
  }));
}

function showLinks(links) {
  const summary = summarizeLinks(links);
  $('link-box').hidden = !links.length;
  $('link-title').textContent = `链接审查 · ${summary.total}`;
  $('link-summary').textContent = $('mode').value === 'privacy'
    ? `预览 URL ${summary.total} · 保留 ${summary.intact} · 解包 ${summary.unwrapped} · 隐私处理 ${summary.redacted} · 阻止 ${summary.blocked} · 待核验 ${summary.uncertain}`
    : `预览 URL ${summary.total} · 保留 ${summary.intact} · 解包 ${summary.unwrapped} · 协议/格式阻止 ${summary.blocked} · 自动脱敏关闭`;
  const names = { intact: '保留', unwrapped: '已解包', redacted: '隐私处理', blocked: '已阻止', uncertain: '待核验' };
  const rows = links.slice(0, 200).map(link => {
    const li = document.createElement('li');
    li.textContent = `${link.label || 'URL'} · ${names[link.status]}${link.unwrapped ? ` · ${link.sourceDomain} → ${link.targetDomain}` : ''}\n${link.href || '[不输出可点击地址]'}${link.redactedParameterNames.length ? `\n隐藏字段：${link.redactedParameterNames.join('、')}` : ''}${link.reasons.length ? `\n${link.reasons.join('；')}` : ''}`;
    return li;
  });
  if (links.length > 200) { const li = document.createElement('li'); li.textContent = `另有 ${links.length - 200} 个 URL 未在列表展开；所有 URL 均已检查。`; rows.push(li); }
  $('links').replaceChildren(...rows);
}

function showRedaction(counts) {
  return Object.entries(counts).map(([kind, count]) => `${kind} ${count}`).join('、') || '本次未匹配敏感项，仍需手动检查';
}

function showWarnings(warnings) {
  $('warnings').replaceChildren(...warnings.map(message => {
    const li = document.createElement('li');
    li.textContent = message;
    return li;
  }));
  $('warning-box').hidden = !warnings.length;
  if (!warnings.length) $('warning-box').open = false;
  $('warning-title').textContent = `读取提示 · ${warnings.length}`;
}

async function capturePage(copyAll = false) {
  if (busy) return;
  busy = true;
  captureState = 'reading';
  $('capture').disabled = true;
  for (const id of preferenceIds) $(id).disabled = true;
  preview.disabled = true;
  // Clear previous content so a failed capture can never look like a fresh one.
  preview.value = '';
  safeCaptureLinks.clear();
  $('parts').value = '';
  $('parts-result').textContent = '';
  delete $('parts-result').dataset.tone;
  showWarnings([]);
  $('diagnostics').textContent = '正在读取当前页面…';
  refresh();
  status('正在本地读取…');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('未找到活动标签页。');
    if (!/^(https?|file):/.test(tab.url || '')) throw new Error('此页面不允许读取。请打开普通 http/https 网页；浏览器设置、扩展商店和 PDF 阅读器等页面可能受限制。');
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPage, args: [{ scope: $('scope').value, translation: $('translation').value }] });
    const snapshot = results.find(result => result.frameId === 0)?.result;
    if (!snapshot?.blocks) throw new Error('页面没有返回可读快照。请等待加载后重试。');
    const integrity = assessIntegrity(snapshot);
    const output = redactSnapshot(snapshot, rules());
    preview.value = toMarkdown(output.snapshot, { integrity });
    // A final text-level pass also covers visible URLs outside anchor elements.
    preview.value = protectDraft(preview.value, rules()).text;
    captureState = snapshot.blocks.length ? 'captured' : 'empty';
    for (const link of output.snapshot.links) {
      if (link.href && !safeCaptureLinks.has(link.href)) safeCaptureLinks.set(link.href, link);
    }
    chunkMetadata = { id: `local-${crypto.randomUUID()}`, capturedAt: snapshot.capturedAt, mode: $('mode').value };
    // The current-mode preview stays in memory only; snapshots never persist.
    const d = snapshot.diagnostics;
    const modeSummary = $('mode').value === 'privacy' ? `文字遮盖：${showRedaction(output.counts)}` : '完整提取 · 自动脱敏关闭';
    $('diagnostics').textContent = `表格 ${d.tables}（布局 ${d.layoutTables} / 复杂 ${d.complexTables}） · iframe ${d.framesRead} 已读 / ${d.framesSkipped} 未读 · ${d.durationMs} ms\n${modeSummary} · 表单值未读 ${d.formFieldsSkipped} · 无文字值标签 ${d.emptyLabels}`;
    showWarnings([...output.snapshot.warnings, ...integrity.warnings]);
    if (d.partial || !snapshot.blocks.length) $('warning-box').open = true;
    status(d.partial ? '部分提取' : snapshot.blocks.length ? '已读取' : '未找到正文', snapshot.blocks.length && !d.partial ? 'success' : 'error');
    if (copyAll && snapshot.blocks.length) {
      await copy(preview.value, d.partial ? '已复制部分提取的 Markdown，请核对读取提示' : '已读取并复制全部 Markdown', d.partial ? 'error' : 'success');
    }
  } catch (error) {
    captureState = 'error';
    const message = String(error.message || error);
    // Chrome errors may include the original private URL. Do not display those
    // arbitrary strings, which can contain query credentials or account details.
    const detail = /^(未找到活动标签页|此页面不允许读取|页面没有返回可读快照)/.test(message)
      ? message
      : '浏览器拒绝访问、页面导航中，或标签页已关闭。请等待加载完成后重新打开扩展。';
    $('diagnostics').textContent = '读取失败；此前预览已清空。';
    status('读取失败', 'error');
    showWarnings([`无法读取：${detail}`, '请确认网页已加载，重新打开扩展后重试。file:// 页面需在扩展详情中开启“允许访问文件网址”；跨域 iframe 请单独打开。']);
    $('warning-box').open = true;
  } finally {
    busy = false;
    $('capture').disabled = false;
    for (const id of preferenceIds) $(id).disabled = false;
    preview.disabled = false;
    refresh();
  }
}
$('capture').addEventListener('click', () => capturePage());
$('capture-copy').addEventListener('click', () => capturePage(true));

async function copy(text, message, tone = 'success') {
  try {
    await navigator.clipboard.writeText(text);
    status(message, tone);
  } catch {
    preview.disabled = false;
    preview.focus();
    preview.select();
    status('剪贴板不可用，已选中全部预览，请按 Ctrl/Cmd+C 手动复制。', 'error');
  }
}

function reviewBeforeCopy() {
  const result = protectDraft(preview.value, rules());
  if (!result.changed) return true;
  preview.value = result.text;
  refresh();
  status($('mode').value === 'privacy' ? '已更新安全预览；请检查后再次点击复制。' : '已更新链接/协议预览；请检查后再次点击复制。', 'error');
  return false;
}

$('copy').addEventListener('click', () => { if (reviewBeforeCopy()) copy(preview.value, '已复制全部 Markdown'); });
$('copy-chunk').addEventListener('click', () => {
  if (!reviewBeforeCopy()) return;
  const index = Number($('chunk').value);
  chunkMetadata.mode = $('mode').value;
  copy(chunkForCopy(chunks, index, chunkMetadata), `已复制分片 ${index + 1}/${chunks.length}`);
});
$('redact').addEventListener('click', () => {
  const result = protectDraft(preview.value, rules());
  preview.value = result.text;
  refresh();
  status(`再次脱敏：${showRedaction(result.counts)}`, 'success');
});
$('clear').addEventListener('click', () => {
  captureState = 'idle';
  preview.value = '';
  safeCaptureLinks.clear();
  $('parts').value = '';
  $('parts-result').textContent = '';
  delete $('parts-result').dataset.tone;
  showWarnings([]);
  $('diagnostics').textContent = '预览已清空。系统剪贴板中的副本需自行清理。';
  status('已清空');
  refresh();
});
for (const id of preferenceIds) $(id).addEventListener('change', () => {
  refresh();
  persistPreferences();
  status(id === 'mode' ? '模式已切换' : '设置已更新');
});
preview.addEventListener('input', () => { refresh(); status('已编辑'); });
$('verify-parts').addEventListener('click', () => {
  const parts = parsePastedParts($('parts').value);
  const result = verifyParts(parts);
  $('parts-result').textContent = result.errors.length ? result.errors.join('；') : `校验通过：${parts.length} 片，正文 ${result.text.length} 字符，无缺片/重复/乱序。`;
  $('parts-result').dataset.tone = result.errors.length ? 'error' : 'success';
});
for (const id of preferenceIds) $(id).disabled = true;
const loaded = await loadPreferences();
for (const [id, value] of Object.entries(loaded.preferences)) {
  if (typeof value === 'boolean') $(id).checked = value;
  else $(id).value = value;
}
for (const id of preferenceIds) $(id).disabled = false;
$('capture').disabled = false;
document.body.dataset.ready = 'true';
refresh();
