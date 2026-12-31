import { APP_CONFIG } from '../shared/config.js';
import { SUPPORTED_LOCALES, resolveDefaultLocale, t } from '../shared/i18n.js';
import {
  createXlsxBlob,
  createCsvBlob,
  toMarkdownTable,
  toTsvText,
} from '../core/exporter/xlsxBuilder.js';

const LOCALE_STORAGE_KEY = 'tabsnap_locale';

// Persistent port so background.js reliably detects Side Panel close and clears page highlight
let panelPort = null;
try {
  panelPort = chrome.runtime.connect({ name: 'tabsnap-sidepanel' });
} catch {
  panelPort = null;
}

const ui = {
  pageTitle: document.getElementById('pageTitle'),
  langSelect: document.getElementById('langSelect'),
  btnRescan: document.getElementById('btnRescan'),
  btnEmptyRescan: document.getElementById('btnEmptyRescan'),
  alertBox: document.getElementById('alertBox'),
  candidateType: document.getElementById('candidateType'),
  candidateStats: document.getElementById('candidateStats'),
  candCounter: document.getElementById('candCounter'),
  btnPrevCand: document.getElementById('btnPrevCand'),
  btnNextCand: document.getElementById('btnNextCand'),
  btnManualPick: document.getElementById('btnManualPick'),
  chkLinks: document.getElementById('chkLinks'),
  chkImages: document.getElementById('chkImages'),
  paginateModes: document.getElementById('paginateModes'),
  paginateControls: document.getElementById('paginateControls'),
  nextBtnRow: document.getElementById('nextBtnRow'),
  btnPickNext: document.getElementById('btnPickNext'),
  nextBtnLabel: document.getElementById('nextBtnLabel'),
  inputMaxPages: document.getElementById('inputMaxPages'),
  btnStartPaginate: document.getElementById('btnStartPaginate'),
  btnStopPaginate: document.getElementById('btnStopPaginate'),
  paginateProgress: document.getElementById('paginateProgress'),
  previewMeta: document.getElementById('previewMeta'),
  emptyState: document.getElementById('emptyState'),
  previewTable: document.getElementById('previewTable'),
  previewHead: document.getElementById('previewHead'),
  previewBody: document.getElementById('previewBody'),
  btnExportXlsx: document.getElementById('btnExportXlsx'),
  btnExportCsv: document.getElementById('btnExportCsv'),
  btnCopyTsv: document.getElementById('btnCopyTsv'),
  btnCopyMd: document.getElementById('btnCopyMd'),
  toast: document.getElementById('toast'),
};

const appState = {
  locale: 'en',
  tabId: null,
  pageTitle: '',
  candidateCount: 0,
  activeIndex: 0,
  activeCandidate: null,
  headers: [],
  excludedCols: new Set(),
  rows: [],
  paginateMode: 'single',
  nextButtonPicked: false,
  nextButtonText: '',
  paginating: false,
};

const tr = (key, vars) => t(appState.locale, key, vars);

let toastTimer = null;
function showToast(msg) {
  ui.toast.textContent = msg;
  ui.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.add('hidden'), 2400);
}

function showAlert(msg) {
  if (!msg) {
    ui.alertBox.classList.add('hidden');
    ui.alertBox.textContent = '';
    return;
  }
  ui.alertBox.textContent = msg;
  ui.alertBox.classList.remove('hidden');
}

function getLocalizedCandidateLabel(cand) {
  if (!cand) return tr('noTableFound');
  if (cand.type === 'table') return tr('candidateTypeTable');
  if (cand.label === 'Manual Selection') return tr('candidateTypeManual');
  return tr('candidateTypeList');
}

function getOverlayI18nPayload() {
  return {
    lcaStep1: tr('overlayLcaStep1'),
    lcaStep2: tr('overlayLcaStep2'),
    nextBtn: tr('overlayNextBtn'),
    cancel: tr('overlayCancel'),
    typeTable: tr('candidateTypeTable'),
    typeList: tr('candidateTypeList'),
    typeManual: tr('candidateTypeManual'),
    statsFormat: tr('statsFormat'),
  };
}

async function syncOverlayI18n() {
  if (!appState.tabId) return;
  try {
    await chrome.tabs.sendMessage(appState.tabId, {
      type: 'SET_OVERLAY_I18N',
      strings: getOverlayI18nPayload(),
    });
  } catch {
    // Content script not injected yet
  }
}

function applyLocaleToUI() {
  document.documentElement.lang = appState.locale;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = tr(key);
  });

  ui.btnRescan.title = tr('rescanTitle');
  ui.btnPrevCand.title = tr('prevAreaTitle');
  ui.btnNextCand.title = tr('nextAreaTitle');

  if (appState.pageTitle) {
    ui.pageTitle.textContent = appState.pageTitle;
  } else {
    ui.pageTitle.textContent = tr('readyToScan');
  }

  ui.nextBtnLabel.textContent = appState.nextButtonPicked
    ? tr('selectedBtnPrefix', { label: appState.nextButtonText })
    : tr('notSelected');

  if (appState.activeCandidate) {
    ui.candidateType.textContent = getLocalizedCandidateLabel(appState.activeCandidate);
    ui.candidateStats.textContent = tr('statsFormat', {
      rows: appState.rows.length,
      cols: appState.headers.length,
    });
  } else {
    ui.candidateType.textContent = appState.candidateCount === 0 ? tr('noSelection') : tr('noTableFound');
    ui.candidateStats.textContent = tr('statsFormat', { rows: 0, cols: 0 });
  }

  renderPreview();
  syncOverlayI18n();
}

async function initLocale() {
  SUPPORTED_LOCALES.forEach((loc) => {
    const opt = document.createElement('option');
    opt.value = loc.code;
    opt.textContent = loc.label;
    ui.langSelect.appendChild(opt);
  });

  const stored = await chrome.storage.local.get(LOCALE_STORAGE_KEY);
  const saved = stored[LOCALE_STORAGE_KEY];
  const validCodes = new Set(SUPPORTED_LOCALES.map((l) => l.code));
  appState.locale = saved && validCodes.has(saved)
    ? saved
    : resolveDefaultLocale(navigator.language);

  ui.langSelect.value = appState.locale;
  applyLocaleToUI();
}

async function ensureActiveTab() {
  const res = await chrome.runtime.sendMessage({ type: 'ENSURE_INJECTED' });
  if (!res?.ok) {
    showAlert(res?.error || tr('unableInspectTab'));
    return false;
  }
  showAlert('');
  appState.tabId = res.tabId;
  if (panelPort) {
    try {
      panelPort.postMessage({ type: 'TRACK_TAB', tabId: res.tabId });
    } catch {
      // Port already closed
    }
  }
  appState.pageTitle = res.title || 'tabsnap-export';
  ui.pageTitle.textContent = appState.pageTitle;
  await syncOverlayI18n();
  return true;
}

async function sendToTab(msg) {
  if (!appState.tabId) {
    const ok = await ensureActiveTab();
    if (!ok) return null;
  }
  try {
    return await chrome.tabs.sendMessage(appState.tabId, msg);
  } catch {
    const ok = await ensureActiveTab();
    if (!ok) return null;
    return await chrome.tabs.sendMessage(appState.tabId, msg);
  }
}

function applyPayload(payload) {
  if (!payload || !payload.candidate) {
    appState.candidateCount = 0;
    appState.activeIndex = 0;
    appState.activeCandidate = null;
    appState.headers = [];
    appState.rows = [];
    appState.excludedCols.clear();
    ui.candidateType.textContent = tr('noTableFound');
    ui.candidateStats.textContent = tr('statsFormat', { rows: 0, cols: 0 });
    ui.candCounter.textContent = '0/0';
    ui.btnPrevCand.disabled = true;
    ui.btnNextCand.disabled = true;
    renderPreview();
    return;
  }

  appState.candidateCount = payload.count;
  appState.activeIndex = payload.activeIndex;
  appState.activeCandidate = payload.candidate;
  appState.headers = [...payload.headers];
  appState.rows = payload.rows;
  appState.excludedCols.clear();

  ui.candidateType.textContent = getLocalizedCandidateLabel(payload.candidate);
  ui.candidateStats.textContent = tr('statsFormat', {
    rows: payload.rows.length,
    cols: payload.headers.length,
  });
  ui.candCounter.textContent = `${payload.activeIndex + 1}/${payload.count}`;
  ui.btnPrevCand.disabled = payload.count <= 1;
  ui.btnNextCand.disabled = payload.count <= 1;
  renderPreview();
}

function renderPreview() {
  if (appState.headers.length === 0 || appState.rows.length === 0) {
    ui.emptyState.classList.remove('hidden');
    ui.previewTable.classList.add('hidden');
    ui.previewMeta.textContent = tr('renameHint');
    return;
  }

  ui.emptyState.classList.add('hidden');
  ui.previewTable.classList.remove('hidden');

  const trHead = document.createElement('tr');
  appState.headers.forEach((headerText, colIdx) => {
    const th = document.createElement('th');
    const isExcluded = appState.excludedCols.has(colIdx);
    if (isExcluded) th.classList.add('col-excluded');

    const inner = document.createElement('div');
    inner.className = 'th-inner';

    const input = document.createElement('input');
    input.className = 'th-input';
    input.value = headerText;
    input.addEventListener('change', () => {
      appState.headers[colIdx] = input.value.trim() || `Column ${colIdx + 1}`;
    });

    const hideBtn = document.createElement('button');
    hideBtn.className = 'th-hide';
    hideBtn.textContent = isExcluded ? '+' : '×';
    hideBtn.title = isExcluded ? tr('restoreColTitle') : tr('excludeColTitle');
    hideBtn.addEventListener('click', () => {
      if (appState.excludedCols.has(colIdx)) {
        appState.excludedCols.delete(colIdx);
      } else {
        appState.excludedCols.add(colIdx);
      }
      renderPreview();
    });

    inner.append(input, hideBtn);
    th.appendChild(inner);
    trHead.appendChild(th);
  });
  ui.previewHead.replaceChildren(trHead);

  const previewLimit = Math.min(appState.rows.length, 80);
  const frag = document.createDocumentFragment();
  for (let r = 0; r < previewLimit; r++) {
    const trRow = document.createElement('tr');
    const row = appState.rows[r];
    appState.headers.forEach((_, colIdx) => {
      const td = document.createElement('td');
      if (appState.excludedCols.has(colIdx)) td.classList.add('col-excluded');
      const val = row[colIdx] ?? '';
      td.textContent = val;
      td.title = val;
      trRow.appendChild(td);
    });
    frag.appendChild(trRow);
  }
  ui.previewBody.replaceChildren(frag);
  ui.previewMeta.textContent =
    appState.rows.length > previewLimit
      ? tr('showingRows', { shown: previewLimit, total: appState.rows.length })
      : tr('rowsReady', { total: appState.rows.length });
}

function getFilteredExportData() {
  const activeIndices = appState.headers
    .map((_, idx) => idx)
    .filter((idx) => !appState.excludedCols.has(idx));

  if (activeIndices.length === 0 || appState.rows.length === 0) {
    showToast(tr('noDataExportToast'));
    return null;
  }

  const headers = activeIndices.map((idx) => appState.headers[idx]);
  const rows = appState.rows.map((r) => activeIndices.map((idx) => r[idx] ?? ''));
  return { headers, rows };
}

function makeFilename(ext) {
  const base = (appState.pageTitle || 'tabsnap-export')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 40) || 'tabsnap-export';
  const date = new Date().toISOString().slice(0, 10);
  return `${base}_${date}.${ext}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function resetPaginationUI() {
  appState.paginating = false;
  appState.nextButtonPicked = false;
  appState.nextButtonText = '';
  ui.nextBtnLabel.textContent = tr('notSelected');
  ui.btnStartPaginate.classList.remove('hidden');
  ui.btnStopPaginate.classList.add('hidden');
  ui.paginateProgress.classList.add('hidden');
  ui.paginateProgress.textContent = '';
}

async function scanActivePage() {
  const prevTabId = appState.tabId;
  if (appState.paginating && prevTabId) {
    chrome.tabs.sendMessage(prevTabId, { type: 'STOP_PAGINATION' }).catch(() => {});
  }
  resetPaginationUI();
  const ok = await ensureActiveTab();
  if (!ok) return;
  if (prevTabId && prevTabId !== appState.tabId) {
    chrome.tabs.sendMessage(prevTabId, { type: 'CLEAR_HIGHLIGHT' }).catch(() => {});
  }
  const res = await sendToTab({
    type: 'SCAN_PAGE',
    includeLinks: ui.chkLinks.checked,
    includeImages: ui.chkImages.checked,
  });
  if (res?.ok) {
    applyPayload(res.payload);
  }
}

async function switchCandidate(delta) {
  const res = await sendToTab({
    type: 'SELECT_CANDIDATE',
    index: appState.activeIndex + delta,
    includeLinks: ui.chkLinks.checked,
    includeImages: ui.chkImages.checked,
  });
  if (res?.ok) {
    applyPayload(res.payload);
  }
}

// =========================================================================
// Event Listeners
// =========================================================================
ui.langSelect.addEventListener('change', async () => {
  appState.locale = ui.langSelect.value;
  await chrome.storage.local.set({ [LOCALE_STORAGE_KEY]: appState.locale });
  applyLocaleToUI();
});

ui.btnRescan.addEventListener('click', scanActivePage);
ui.btnEmptyRescan.addEventListener('click', scanActivePage);
ui.btnPrevCand.addEventListener('click', () => switchCandidate(-1));
ui.btnNextCand.addEventListener('click', () => switchCandidate(1));

ui.chkLinks.addEventListener('change', () => switchCandidate(0));
ui.chkImages.addEventListener('change', () => switchCandidate(0));

ui.btnManualPick.addEventListener('click', async () => {
  await sendToTab({ type: 'START_PICKER', mode: 'lca' });
  showToast(tr('clickTwoItemsToast'));
});

ui.paginateModes.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  const mode = btn.dataset.mode;
  appState.paginateMode = mode;

  ui.paginateModes.querySelectorAll('.seg-btn').forEach((b) => {
    b.classList.toggle('active', b === btn);
  });

  if (mode === 'single') {
    ui.paginateControls.classList.add('hidden');
  } else {
    ui.paginateControls.classList.remove('hidden');
    ui.nextBtnRow.classList.toggle('hidden', mode !== 'click');
  }
});

ui.btnPickNext.addEventListener('click', async () => {
  await sendToTab({ type: 'START_PICKER', mode: 'nextButton' });
  showToast(tr('clickNextBtnToast'));
});

ui.btnStartPaginate.addEventListener('click', async () => {
  if (appState.paginateMode === 'click' && !appState.nextButtonPicked) {
    showToast(tr('pickNextFirstToast'));
    return;
  }
  const maxPages = Math.min(
    APP_CONFIG.maxAllowedPages,
    Math.max(2, parseInt(ui.inputMaxPages.value || '10', 10))
  );
  appState.paginating = true;
  ui.btnStartPaginate.classList.add('hidden');
  ui.btnStopPaginate.classList.remove('hidden');
  ui.paginateProgress.classList.remove('hidden');
  ui.paginateProgress.textContent = tr('capturingProgress', {
    page: 1,
    rows: appState.rows.length,
  });

  await sendToTab({
    type: 'START_PAGINATION',
    mode: appState.paginateMode,
    maxPages,
  });
});

ui.btnStopPaginate.addEventListener('click', async () => {
  await sendToTab({ type: 'STOP_PAGINATION' });
});

ui.btnExportXlsx.addEventListener('click', () => {
  const data = getFilteredExportData();
  if (!data) return;
  const blob = createXlsxBlob(data.headers, data.rows, appState.pageTitle || 'Data');
  downloadBlob(blob, makeFilename('xlsx'));
  showToast(tr('exportedExcelToast', { rows: data.rows.length }));
});

ui.btnExportCsv.addEventListener('click', () => {
  const data = getFilteredExportData();
  if (!data) return;
  const blob = createCsvBlob(data.headers, data.rows);
  downloadBlob(blob, makeFilename('csv'));
  showToast(tr('exportedCsvToast', { rows: data.rows.length }));
});

ui.btnCopyTsv.addEventListener('click', async () => {
  const data = getFilteredExportData();
  if (!data) return;
  try {
    await navigator.clipboard.writeText(toTsvText(data.headers, data.rows));
    showToast(tr('copiedSheetsToast', { rows: data.rows.length }));
  } catch {
    showToast('Clipboard write failed — please click inside the panel and retry.');
  }
});

ui.btnCopyMd.addEventListener('click', async () => {
  const data = getFilteredExportData();
  if (!data) return;
  try {
    await navigator.clipboard.writeText(toMarkdownTable(data.headers, data.rows));
    showToast(tr('copiedMdToast', { rows: data.rows.length }));
  } catch {
    showToast('Clipboard write failed — please click inside the panel and retry.');
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'MANUAL_PICK_RESULT') {
    if (msg.ok) {
      applyPayload(msg.payload);
      showToast(tr('manualCapturedToast'));
    } else {
      showToast(msg.error || tr('selectionFailedToast'));
    }
  }

  if (msg.type === 'NEXT_BUTTON_PICKED') {
    appState.nextButtonPicked = true;
    appState.nextButtonText = msg.label;
    ui.nextBtnLabel.textContent = tr('selectedBtnPrefix', { label: msg.label });
    showToast(tr('nextBtnSavedToast'));
  }

  if (msg.type === 'PAGINATION_PROGRESS') {
    appState.headers = msg.headers;
    appState.rows = msg.rows;
    ui.candidateStats.textContent = tr('statsFormat', {
      rows: msg.totalRows,
      cols: msg.headers.length,
    });
    ui.paginateProgress.textContent = tr('pageProgress', {
      page: msg.page,
      rows: msg.totalRows,
      added: msg.addedRows,
    });
    renderPreview();
  }

  if (msg.type === 'PAGINATION_DONE') {
    appState.paginating = false;
    appState.headers = msg.headers;
    appState.rows = msg.rows;
    ui.btnStartPaginate.classList.remove('hidden');
    ui.btnStopPaginate.classList.add('hidden');
    const statusText = msg.aborted ? tr('statusStopped') : tr('statusDone');
    ui.paginateProgress.textContent = tr('captureDoneStatus', {
      status: statusText,
      page: msg.page,
      rows: msg.totalRows,
    });
    ui.candidateStats.textContent = tr('statsFormat', {
      rows: msg.totalRows,
      cols: msg.headers.length,
    });
    renderPreview();
    showToast(tr('capturedSummaryToast', { rows: msg.totalRows, page: msg.page }));
  }
});

chrome.tabs.onActivated.addListener(() => {
  scanActivePage();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === appState.tabId && changeInfo.status === 'complete') {
    scanActivePage();
  }
});

window.addEventListener('pagehide', () => {
  if (appState.tabId) {
    chrome.tabs.sendMessage(appState.tabId, { type: 'CLEAR_HIGHLIGHT' }).catch(() => {});
  }
});

(async () => {
  await initLocale();
  await scanActivePage();
})();
