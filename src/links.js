// No network I/O. All decoding used for risk inspection is separate from the
// original encoded components, which are preserved when no replacement is needed.
const SENSITIVE = new Set(['accesstoken', 'idtoken', 'refreshtoken', 'session', 'sessionid', 'sessiontoken', 'jsessionid', 'phpsessid', 'auth', 'authorization', 'apikey', 'secret', 'password', 'passwd', 'pwd', 'passcode', 'otp', 'token', 'sig', 'signature', 'key', 'code', 'state', 'samlrequest', 'samlresponse', 'relaystate', 'assertion', 'ticket', 'credential', 'xamzsignature', 'xamzcredential', 'xamzsecuritytoken', 'xgoogsignature', 'xgoogcredential', 'personalid', 'memberid', 'employeeid', 'customerid', 'accountid', 'contactid', 'netid', 'sid', 'uid', 'email', 'phone', 'address', 'name', 'firstname', 'lastname', 'fullname', 'username', 'userid', 'account']);
const RESOURCE = new Set(['organizationname', 'assignmentname', 'project', 'projectid', 'task', 'taskid', 'ticket', 'ticketid', 'assignmentid', 'page', 'sort', 'filter', 'lang', 'section', 'id', 'event', 'eventid', 'download', 'view', 'q', 'search', 'tab', 'module', 'moduleid', 'format', 'limit', 'offset', 'empty', 'x', 'value', 'tag']);
const MARKER = '%5BREDACTED%5D';
const normalizedKey = key => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const safeLinksHost = host => /^(?:[a-z0-9-]+\.)?safelinks\.protection\.outlook\.com$/i.test(host);

function inspect(value) {
  let decoded = value.replace(/\+/g, ' ');
  for (let count = 0; count < 2; count++) {
    try { const next = decodeURIComponent(decoded); if (next === decoded) break; decoded = next; } catch { break; }
  }
  return decoded;
}

function riskyValue(value) {
  const text = inspect(value);
  if (/^\[REDACTED\]$/i.test(text)) return false;
  return /\beyJ[\w-]+\.[\w-]+\.[\w-]+\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:access[_-]?token|refresh[_-]?token|password|secret|session|signature|api[_-]?key)\s*[=:]|(?:\+1[ .-]?)?(?:\(\d{3}\)|\d{3}[ .-])\s*\d{3}[ .-]\d{4}/i.test(text) ||
    /[a-z0-9_-]{40,}/i.test(text) || /(?=[A-Za-z0-9_-]{24,})(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}/.test(text);
}

function safeDomain(host) {
  return host.split('.').map(part => riskyValue(part) ? 'redacted' : part).join('.');
}

export function analyzeURL(value, base = 'https://invalid.example/', options = {}) {
  const privacy = options.mode === 'privacy';
  const record = { href: '', status: 'intact', sourceDomain: '', targetDomain: '', redactedParameterNames: [], reasons: [], unwrapped: false };
  const hidden = new Set();
  const reasons = new Set();
  const block = reason => ({ ...record, href: '', status: 'blocked', reasons: [reason], redactedParameterNames: Array.from(hidden) });
  if (typeof value !== 'string' || !value.trim()) return block('缺少 href');
  if (/[\u0000-\u001F\u007F]/.test(value)) return block('URL 含控制字符');
  if (value.length > 16384) return block('URL 超过 16,384 字符限制');
  let url;
  try { url = new URL(value, base); } catch { return block('URL 无法解析'); }
  let originalHref = /^[a-z][a-z0-9+.-]*:/i.test(value.trim()) ? value.trim() : url.href;
  record.sourceDomain = privacy ? safeDomain(url.hostname) : url.hostname;
  let depth = 0;
  while (options.unwrap !== false && safeLinksHost(url.hostname)) {
    if (++depth > 3) return block('Safe Links 嵌套超过 3 层，未恢复');
    if (!['https:', 'http:'].includes(url.protocol)) return block('Safe Links 协议不允许');
    if (url.searchParams.getAll('url').length !== 1) return block('Safe Links 缺少或重复 url 参数，未恢复');
    // URLSearchParams decodes exactly one wrapper layer. Do not decode target
    // query values again or treat arbitrary redirect parameters as trusted.
    const target = url.searchParams.get('url');
    if (!target || target.length > 16384 || /[\u0000-\u001F\u007F]/.test(target) || !/^https?:\/\//i.test(target)) return block('Safe Links 目标无效或协议不允许');
    try { url = new URL(target); } catch { return block('Safe Links 目标无法解析'); }
    originalHref = target;
    record.unwrapped = true;
  }
  if (!['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)) return block('仅允许 http/https/mailto/tel 链接');
  // Protocol validation and Safe Links decoding are independent of privacy.
  // Full Fidelity does not classify or rewrite resource IDs or credential values.
  if (!privacy) return { ...record, href: originalHref, originalHref, targetDomain: url.hostname, status: record.unwrapped ? 'unwrapped' : 'intact' };
  if (['mailto:', 'tel:'].includes(url.protocol)) return { ...record, status: 'redacted', redactedParameterNames: [url.protocol === 'mailto:' ? '邮箱地址' : '电话号码'], reasons: ['隐私模式隐藏联系地址；可切换完整提取后重新读取'] };
  record.targetDomain = safeDomain(url.hostname);
  if (record.targetDomain !== url.hostname) return block('目标域名疑似包含个人标识或凭据');
  if (url.username || url.password) { hidden.add('URL账号'); url.username = ''; url.password = ''; }
  if (url.protocol === 'http:') reasons.add('明文 HTTP，请在原网页核验');
  let uncertain = false;

  function pairs(raw, prefix = '') {
    if (!raw) return raw;
    const entries = raw.split('&');
    if (entries.length > 256) { hidden.add(prefix + '参数数量超限'); return 'redacted=' + MARKER; }
    return entries.map(pair => {
      const equal = pair.indexOf('=');
      const key = equal < 0 ? pair : pair.slice(0, equal);
      const val = equal < 0 ? '' : pair.slice(equal + 1);
      const decodedKey = inspect(key);
      const normalized = normalizedKey(decodedKey);
      if (SENSITIVE.has(normalized) || /(?:token|signature|credential|secret|password)$/.test(normalized) || riskyValue(val) || riskyValue(key)) {
        // Parameter names themselves may be data. Never expose an arbitrary
        // long/PII name in audit text.
        hidden.add(prefix + (riskyValue(key) ? '可疑参数名' : decodedKey.slice(0, 80)));
        return (riskyValue(key) ? 'redacted' : key) + '=' + MARKER;
      }
      if (!RESOURCE.has(normalized) && val && !/^\[REDACTED\]$/i.test(inspect(val))) uncertain = true;
      return pair;
    }).join('&');
  }

  function path(raw, prefix = '') {
    const segments = raw.split('/');
    return segments.map((part, index) => {
      const previous = normalizedKey(inspect(segments[index - 1] || ''));
      if (riskyValue(part) || SENSITIVE.has(previous)) { hidden.add(prefix + '路径段'); return MARKER; }
      return part;
    }).join('/');
  }
  url.pathname = path(url.pathname);
  url.search = url.search ? '?' + pairs(url.search.slice(1)) : '';
  if (url.hash) {
    const fragment = url.hash.slice(1);
    const question = fragment.indexOf('?');
    if (question >= 0) url.hash = path(fragment.slice(0, question), 'fragment:') + '?' + pairs(fragment.slice(question + 1), 'fragment:');
    else if (fragment.includes('=')) url.hash = pairs(fragment, 'fragment:');
    else url.hash = path(fragment, 'fragment:');
  }
  record.href = url.href;
  record.redactedParameterNames = Array.from(hidden);
  if (hidden.size) { record.status = 'redacted'; reasons.add('链接已隐藏敏感或可疑值，可能不可访问；请在原网页打开'); }
  else if (uncertain) { record.status = 'uncertain'; reasons.add('含未分类参数，已保留短值，请人工核验'); }
  else record.status = record.unwrapped ? 'unwrapped' : 'intact';
  record.reasons = Array.from(reasons);
  return record;
}

export function sanitizeSnapshotLinks(snapshot, options = {}) {
  const mode = options.mode || snapshot.contentMode || 'full';
  if (snapshot.linksSanitized && snapshot.contentMode === mode) return snapshot;
  const result = { ...snapshot };
  result.links = (snapshot.links || []).map(link => ({ label: link.label, ...analyzeURL(link.href, snapshot.baseURL || snapshot.url, { mode }) }));
  result.sourceLink = analyzeURL(snapshot.url, undefined, { mode, unwrap: false });
  result.url = result.sourceLink.href;
  delete result.baseURL;
  result.linksSanitized = true;
  result.contentMode = mode;
  return result;
}

export function summarizeLinks(links) {
  const counts = { total: links.length, intact: 0, unwrapped: 0, redacted: 0, blocked: 0, uncertain: 0 };
  for (const link of links) {
    if (link.unwrapped) counts.unwrapped++;
    if (link.status !== 'unwrapped') counts[link.status] = (counts[link.status] || 0) + 1;
  }
  return counts;
}

export function markdownDestination(href) {
  return href.replace(/[()<>\[\]\\|\s]/g, character => character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character));
}
