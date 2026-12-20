import { playAiSpeech, stopActiveSpeech } from '../shared/audio-player.js';
import {
  BILINGUAL_THEMES,
  LANGUAGES,
  buildModelCatalog,
  loadConfig,
  saveConfig
} from '../shared/config.js';

const apiStatusBtn = document.getElementById('apiStatusBtn');
const apiStatusText = document.getElementById('apiStatusText');
const toggleImmersiveBtn = document.getElementById('toggleImmersiveBtn');
const toggleImmersiveText = document.getElementById('toggleImmersiveText');
const modeBilingual = document.getElementById('modeBilingual');
const modeOnly = document.getElementById('modeOnly');
const pageHint = document.getElementById('pageHint');
const targetLangSelect = document.getElementById('targetLangSelect');
const themeSelect = document.getElementById('themeSelect');
const modelSelect = document.getElementById('modelSelect');
const refreshModelsBtn = document.getElementById('refreshModelsBtn');
const quickInput = document.getElementById('quickInput');
const quickClearBtn = document.getElementById('quickClearBtn');
const quickTranslateBtn = document.getElementById('quickTranslateBtn');
const quickOutputWrap = document.getElementById('quickOutputWrap');
const quickOutput = document.getElementById('quickOutput');
const quickModelTag = document.getElementById('quickModelTag');
const quickCopyBtn = document.getElementById('quickCopyBtn');
const openOptionsBtn = document.getElementById('openOptionsBtn');

let currentConfig = null;
let activeTab = null;
let quickPort = null;
let lastQuickResult = '';

function populateModelSelect(config) {
  const catalog = buildModelCatalog(config.fetchedModels);
  modelSelect.innerHTML = '';

  if (catalog.fetched.length > 0) {
    const apiGroup = document.createElement('optgroup');
    apiGroup.label = `接口全部模型 (${catalog.fetched.length})`;
    for (const m of catalog.fetched) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      apiGroup.appendChild(opt);
    }
    modelSelect.appendChild(apiGroup);
  }

  if (catalog.presets.length > 0) {
    const presetGroup = document.createElement('optgroup');
    presetGroup.label = 'DeepSeek V4 & 兼容预设';
    for (const m of catalog.presets) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      presetGroup.appendChild(opt);
    }
    modelSelect.appendChild(presetGroup);
  }

  if (config.customModel?.trim()) {
    const opt = document.createElement('option');
    opt.value = '__custom__';
    opt.textContent = `自定义 (${config.customModel.trim()})`;
    modelSelect.prepend(opt);
    modelSelect.value = '__custom__';
  } else {
    const exists = catalog.all.some((m) => m.id === config.model);
    if (config.model && !exists) {
      const opt = document.createElement('option');
      opt.value = config.model;
      opt.textContent = config.model;
      modelSelect.prepend(opt);
    }
    modelSelect.value = config.model;
  }
}

function populateSelects(config) {
  targetLangSelect.innerHTML = LANGUAGES.map(
    (l) => `<option value="${l.code}">${l.name}</option>`
  ).join('');
  targetLangSelect.value = config.targetLang;

  themeSelect.innerHTML = BILINGUAL_THEMES.map(
    (t) => `<option value="${t.id}">${t.label}</option>`
  ).join('');
  themeSelect.value = config.bilingualTheme;

  populateModelSelect(config);
}

function renderApiStatus(config) {
  const hasKey = Boolean(config.apiKey && config.apiKey.trim());
  apiStatusBtn.classList.toggle('ok', hasKey);
  apiStatusBtn.classList.toggle('warn', !hasKey);
  apiStatusText.textContent = hasKey ? 'API 已配置' : '未配置 Key';
}

function renderDisplayMode(mode) {
  modeBilingual.classList.toggle('active', mode !== 'translationOnly');
  modeOnly.classList.toggle('active', mode === 'translationOnly');
}

function renderPageStatus(status, supported = true) {
  if (!supported) {
    toggleImmersiveBtn.disabled = true;
    toggleImmersiveBtn.classList.remove('active');
    toggleImmersiveText.textContent = '当前页面不支持网页注入';
    pageHint.textContent = '请在普通 http / https 网页中使用沉浸式翻译';
    return;
  }

  toggleImmersiveBtn.disabled = false;
  const active = Boolean(status?.active);
  toggleImmersiveBtn.classList.toggle('active', active);
  toggleImmersiveText.textContent = active ? '还原网页原文' : '开启沉浸式双语翻译';

  if (active) {
    const done = status.translatedCount || 0;
    const total = status.totalCount || 0;
    pageHint.textContent = total > 0
      ? `沉浸式翻译已开启 · 已译 ${done} / ${total} 段（随滚动自动翻译）`
      : '沉浸式翻译已开启 · 正在检测网页段落...';
  } else {
    pageHint.textContent = '悬停段落按 Alt 可快速单段双语翻译';
  }

  if (status?.displayMode) {
    renderDisplayMode(status.displayMode);
  }
}

async function queryActiveTabStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  if (!activeTab?.id || !/^https?:\/\//i.test(activeTab.url || '')) {
    renderPageStatus(null, false);
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(activeTab.id, { type: 'GET_PAGE_STATUS' });
    renderPageStatus(res?.status || null, true);
  } catch {
    renderPageStatus(null, false);
    pageHint.textContent = '若刚安装插件，请刷新当前网页后再启用沉浸式翻译';
  }
}

function renderPopupDictionary(container, dict) {
  container.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'dict-card';

  const head = document.createElement('div');
  head.className = 'dict-head';

  const word = document.createElement('div');
  word.className = 'dict-word';
  word.textContent = dict.word;
  head.appendChild(word);

  const bindSpeak = (btn, text, lang, idleText) => {
    btn.addEventListener('click', () => {
      playAiSpeech({
        text,
        lang,
        onStateChange: (state) => {
          btn.classList.toggle('loading', state === 'loading');
          btn.classList.toggle('playing', state === 'playing');
          btn.textContent = state === 'loading' ? '生成中...' : state === 'playing' ? '🔊 发音中' : idleText;
        }
      });
    });
  };

  const wordBtn = document.createElement('button');
  wordBtn.type = 'button';
  wordBtn.className = 'tts-btn';
  wordBtn.textContent = '🔊 AI 发音';
  bindSpeak(wordBtn, dict.word, dict.lang || 'en', '🔊 AI 发音');
  head.appendChild(wordBtn);
  card.appendChild(head);

  if (dict.phonetics?.length) {
    const row = document.createElement('div');
    row.className = 'dict-phonetics';
    for (const p of dict.phonetics) {
      const pill = document.createElement('span');
      pill.className = 'phonetic-pill';
      const b = document.createElement('b');
      b.textContent = p.label;
      pill.appendChild(b);
      pill.appendChild(document.createTextNode(p.text));
      row.appendChild(pill);
    }
    card.appendChild(row);
  }

  if (dict.meanings?.length) {
    const mBox = document.createElement('div');
    mBox.className = 'dict-meanings';
    for (const m of dict.meanings) {
      const row = document.createElement('div');
      row.className = 'dict-meaning-row';
      if (m.pos) {
        const pos = document.createElement('span');
        pos.className = 'pos-tag';
        pos.textContent = m.pos;
        row.appendChild(pos);
      }
      const def = document.createElement('span');
      def.textContent = m.def;
      row.appendChild(def);
      mBox.appendChild(row);
    }
    card.appendChild(mBox);
  }

  if (dict.forms) {
    const f = document.createElement('div');
    f.className = 'dict-forms';
    f.textContent = `词形：${dict.forms}`;
    card.appendChild(f);
  }

  const exBox = document.createElement('div');
  exBox.className = 'dict-examples';

  const formatCopy = () => {
    const lines = [];
    const ph = (dict.phonetics || []).map((p) => `${p.label} ${p.text}`).join('  ');
    lines.push(ph ? `${dict.word}  ${ph}` : dict.word);
    for (const m of dict.meanings || []) {
      lines.push(m.pos ? `${m.pos} ${m.def}` : m.def);
    }
    if (dict.forms) lines.push(`词形：${dict.forms}`);
    if (dict.examples?.length) {
      lines.push('');
      lines.push('例句：');
      dict.examples.forEach((ex, i) => {
        lines.push(`${i + 1}. ${ex.source}`);
        if (ex.translation) lines.push(`   ${ex.translation}`);
      });
    }
    return lines.join('\n').trim();
  };

  const renderExamples = (examples) => {
    dict.examples = examples;
    lastQuickResult = formatCopy();
    exBox.innerHTML = '';

    const headRow = document.createElement('div');
    headRow.className = 'dict-ex-head';
    headRow.innerHTML = '<span>AI 双语例句</span>';
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'tts-btn mini';
    refreshBtn.textContent = '换一批';
    refreshBtn.addEventListener('click', () => loadExamples(true));
    headRow.appendChild(refreshBtn);
    exBox.appendChild(headRow);

    const escaped = String(dict.word || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = escaped ? new RegExp(`(${escaped})`, 'gi') : null;

    for (const ex of examples) {
      const item = document.createElement('div');
      item.className = 'dict-ex-item';
      const top = document.createElement('div');
      top.className = 'dict-ex-top';

      const src = document.createElement('div');
      src.className = 'dict-ex-src';
      if (regex) {
        const parts = String(ex.source).split(regex);
        parts.forEach((part, idx) => {
          if (!part) return;
          if (idx % 2 === 1) {
            const mark = document.createElement('mark');
            mark.textContent = part;
            src.appendChild(mark);
          } else {
            src.appendChild(document.createTextNode(part));
          }
        });
      } else {
        src.textContent = ex.source;
      }
      top.appendChild(src);

      const exBtn = document.createElement('button');
      exBtn.type = 'button';
      exBtn.className = 'tts-btn mini';
      exBtn.textContent = '🔊';
      exBtn.title = '点击 AI 朗读例句';
      bindSpeak(exBtn, ex.source, dict.lang || 'en', '🔊');
      top.appendChild(exBtn);

      item.appendChild(top);
      if (ex.translation) {
        const tr = document.createElement('div');
        tr.className = 'dict-ex-tr';
        tr.textContent = ex.translation;
        item.appendChild(tr);
      }
      exBox.appendChild(item);
    }
  };

  const loadExamples = async (bypassCache = false) => {
    exBox.innerHTML = '';
    const loadingBtn = document.createElement('button');
    loadingBtn.type = 'button';
    loadingBtn.className = 'dict-ex-trigger';
    loadingBtn.disabled = true;
    loadingBtn.textContent = 'AI 正在生成双语例句...';
    exBox.appendChild(loadingBtn);

    try {
      const res = await chrome.runtime.sendMessage({
        type: 'GENERATE_WORD_EXAMPLES',
        word: dict.word,
        meanings: dict.meanings || [],
        targetLang: currentConfig?.targetLang,
        bypassCache
      });
      if (!exBox.isConnected) return;
      if (res?.ok && Array.isArray(res.examples) && res.examples.length > 0) {
        renderExamples(res.examples);
      } else {
        renderTrigger(res?.error || '生成例句失败');
      }
    } catch (err) {
      if (!exBox.isConnected) return;
      renderTrigger(err?.message || '生成例句失败');
    }
  };

  const renderTrigger = (errMsg = '') => {
    exBox.innerHTML = '';
    if (errMsg) {
      const errEl = document.createElement('div');
      errEl.className = 'dict-ex-err';
      errEl.textContent = errMsg;
      exBox.appendChild(errEl);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dict-ex-trigger';
    btn.textContent = errMsg ? '↻ 重新生成 AI 双语例句' : '✨ 点击生成 AI 双语例句';
    btn.addEventListener('click', () => loadExamples(false));
    exBox.appendChild(btn);
  };

  if (dict.examples?.length) {
    renderExamples(dict.examples);
  } else {
    renderTrigger();
  }
  card.appendChild(exBox);

  container.appendChild(card);
}

function startQuickTranslate() {
  const text = quickInput.value.trim();
  if (!text) return;

  stopActiveSpeech();
  if (quickPort) {
    try { quickPort.disconnect(); } catch {}
    quickPort = null;
  }

  quickOutputWrap.hidden = false;
  quickOutput.classList.remove('error');
  quickOutput.textContent = 'DeepSeek 正在翻译...';
  lastQuickResult = '';

  let port;
  let finished = false;
  try {
    port = chrome.runtime.connect({ name: 'ds-stream-translate' });
    quickPort = port;

    port.onDisconnect.addListener(() => {
      if (quickPort !== port) return;
      quickPort = null;
      if (!finished) {
        quickOutput.classList.add('error');
        quickOutput.textContent = '连接已断开，请重试。';
      }
    });

    port.onMessage.addListener((msg) => {
      if (quickPort !== port) return;
      if (msg.type === 'START') {
        quickModelTag.textContent = msg.model || 'DeepSeek';
        if (msg.isWord) {
          quickOutput.textContent = '正在解析音标与释义...';
        }
      } else if (msg.type === 'CHUNK') {
        if (!msg.isWord && msg.fullContent) {
          lastQuickResult = msg.fullContent;
          quickOutput.textContent = msg.fullContent;
        }
      } else if (msg.type === 'DONE') {
        finished = true;
        lastQuickResult = msg.translation || '';
        if (msg.dictionary) {
          renderPopupDictionary(quickOutput, msg.dictionary);
        } else {
          quickOutput.textContent = lastQuickResult;
        }
        quickModelTag.textContent = `${msg.model || 'DeepSeek'}${msg.fromCache ? ' · 缓存' : ''}`;
        port.disconnect();
        quickPort = null;
      } else if (msg.type === 'ERROR') {
        finished = true;
        quickOutput.classList.add('error');
        quickOutput.textContent = msg.error || '翻译失败';
        port.disconnect();
        quickPort = null;
      }
    });

    port.postMessage({
      type: 'START_STREAM',
      text,
      targetLang: currentConfig.targetLang,
      style: currentConfig.translationStyle
    });
  } catch (err) {
    quickPort = null;
    quickOutput.classList.add('error');
    quickOutput.textContent = err?.message || '扩展连接失败，请重新打开弹窗再试。';
  }
}

async function init() {
  currentConfig = await loadConfig();
  populateSelects(currentConfig);
  renderApiStatus(currentConfig);
  renderDisplayMode(currentConfig.displayMode);
  await queryActiveTabStatus();

  const openOpts = () => chrome.runtime.openOptionsPage();
  apiStatusBtn.addEventListener('click', openOpts);
  openOptionsBtn.addEventListener('click', openOpts);

  toggleImmersiveBtn.addEventListener('click', async () => {
    if (!currentConfig.apiKey?.trim()) {
      openOpts();
      return;
    }
    if (!activeTab?.id) return;
    try {
      const res = await chrome.tabs.sendMessage(activeTab.id, { type: 'COMMAND_TOGGLE_IMMERSIVE' });
      renderPageStatus(res?.status || null, true);
    } catch {
      pageHint.textContent = '请先刷新当前网页后再试';
    }
  });

  const handleModeClick = async (mode) => {
    renderDisplayMode(mode);
    currentConfig = await saveConfig({ displayMode: mode });
    if (activeTab?.id) {
      chrome.tabs.sendMessage(activeTab.id, { type: 'SET_DISPLAY_MODE', mode }).catch(() => {});
    }
  };
  modeBilingual.addEventListener('click', () => handleModeClick('bilingual'));
  modeOnly.addEventListener('click', () => handleModeClick('translationOnly'));

  targetLangSelect.addEventListener('change', async () => {
    currentConfig = await saveConfig({ targetLang: targetLangSelect.value });
  });

  themeSelect.addEventListener('change', async () => {
    currentConfig = await saveConfig({ bilingualTheme: themeSelect.value });
  });

  modelSelect.addEventListener('change', async () => {
    if (modelSelect.value === '__custom__') return;
    currentConfig = await saveConfig({ model: modelSelect.value, customModel: '' });
  });

  refreshModelsBtn.addEventListener('click', async () => {
    if (!currentConfig.apiKey?.trim()) {
      openOpts();
      return;
    }
    refreshModelsBtn.disabled = true;
    refreshModelsBtn.textContent = '拉取中...';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'FETCH_MODELS', persist: true });
      if (res?.ok && Array.isArray(res.models)) {
        currentConfig = await loadConfig();
        populateModelSelect(currentConfig);
        refreshModelsBtn.textContent = `已更新 (${res.models.length})`;
      } else {
        refreshModelsBtn.textContent = '拉取失败';
      }
    } catch {
      refreshModelsBtn.textContent = '拉取失败';
    } finally {
      setTimeout(() => {
        refreshModelsBtn.disabled = false;
        refreshModelsBtn.textContent = '↻ 刷新模型列表';
      }, 1500);
    }
  });

  quickTranslateBtn.addEventListener('click', startQuickTranslate);
  quickClearBtn.addEventListener('click', () => {
    quickInput.value = '';
    quickOutputWrap.hidden = true;
    quickOutput.textContent = '';
    lastQuickResult = '';
  });

  quickInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      startQuickTranslate();
    }
  });

  quickCopyBtn.addEventListener('click', async () => {
    if (!lastQuickResult) return;
    await navigator.clipboard.writeText(lastQuickResult);
    quickCopyBtn.textContent = '已复制';
    setTimeout(() => { quickCopyBtn.textContent = '复制译文'; }, 1300);
  });
}

init();
