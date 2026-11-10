// This function is serialized by chrome.scripting.executeScript. Keep every
// dependency inside it; never access page JS state, form values or credentials.
export function extractPage(options = {}) {
  const warnings = new Set();
  const started = performance.now();
  const links = [];
  const referenceCandidates = new Set();
  const diagnostics = { tables: 0, complexTables: 0, layoutTables: 0, framesRead: 0, framesSkipped: 0, images: 0, formFieldsSkipped: 0, emptyLabels: 0, buttonLabelsRead: 0, ariaHiddenSkipped: 0, translationsSkipped: 0, partial: false, operations: 0 };
  const ignored = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'SVG', 'CANVAS', 'OBJECT', 'EMBED']);
  const blockTags = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'ADDRESS', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'BLOCKQUOTE', 'PRE', 'HR']);
  const visitedDocuments = new Set();
  const visitedFrames = new WeakSet();
  const visibilityCache = new WeakMap();
  const skippedFields = new WeakSet();
  const translatedNodes = new WeakSet();
  const readButtons = new WeakSet();
  const ariaSkipped = new WeakSet();
  let characters = 0;

  function budget(depth = 0) {
    diagnostics.operations++;
    if (depth > 200 || diagnostics.operations > 250000 || characters > 2000000 || performance.now() - started > 1500) {
      diagnostics.partial = true;
      warnings.add('部分提取：达到 DOM 深度、节点、2M 字符或 1.5 秒处理预算；请缩小读取范围并核对缺失内容。');
      return false;
    }
    return true;
  }

  function visible(element) {
    if (visibilityCache.has(element)) return visibilityCache.get(element);
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    const result = !element.hidden && element.getAttribute('aria-hidden') !== 'true' &&
      (!style || (style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse' && style.contentVisibility !== 'hidden')) &&
      (!element.parentElement || visible(element.parentElement));
    visibilityCache.set(element, result);
    return result;
  }

  function skipped(element) {
    if (element.getAttribute('aria-hidden') === 'true' && !ariaSkipped.has(element)) {
      ariaSkipped.add(element); diagnostics.ariaHiddenSkipped++;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) && !skippedFields.has(element)) {
      skippedFields.add(element);
      diagnostics.formFieldsSkipped++;
    }
    if (options.translation !== 'visible' && element.matches('.immersive-translate-target-inner, .immersive-translate-target-wrapper, immersive-translate-target')) {
      if (!translatedNodes.has(element)) { translatedNodes.add(element); diagnostics.translationsSkipped++; }
      return true;
    }
    return ignored.has(element.tagName) || !visible(element);
  }

  function normalize(text) { return text.replace(/\s+/g, ' ').trim(); }

  function textRun(text) { return { text }; }
  function plain(runs) { return runs.map(run => run.text).join(''); }
  function content(runs) { return { text: normalize(plain(runs)), runs }; }

  function inline(node, depth = 0) {
    if (!budget(depth)) return [];
    if (node.nodeType === 3) {
      const text = node.nodeValue || '';
      const remaining = Math.max(0, 2000000 - characters);
      characters += text.length;
      if (text.length > remaining) {
        diagnostics.partial = true;
        warnings.add('部分提取：单个文字节点超过剩余 2M 字符预算，后续文字未提取。');
        let end = remaining;
        if (end && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
        return [textRun(text.slice(0, end) + '[剩余文字未提取：字符预算]')];
      }
      return [textRun(text)];
    }
    if (node.nodeType !== 1 || skipped(node)) return [];
    if (node.tagName === 'TABLE' || node.tagName === 'IFRAME') return [];
    if (node.tagName === 'BR') return [textRun('\n')];
    if (node.tagName === 'DETAILS' && !node.open) {
      warnings.add('页面有未展开的区块；只提取区块标题。请手动展开后重新读取。');
      const summary = node.querySelector('summary');
      return summary ? inline(summary, depth + 1) : [];
    }
    if (node.tagName === 'IMG') {
      diagnostics.images++;
      return node.alt ? [textRun(` [图像：${node.alt}] `)] : [];
    }
    const runs = Array.from(node.childNodes).flatMap(child => inline(child, depth + 1));
    if (node.tagName === 'BUTTON' && !readButtons.has(node) && normalize(plain(runs))) {
      readButtons.add(node); diagnostics.buttonLabelsRead++;
    }
    if (node.tagName === 'A' && normalize(plain(runs)) && node.hasAttribute('href')) {
      // Raw href is temporary capture data only. The popup applies the unified
      // URL policy before preview, audit, redaction, logging or clipboard use.
      let href = node.getAttribute('href');
      try { href = new URL(href, node.ownerDocument.baseURI).href; } catch { /* policy blocks it later */ }
      const linkId = links.length;
      const label = normalize(plain(runs));
      links.push({ label, href });
      return [{ text: label, linkId }];
    }
    return blockTags.has(node.tagName) ? [textRun(' '), ...runs, textRun(' ')] : runs;
  }

  function classifyTable(element) {
    const rows = Array.from(element.rows).filter(row => row.closest('table') === element && visible(row));
    const semantic = !!element.caption || rows.some(row => Array.from(row.cells).some(cell => cell.tagName === 'TH' || cell.hasAttribute('headers') || cell.hasAttribute('scope')));
    const presentation = ['presentation', 'none'].includes(element.getAttribute('role'));
    if (semantic) {
      if (presentation) warnings.add('表格同时具有布局角色和数据表头，按数据表格保守保留，请核验。');
      return 'data';
    }
    const singleColumn = rows.length && rows.every(row => row.cells.length === 1 && row.cells[0].colSpan === 1 && row.cells[0].rowSpan === 1);
    if (presentation || (singleColumn && element.querySelectorAll('p, div, h1, h2, h3, ul, ol, table').length >= 2)) return 'layout';
    return 'unknown';
  }

  function table(element, depth = 0) {
    diagnostics.tables++;
    if (depth > 12) {
      warnings.add('嵌套表格超过 12 层，深层表格未提取；请在原网页核对。');
      return { type: 'paragraph', text: '[深层嵌套表格未提取]' };
    }
    if (!budget(depth)) return { type: 'paragraph', text: '[表格未完全提取：预算限制]' };
    const classification = classifyTable(element);
    if (classification === 'layout') {
      diagnostics.layoutTables++;
      const blocks = [];
      for (const row of element.rows) {
        if (row.closest('table') !== element || !visible(row)) continue;
        for (const cell of row.cells) if (visible(cell)) walkChildren(cell, blocks, depth + 1);
      }
      return { type: 'group', classification, blocks };
    }
    const rows = Array.from(element.rows).filter(row => visible(row) && row.closest('table') === element).map(row =>
      Array.from(row.cells).map(cell => ({
        ...(visible(cell) ? content(inline(cell)) : { text: '[隐藏单元格未读取]' }),
        header: cell.tagName === 'TH',
        rowSpan: cell.rowSpan,
        colSpan: cell.colSpan,
        nested: visible(cell) ? Array.from(cell.querySelectorAll('table')).filter(child => child.parentElement?.closest('table') === element && visible(child)).map(child => table(child, depth + 1)) : []
      }))
    ).filter(row => row.length);
    const complex = rows.some(row => row.some(cell => cell.rowSpan !== 1 || cell.colSpan !== 1 || cell.nested.length));
    if (complex) {
      diagnostics.complexTables++;
      warnings.add('合并或嵌套表格已按原始行和单元格输出（标注跨度），请核对；没有猜测列对应关系。');
    }
    return { type: 'table', classification, caption: element.caption && visible(element.caption) ? normalize(plain(inline(element.caption))) : '', complex, rows };
  }

  function walkChildren(element, target, depth = 0) {
    if (!budget(depth)) return;
    let pending = [];
    const flush = () => {
      const block = content(pending);
      if (block.text) {
        target.push({ type: 'paragraph', ...block });
        if (/^(?:(?:member|employee|customer|personal|user|account|contact)\s+(?:id|number|no\.?)|name|email|个人编号|会员编号|员工编号|客户编号|用户编号|账号编号|姓名)\s*[:：]?$/i.test(block.text)) diagnostics.emptyLabels++;
      }
      pending = [];
    };
    for (const child of element.childNodes) {
      if (!budget(depth)) break;
      if (child.nodeType === 3) { pending.push(...inline(child)); continue; }
      if (child.nodeType !== 1 || skipped(child)) continue;
      const tag = child.tagName;
      if (tag === 'TABLE') { flush(); target.push(table(child)); }
      else if (/^H[1-6]$/.test(tag)) { flush(); target.push({ type: 'heading', level: Number(tag[1]), ...content(inline(child)) }); }
      else if (tag === 'UL' || tag === 'OL') {
        flush();
        const items = Array.from(child.children).filter(item => item.tagName === 'LI' && visible(item)).map(item => {
          const blocks = [];
          walkChildren(item, blocks, depth + 1);
          return { value: item.hasAttribute('value') ? item.value : null, blocks };
        });
        if (items.length) target.push({ type: 'list', ordered: tag === 'OL', start: child.start || 1, items });
      }
      else if (tag === 'IFRAME') {
        flush();
        visitedFrames.add(child);
        try {
          const frameDocument = child.contentDocument;
          if (!frameDocument?.body) throw new Error('inaccessible');
          const before = target.length;
          readDocument(frameDocument, target, depth + 1);
          if (target.length === before) warnings.add('可访问 iframe 中没有正文，可能尚未加载。');
          else diagnostics.framesRead++;
        } catch {
          diagnostics.framesSkipped++;
          warnings.add('有 iframe 无法读取（跨域、沙箱限制或尚未加载），主体内容可能缺失。请在浏览器中单独打开该框架后重试。');
        }
      }
      else if (tag === 'DETAILS' && !child.open) {
        flush();
        const summary = child.querySelector('summary');
        if (summary && visible(summary)) target.push({ type: 'paragraph', ...content(inline(summary)) });
        warnings.add('页面有未展开的区块；只提取区块标题。请手动展开后重新读取。');
      }
      else if (tag === 'PRE') {
        flush();
        const text = plain(inline(child)).trim();
        if (text) target.push({ type: 'pre', text });
      }
      else if (blockTags.has(tag) || tag === 'DETAILS' || child.querySelector('table, h1, h2, h3, h4, h5, h6, ul, ol, iframe, p, div')) {
        flush(); walkChildren(child, target, depth + 1);
      }
      else pending.push(...inline(child));
    }
    flush();
  }

  function readDocument(doc, target, depth = 0) {
    if (visitedDocuments.has(doc)) return;
    visitedDocuments.add(doc);
    if (doc.readyState !== 'complete') warnings.add('页面仍在加载，内容可能不完整；加载完成后请重新读取。');
    const candidates = options.scope === 'page' ? [] : Array.from(doc.querySelectorAll('main, [role="main"], article'))
      .filter(element => !skipped(element) && !element.parentElement?.closest('main, [role="main"], article'));
    const roots = candidates.length ? candidates : [doc.body];
    for (const root of roots) {
      if (!root || skipped(root)) continue;
      // Avoid taking a visible child out of a hidden ancestor when choosing main.
      let parent = root.parentElement;
      let hiddenParent = false;
      while (parent) { if (skipped(parent)) { hiddenParent = true; break; } parent = parent.parentElement; }
      if (!hiddenParent) {
        // Independent, text-only baseline. It never reads values/attributes of
        // form fields; only reference codes and attribute tokens are compared.
        const baseline = [];
        let baselineCharacters = 0;
        const collect = (node, level = 0) => {
          if (!budget(level)) return;
          if (node.nodeType === 3) {
            const text = node.nodeValue || '';
            baselineCharacters += text.length;
            if (baselineCharacters > 2000000) { diagnostics.partial = true; warnings.add('部分提取：可见文本对照超过 2M 字符，未做完整覆盖检查。'); return; }
            baseline.push(text);
            return;
          }
          if (node.nodeType !== 1 || skipped(node)) return;
          if (node.tagName === 'DETAILS' && !node.open) { const summary = node.querySelector('summary'); if (summary) collect(summary, level + 1); return; }
          for (const child of node.childNodes) collect(child, level + 1);
          if (blockTags.has(node.tagName) || node.tagName === 'TD' || node.tagName === 'TH') baseline.push(' ');
        };
        collect(root);
        for (const match of normalize(baseline.join('')).matchAll(/\b[A-Z][A-Z0-9]{1,11}-\d{2,8}[A-Z]?\b|\battribute\s*=\s*[A-Z][A-Z0-9]{2,10}\b/g)) referenceCandidates.add(normalize(match[0]));
        walkChildren(root, target, depth);
      }
    }
    for (const frame of doc.querySelectorAll('iframe')) {
      if (visible(frame) && !visitedFrames.has(frame)) {
        visitedFrames.add(frame);
        diagnostics.framesSkipped++;
        warnings.add('读取范围外或表格单元格内有 iframe 未采集；请切换“整个页面”或在浏览器中单独打开该框架。');
      }
    }
  }

  const blocks = [];
  readDocument(document, blocks);
  if (diagnostics.formFieldsSkipped || diagnostics.emptyLabels) warnings.add(`未读取 ${diagnostics.formFieldsSkipped} 个表单控件的值；${diagnostics.emptyLabels} 个个人资料标签没有提取到文字值。这表示空值或未采集，不表示已脱敏。`);
  if (diagnostics.ariaHiddenSkipped) warnings.add(`按隐藏规则跳过 ${diagnostics.ariaHiddenSkipped} 个 aria-hidden 区块；ARIA 隐藏不一定等于视觉隐藏，关键内容仍需与原网页核对。`);
  if (diagnostics.translationsSkipped) warnings.add(`原文优先：排除 ${diagnostics.translationsSkipped} 个已知翻译标记节点；可能遗漏或误判，可切换“页面所见”重读。`);
  const capturedText = JSON.stringify(blocks);
  if (/external\s+tool|new\s+(?:browser\s+)?window|新的浏览器窗口/i.test(capturedText)) warnings.add('外部工具或新窗口内容不在本页快照范围内；需用户打开对应页面后单独读取。');
  warnings.add('仅包含本次读取时已渲染的内容；未加载、分页、虚拟滚动和折叠内容可能缺失。');
  if (diagnostics.images || document.querySelector('canvas, [role="grid"]')) warnings.add('图片、画布及自定义数据网格未做 OCR 或专门适配；请在原网页核对关键数据。');
  if (!blocks.length) warnings.add('没有提取到可读正文。请等待页面加载、切换“整个页面”，或单独打开包含正文的 iframe。');
  return {
    title: document.title || '未命名页面',
    url: location.href,
    capturedAt: new Date().toISOString(),
    scope: options.scope === 'page' ? '整个页面（可见 DOM）' : '主要内容优先（无语义区域时读取整个页面）',
    blocks,
    links,
    referenceCandidates: Array.from(referenceCandidates),
    translation: options.translation === 'visible' ? '页面所见' : '原文优先（已知标记）',
    warnings: Array.from(warnings),
    diagnostics: { ...diagnostics, durationMs: Math.round(performance.now() - started) }
  };
}
