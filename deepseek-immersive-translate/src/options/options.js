import { playAiSpeech } from '../shared/audio-player.js';
import {
  BILINGUAL_THEMES,
  DEFAULT_CONFIG,
  LANGUAGES,
  TRANSLATION_STYLES,
  TTS_VOICES,
  buildModelCatalog,
  loadConfig,
  mergeConfig,
  saveConfig
} from '../shared/config.js';

const els = {
  apiKey: document.getElementById('apiKey'),
  toggleKeyVisBtn: document.getElementById('toggleKeyVisBtn'),
  baseUrl: document.getElementById('baseUrl'),
  model: document.getElementById('model'),
  fetchModelsBtn: document.getElementById('fetchModelsBtn'),
  modelDesc: document.getElementById('modelDesc'),
  modelCatalogWrap: document.getElementById('modelCatalogWrap'),
  catalogSummary: document.getElementById('catalogSummary'),
  modelSearchInput: document.getElementById('modelSearchInput'),
  modelChipList: document.getElementById('modelChipList'),
  customModel: document.getElementById('customModel'),
  testApiBtn: document.getElementById('testApiBtn'),
  testApiResult: document.getElementById('testApiResult'),

  targetLang: document.getElementById('targetLang'),
  translationStyle: document.getElementById('translationStyle'),
  customSystemPrompt: document.getElementById('customSystemPrompt'),

  enableSelection: document.getElementById('enableSelection'),
  selectionTrigger: document.getElementById('selectionTrigger'),
  enableWordDictionary: document.getElementById('enableWordDictionary'),
  ttsVoice: document.getElementById('ttsVoice'),
  testTtsBtn: document.getElementById('testTtsBtn'),
  enableHoverShortcut: document.getElementById('enableHoverShortcut'),
  hoverModifier: document.getElementById('hoverModifier'),

  themeCards: document.getElementById('themeCards'),
  themePreviewBlock: document.getElementById('themePreviewBlock'),
  displayMode: document.getElementById('displayMode'),
  showFloatingBall: document.getElementById('showFloatingBall'),
  batchSize: document.getElementById('batchSize'),
  batchSizeVal: document.getElementById('batchSizeVal'),
  concurrency: document.getElementById('concurrency'),
  concurrencyVal: document.getElementById('concurrencyVal'),
  excludedDomains: document.getElementById('excludedDomains'),

  saveBtn: document.getElementById('saveBtn'),
  clearCacheBtn: document.getElementById('clearCacheBtn'),
  exportBtn: document.getElementById('exportBtn'),
  importBtn: document.getElementById('importBtn'),
  importFile: document.getElementById('importFile'),
  resetBtn: document.getElementById('resetBtn'),
  toast: document.getElementById('toast')
};

let selectedTheme = DEFAULT_CONFIG.bilingualTheme;
let currentFetchedModels = [];
let currentFetchedUpdatedAt = 0;
let toastTimer = null;

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

function formatContextWindow(tokens) {
  if (!tokens || !Number.isFinite(tokens)) return '';
  if (tokens >= 1000000) return `${Math.round(tokens / 100000) / 10}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}

function renderModelSelectAndCatalog(selectedModelId) {
  const catalog = buildModelCatalog(currentFetchedModels);
  const desired = selectedModelId || els.model.value || DEFAULT_CONFIG.model;

  els.model.innerHTML = '';

  if (catalog.fetched.length > 0) {
    const apiGroup = document.createElement('optgroup');
    apiGroup.label = `接口实时拉取的全部模型（${catalog.fetched.length}）`;
    for (const m of catalog.fetched) {
      const opt = document.createElement('option');
      opt.value = m.id;
      const ctx = formatContextWindow(m.contextWindow);
      opt.textContent = ctx ? `${m.label} [${ctx}]` : m.label;
      apiGroup.appendChild(opt);
    }
    els.model.appendChild(apiGroup);
  }

  if (catalog.presets.length > 0) {
    const presetGroup = document.createElement('optgroup');
    presetGroup.label = catalog.fetched.length > 0
      ? '内置预设模型（DeepSeek V4 & 兼容）'
      : 'DeepSeek V4 & 兼容预设模型（填写 Key 后可点击右侧拉取全部）';
    for (const m of catalog.presets) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      presetGroup.appendChild(opt);
    }
    els.model.appendChild(presetGroup);
  }

  // Ensure previously selected model stays selectable even if not in list
  const allIds = new Set(catalog.all.map((m) => m.id));
  if (desired && !allIds.has(desired)) {
    const opt = document.createElement('option');
    opt.value = desired;
    opt.textContent = desired;
    els.model.prepend(opt);
  }

  els.model.value = desired || DEFAULT_CONFIG.model;
  updateModelDesc();
  renderModelChips();
}

function renderModelChips() {
  if (!Array.isArray(currentFetchedModels) || currentFetchedModels.length === 0) {
    els.modelCatalogWrap.hidden = true;
    return;
  }

  els.modelCatalogWrap.hidden = false;
  const timeText = currentFetchedUpdatedAt
    ? ` · 更新于 ${new Date(currentFetchedUpdatedAt).toLocaleTimeString()}`
    : '';
  els.catalogSummary.textContent = `接口共返回 ${currentFetchedModels.length} 个可用模型（点击可直接选用）${timeText}`;

  const keyword = (els.modelSearchInput.value || '').trim().toLowerCase();
  const activeId = els.customModel.value.trim() || els.model.value;

  const filtered = currentFetchedModels.filter((m) => {
    if (!keyword) return true;
    return (
      m.id.toLowerCase().includes(keyword) ||
      (m.ownedBy || '').toLowerCase().includes(keyword) ||
      (m.name || '').toLowerCase().includes(keyword)
    );
  });

  els.modelChipList.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'help';
    empty.textContent = '没有匹配的模型 ID';
    els.modelChipList.appendChild(empty);
    return;
  }

  for (const m of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `model-chip${m.id === activeId ? ' active' : ''}`;
    btn.title = m.ownedBy ? `${m.id} (${m.ownedBy})` : m.id;

    const idSpan = document.createElement('span');
    idSpan.textContent = m.id;
    btn.appendChild(idSpan);

    const ctx = formatContextWindow(m.contextWindow);
    const metaText = ctx || m.ownedBy;
    if (metaText) {
      const meta = document.createElement('span');
      meta.className = 'model-chip-meta';
      meta.textContent = metaText;
      btn.appendChild(meta);
    }

    btn.addEventListener('click', () => {
      els.customModel.value = '';
      els.model.value = m.id;
      updateModelDesc();
      renderModelChips();
    });

    els.modelChipList.appendChild(btn);
  }
}

function populateStaticOptions() {
  els.targetLang.innerHTML = LANGUAGES.map(
    (l) => `<option value="${l.code}">${l.name} (${l.code})</option>`
  ).join('');

  els.translationStyle.innerHTML = TRANSLATION_STYLES.map(
    (s) => `<option value="${s.id}">${s.label}</option>`
  ).join('');

  els.ttsVoice.innerHTML = TTS_VOICES.map(
    (v) => `<option value="${v.id}">${v.label}</option>`
  ).join('');

  els.themeCards.innerHTML = BILINGUAL_THEMES.map(
    (t) => `
      <button type="button" class="theme-card" data-theme-id="${t.id}">
        <div class="theme-card-title">${t.label}</div>
        <div class="theme-card-desc">${t.description}</div>
      </button>
    `
  ).join('');

  els.themeCards.querySelectorAll('.theme-card').forEach((card) => {
    card.addEventListener('click', () => {
      setSelectedTheme(card.dataset.themeId);
    });
  });
}

function setSelectedTheme(themeId) {
  selectedTheme = themeId;
  els.themeCards.querySelectorAll('.theme-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.themeId === themeId);
  });
  els.themePreviewBlock.setAttribute('data-theme', themeId);
}

function updateModelDesc() {
  const catalog = buildModelCatalog(currentFetchedModels);
  const found = catalog.all.find((m) => m.id === els.model.value);
  els.modelDesc.textContent = found ? found.description : '';
}

function fillForm(config) {
  els.apiKey.value = config.apiKey || '';
  els.baseUrl.value = config.baseUrl || DEFAULT_CONFIG.baseUrl;
  currentFetchedModels = Array.isArray(config.fetchedModels) ? config.fetchedModels : [];
  currentFetchedUpdatedAt = config.fetchedModelsUpdatedAt || 0;

  renderModelSelectAndCatalog(config.model || DEFAULT_CONFIG.model);
  els.customModel.value = config.customModel || '';

  els.targetLang.value = config.targetLang;
  els.translationStyle.value = config.translationStyle;
  els.customSystemPrompt.value = config.customSystemPrompt || '';

  els.enableSelection.checked = Boolean(config.enableSelection);
  els.selectionTrigger.value = config.selectionTrigger;
  els.enableWordDictionary.checked = config.enableWordDictionary !== false;
  els.ttsVoice.value = config.ttsVoice || DEFAULT_CONFIG.ttsVoice;
  els.enableHoverShortcut.checked = Boolean(config.enableHoverShortcut);
  els.hoverModifier.value = config.hoverModifier;

  setSelectedTheme(config.bilingualTheme);
  els.displayMode.value = config.displayMode;
  els.showFloatingBall.checked = Boolean(config.showFloatingBall);

  els.batchSize.value = String(config.batchSize);
  els.batchSizeVal.textContent = String(config.batchSize);
  els.concurrency.value = String(config.concurrency);
  els.concurrencyVal.textContent = String(config.concurrency);

  els.excludedDomains.value = (config.excludedDomains || []).join('\n');
}

function collectFormConfig() {
  const domains = els.excludedDomains.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return mergeConfig({
    apiKey: els.apiKey.value.trim(),
    baseUrl: els.baseUrl.value.trim() || DEFAULT_CONFIG.baseUrl,
    model: els.model.value,
    customModel: els.customModel.value.trim(),
    fetchedModels: currentFetchedModels,
    fetchedModelsUpdatedAt: currentFetchedUpdatedAt,
    targetLang: els.targetLang.value,
    translationStyle: els.translationStyle.value,
    customSystemPrompt: els.customSystemPrompt.value.trim(),
    enableSelection: els.enableSelection.checked,
    selectionTrigger: els.selectionTrigger.value,
    enableWordDictionary: els.enableWordDictionary.checked,
    ttsVoice: els.ttsVoice.value,
    enableHoverShortcut: els.enableHoverShortcut.checked,
    hoverModifier: els.hoverModifier.value,
    bilingualTheme: selectedTheme,
    displayMode: els.displayMode.value,
    showFloatingBall: els.showFloatingBall.checked,
    batchSize: Number(els.batchSize.value),
    concurrency: Number(els.concurrency.value),
    excludedDomains: domains
  });
}

async function handleSave() {
  const next = collectFormConfig();
  await saveConfig(next);
  showToast('设置已保存并立即生效');
}

async function handleFetchModels({ silent = false } = {}) {
  const draft = collectFormConfig();
  if (!draft.apiKey) {
    if (!silent) {
      els.testApiResult.className = 'test-result err';
      els.testApiResult.textContent = '请先输入 DeepSeek API Key 再拉取模型列表';
    }
    return false;
  }

  els.fetchModelsBtn.disabled = true;
  const origLabel = els.fetchModelsBtn.textContent;
  els.fetchModelsBtn.textContent = '拉取中...';

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'FETCH_MODELS',
      config: draft,
      persist: true
    });
    if (res?.ok && Array.isArray(res.models)) {
      currentFetchedModels = res.models;
      currentFetchedUpdatedAt = res.updatedAt || Date.now();
      const prevSelected = els.model.value;
      const keepPrev = res.models.some((m) => m.id === prevSelected) ? prevSelected : res.models[0]?.id;
      renderModelSelectAndCatalog(keepPrev);
      if (!silent) {
        showToast(`已拉取 ${res.models.length} 个可用模型`);
      }
      return true;
    } else if (!silent) {
      els.testApiResult.className = 'test-result err';
      els.testApiResult.textContent = res?.error || '拉取模型列表失败';
    }
  } catch (err) {
    if (!silent) {
      els.testApiResult.className = 'test-result err';
      els.testApiResult.textContent = err?.message || '拉取模型列表异常';
    }
  } finally {
    els.fetchModelsBtn.disabled = false;
    els.fetchModelsBtn.textContent = origLabel;
  }
  return false;
}

async function handleTestApi() {
  const draft = collectFormConfig();
  if (!draft.apiKey) {
    els.testApiResult.className = 'test-result err';
    els.testApiResult.textContent = '请先输入 DeepSeek API Key';
    return;
  }

  els.testApiBtn.disabled = true;
  els.testApiResult.className = 'test-result';
  els.testApiResult.textContent = '正在向 DeepSeek 发起连通性测试...';

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'TEST_API',
      config: draft
    });
    if (res?.ok) {
      els.testApiResult.className = 'test-result ok';
      els.testApiResult.textContent = `连接成功！模型：${res.model} · 耗时 ${res.latencyMs}ms · 示例译文："${res.sample}"`;
      // Automatically pull full model catalog right after a successful test
      await handleFetchModels({ silent: true });
    } else {
      els.testApiResult.className = 'test-result err';
      els.testApiResult.textContent = res?.error || '连接失败';
    }
  } catch (err) {
    els.testApiResult.className = 'test-result err';
    els.testApiResult.textContent = err?.message || '测试异常';
  } finally {
    els.testApiBtn.disabled = false;
  }
}

async function init() {
  populateStaticOptions();
  const config = await loadConfig();
  fillForm(config);

  els.model.addEventListener('change', () => {
    els.customModel.value = '';
    updateModelDesc();
    renderModelChips();
  });

  els.customModel.addEventListener('input', renderModelChips);
  els.modelSearchInput.addEventListener('input', renderModelChips);
  els.fetchModelsBtn.addEventListener('click', () => handleFetchModels({ silent: false }));

  els.toggleKeyVisBtn.addEventListener('click', () => {
    const isPassword = els.apiKey.type === 'password';
    els.apiKey.type = isPassword ? 'text' : 'password';
    els.toggleKeyVisBtn.textContent = isPassword ? '隐藏' : '显示';
  });

  els.batchSize.addEventListener('input', () => {
    els.batchSizeVal.textContent = els.batchSize.value;
  });

  els.concurrency.addEventListener('input', () => {
    els.concurrencyVal.textContent = els.concurrency.value;
  });

  els.saveBtn.addEventListener('click', handleSave);
  els.testApiBtn.addEventListener('click', handleTestApi);

  els.testTtsBtn.addEventListener('click', async () => {
    const draft = collectFormConfig();
    const res = await playAiSpeech({
      text: 'Serendipity. DeepSeek AI pronunciation is ready.',
      lang: 'en-US',
      voiceId: draft.ttsVoice,
      configOverride: draft,
      onStateChange: (state) => {
        els.testTtsBtn.disabled = state === 'loading';
        els.testTtsBtn.textContent = state === 'loading' ? '生成中...' : state === 'playing' ? '播放中...' : '试听音色';
      }
    });
    if (res?.engine === 'browser-fallback') {
      showToast('当前接口未返回 AI 音频，已自动回退浏览器本地发音');
    } else if (res?.ok) {
      showToast(`DeepSeek AI 发音试听成功（${draft.ttsVoice}）`);
    }
  });

  els.clearCacheBtn.addEventListener('click', async () => {
    try {
      await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
      showToast('已清空本地翻译缓存');
    } catch {
      showToast('清空缓存失败，请刷新设置页后重试');
    }
  });

  els.exportBtn.addEventListener('click', () => {
    const cfg = collectFormConfig();
    const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deepseek-translate-config.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('配置已导出');
  });

  els.importBtn.addEventListener('click', () => els.importFile.click());
  els.importFile.addEventListener('change', async () => {
    const file = els.importFile.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = mergeConfig(JSON.parse(text));
      await saveConfig(parsed);
      fillForm(parsed);
      showToast('配置导入成功并已应用');
    } catch {
      showToast('导入失败：JSON 文件格式无效');
    } finally {
      els.importFile.value = '';
    }
  });

  els.resetBtn.addEventListener('click', async () => {
    if (!confirm('确定恢复所有默认设置吗？（将清空已填写的 API Key）')) return;
    await saveConfig({ ...DEFAULT_CONFIG });
    fillForm(DEFAULT_CONFIG);
    showToast('已恢复默认设置');
  });
}

init();
