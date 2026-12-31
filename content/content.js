(() => {
  if (window.__TABSNAP_LOADED__) return;
  window.__TABSNAP_LOADED__ = true;

  // =========================================================================
  // 1. State
  // =========================================================================
  const state = {
    candidates: [], // Array of { id, type, label, element, itemElements, score, rowsCount, colsCount }
    activeIndex: 0,
    highlightActive: false,
    pickerMode: null, // null | 'lca' | 'nextButton'
    lcaFirstEl: null,
    nextButtonEl: null,
    nextButtonSelector: '',
    paginationRunning: false,
    paginationAbort: false,
    collectedHeaders: [],
    collectedRows: [],
    seenRowHashes: new Set(),
    includeLinks: true,
    includeImages: false,
    i18n: {
      lcaStep1: 'Manual Pick (1/2): Click the FIRST item in the list you want to extract',
      lcaStep2: 'Manual Pick (2/2): Now click the SECOND similar item in the same list',
      nextBtn: 'Pick Next Button: Click the "Next Page" button on the webpage',
      cancel: 'ESC Cancel',
      typeTable: 'HTML Table',
      typeList: 'List / Grid',
      typeManual: 'Manual Selection',
      statsFormat: '{rows} rows × {cols} cols',
    },
  };

  // =========================================================================
  // 2. Shadow DOM Overlay (style-isolated highlight & picker banner)
  // =========================================================================
  const overlayHost = document.createElement('div');
  overlayHost.id = 'tabsnap-overlay-host';
  overlayHost.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
  const shadow = overlayHost.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      .ts-box {
        position: fixed;
        pointer-events: none;
        border: 2px solid #2563eb;
        background: rgba(37, 99, 235, 0.08);
        border-radius: 6px;
        box-sizing: border-box;
        transition: all 120ms ease;
        display: none;
      }
      .ts-hover {
        position: fixed;
        pointer-events: none;
        border: 2px dashed #f59e0b;
        background: rgba(245, 158, 11, 0.12);
        border-radius: 6px;
        box-sizing: border-box;
        display: none;
      }
      .ts-badge {
        position: fixed;
        pointer-events: none;
        background: #1e293b;
        color: #f8fafc;
        font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        padding: 5px 10px;
        border-radius: 999px;
        box-shadow: 0 4px 12px rgba(15, 23, 42, 0.25);
        display: none;
        white-space: nowrap;
      }
      .ts-banner {
        position: fixed;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        pointer-events: auto;
        background: #0f172a;
        color: #f8fafc;
        font: 500 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        padding: 10px 16px;
        border-radius: 999px;
        box-shadow: 0 10px 25px rgba(15, 23, 42, 0.35);
        display: none;
        align-items: center;
        gap: 12px;
      }
      .ts-banner button {
        border: none;
        background: #334155;
        color: #f8fafc;
        font-size: 12px;
        padding: 4px 10px;
        border-radius: 999px;
        cursor: pointer;
      }
      .ts-banner button:hover {
        background: #475569;
      }
    </style>
    <div class="ts-box" id="ts-box"></div>
    <div class="ts-hover" id="ts-hover"></div>
    <div class="ts-badge" id="ts-badge"></div>
    <div class="ts-banner" id="ts-banner">
      <span id="ts-banner-text"></span>
      <button id="ts-banner-cancel">ESC Cancel</button>
    </div>
  `;
  document.documentElement.appendChild(overlayHost);

  const boxEl = shadow.getElementById('ts-box');
  const hoverEl = shadow.getElementById('ts-hover');
  const badgeEl = shadow.getElementById('ts-badge');
  const bannerEl = shadow.getElementById('ts-banner');
  const bannerTextEl = shadow.getElementById('ts-banner-text');
  const bannerCancelBtn = shadow.getElementById('ts-banner-cancel');

  function hideHighlight() {
    boxEl.style.display = 'none';
    badgeEl.style.display = 'none';
  }

  function highlightElement(el, labelText = '') {
    if (!el || !el.isConnected) {
      hideHighlight();
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      hideHighlight();
      return;
    }
    boxEl.style.display = 'block';
    boxEl.style.left = `${Math.max(0, rect.left)}px`;
    boxEl.style.top = `${Math.max(0, rect.top)}px`;
    boxEl.style.width = `${Math.min(window.innerWidth, rect.width)}px`;
    boxEl.style.height = `${Math.min(window.innerHeight, rect.height)}px`;

    if (labelText) {
      badgeEl.textContent = labelText;
      badgeEl.style.display = 'block';
      const rightEdge = Math.min(window.innerWidth - 8, rect.right - 8);
      const badgeW = badgeEl.offsetWidth || 180;
      badgeEl.style.left = `${Math.max(8, rightEdge - badgeW)}px`;
      badgeEl.style.top = `${Math.max(8, rect.top + 8)}px`;
    } else {
      badgeEl.style.display = 'none';
    }
  }

  function refreshActiveHighlight() {
    if (!state.highlightActive) {
      hideHighlight();
      return;
    }
    const active = state.candidates[state.activeIndex];
    if (!active || !active.element?.isConnected) {
      hideHighlight();
      return;
    }
    const locType =
      active.type === 'table'
        ? state.i18n.typeTable
        : active.label === 'Manual Selection'
        ? state.i18n.typeManual
        : state.i18n.typeList;
    const stats = (state.i18n.statsFormat || '{rows} rows × {cols} cols')
      .replace('{rows}', String(active.rowsCount))
      .replace('{cols}', String(active.colsCount));
    highlightElement(active.element, `TabSnap · ${locType} · ${stats}`);
  }

  window.addEventListener('scroll', refreshActiveHighlight, { passive: true });
  window.addEventListener('resize', refreshActiveHighlight, { passive: true });

  // =========================================================================
  // 3. DOM Utilities
  // =========================================================================
  const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'PATH', 'META', 'LINK']);

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el === overlayHost || overlayHost.contains(el)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function cleanText(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  function isHashClass(cls) {
    if (!cls || cls.length < 2) return true;
    // Filter Tailwind/CSS-in-JS random hash or state classes
    if (/^(css|sc|emotion|jsx|styled|chakra)-/i.test(cls)) return true;
    if (/[0-9a-f]{6,}/i.test(cls)) return true;
    if (/[:/\[\]]/.test(cls)) return true;
    return false;
  }

  function buildStableSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && !/\d{4,}/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && depth < 6) {
      let part = cur.tagName.toLowerCase();
      const semanticClasses = Array.from(cur.classList || [])
        .filter((c) => !isHashClass(c))
        .slice(0, 2);
      if (semanticClasses.length > 0) {
        part += '.' + semanticClasses.map((c) => CSS.escape(c)).join('.');
      } else if (cur.parentElement) {
        const siblings = Array.from(cur.parentElement.children).filter(
          (s) => s.tagName === cur.tagName
        );
        if (siblings.length > 1) {
          const idx = siblings.indexOf(cur) + 1;
          part += `:nth-of-type(${idx})`;
        }
      }
      parts.unshift(part);
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(' > ');
  }

  function hashRow(row) {
    const key = row.map((c) => cleanText(c)).join('\u001f');
    let h1 = 2166136261;
    let h2 = 5381;
    for (let i = 0; i < key.length; i++) {
      const ch = key.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 16777619);
      h2 = (Math.imul(h2, 33) ^ ch) >>> 0;
    }
    return `${(h1 >>> 0).toString(36)}_${h2.toString(36)}_${key.length}`;
  }

  // =========================================================================
  // 4. Layer 1: Semantic Table Detector & Colspan/Rowspan Matrix Expansion
  // =========================================================================
  function expandTableRows(rawRows, isNativeTable, includeLinks, includeImages) {
    const matrix = [];
    const occupied = [];

    const markOccupied = (r, c) => {
      if (!occupied[r]) occupied[r] = [];
      occupied[r][c] = true;
    };
    const isOccupied = (r, c) => Boolean(occupied[r] && occupied[r][c]);

    let outRowIdx = 0;
    for (const tr of rawRows) {
      if (tr.getAttribute('aria-hidden') === 'true') continue;
      if (tr.classList && tr.classList.contains('ant-table-measure-row')) continue;
      if (!isVisible(tr)) continue;
      const cells = isNativeTable
        ? Array.from(tr.children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
        : Array.from(tr.querySelectorAll('[role="columnheader"], [role="rowheader"], [role="cell"], [role="gridcell"]'));
      if (cells.length === 0) continue;

      if (!matrix[outRowIdx]) matrix[outRowIdx] = [];
      let cIdx = 0;

      for (const cell of cells) {
        while (isOccupied(outRowIdx, cIdx)) cIdx++;
        const rowspan = Math.max(1, parseInt(cell.getAttribute('rowspan') || '1', 10) || 1);
        const colspan = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10) || 1);

        let text = cleanText(cell.innerText || cell.textContent);
        if (includeLinks) {
          const link = cell.querySelector('a[href]');
          if (link?.href && !link.href.startsWith('javascript:')) {
            text = text ? `${text} (${link.href})` : link.href;
          }
        }
        if (includeImages) {
          const img = cell.querySelector('img[src]');
          if (img?.src) {
            text = text ? `${text} [${img.src}]` : img.src;
          }
        }

        for (let dr = 0; dr < rowspan; dr++) {
          for (let dc = 0; dc < colspan; dc++) {
            const rr = outRowIdx + dr;
            const cc = cIdx + dc;
            if (!matrix[rr]) matrix[rr] = [];
            matrix[rr][cc] = text;
            markOccupied(rr, cc);
          }
        }
        cIdx += colspan;
      }
      outRowIdx++;
    }

    return matrix.filter((r) => Array.isArray(r) && r.some((v) => cleanText(v) !== ''));
  }

  function findSplitHeaderRow(bodyTable, expectedCols) {
    if (!bodyTable || bodyTable.tagName !== 'TABLE') return null;
    let ancestor = bodyTable.parentElement;
    for (let depth = 0; depth < 4 && ancestor && ancestor !== document.body; depth++) {
      const candidateTables = Array.from(ancestor.querySelectorAll('table')).filter((t) => {
        if (t === bodyTable || !isVisible(t)) return false;
        const pos = t.compareDocumentPosition(bodyTable);
        if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
        const trs = Array.from(t.querySelectorAll('tr')).filter((tr) => tr.closest('table') === t && isVisible(tr));
        if (trs.length === 0 || trs.length > 3) return false;
        return t.querySelectorAll('th, thead').length > 0;
      });

      for (let i = candidateTables.length - 1; i >= 0; i--) {
        const hdrTable = candidateTables[i];
        const hdrRows = Array.from(hdrTable.querySelectorAll('tr')).filter((tr) => tr.closest('table') === hdrTable);
        const hdrMatrix = expandTableRows(hdrRows, true, false, false);
        if (hdrMatrix.length === 0) continue;

        const maxHdrCols = Math.max(...hdrMatrix.map((r) => r.length));
        const mergedHeader = new Array(maxHdrCols).fill('');
        for (let c = 0; c < maxHdrCols; c++) {
          const parts = [];
          for (let r = 0; r < hdrMatrix.length; r++) {
            const val = cleanText(hdrMatrix[r]?.[c] || '');
            if (val && parts[parts.length - 1] !== val) parts.push(val);
          }
          mergedHeader[c] = parts.join(' / ');
        }

        // Ant Design / Element UI often appends an empty scrollbar-gutter <th> at the end
        while (mergedHeader.length > expectedCols && mergedHeader[mergedHeader.length - 1] === '') {
          mergedHeader.pop();
        }

        if (Math.abs(mergedHeader.length - expectedCols) <= 2) {
          return mergedHeader;
        }
      }
      ancestor = ancestor.parentElement;
    }
    return null;
  }

  function looksLikeDataRow(row) {
    const nonEmpty = row.map((v) => cleanText(v)).filter(Boolean);
    if (nonEmpty.length === 0) return false;
    let dataSignals = 0;
    for (const v of nonEmpty) {
      if (/\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(v)) dataSignals++;
      else if (/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(v)) dataSignals++;
      else if (/^-?\d+(\.\d+)?$/.test(v)) dataSignals++;
      else if (v.length > 35) dataSignals++;
    }
    return dataSignals >= 2 || dataSignals / nonEmpty.length >= 0.35;
  }

  function dropEmptyColumns(rawHeaders, rows) {
    const keepIndices = [];
    for (let c = 0; c < rawHeaders.length; c++) {
      const h = cleanText(rawHeaders[c]);
      const hasAnyData = rows.some((r) => cleanText(r[c]) !== '');
      if (h !== '' || hasAnyData) {
        keepIndices.push(c);
      }
    }
    if (keepIndices.length === 0) return { headers: rawHeaders, rows };
    const headers = keepIndices.map((c, idx) => cleanText(rawHeaders[c]) || `Column ${idx + 1}`);
    const filteredRows = rows.map((r) => keepIndices.map((c) => r[c] ?? ''));
    return { headers, rows: filteredRows };
  }

  function extractSemanticTable(tableEl, includeLinks, includeImages) {
    const isNativeTable = tableEl.tagName === 'TABLE';
    const rawRows = isNativeTable
      ? Array.from(tableEl.querySelectorAll('tr')).filter((tr) => tr.closest('table') === tableEl)
      : Array.from(tableEl.querySelectorAll('[role="row"]'));

    if (rawRows.length < 2) return null;

    const compact = expandTableRows(rawRows, isNativeTable, includeLinks, includeImages);
    if (compact.length < 2) return null;

    const maxCols = Math.max(...compact.map((r) => r.length));
    if (maxCols < 2) return null;

    const normalized = compact.map((r) => {
      const out = new Array(maxCols).fill('');
      for (let i = 0; i < maxCols; i++) out[i] = r[i] ?? '';
      return out;
    });

    const visibleRawRows = rawRows.filter(
      (tr) => tr.getAttribute('aria-hidden') !== 'true' && !(tr.classList && tr.classList.contains('ant-table-measure-row')) && isVisible(tr)
    );
    const firstVisibleTr = visibleRawRows[0];
    const hasTh = firstVisibleTr && firstVisibleTr.querySelectorAll('th, [role="columnheader"]').length > 0;

    let rawHeaders;
    let rows;

    if (hasTh) {
      rawHeaders = normalized[0];
      rows = normalized.slice(1);
    } else {
      // Modern UI frameworks (Ant Design, Element UI, Arco, Naive UI) split header and body into two <table>s
      const splitHeader = isNativeTable ? findSplitHeaderRow(tableEl, maxCols) : null;
      if (splitHeader) {
        rawHeaders = new Array(maxCols).fill('').map((_, i) => splitHeader[i] ?? '');
        rows = normalized;
      } else if (looksLikeDataRow(normalized[0])) {
        // Never swallow the first real data row as a fake header
        rawHeaders = new Array(maxCols).fill('');
        rows = normalized;
      } else {
        rawHeaders = normalized[0].map((h) => (h && h.length <= 40 ? h : ''));
        rows = normalized.slice(1);
      }
    }

    return dropEmptyColumns(rawHeaders, rows);
  }

  function isFixedOverlayTable(el) {
    return Boolean(
      el.closest('.el-table__fixed, .el-table__fixed-right, .el-table__fixed-left, .vxe-table--fixed-wrapper')
    );
  }

  function detectSemanticTables() {
    const tables = Array.from(
      document.querySelectorAll('table, [role="table"], [role="grid"]')
    );
    const results = [];

    for (const el of tables) {
      if (!isVisible(el) || isFixedOverlayTable(el)) continue;
      const extracted = extractSemanticTable(el, state.includeLinks, state.includeImages);
      if (!extracted || extracted.rows.length < 1) continue;

      const rect = el.getBoundingClientRect();
      const areaScore = Math.min(2, (rect.width * rect.height) / (window.innerWidth * window.innerHeight * 0.25));
      const score = extracted.rows.length * extracted.headers.length * (1 + areaScore) * 1.4;

      results.push({
        id: `table-${results.length}`,
        type: 'table',
        label: 'HTML Table',
        element: el,
        itemElements: null,
        score,
        rowsCount: extracted.rows.length,
        colsCount: extracted.headers.length,
      });
    }
    return results;
  }

  // =========================================================================
  // 5. Layer 2: Modern div / Card List Structural Fingerprint Detector
  // =========================================================================
  function getStructuralFingerprint(el, depth = 0) {
    if (!el || el.nodeType !== 1 || IGNORED_TAGS.has(el.tagName)) return '';
    const tag = el.tagName.toLowerCase();
    if (depth >= 2) return tag;

    const childTags = [];
    const children = el.children;
    const limit = Math.min(children.length, 10);
    for (let i = 0; i < limit; i++) {
      const ch = children[i];
      if (!IGNORED_TAGS.has(ch.tagName)) {
        childTags.push(getStructuralFingerprint(ch, depth + 1));
      }
    }
    return childTags.length > 0 ? `${tag}(${childTags.join(',')})` : tag;
  }

  function isLikelyNavOrFooter(el) {
    if (el.closest('nav, footer, header, [role="navigation"], [role="menubar"]')) {
      return true;
    }
    const cls = `${el.className || ''} ${el.id || ''}`.toLowerCase();
    if (/\b(navbar|nav-menu|breadcrumb|pagination|pager|footer|sidebar-menu)\b/.test(cls)) {
      return true;
    }
    return false;
  }

  // =========================================================================
  // 6. Layer 3: Heterogeneous List Relative-Path Column Alignment Extractor
  // =========================================================================
  function extractItemFields(itemEl, includeLinks, includeImages) {
    const fields = new Map();

    function walk(node, path) {
      if (!node) return;
      if (node.nodeType === 3) {
        const text = cleanText(node.nodeValue);
        if (text) {
          const prev = fields.get(path);
          fields.set(path, prev ? `${prev} ${text}` : text);
        }
        return;
      }
      if (node.nodeType !== 1 || IGNORED_TAGS.has(node.tagName) || !isVisible(node)) {
        return;
      }

      // Compute relative path using tag + sibling index among same-tag siblings (text before href/src)
      const tagCounts = new Map();
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          walk(child, path);
        } else if (child.nodeType === 1 && !IGNORED_TAGS.has(child.tagName)) {
          const cTag = child.tagName.toLowerCase();
          const idx = tagCounts.get(cTag) || 0;
          tagCounts.set(cTag, idx + 1);
          const childPath = path ? `${path}>${cTag}[${idx}]` : `${cTag}[${idx}]`;
          walk(child, childPath);
        }
      }

      const tag = node.tagName.toLowerCase();
      if (includeLinks && tag === 'a' && node.href && !node.href.startsWith('javascript:')) {
        const linkKey = `${path}@href`;
        if (!fields.has(linkKey)) fields.set(linkKey, node.href);
      }
      if (includeImages && tag === 'img' && node.src) {
        const imgKey = `${path}@src`;
        if (!fields.has(imgKey)) fields.set(imgKey, node.src);
      }
    }

    walk(itemEl, 'root');
    return fields;
  }

  function guessColumnName(key, sampleValues, colIndex) {
    if (key.endsWith('@href')) return `Link ${colIndex + 1}`;
    if (key.endsWith('@src')) return `Image ${colIndex + 1}`;

    const nonEmpty = sampleValues.filter(Boolean);
    if (nonEmpty.length > 0) {
      const priceMatches = nonEmpty.filter((v) => /^([$€£¥₹]|USD|CNY|RMB)?\s*\d[\d,.]*(\s*元)?$/.test(v));
      if (priceMatches.length / nonEmpty.length >= 0.6) return 'Price / Number';
      const dateMatches = nonEmpty.filter((v) => /\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(v));
      if (dateMatches.length / nonEmpty.length >= 0.6) return 'Date';
      const ratingMatches = nonEmpty.filter((v) => /^\d(\.\d)?\s*(\/\s*5|★|stars?)/i.test(v));
      if (ratingMatches.length / nonEmpty.length >= 0.6) return 'Rating';
    }
    return `Column ${colIndex + 1}`;
  }

  function extractAlignedList(itemElements, includeLinks, includeImages) {
    const visibleItems = itemElements.filter((el) => isVisible(el));
    if (visibleItems.length < 2) return null;

    const itemMaps = visibleItems.map((el) => extractItemFields(el, includeLinks, includeImages));

    // Preserve first-seen visual/DOM order of keys and count occurrences
    const keyStats = new Map();
    for (const m of itemMaps) {
      for (const [k, v] of m.entries()) {
        if (!v) continue;
        if (!keyStats.has(k)) keyStats.set(k, { count: 0, samples: [] });
        const stat = keyStats.get(k);
        stat.count += 1;
        if (stat.samples.length < 8) stat.samples.push(v);
      }
    }

    // Keep columns that appear in at least 15% of items (or >= 2 items) to filter one-off noise
    const minCount = Math.max(1, Math.floor(visibleItems.length * 0.15));
    const orderedKeys = Array.from(keyStats.entries())
      .filter(([, stat]) => stat.count >= minCount)
      .map(([k]) => k);

    if (orderedKeys.length === 0) return null;

    // Deduplicate identical-value columns (e.g., wrapper text repeated)
    const rows = itemMaps.map((m) => orderedKeys.map((k) => m.get(k) || ''));
    const headers = orderedKeys.map((k, idx) =>
      guessColumnName(k, keyStats.get(k).samples, idx)
    );

    // Ensure unique header names
    const nameCounts = new Map();
    const uniqueHeaders = headers.map((h) => {
      const c = nameCounts.get(h) || 0;
      nameCounts.set(h, c + 1);
      return c === 0 ? h : `${h} (${c + 1})`;
    });

    return { headers: uniqueHeaders, rows };
  }

  function detectModernLists() {
    const candidates = [];
    const seenContainers = new Set();
    const allContainers = document.querySelectorAll('div, ul, ol, section, main, tbody');

    for (const container of allContainers) {
      if (seenContainers.has(container)) continue;
      if (!isVisible(container) || isLikelyNavOrFooter(container)) continue;
      if (container.closest('table')) continue;

      const directChildren = Array.from(container.children).filter(
        (ch) => !IGNORED_TAGS.has(ch.tagName) && isVisible(ch)
      );
      if (directChildren.length < 3) continue;

      // Group direct children by structural fingerprint
      const groups = new Map();
      for (const ch of directChildren) {
        const fp = getStructuralFingerprint(ch, 0);
        if (!fp) continue;
        if (!groups.has(fp)) groups.set(fp, []);
        groups.get(fp).push(ch);
      }

      // Pick the dominant repeated group in this container
      let bestGroup = null;
      for (const group of groups.values()) {
        if (group.length >= 3 && (!bestGroup || group.length > bestGroup.length)) {
          bestGroup = group;
        }
      }
      if (!bestGroup) continue;

      // Filter out trivial single-word link lists
      const avgTextLen =
        bestGroup.reduce((sum, el) => sum + cleanText(el.innerText).length, 0) / bestGroup.length;
      if (avgTextLen < 8) continue;

      const extracted = extractAlignedList(bestGroup, state.includeLinks, state.includeImages);
      if (!extracted || extracted.headers.length < 2) continue;

      const rect = container.getBoundingClientRect();
      const areaRatio = Math.min(
        2,
        (rect.width * rect.height) / (window.innerWidth * window.innerHeight * 0.25)
      );

      // Text entropy factor: reward distinct values across rows
      const uniqueFirstCol = new Set(extracted.rows.map((r) => r[0])).size;
      const entropy = uniqueFirstCol / Math.max(1, extracted.rows.length);
      if (entropy < 0.35) continue;

      const score =
        bestGroup.length *
        Math.min(extracted.headers.length, 10) *
        (0.5 + areaRatio) *
        (0.5 + entropy);

      seenContainers.add(container);
      candidates.push({
        id: `list-${candidates.length}`,
        type: 'list',
        label: 'List / Grid',
        element: container,
        itemElements: bestGroup,
        score,
        rowsCount: extracted.rows.length,
        colsCount: extracted.headers.length,
      });
    }

    // Deduplicate nested containers: if parent and child both matched with same row count, keep tighter one
    return candidates.filter((cand, _, arr) => {
      return !arr.some(
        (other) =>
          other !== cand &&
          cand.element.contains(other.element) &&
          Math.abs(other.rowsCount - cand.rowsCount) <= 1 &&
          other.colsCount >= cand.colsCount
      );
    });
  }

  function extractCandidateData(cand) {
    if (!cand || !cand.element?.isConnected) return { headers: [], rows: [] };
    if (cand.type === 'table') {
      return extractSemanticTable(cand.element, state.includeLinks, state.includeImages) || { headers: [], rows: [] };
    }
    // Re-query live children if container refreshed via AJAX pagination
    const liveItems = Array.from(cand.element.children).filter(
      (ch) => !IGNORED_TAGS.has(ch.tagName) && isVisible(ch)
    );
    const itemsToUse = liveItems.length >= 2 ? liveItems : cand.itemElements || [];
    return extractAlignedList(itemsToUse, state.includeLinks, state.includeImages) || { headers: [], rows: [] };
  }

  function scanPage() {
    const tables = detectSemanticTables();
    const lists = detectModernLists();
    const merged = [...tables, ...lists].sort((a, b) => b.score - a.score).slice(0, 12);

    state.candidates = merged;
    state.activeIndex = 0;

    if (merged.length === 0) {
      hideHighlight();
      state.collectedHeaders = [];
      state.collectedRows = [];
      state.seenRowHashes = new Set();
      return {
        count: 0,
        activeIndex: 0,
        candidate: null,
        headers: [],
        rows: [],
      };
    }

    return selectCandidate(0);
  }

  function selectCandidate(index) {
    if (state.candidates.length === 0) return null;
    const safeIdx = ((index % state.candidates.length) + state.candidates.length) % state.candidates.length;
    state.activeIndex = safeIdx;
    const cand = state.candidates[safeIdx];
    const data = extractCandidateData(cand);

    cand.rowsCount = data.rows.length;
    cand.colsCount = data.headers.length;

    state.collectedHeaders = data.headers;
    state.collectedRows = data.rows;
    state.seenRowHashes = new Set(data.rows.map(hashRow));

    state.highlightActive = true;
    cand.element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    refreshActiveHighlight();

    return {
      count: state.candidates.length,
      activeIndex: safeIdx,
      candidate: {
        id: cand.id,
        type: cand.type,
        label: cand.label,
        rowsCount: cand.rowsCount,
        colsCount: cand.colsCount,
      },
      headers: data.headers,
      rows: data.rows,
    };
  }

  // =========================================================================
  // 7. Visual Picker (2-Click LCA Manual List Picker & Next Button Picker)
  // =========================================================================
  function findLowestCommonAncestor(el1, el2) {
    const ancestors = new Set();
    let cur = el1;
    while (cur) {
      ancestors.add(cur);
      cur = cur.parentElement;
    }
    cur = el2;
    while (cur) {
      if (ancestors.has(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function stopPicker() {
    state.pickerMode = null;
    state.lcaFirstEl = null;
    hoverEl.style.display = 'none';
    bannerEl.style.display = 'none';
    document.removeEventListener('mousemove', onPickerMove, true);
    document.removeEventListener('click', onPickerClick, true);
    document.removeEventListener('keydown', onPickerKeydown, true);
  }

  function startPicker(mode) {
    stopPicker();
    state.pickerMode = mode;
    bannerCancelBtn.textContent = state.i18n.cancel;
    bannerEl.style.display = 'flex';
    bannerTextEl.textContent =
      mode === 'lca' ? state.i18n.lcaStep1 : state.i18n.nextBtn;
    document.addEventListener('mousemove', onPickerMove, true);
    document.addEventListener('click', onPickerClick, true);
    document.addEventListener('keydown', onPickerKeydown, true);
  }

  function onPickerMove(e) {
    const target = e.target;
    if (!target || target === overlayHost || overlayHost.contains(target)) return;
    const rect = target.getBoundingClientRect();
    hoverEl.style.display = 'block';
    hoverEl.style.left = `${rect.left}px`;
    hoverEl.style.top = `${rect.top}px`;
    hoverEl.style.width = `${rect.width}px`;
    hoverEl.style.height = `${rect.height}px`;
  }

  function onPickerKeydown(e) {
    if (e.key === 'Escape') {
      stopPicker();
      chrome.runtime.sendMessage({ type: 'PICKER_CANCELLED' }).catch(() => {});
    }
  }

  bannerCancelBtn.addEventListener('click', () => {
    stopPicker();
    chrome.runtime.sendMessage({ type: 'PICKER_CANCELLED' }).catch(() => {});
  });

  function onPickerClick(e) {
    const target = e.target;
    if (target === overlayHost || overlayHost.contains(target)) return;
    e.preventDefault();
    e.stopPropagation();

    if (state.pickerMode === 'nextButton') {
      const btn = target.closest('a, button, [role="button"]') || target;
      state.nextButtonEl = btn;
      state.nextButtonSelector = buildStableSelector(btn);
      stopPicker();
      chrome.runtime.sendMessage({
        type: 'NEXT_BUTTON_PICKED',
        selector: state.nextButtonSelector,
        label: cleanText(btn.innerText || btn.getAttribute('aria-label') || 'Next Button').slice(0, 32),
      }).catch(() => {});
      return;
    }

    if (state.pickerMode === 'lca') {
      if (!state.lcaFirstEl) {
        state.lcaFirstEl = target;
        bannerTextEl.textContent = state.i18n.lcaStep2;
        return;
      }

      const lca = findLowestCommonAncestor(state.lcaFirstEl, target);
      stopPicker();
      if (!lca || lca === document.body || lca === document.documentElement) {
        chrome.runtime.sendMessage({
          type: 'MANUAL_PICK_RESULT',
          ok: false,
          error: 'Could not find a shared list container for those two elements.',
        }).catch(() => {});
        return;
      }

      const items = Array.from(lca.children).filter(
        (ch) => !IGNORED_TAGS.has(ch.tagName) && isVisible(ch)
      );
      const extracted = extractAlignedList(items, state.includeLinks, state.includeImages);
      if (!extracted || extracted.rows.length === 0) {
        chrome.runtime.sendMessage({
          type: 'MANUAL_PICK_RESULT',
          ok: false,
          error: 'No tabular fields detected inside that container.',
        }).catch(() => {});
        return;
      }

      const manualCand = {
        id: `manual-${Date.now()}`,
        type: 'list',
        label: 'Manual Selection',
        element: lca,
        itemElements: items,
        score: 99999,
        rowsCount: extracted.rows.length,
        colsCount: extracted.headers.length,
      };

      state.candidates.unshift(manualCand);
      const payload = selectCandidate(0);
      chrome.runtime.sendMessage({
        type: 'MANUAL_PICK_RESULT',
        ok: true,
        payload,
      }).catch(() => {});
    }
  }

  // =========================================================================
  // 8. Pagination & Infinite Scroll State Machine
  // =========================================================================
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function waitForDomSettle(container, timeoutMs = 8000, quietMs = 900) {
    return new Promise((resolve) => {
      let settledTimer = null;
      let mutated = false;

      const finish = (didMutate) => {
        observer.disconnect();
        clearTimeout(hardTimer);
        clearTimeout(settledTimer);
        resolve(didMutate);
      };

      const observer = new MutationObserver(() => {
        mutated = true;
        clearTimeout(settledTimer);
        settledTimer = setTimeout(() => finish(true), quietMs);
      });

      observer.observe(container || document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });

      const hardTimer = setTimeout(() => finish(mutated), timeoutMs);
    });
  }

  function mergeNewRows(newHeaders, newRows) {
    let added = 0;
    if (state.collectedHeaders.length === 0 && newHeaders.length > 0) {
      state.collectedHeaders = newHeaders;
    }
    const targetCols = Math.max(state.collectedHeaders.length, newHeaders.length);
    while (state.collectedHeaders.length < targetCols) {
      state.collectedHeaders.push(`Column ${state.collectedHeaders.length + 1}`);
    }

    for (const row of newRows) {
      const padded = new Array(targetCols).fill('');
      for (let i = 0; i < row.length; i++) padded[i] = row[i] ?? '';
      const h = hashRow(padded);
      if (!state.seenRowHashes.has(h)) {
        state.seenRowHashes.add(h);
        state.collectedRows.push(padded);
        added++;
      }
    }
    return added;
  }

  function findScrollableAncestor(el) {
    let cur = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const style = window.getComputedStyle(cur);
      if (/(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight + 20) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return window;
  }

  async function runPagination({ mode, maxPages = 10 }) {
    const cand = state.candidates[state.activeIndex];
    if (!cand) {
      return { ok: false, error: 'No table or list selected.' };
    }

    state.paginationRunning = true;
    state.paginationAbort = false;
    let currentPage = 1;
    let emptyStreak = 0;

    try {
      while (currentPage < maxPages && !state.paginationAbort) {
        // Polite randomized delay between 1.1s and 2.0s
        await sleep(1100 + Math.floor(Math.random() * 900));
        if (state.paginationAbort) break;

        if (mode === 'click') {
          let btn = state.nextButtonEl;
          if (!btn || !btn.isConnected) {
            btn = state.nextButtonSelector ? document.querySelector(state.nextButtonSelector) : null;
          }
          if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
            break;
          }
          const settlePromise = waitForDomSettle(cand.element, 7000, 850);
          btn.click();
          await settlePromise;
        } else if (mode === 'scroll') {
          const scroller = findScrollableAncestor(cand.element);
          const settlePromise = waitForDomSettle(cand.element, 5000, 900);
          if (scroller === window) {
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
          } else {
            scroller.scrollTop = scroller.scrollHeight;
          }
          await settlePromise;
        } else {
          break;
        }

        const fresh = extractCandidateData(cand);
        const added = mergeNewRows(fresh.headers, fresh.rows);
        currentPage++;

        chrome.runtime.sendMessage({
          type: 'PAGINATION_PROGRESS',
          page: currentPage,
          totalRows: state.collectedRows.length,
          addedRows: added,
          headers: state.collectedHeaders,
          rows: state.collectedRows,
        }).catch(() => {});

        if (added === 0) {
          emptyStreak++;
          if (emptyStreak >= 2) break;
        } else {
          emptyStreak = 0;
        }
      }
    } finally {
      state.paginationRunning = false;
      chrome.runtime.sendMessage({
        type: 'PAGINATION_DONE',
        page: currentPage,
        totalRows: state.collectedRows.length,
        aborted: state.paginationAbort,
        headers: state.collectedHeaders,
        rows: state.collectedRows,
      }).catch(() => {});
    }

    return { ok: true, page: currentPage, totalRows: state.collectedRows.length };
  }

  // =========================================================================
  // 9. Message Listener
  // =========================================================================
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'TABSNAP_PING') {
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'SET_OVERLAY_I18N' && msg.strings) {
      state.i18n = { ...state.i18n, ...msg.strings };
      bannerCancelBtn.textContent = state.i18n.cancel;
      refreshActiveHighlight();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'SCAN_PAGE') {
      if (typeof msg.includeLinks === 'boolean') state.includeLinks = msg.includeLinks;
      if (typeof msg.includeImages === 'boolean') state.includeImages = msg.includeImages;
      const result = scanPage();
      sendResponse({ ok: true, payload: result });
      return false;
    }

    if (msg.type === 'SELECT_CANDIDATE') {
      if (typeof msg.includeLinks === 'boolean') state.includeLinks = msg.includeLinks;
      if (typeof msg.includeImages === 'boolean') state.includeImages = msg.includeImages;
      const result = selectCandidate(msg.index);
      sendResponse({ ok: true, payload: result });
      return false;
    }

    if (msg.type === 'START_PICKER') {
      startPicker(msg.mode);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'START_PAGINATION') {
      if (state.paginationRunning) {
        sendResponse({ ok: false, error: 'Pagination already running.' });
        return false;
      }
      runPagination({ mode: msg.mode, maxPages: msg.maxPages });
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'STOP_PAGINATION') {
      state.paginationAbort = true;
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'CLEAR_HIGHLIGHT') {
      state.highlightActive = false;
      hideHighlight();
      stopPicker();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
