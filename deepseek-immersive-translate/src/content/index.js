async function initContentApp() {
  // Prevent duplicate injection or running in an invalidated context
  if (window.__DS_TRANSLATE_INITIALIZED__) return;
  if (!isExtensionContextValid()) return;
  window.__DS_TRANSLATE_INITIALIZED__ = true;

  let currentConfig = await loadConfig();
  if (!isExtensionContextValid()) return;

  // Create isolated Shadow DOM host for all extension UI
  const host = document.createElement('div');
  host.id = 'ds-translate-shadow-host';
  host.setAttribute('data-ds-it-ui', '1');
  const shadow = host.attachShadow({ mode: 'open' });

  const uiStyle = document.createElement('style');
  uiStyle.textContent = SHADOW_UI_CSS;
  shadow.appendChild(uiStyle);

  (document.documentElement || document.body).appendChild(host);

  const getConfig = () => currentConfig;
  const selectionUI = new SelectionTranslatorUI(shadow, getConfig);
  const immersive = new ImmersiveController(shadow, getConfig);

  // Sync live config updates from Options / Popup
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (!isExtensionContextValid()) return;
      if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
      currentConfig = mergeConfig(changes[STORAGE_KEY].newValue);
      immersive.applyConfigUpdate();
    });
  } catch {
    // Ignore if extension context was invalidated during initialization
  }

  // Listen to messages from Popup, Context Menu, and Keyboard Shortcuts
  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!isExtensionContextValid()) return false;

      if (msg?.type === 'GET_PAGE_STATUS') {
        sendResponse({ ok: true, status: immersive.getStatus() });
        return false;
      }

      if (msg?.type === 'COMMAND_TOGGLE_IMMERSIVE') {
        const status = immersive.toggleImmersive();
        sendResponse({ ok: true, status });
        return false;
      }

      if (msg?.type === 'SET_DISPLAY_MODE') {
        if (msg.mode === 'bilingual' || msg.mode === 'translationOnly') {
          immersive.setDisplayMode(msg.mode);
        }
        sendResponse({ ok: true, status: immersive.getStatus() });
        return false;
      }

      if (msg?.type === 'COMMAND_TRANSLATE_SELECTION') {
        const handled = selectionUI.translateCurrentSelection(msg.text || '');
        sendResponse({ ok: handled });
        return false;
      }

      return false;
    });
  } catch {
    // Ignore if extension context was invalidated during initialization
  }
}

function bootstrapContentApp() {
  initContentApp().catch(() => {
    // Prevent uncaught promise rejections if extension context is invalidated mid-init
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapContentApp, { once: true });
} else {
  bootstrapContentApp();
}
