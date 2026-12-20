import { getEffectiveModel, loadConfig, saveConfig } from '../shared/config.js';
import {
  fetchModels,
  generateWordExamples,
  synthesizeSpeech,
  testConnection,
  translateBatch,
  translateSingle,
  translateSingleStream,
  translateWordDictionaryStream
} from '../shared/deepseek.js';
import { isWordOrPhraseQuery } from '../shared/word-dict.js';

const MAX_CACHE_ENTRIES = 2000;
const MAX_TTS_CACHE_ENTRIES = 120;
const MAX_EXAMPLES_CACHE_ENTRIES = 500;
const translationCache = new Map();
const ttsCache = new Map();
const examplesCache = new Map();

function lruGet(map, key) {
  if (!map.has(key)) return null;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet(map, key, val, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function ttsCacheGet(key) {
  return lruGet(ttsCache, key);
}

function ttsCacheSet(key, val) {
  lruSet(ttsCache, key, val, MAX_TTS_CACHE_ENTRIES);
}

function makeCacheKey({ model, targetLang, style, text }) {
  return `${model}::${targetLang}::${style || 'default'}::${text}`;
}

function cacheGet(key) {
  if (!translationCache.has(key)) return null;
  const value = translationCache.get(key);
  // Refresh LRU order
  translationCache.delete(key);
  translationCache.set(key, value);
  return value;
}

function cacheSet(key, value) {
  if (translationCache.has(key)) {
    translationCache.delete(key);
  }
  translationCache.set(key, value);
  if (translationCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = translationCache.keys().next().value;
    translationCache.delete(oldestKey);
  }
}

class ConcurrencyLimiter {
  constructor() {
    this.active = 0;
    this.queue = [];
  }

  run(limit, task) {
    const max = Math.max(1, Math.min(10, Number(limit) || 4));
    return new Promise((resolve, reject) => {
      const execute = async () => {
        this.active++;
        try {
          resolve(await task());
        } catch (err) {
          reject(err);
        } finally {
          this.active--;
          this.drain(max);
        }
      };

      if (this.active < max) {
        execute();
      } else {
        this.queue.push(execute);
      }
    });
  }

  drain(max) {
    while (this.active < max && this.queue.length > 0) {
      const next = this.queue.shift();
      next();
    }
  }
}

const batchLimiter = new ConcurrencyLimiter();

// Context menus setup (serialized & lastError-safe across reloads)
let isSettingUpMenus = false;
function setupContextMenus() {
  if (isSettingUpMenus || !chrome?.contextMenus) return;
  isSettingUpMenus = true;
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      {
        id: 'ds-translate-selection',
        title: '使用 DeepSeek 翻译选中文本',
        contexts: ['selection']
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
    chrome.contextMenus.create(
      {
        id: 'ds-toggle-immersive',
        title: 'DeepSeek 沉浸式双语翻译当前页面',
        contexts: ['page', 'selection', 'frame']
      },
      () => {
        void chrome.runtime.lastError;
        isSettingUpMenus = false;
      }
    );
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
});

chrome.runtime.onStartup?.addListener(() => {
  setupContextMenus();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'ds-translate-selection') {
    chrome.tabs.sendMessage(tab.id, {
      type: 'COMMAND_TRANSLATE_SELECTION',
      text: info.selectionText || ''
    }).catch(() => {});
  } else if (info.menuItemId === 'ds-toggle-immersive') {
    chrome.tabs.sendMessage(tab.id, {
      type: 'COMMAND_TOGGLE_IMMERSIVE'
    }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (command === 'toggle-immersive') {
    chrome.tabs.sendMessage(tab.id, { type: 'COMMAND_TOGGLE_IMMERSIVE' }).catch(() => {});
  } else if (command === 'translate-selection') {
    chrome.tabs.sendMessage(tab.id, { type: 'COMMAND_TRANSLATE_SELECTION' }).catch(() => {});
  }
});

// Long-lived port for real-time streaming translation (selection popup & extension popup)
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ds-stream-translate') return;

  let abortController = null;
  let disconnected = false;

  const safePost = (msg) => {
    if (disconnected) return;
    try {
      port.postMessage(msg);
    } catch {
      disconnected = true;
    }
  };

  port.onDisconnect.addListener(() => {
    disconnected = true;
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
  });

  port.onMessage.addListener(async (msg) => {
    if (msg?.type === 'CANCEL') {
      if (abortController) {
        abortController.abort();
        abortController = null;
      }
      return;
    }

    if (msg?.type !== 'START_STREAM') return;

    if (abortController) {
      abortController.abort();
    }
    abortController = new AbortController();

    try {
      const config = await loadConfig();
      const text = (msg.text || '').trim();
      if (!text) {
        safePost({ type: 'ERROR', error: '没有可翻译的文本。', code: 'EMPTY_TEXT' });
        return;
      }

      const targetLang = msg.targetLang || config.targetLang;
      const style = msg.style || config.translationStyle;
      const model = getEffectiveModel(config);
      const useWordDict =
        Boolean(config.enableWordDictionary !== false) &&
        msg.disableWordDict !== true &&
        (isWordOrPhraseQuery(text) || style === 'dictionary');
      const cacheStyle = useWordDict ? '__word_dict__' : style;
      const cacheKey = makeCacheKey({ model, targetLang, style: cacheStyle, text });

      if (!msg.bypassCache) {
        const cached = cacheGet(cacheKey);
        if (cached) {
          safePost({
            type: 'DONE',
            translation: cached.translation,
            dictionary: cached.dictionary || null,
            reasoning: cached.reasoning || '',
            model,
            isWord: Boolean(cached.dictionary),
            fromCache: true
          });
          return;
        }
      }

      safePost({ type: 'START', model, isWord: useWordDict });

      const result = useWordDict
        ? await translateWordDictionaryStream({
            text,
            config,
            targetLang,
            signal: abortController.signal,
            onChunk: ({ reasoningDelta, fullReasoning }) => {
              if (reasoningDelta) {
                safePost({
                  type: 'CHUNK',
                  contentDelta: '',
                  reasoningDelta,
                  fullContent: '',
                  fullReasoning,
                  isWord: true
                });
              }
            }
          })
        : await translateSingleStream({
            text,
            config,
            targetLang,
            style,
            signal: abortController.signal,
            onChunk: ({ contentDelta, reasoningDelta, fullContent, fullReasoning }) => {
              safePost({
                type: 'CHUNK',
                contentDelta,
                reasoningDelta,
                fullContent,
                fullReasoning,
                isWord: false
              });
            }
          });

      cacheSet(cacheKey, {
        translation: result.translation,
        dictionary: result.dictionary || null,
        reasoning: result.reasoning
      });

      safePost({
        type: 'DONE',
        translation: result.translation,
        dictionary: result.dictionary || null,
        reasoning: result.reasoning,
        model: result.model,
        isWord: Boolean(result.dictionary),
        fromCache: false
      });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      safePost({
        type: 'ERROR',
        error: err?.message || '翻译失败，请稍后重试。',
        code: err?.code || 'UNKNOWN'
      });
    } finally {
      abortController = null;
    }
  });
});

// Standard request/response messages (batch immersive translation, API test, etc.)
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg?.type === 'OPEN_OPTIONS') {
        await chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        return;
      }

      if (msg?.type === 'CLEAR_CACHE') {
        translationCache.clear();
        ttsCache.clear();
        examplesCache.clear();
        sendResponse({ ok: true });
        return;
      }

      if (msg?.type === 'GENERATE_WORD_EXAMPLES') {
        const config = await loadConfig();
        const word = String(msg.word || '').trim();
        const targetLang = msg.targetLang || config.targetLang;
        const model = getEffectiveModel(config);
        const key = `${model}::${targetLang}::${word.toLowerCase()}`;

        if (!msg.bypassCache) {
          const cached = lruGet(examplesCache, key);
          if (cached) {
            sendResponse({ ok: true, examples: cached, model, fromCache: true });
            return;
          }
        }

        const res = await generateWordExamples({
          word,
          meanings: msg.meanings || [],
          config,
          targetLang
        });
        lruSet(examplesCache, key, res.examples, MAX_EXAMPLES_CACHE_ENTRIES);
        sendResponse({ ok: true, examples: res.examples, model: res.model, fromCache: false });
        return;
      }

      if (msg?.type === 'SYNTHESIZE_SPEECH') {
        const config = msg.config || (await loadConfig());
        const text = String(msg.text || '').trim();
        const voiceId = msg.voiceId || config.ttsVoice || 'stella';
        const key = `${voiceId}::${text}`;

        if (!msg.bypassCache) {
          const cached = ttsCacheGet(key);
          if (cached) {
            sendResponse({ ok: true, ...cached, fromCache: true });
            return;
          }
        }

        const audio = await synthesizeSpeech({ text, config, voiceId });
        ttsCacheSet(key, audio);
        sendResponse({ ok: true, ...audio, fromCache: false });
        return;
      }

      if (msg?.type === 'TEST_API') {
        const config = msg.config || (await loadConfig());
        const result = await testConnection(config);
        sendResponse(result);
        return;
      }

      if (msg?.type === 'FETCH_MODELS') {
        const config = msg.config || (await loadConfig());
        const models = await fetchModels(config);
        const updatedAt = Date.now();
        if (msg.persist !== false) {
          await saveConfig({
            fetchedModels: models,
            fetchedModelsUpdatedAt: updatedAt
          });
        }
        sendResponse({ ok: true, models, updatedAt });
        return;
      }

      if (msg?.type === 'TRANSLATE_SINGLE') {
        const config = await loadConfig();
        const text = (msg.text || '').trim();
        const targetLang = msg.targetLang || config.targetLang;
        const style = msg.style || config.translationStyle;
        const model = getEffectiveModel(config);
        const key = makeCacheKey({ model, targetLang, style, text });

        if (!msg.bypassCache) {
          const cached = cacheGet(key);
          if (cached) {
            sendResponse({ ok: true, translation: cached.translation, model, fromCache: true });
            return;
          }
        }

        const res = await batchLimiter.run(config.concurrency, () =>
          translateSingle({ text, config, targetLang, style })
        );
        cacheSet(key, { translation: res.translation, reasoning: res.reasoning });
        sendResponse({ ok: true, translation: res.translation, model: res.model, fromCache: false });
        return;
      }

      if (msg?.type === 'TRANSLATE_BATCH') {
        const config = await loadConfig();
        const texts = Array.isArray(msg.texts) ? msg.texts : [];
        const targetLang = msg.targetLang || config.targetLang;
        const style = config.translationStyle;
        const model = getEffectiveModel(config);

        const translations = new Array(texts.length).fill(null);
        const uncachedIndices = [];
        const uncachedTexts = [];

        texts.forEach((raw, idx) => {
          const t = (raw || '').trim();
          const key = makeCacheKey({ model, targetLang, style, text: t });
          const cached = cacheGet(key);
          if (cached) {
            translations[idx] = cached.translation;
          } else {
            uncachedIndices.push(idx);
            uncachedTexts.push(t);
          }
        });

        if (uncachedTexts.length > 0) {
          const fetched = await batchLimiter.run(config.concurrency, () =>
            translateBatch({
              texts: uncachedTexts,
              config,
              targetLang
            })
          );

          fetched.forEach((tr, i) => {
            const origIdx = uncachedIndices[i];
            const origText = uncachedTexts[i];
            translations[origIdx] = tr;
            const key = makeCacheKey({ model, targetLang, style, text: origText });
            cacheSet(key, { translation: tr, reasoning: '' });
          });
        }

        sendResponse({ ok: true, translations, model });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown message type' });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err?.message || '未知错误',
        code: err?.code || 'UNKNOWN'
      });
    }
  })();

  return true; // keep message channel open for async response
});
