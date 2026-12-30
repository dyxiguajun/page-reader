// Link and table rows are atomic; oversized rows stay intact and are reported.
export function splitMarkdown(text, limit = 12000) {
  if (!Number.isInteger(limit) || limit < 100) throw new Error('Chunk limit must be an integer >= 100');
  const chunks = [];
  let current = '';
  const append = unit => {
    if (current && current.length + unit.length > limit) { chunks.push(current); current = ''; }
    current += unit;
  };
  let segmenter;
  for (const [line] of String(text).matchAll(/[^\n]*\n|[^\n]+$/g)) {
    if (line.length <= limit || /^\s*\|/.test(line) || /\]\(|https?:\/\//.test(line)) {
      append(line);
      continue;
    }
    for (const [word] of line.matchAll(/\S+\s*|\s+/g)) {
      if (word.length <= limit) { append(word); continue; }
      // Unspaced paragraphs may span many parts. Keep each grapheme intact,
      // even if a single grapheme is itself longer than the limit.
      segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      const graphemes = segmenter.segment(word);
      let start = 0;
      while (start + limit < word.length) {
        const { index, segment } = graphemes.containing(start + limit);
        const end = index === start ? index + segment.length : index;
        append(word.slice(start, end));
        start = end;
      }
      if (start < word.length) append(word.slice(start));
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

// Accidental corruption detection, not a security signature. Snapshot IDs are
// generated separately from random bytes, never derived from page identity.
export function checksum(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// The popup freezes each revision. Do not cache caller-owned mutable arrays.
const revisions = new WeakMap();
function revisionFor(chunks) {
  const cached = revisions.get(chunks);
  if (cached) return cached;
  const text = chunks.join('');
  const headings = text.matchAll(/^#{1,6} (.+)$/gm);
  const contexts = [];
  let next = headings.next().value;
  let offset = 0;
  let current = '快照起始';
  for (const chunk of chunks) {
    // A heading may span two chunks. Only expose text from previous parts.
    while (next && next.index + next[0].length - next[1].length < offset) {
      current = next[1].slice(0, 100);
      const end = next.index + next[0].length;
      if (end > offset) {
        current = next[1].slice(0, Math.min(100, next[1].length - (end - offset)));
        break;
      }
      next = headings.next().value;
    }
    contexts.push(current);
    offset += chunk.length;
  }
  const revision = { checksum: checksum(text), contexts };
  if (Object.isFrozen(chunks)) revisions.set(chunks, revision);
  return revision;
}

export function chunkForCopy(chunks, index, metadata = {}) {
  if (!chunks[index]) throw new Error('Invalid chunk index');
  const revision = revisionFor(chunks);
  const context = revision.contexts[index];
  return `网页快照分片 ${index + 1}/${chunks.length}\n-----BEGIN PAGE READER SNAPSHOT PART-----\nsnapshot_id: ${metadata.id || 'local-unspecified'}\nrevision_checksum: ${revision.checksum}\npart: ${index + 1}/${chunks.length}\npart_checksum: ${checksum(chunks[index])}\nsource_captured_at: ${metadata.capturedAt || 'unknown'}\ncontext_only: ${context}（仅上下文，表头可能位于前片）\nprivacy_mode: ${metadata.mode === 'privacy' ? 'safe-share' : 'full-fidelity'}\n-----BEGIN BODY-----\n${chunks[index]}\n-----END PAGE READER SNAPSHOT PART-----`;
}

export function verifyParts(copies) {
  const errors = [];
  const parts = [];
  const begin = '-----BEGIN PAGE READER SNAPSHOT PART-----\n';
  const bodyMark = '\n-----BEGIN BODY-----\n';
  for (const copy of copies) {
    const start = copy.indexOf(begin);
    const boundary = copy.indexOf(bodyMark, start);
    const end = copy.lastIndexOf('\n-----END PAGE READER SNAPSHOT PART-----');
    if (start < 0 || boundary < 0 || end < boundary) { errors.push('分片格式不完整'); continue; }
    const fields = Object.fromEntries(Array.from(copy.slice(start + begin.length, boundary).matchAll(/^([a-z_]+): (.*)$/gm), match => [match[1], match[2]]));
    const order = /^(\d+)\/(\d+)$/.exec(fields.part || '');
    if (!order) { errors.push('分片编号无效'); continue; }
    const body = copy.slice(boundary + bodyMark.length, end);
    if (checksum(body) !== fields.part_checksum) errors.push('分片正文校验失败，可能被编辑或截断');
    parts.push({ fields, index: Number(order[1]), total: Number(order[2]), body });
  }
  const first = parts[0];
  if (!first) return { text: null, errors: errors.length ? errors : ['没有分片'] };
  if (first.total > 10000 || first.total < 1) return { text: null, errors: ['分片总数无效'] };
  if (parts.some(part => part.fields.snapshot_id !== first.fields.snapshot_id || part.fields.revision_checksum !== first.fields.revision_checksum || part.total !== first.total)) errors.push('混入不同快照或编辑版本');
  const indexes = new Set(parts.map(part => part.index));
  if (indexes.size !== parts.length) errors.push('有重复分片');
  const missing = Array.from({ length: first.total }, (_, index) => index + 1).filter(index => !indexes.has(index));
  if (missing.length) errors.push(`缺少分片：${missing.join('、')}`);
  if (parts.some((part, index) => part.index !== index + 1 || part.index > part.total)) errors.push('分片乱序或编号越界，请按 1→N 顺序粘贴');
  const text = parts.map(part => part.body).join('');
  if (!missing.length && checksum(text) !== first.fields.revision_checksum) errors.push('整份快照校验失败');
  return { text: errors.length ? null : text, errors };
}

export function parsePastedParts(text) {
  // Clipboard applications on Windows may convert the complete LF envelope
  // to CRLF. Preserve unmodified bodies when the envelope already uses LF.
  const pasted = String(text);
  const normalized = pasted.includes('-----BEGIN PAGE READER SNAPSHOT PART-----\r\n')
    ? pasted.replaceAll('\r\n', '\n') : pasted;
  return normalized.match(/-----BEGIN PAGE READER SNAPSHOT PART-----[\s\S]*?\n-----END PAGE READER SNAPSHOT PART-----/g) || [];
}
