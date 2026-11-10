import { sanitizeSnapshotLinks, analyzeURL } from './links.js';

// Full Fidelity is the default. The existing privacy rules run only when the
// user explicitly selects privacy mode; masked text cannot reconstruct originals.
export function redact(text, options = {}) {
  if (options.mode !== 'privacy') return { text: String(text), counts: {} };
  let output = String(text);
  const counts = {};
  const replace = (kind, pattern, replacement) => {
    output = output.replace(pattern, (...args) => {
      const result = typeof replacement === 'function' ? replacement(...args) : replacement;
      if (result !== args[0]) counts[kind] = (counts[kind] || 0) + 1;
      return result;
    });
  };
  replace('凭据', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[凭据已遮盖]');
  replace('凭据', /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [凭据已遮盖]');
  replace('凭据', /((?:password|passwd|token|secret|signature|session(?:(?:\\?[_ -])?(?:id|token))?|(?:access|refresh|id|sso|api)(?:\\?[_ -])?(?:token|key)|authorization|密码|口令|会话令牌)\s*[=:：]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;，；]+)/gi, (match, label) => /\\?\[凭据已遮盖\\?\]/.test(match) ? match : `${label}[凭据已遮盖]`);
  if (options.email !== false && output.includes('@')) {
    // Tokenize first: a greedy email regex over a huge non-email word followed
    // by a separate @ can otherwise repeatedly rescan the entire long word.
    output = output.replace(/\S+/g, token => {
      if (!token.includes('@')) return token;
      if (token.length > 320) { counts['邮箱'] = (counts['邮箱'] || 0) + 1; return '[超长邮箱候选已遮盖]'; }
      return token.replace(/[A-Z0-9.!#$%&'*+/=?^_`{|}~\\-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}/gi, () => { counts['邮箱'] = (counts['邮箱'] || 0) + 1; return '[邮箱已遮盖]'; });
    });
  }
  if (options.personalId !== false) {
    const maskId = (match, label, id) => /\d/.test(id) ? `${label}[个人编号已遮盖]` : match;
    replace('个人编号', /(\b(?:member|employee|customer|personal|user|account|contact)\s+(?:id\b|number\b|no\b\.?)\s*(?:[:：#=]\s*|\s+))([a-z0-9][a-z0-9-]{2,31})(?![a-z0-9-])/gi, maskId);
    replace('个人编号', /((?:个人编号|会员编号|员工编号|客户编号|用户编号|账号编号)\s*[:：#=]\s*)([a-z0-9][a-z0-9-]{2,31})(?![a-z0-9-])/gi, maskId);
  }
  if (options.phone !== false) replace('电话', /(?<!\d)(?:\+1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]\d{4}(?!\d)/g, '[电话已遮盖]');
  if (options.address !== false) {
    replace('地址', /((?:mailing\s+address|home\s+address|street\s+address|邮寄地址|家庭地址|住址)\s*[:：]\s*)[^\r\n]+/gi, (match, label) => /\\?\[地址已遮盖\\?\]/.test(match) ? match : `${label}[地址已遮盖]`);
    replace('地址', /\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){1,6}(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Lane|Ln|Boulevard|Blvd|Court|Ct|Way)\b(?:\.?\s*(?:Apt|Unit|#)\s*[\w-]+)?/gi, '[地址已遮盖]');
  }
  return { text: output, counts };
}

export function redactSnapshot(snapshot, options = {}) {
  snapshot = sanitizeSnapshotLinks(snapshot, options);
  if (snapshot.contentMode !== 'privacy') return { snapshot, counts: {} };
  options = { ...options, mode: 'privacy' };
  const counts = {};
  function visit(value, key = '', counted = true) {
    // URL policy already masks credential and PII values at component boundaries;
    // text regexes must not corrupt the URL syntax or the encoded placeholder.
    if (key === 'href' || key === 'url') return value;
    if (typeof value === 'string') {
      const result = protectDraft(value, options);
      if (counted) for (const [kind, count] of Object.entries(result.counts)) counts[kind] = (counts[kind] || 0) + count;
      return result.text;
    }
    if (Array.isArray(value)) return value.map(item => visit(item, '', counted && key !== 'links'));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      if (key === 'runs') {
        const merged = [];
        for (const run of item) {
          const previous = merged.at(-1);
          if (previous && previous.linkId === undefined && run.linkId === undefined) previous.text += run.text;
          else merged.push({ ...run });
        }
        item = merged;
      }
      return [key, visit(item, key, counted && !(key === 'text' && value.runs))];
    }));
    return value;
  }
  // Baseline reference tokens may contain personal IDs without their labels.
  // Keep them out of the redacted snapshot; integrity is checked before masking.
  const { referenceCandidates, ...content } = snapshot;
  return { snapshot: visit(content), counts };
}
// Run before every clipboard write. Changed content is first shown for review;
// callers must never silently copy a different text from the visible preview.
export function protectDraft(text, options = {}) {
  const links = [];
  const counts = {};
  let position = 0;
  let output = '';
  const redactText = value => {
    const result = redact(value, options);
    for (const [kind, count] of Object.entries(result.counts)) counts[kind] = (counts[kind] || 0) + count;
    return result.text;
  };
  const pattern = /(?:https?:\/\/|mailto:|tel:|javascript:|data:|file:\/\/)[^\s<>"'〔\u0000-\u001F]+/gi;
  for (const match of String(text).matchAll(pattern)) {
    let raw = match[0];
    let suffix = '';
    // Preserve closing Markdown delimiters and sentence punctuation. Literal
    // balanced parentheses inside a URL remain part of the URL.
    while (/[).,;]$/.test(raw)) {
      if (raw.endsWith(')') && (raw.match(/\)/g) || []).length <= (raw.match(/\(/g) || []).length) break;
      suffix = raw.at(-1) + suffix;
      raw = raw.slice(0, -1);
    }
    output += redactText(String(text).slice(position, match.index));
    const record = analyzeURL(raw, undefined, options);
    links.push(record);
    output += (record.href || '[不安全链接已阻止]') + suffix;
    position = match.index + match[0].length;
  }
  output += redactText(String(text).slice(position));
  return { text: output, counts, links, changed: output !== String(text) };
}
