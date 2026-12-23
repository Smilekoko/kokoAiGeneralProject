export const STORAGE_KEY = 'ds_translate_config_v1';

export const LANGUAGES = [
  { code: 'zh-CN', name: '简体中文', englishName: 'Simplified Chinese' },
  { code: 'zh-TW', name: '繁體中文', englishName: 'Traditional Chinese' },
  { code: 'en', name: 'English', englishName: 'English' },
  { code: 'ja', name: '日本語', englishName: 'Japanese' },
  { code: 'ko', name: '한국어', englishName: 'Korean' },
  { code: 'fr', name: 'Français', englishName: 'French' },
  { code: 'de', name: 'Deutsch', englishName: 'German' },
  { code: 'es', name: 'Español', englishName: 'Spanish' },
  { code: 'ru', name: 'Русский', englishName: 'Russian' }
];

export const MODELS = [
  {
    id: 'deepseek-flash',
    label: 'DeepSeek-V4.1-Flash (deepseek-flash)',
    description: 'DeepSeek V4 系列高速模型，支持 1M 上下文，性价比极高，推荐用于沉浸式整页与滑词翻译',
    ownedBy: 'deepseek',
    isPreset: true
  },
  {
    id: 'deepseek-v4-pro',
    label: 'DeepSeek-V4 Pro (deepseek-v4-pro)',
    description: 'DeepSeek V4 旗舰模型，复杂长难句、技术文档与学术论文精译表现更强',
    ownedBy: 'deepseek',
    isPreset: true
  },
  {
    id: 'deepseek-chat',
    label: 'DeepSeek-Chat (deepseek-chat)',
    description: '通用对话模型（兼容旧版别名及 OpenAI 协议中转接口）',
    ownedBy: 'deepseek',
    isPreset: true
  },
  {
    id: 'deepseek-reasoner',
    label: 'DeepSeek-Reasoner (deepseek-reasoner)',
    description: '深度推理模型（输出思考过程，适合高难度专业内容翻译）',
    ownedBy: 'deepseek',
    isPreset: true
  }
];

export const TRANSLATION_STYLES = [
  {
    id: 'natural',
    label: '自然流畅',
    instruction: 'Translate faithfully and fluently into idiomatic target language, matching the tone of the original text.'
  },
  {
    id: 'accurate',
    label: '精准直译',
    instruction: 'Translate strictly and accurately, preserving original structure, nuance, and technical terms.'
  },
  {
    id: 'academic',
    label: '学术专业',
    instruction: 'Translate in a formal, precise academic tone appropriate for research papers and technical documentation.'
  },
  {
    id: 'concise',
    label: '简明易懂',
    instruction: 'Translate clearly and concisely so the meaning is immediately easy to grasp.'
  },
  {
    id: 'dictionary',
    label: '词典精解（适合单词/短语）',
    instruction: 'If the input is a single word or short phrase, provide phonetic/part-of-speech if applicable, concise definitions, and one natural example sentence. For full sentences, provide an accurate fluent translation.'
  }
];

export const BILINGUAL_THEMES = [
  { id: 'subtle', label: '柔和双语', description: '淡雅间距，贴近原生阅读体验' },
  { id: 'underline', label: '虚线下划线', description: '底部虚线标注，轻量清晰' },
  { id: 'quote', label: '引用左边框', description: '左侧蓝色竖线，经典沉浸式风格' },
  { id: 'card', label: '浅色卡片', description: '柔和底色包裹，视觉层次分明' },
  { id: 'highlight', label: '柔和荧光', description: '轻度高亮衬底，重点突出译文' }
];

export const TTS_VOICES = [
  { id: 'stella', label: 'Stella（DeepSeek 自然女声 · 推荐）' },
  { id: 'tide', label: 'Tide（DeepSeek 沉稳男声）' }
];

export const DEFAULT_CONFIG = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  customModel: '',
  fetchedModels: [],
  fetchedModelsUpdatedAt: 0,
  targetLang: 'zh-CN',
  translationStyle: 'natural',
  customSystemPrompt: '',
  // Word dictionary & AI TTS
  enableWordDictionary: true,
  ttsVoice: 'stella',
  // Selection translation
  enableSelection: true,
  selectionTrigger: 'icon', // 'icon' | 'instant' | 'shortcut'
  // Immersive translation
  bilingualTheme: 'quote',
  displayMode: 'bilingual', // 'bilingual' | 'translationOnly'
  showFloatingBall: true,
  // 右侧悬浮控制条（小侧边栏）的中心点位置，占视口高度的百分比，上下拖动后保存
  fabTopPercent: 56,
  enableHoverShortcut: true,
  hoverModifier: 'Alt', // 'Alt' | 'Control' | 'Shift'
  batchSize: 4,
  concurrency: 4,
  excludedDomains: ['localhost', '127.0.0.1']
};

export function getEffectiveModel(config) {
  const custom = (config.customModel || '').trim();
  if (custom) return custom;
  return config.model || DEFAULT_CONFIG.model;
}

export function normalizeBaseUrl(rawUrl) {
  let url = (rawUrl || DEFAULT_CONFIG.baseUrl).trim();
  if (!url) url = DEFAULT_CONFIG.baseUrl;
  url = url.replace(/\/+$/, '');
  if (url.endsWith('/chat/completions')) {
    return url;
  }
  if (url.endsWith('/models')) {
    return `${url.slice(0, -'/models'.length)}/chat/completions`;
  }
  if (url.endsWith('/v1')) {
    return `${url}/chat/completions`;
  }
  return `${url}/v1/chat/completions`;
}

export function normalizeModelsUrl(rawUrl) {
  let url = (rawUrl || DEFAULT_CONFIG.baseUrl).trim();
  if (!url) url = DEFAULT_CONFIG.baseUrl;
  url = url.replace(/\/+$/, '');
  if (url.endsWith('/models')) {
    return url;
  }
  if (url.endsWith('/chat/completions')) {
    return `${url.slice(0, -'/chat/completions'.length)}/models`;
  }
  if (url.endsWith('/v1')) {
    return `${url}/models`;
  }
  return `${url}/v1/models`;
}

export function normalizeTtsUrl(rawUrl) {
  let url = (rawUrl || DEFAULT_CONFIG.baseUrl).trim();
  if (!url) url = DEFAULT_CONFIG.baseUrl;
  url = url.replace(/\/+$/, '');
  if (url.endsWith('/tools/tts')) {
    return url;
  }
  if (url.endsWith('/chat/completions')) {
    return `${url.slice(0, -'/chat/completions'.length)}/tools/tts`;
  }
  if (url.endsWith('/models')) {
    return `${url.slice(0, -'/models'.length)}/tools/tts`;
  }
  if (url.endsWith('/v1')) {
    return `${url}/tools/tts`;
  }
  return `${url}/v1/tools/tts`;
}

export function buildModelCatalog(fetchedModels = []) {
  const presetMap = new Map(MODELS.map((m) => [m.id, m]));
  const fetchedList = [];
  const fetchedIds = new Set();

  if (Array.isArray(fetchedModels)) {
    for (const item of fetchedModels) {
      const id = typeof item === 'string' ? item.trim() : String(item?.id || '').trim();
      if (!id || fetchedIds.has(id)) continue;
      fetchedIds.add(id);

      const preset = presetMap.get(id);
      const displayName = item?.name && item.name !== id ? `${item.name} (${id})` : (preset?.label || id);
      const ownedBy = item?.ownedBy || item?.owned_by || preset?.ownedBy || '';
      const contextWindow = item?.contextWindow || item?.context_window || null;

      fetchedList.push({
        id,
        label: displayName,
        description: preset?.description || (ownedBy ? `接口实时拉取 · 提供方：${ownedBy}` : '接口实时拉取模型'),
        ownedBy,
        contextWindow,
        fromApi: true
      });
    }
  }

  const fallbackPresets = MODELS.filter((m) => !fetchedIds.has(m.id)).map((m) => ({
    ...m,
    fromApi: false
  }));

  return {
    fetched: fetchedList,
    presets: fallbackPresets,
    all: [...fetchedList, ...fallbackPresets]
  };
}

export function getLanguageMeta(code) {
  return LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
}

export function getStyleMeta(id) {
  return TRANSLATION_STYLES.find((s) => s.id === id) || TRANSLATION_STYLES[0];
}

export function isDomainExcluded(hostname, excludedDomains = []) {
  if (!hostname) return false;
  const host = hostname.toLowerCase();
  return excludedDomains.some((raw) => {
    const rule = (raw || '').trim().toLowerCase();
    if (!rule) return false;
    if (host === rule) return true;
    if (host.endsWith(`.${rule}`)) return true;
    return false;
  });
}

export function mergeConfig(stored) {
  return {
    ...DEFAULT_CONFIG,
    ...(stored || {}),
    fetchedModels: Array.isArray(stored?.fetchedModels)
      ? stored.fetchedModels
      : DEFAULT_CONFIG.fetchedModels,
    excludedDomains: Array.isArray(stored?.excludedDomains)
      ? stored.excludedDomains
      : DEFAULT_CONFIG.excludedDomains
  };
}

export function isExtensionContextValid() {
  try {
    return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
  } catch {
    return false;
  }
}

export async function safeRuntimeSendMessage(message) {
  if (!isExtensionContextValid()) {
    return {
      ok: false,
      code: 'CONTEXT_INVALIDATED',
      error: '插件刚已刷新，请刷新当前网页后再试。'
    };
  }
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (err) {
    const msg = String(err?.message || '');
    if (/Extension context invalidated/i.test(msg)) {
      return {
        ok: false,
        code: 'CONTEXT_INVALIDATED',
        error: '插件刚已刷新，请刷新当前网页后再试。'
      };
    }
    return { ok: false, code: 'RUNTIME_ERROR', error: msg || '通信失败' };
  }
}

export async function loadConfig() {
  if (!isExtensionContextValid()) return mergeConfig(null);
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    return mergeConfig(data[STORAGE_KEY]);
  } catch {
    return mergeConfig(null);
  }
}

export async function saveConfig(partial) {
  const current = await loadConfig();
  const next = mergeConfig({ ...current, ...partial });
  if (isExtensionContextValid()) {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: next });
    } catch {
      // ignore if extension was reloaded mid-call
    }
  }
  return next;
}
