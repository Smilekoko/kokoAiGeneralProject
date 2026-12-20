import {
  getEffectiveModel,
  getLanguageMeta,
  getStyleMeta,
  normalizeBaseUrl,
  normalizeModelsUrl,
  normalizeTtsUrl
} from './config.js';
import {
  buildWordDictionarySystemPrompt,
  buildWordExamplesSystemPrompt,
  formatWordDictionaryPlainText,
  parseWordDictionaryResponse,
  parseWordExamplesResponse
} from './word-dict.js';

export class DeepSeekApiError extends Error {
  constructor(message, { status = 0, code = 'API_ERROR' } = {}) {
    super(message);
    this.name = 'DeepSeekApiError';
    this.status = status;
    this.code = code;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new DeepSeekApiError(
        `请求超时（${Math.round(timeoutMs / 1000)}秒无响应），请检查网络、代理或 API Base URL。`,
        { code: 'TIMEOUT' }
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function readChunkWithTimeout(reader, timeoutMs = 35000) {
  let timer;
  try {
    return await Promise.race([
      reader.read(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new DeepSeekApiError(
              `流式响应中断或超时（${Math.round(timeoutMs / 1000)}秒无数据返回），请点击重译。`,
              { code: 'STREAM_TIMEOUT' }
            )
          );
        }, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function buildSingleSystemPrompt(config, targetLangOverride, styleOverride) {
  const lang = getLanguageMeta(targetLangOverride || config.targetLang);
  const style = getStyleMeta(styleOverride || config.translationStyle);
  const custom = (config.customSystemPrompt || '').trim();

  if (custom) {
    return `${custom}\nTarget language: ${lang.englishName} (${lang.name}). Output ONLY the translation without extra commentary.`;
  }

  return [
    `You are an expert translator. Translate the user's text into ${lang.englishName} (${lang.name}).`,
    style.instruction,
    'Rules:',
    '- Output ONLY the translation itself, with no preamble, no quotes, and no explanation (unless Dictionary style is active for a word/phrase).',
    '- Preserve line breaks, markdown/code tokens, numbers, URLs, and proper nouns appropriately.'
  ].join('\n');
}

export function buildBatchSystemPrompt(config, targetLangOverride) {
  const lang = getLanguageMeta(targetLangOverride || config.targetLang);
  const style = getStyleMeta(config.translationStyle);
  const custom = (config.customSystemPrompt || '').trim();

  return [
    `You are an expert web-page bilingual translator. Translate each XML block <p id="N">...</p> into ${lang.englishName} (${lang.name}).`,
    custom || style.instruction,
    'Strict formatting rules:',
    '- Return EVERY input block wrapped in its exact <p id="N">...</p> tag with the matching integer id.',
    '- Output ONLY the <p id="N">...</p> blocks. Do NOT add markdown fences, preambles, or extra notes.',
    '- Keep inline code, brand names, and technical identifiers natural and readable.'
  ].join('\n');
}

export function encodeBatchPayload(items) {
  return items
    .map((item, idx) => `<p id="${idx}">${escapeXmlText(item)}</p>`)
    .join('\n');
}

function escapeXmlText(text) {
  return String(text)
    .replace(/<\/p>/gi, '&lt;/p&gt;');
}

function unescapeXmlText(text) {
  return String(text)
    .replace(/&lt;\/p&gt;/gi, '</p>')
    .trim();
}

export function parseBatchResponse(rawOutput, expectedCount) {
  const results = new Array(expectedCount).fill(null);
  if (!rawOutput) return results;

  const cleaned = rawOutput
    .replace(/^```(?:xml|html)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const regex = /<p\s+id=["']?(\d+)["']?\s*>([\s\S]*?)<\/p>/gi;
  let match;
  while ((match = regex.exec(cleaned)) !== null) {
    const id = Number.parseInt(match[1], 10);
    if (Number.isInteger(id) && id >= 0 && id < expectedCount) {
      results[id] = unescapeXmlText(match[2]);
    }
  }

  // Fallback for single-item response if model omitted <p> tag
  if (expectedCount === 1 && results[0] === null && cleaned) {
    results[0] = cleaned;
  }

  return results;
}

export function parseSseLines(buffer) {
  const events = [];
  const normalized = buffer.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const remainder = lines.pop() ?? '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') {
      events.push({ done: true });
      continue;
    }
    try {
      const json = JSON.parse(payload);
      const choice = json.choices?.[0];
      const delta = choice?.delta || {};
      events.push({
        done: false,
        content: typeof delta.content === 'string' ? delta.content : '',
        reasoning: typeof delta.reasoning_content === 'string' ? delta.reasoning_content : '',
        finishReason: choice?.finish_reason || null
      });
    } catch {
      // Ignore malformed/partial comments
    }
  }

  return { events, remainder };
}

function formatHttpError(status, bodyText) {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed?.error?.message || parsed?.message || '';
  } catch {
    detail = (bodyText || '').slice(0, 200);
  }

  if (status === 401) {
    return new DeepSeekApiError('API Key 无效或未授权（401），请在设置中检查你的 DeepSeek API Key。', { status, code: 'UNAUTHORIZED' });
  }
  if (status === 402) {
    return new DeepSeekApiError('DeepSeek 账户余额不足（402），请前往 platform.deepseek.com 充值。', { status, code: 'INSUFFICIENT_BALANCE' });
  }
  if (status === 429) {
    return new DeepSeekApiError('请求过于频繁（429），已触发限流，请稍后重试或调低并发数。', { status, code: 'RATE_LIMIT' });
  }
  if (status >= 500) {
    return new DeepSeekApiError(`DeepSeek 服务暂时异常（${status}），请稍后重试。`, { status, code: 'SERVER_ERROR' });
  }
  return new DeepSeekApiError(`请求失败（HTTP ${status}）${detail ? `: ${detail}` : ''}`, { status, code: 'HTTP_ERROR' });
}

function buildRequestBody({ model, messages, stream }) {
  const body = {
    model,
    messages,
    stream
  };
  // deepseek-reasoner does not use temperature
  if (!model.toLowerCase().includes('reasoner')) {
    body.temperature = 0.2;
  }
  return body;
}

export async function translateSingle({
  text,
  config,
  targetLang,
  style,
  signal
}) {
  const apiKey = (config.apiKey || '').trim();
  if (!apiKey) {
    throw new DeepSeekApiError('请先配置 DeepSeek API Key。', { code: 'MISSING_API_KEY' });
  }

  const endpoint = normalizeBaseUrl(config.baseUrl);
  const model = getEffectiveModel(config);
  const systemPrompt = buildSingleSystemPrompt(config, targetLang, style);

  let response;
  try {
    response = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(
        buildRequestBody({
          model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: text }
          ]
        })
      ),
      signal
    }, 35000);
  } catch (err) {
    if (err instanceof DeepSeekApiError) throw err;
    if (err.name === 'AbortError') throw err;
    throw new DeepSeekApiError(`网络请求失败，请检查网络或 API Base URL：${err.message}`, { code: 'NETWORK_ERROR' });
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw formatHttpError(response.status, bodyText);
  }

  const data = await response.json();
  const message = data.choices?.[0]?.message;
  const translation = (message?.content || '').trim();
  const reasoning = (message?.reasoning_content || '').trim();

  if (!translation) {
    throw new DeepSeekApiError('DeepSeek 返回了空译文。', { code: 'EMPTY_RESPONSE' });
  }

  return { translation, reasoning, model };
}

export async function translateSingleStream({
  text,
  config,
  targetLang,
  style,
  systemPromptOverride,
  signal,
  onChunk
}) {
  const apiKey = (config.apiKey || '').trim();
  if (!apiKey) {
    throw new DeepSeekApiError('请先配置 DeepSeek API Key。', { code: 'MISSING_API_KEY' });
  }

  const endpoint = normalizeBaseUrl(config.baseUrl);
  const model = getEffectiveModel(config);
  const systemPrompt = systemPromptOverride || buildSingleSystemPrompt(config, targetLang, style);

  let response;
  try {
    response = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(
        buildRequestBody({
          model,
          stream: true,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: text }
          ]
        })
      ),
      signal
    }, 30000);
  } catch (err) {
    if (err instanceof DeepSeekApiError) throw err;
    if (err.name === 'AbortError') throw err;
    throw new DeepSeekApiError(`网络请求失败，请检查网络或 API Base URL：${err.message}`, { code: 'NETWORK_ERROR' });
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw formatHttpError(response.status, bodyText);
  }

  // Some gateways ignore stream:true and return a plain JSON response
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const data = await response.json().catch(() => null);
    if (data?.error?.message) {
      throw new DeepSeekApiError(`接口返回错误：${data.error.message}`, { code: 'API_ERROR' });
    }
    const message = data?.choices?.[0]?.message;
    const translation = (message?.content || '').trim();
    const reasoning = (message?.reasoning_content || '').trim();
    if (!translation) {
      throw new DeepSeekApiError('DeepSeek 返回了空译文。', { code: 'EMPTY_RESPONSE' });
    }
    return { translation, reasoning, model };
  }

  if (!response.body) {
    throw new DeepSeekApiError('当前环境不支持流式响应读取。', { code: 'STREAM_UNSUPPORTED' });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullContent = '';
  let fullReasoning = '';
  let streamDone = false;

  const consumeEvents = (events) => {
    for (const evt of events) {
      if (evt.done) {
        streamDone = true;
        break;
      }
      if (evt.content) fullContent += evt.content;
      if (evt.reasoning) fullReasoning += evt.reasoning;
      if ((evt.content || evt.reasoning) && typeof onChunk === 'function') {
        onChunk({
          contentDelta: evt.content,
          reasoningDelta: evt.reasoning,
          fullContent,
          fullReasoning
        });
      }
    }
  };

  try {
    while (!streamDone) {
      const { value, done } = await readChunkWithTimeout(reader, 35000);
      if (done) {
        const flushed = buffer + decoder.decode();
        if (flushed.trim()) {
          const { events } = parseSseLines(`${flushed}\n`);
          consumeEvents(events);
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const { events, remainder } = parseSseLines(buffer);
      buffer = remainder;
      consumeEvents(events);
      if (streamDone) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  const finalTranslation = fullContent.trim();
  if (!finalTranslation) {
    throw new DeepSeekApiError('DeepSeek 返回了空译文，请检查模型 ID 或 API 配置。', { code: 'EMPTY_RESPONSE' });
  }

  return {
    translation: finalTranslation,
    reasoning: fullReasoning.trim(),
    model
  };
}

export async function translateWordDictionaryStream({
  text,
  config,
  targetLang,
  signal,
  onChunk
}) {
  const langMeta = getLanguageMeta(targetLang || config.targetLang);
  const systemPrompt = buildWordDictionarySystemPrompt(langMeta);
  const res = await translateSingleStream({
    text,
    config,
    targetLang,
    systemPromptOverride: systemPrompt,
    signal,
    onChunk
  });

  const dictionary = parseWordDictionaryResponse(res.translation, text);
  return {
    translation: dictionary ? formatWordDictionaryPlainText(dictionary) : res.translation,
    dictionary,
    reasoning: res.reasoning,
    model: res.model
  };
}

export async function generateWordExamples({
  word,
  meanings = [],
  config,
  targetLang,
  signal
}) {
  const apiKey = (config.apiKey || '').trim();
  if (!apiKey) {
    throw new DeepSeekApiError('请先配置 DeepSeek API Key。', { code: 'MISSING_API_KEY' });
  }

  const langMeta = getLanguageMeta(targetLang || config.targetLang);
  const systemPrompt = buildWordExamplesSystemPrompt(langMeta);
  const endpoint = normalizeBaseUrl(config.baseUrl);
  const model = getEffectiveModel(config);

  const hint = Array.isArray(meanings) && meanings.length > 0
    ? `\nMeanings: ${meanings.map((m) => `${m.pos || ''} ${m.def || ''}`.trim()).join('; ')}`
    : '';
  const userContent = `Word/Phrase: ${word}${hint}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(
        buildRequestBody({
          model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent }
          ]
        })
      ),
      signal
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new DeepSeekApiError(`生成例句失败：${err.message}`, { code: 'NETWORK_ERROR' });
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw formatHttpError(response.status, bodyText);
  }

  const data = await response.json();
  const raw = (data.choices?.[0]?.message?.content || '').trim();
  const examples = parseWordExamplesResponse(raw);
  if (examples.length === 0) {
    throw new DeepSeekApiError('未能解析出例句，请重试。', { code: 'EMPTY_EXAMPLES' });
  }

  return { examples, model };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function synthesizeSpeech({
  text,
  config,
  voiceId,
  signal
}) {
  const apiKey = (config.apiKey || '').trim();
  if (!apiKey) {
    throw new DeepSeekApiError('请先配置 DeepSeek API Key。', { code: 'MISSING_API_KEY' });
  }

  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new DeepSeekApiError('没有可朗读的文本。', { code: 'EMPTY_TEXT' });
  }

  const endpoint = normalizeTtsUrl(config.baseUrl);
  const voice = (voiceId || config.ttsVoice || 'stella').trim() || 'stella';

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        text: cleanText,
        voice_id: voice,
        format: 'wav',
        filter_markdown: true
      }),
      signal
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new DeepSeekApiError(`AI 发音请求失败：${err.message}`, { code: 'NETWORK_ERROR' });
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw formatHttpError(response.status, bodyText);
  }

  const buf = await response.arrayBuffer();
  if (!buf || buf.byteLength === 0) {
    throw new DeepSeekApiError('AI 发音接口返回了空音频。', { code: 'EMPTY_AUDIO' });
  }

  return {
    audioBase64: arrayBufferToBase64(buf),
    mimeType: response.headers.get('content-type') || 'audio/wav',
    voiceId: voice
  };
}

export async function translateBatch({
  texts,
  config,
  targetLang,
  signal
}) {
  if (!Array.isArray(texts) || texts.length === 0) return [];
  if (texts.length === 1) {
    const single = await translateSingle({
      text: texts[0],
      config,
      targetLang,
      signal
    });
    return [single.translation];
  }

  const apiKey = (config.apiKey || '').trim();
  if (!apiKey) {
    throw new DeepSeekApiError('请先配置 DeepSeek API Key。', { code: 'MISSING_API_KEY' });
  }

  const endpoint = normalizeBaseUrl(config.baseUrl);
  const model = getEffectiveModel(config);
  const systemPrompt = buildBatchSystemPrompt(config, targetLang);
  const payload = encodeBatchPayload(texts);

  let response;
  try {
    response = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(
        buildRequestBody({
          model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: payload }
          ]
        })
      ),
      signal
    }, 45000);
  } catch (err) {
    if (err instanceof DeepSeekApiError) throw err;
    if (err.name === 'AbortError') throw err;
    throw new DeepSeekApiError(`网络请求失败：${err.message}`, { code: 'NETWORK_ERROR' });
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw formatHttpError(response.status, bodyText);
  }

  const data = await response.json();
  const raw = (data.choices?.[0]?.message?.content || '').trim();
  const parsed = parseBatchResponse(raw, texts.length);

  // Fallback for any missing items in the batch so alignment is 100% reliable
  for (let i = 0; i < parsed.length; i++) {
    if (parsed[i] === null) {
      const retry = await translateSingle({
        text: texts[i],
        config,
        targetLang,
        signal
      });
      parsed[i] = retry.translation;
    }
  }

  return parsed;
}

export function parseModelsPayload(payload) {
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : [];

  const seen = new Set();
  const parsed = [];

  for (const item of rawList) {
    const id = typeof item === 'string' ? item.trim() : String(item?.id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    parsed.push({
      id,
      name: typeof item?.name === 'string' ? item.name.trim() : '',
      ownedBy: typeof item?.owned_by === 'string'
        ? item.owned_by.trim()
        : (typeof item?.ownedBy === 'string' ? item.ownedBy.trim() : ''),
      contextWindow: Number(item?.context_window || item?.contextWindow) || null,
      maxOutputTokens: Number(item?.max_output_tokens || item?.maxOutputTokens) || null
    });
  }

  // Prioritize deepseek models (V4 / flash / pro first), then alphabetical
  const rank = (m) => {
    const id = m.id.toLowerCase();
    if (id.includes('v4') || id === 'deepseek-flash') return 0;
    if (id.startsWith('deepseek')) return 1;
    return 2;
  };

  parsed.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return a.id.localeCompare(b.id);
  });

  return parsed;
}

export async function fetchModels(config, { signal } = {}) {
  const apiKey = (config.apiKey || '').trim();
  if (!apiKey) {
    throw new DeepSeekApiError('请先输入 DeepSeek API Key 再拉取模型列表。', { code: 'MISSING_API_KEY' });
  }

  const primaryUrl = normalizeModelsUrl(config.baseUrl);
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json'
  };

  let response;
  try {
    response = await fetch(primaryUrl, { method: 'GET', headers, signal });
    // Fallback: some gateways expose /models directly without /v1
    if (response.status === 404 && primaryUrl.endsWith('/v1/models')) {
      const altUrl = primaryUrl.replace(/\/v1\/models$/, '/models');
      response = await fetch(altUrl, { method: 'GET', headers, signal });
    }
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new DeepSeekApiError(`拉取模型列表失败，请检查网络或 API Base URL：${err.message}`, { code: 'NETWORK_ERROR' });
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw formatHttpError(response.status, bodyText);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new DeepSeekApiError('模型列表接口返回了非 JSON 内容。', { code: 'INVALID_JSON' });
  }

  const models = parseModelsPayload(data);
  if (models.length === 0) {
    throw new DeepSeekApiError('接口成功响应，但未返回任何可用模型。', { code: 'EMPTY_MODELS' });
  }

  return models;
}

export async function testConnection(config) {
  const start = Date.now();
  const res = await translateSingle({
    text: 'Hello',
    config,
    targetLang: 'zh-CN',
    style: 'concise'
  });
  return {
    ok: true,
    latencyMs: Date.now() - start,
    model: res.model,
    sample: res.translation
  };
}
