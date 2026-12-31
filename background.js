chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.warn('sidePanel behavior error:', err));

async function ensureContentScriptInjected(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'TABSNAP_PING' });
    if (ping?.ok) return true;
  } catch {
    // Not injected yet
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content/content.js'],
  });
  return true;
}

const activePanelTabs = new Set();

function clearHighlightOnTabs(tabIds) {
  for (const tabId of tabIds) {
    chrome.tabs.sendMessage(tabId, { type: 'CLEAR_HIGHLIGHT' }).catch(() => {});
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'tabsnap-sidepanel') return;
  const portTabs = new Set();

  port.onMessage.addListener((msg) => {
    if (msg?.type === 'TRACK_TAB' && typeof msg.tabId === 'number') {
      portTabs.add(msg.tabId);
      activePanelTabs.add(msg.tabId);
    }
  });

  port.onDisconnect.addListener(async () => {
    const toClear = new Set([...portTabs, ...activePanelTabs]);
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.id) toClear.add(activeTab.id);
    } catch {
      // Ignore query errors if window closed
    }
    clearHighlightOnTabs(toClear);
    for (const id of portTabs) activePanelTabs.delete(id);
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === 'ENSURE_INJECTED') {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) {
          sendResponse({ ok: false, error: 'No active tab found.' });
          return;
        }
        if (
          tab.url?.startsWith('chrome://') ||
          tab.url?.startsWith('edge://') ||
          tab.url?.startsWith('chrome-extension://')
        ) {
          sendResponse({
            ok: false,
            error: 'Browser internal pages cannot be inspected. Open any normal webpage first.',
          });
          return;
        }
        try {
          await ensureContentScriptInjected(tab.id);
        } catch (injectErr) {
          if (tab.url?.startsWith('file://')) {
            sendResponse({
              ok: false,
              error:
                '本地 file:// 网页需要在 chrome://extensions 中点开 TabSnap「详情」，开启「允许访问文件网址」后刷新即可。普通 https:// 网页可直接扫描。',
            });
            return;
          }
          throw injectErr;
        }
        activePanelTabs.add(tab.id);
        sendResponse({ ok: true, tabId: tab.id, title: tab.title, url: tab.url });
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${msg.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true;
});
