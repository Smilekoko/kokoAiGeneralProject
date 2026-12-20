let activeAudioCtx = null;
let activeAudioSource = null;

export function stopActiveSpeech() {
  if (activeAudioSource) {
    try {
      activeAudioSource.onended = null;
      activeAudioSource.stop();
    } catch {
      // ignore
    }
    activeAudioSource = null;
  }
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function playWavBase64ViaWebAudio(base64, onEnded) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('AudioContext unsupported');
  }
  if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
    activeAudioCtx = new AudioCtx();
  }
  if (activeAudioCtx.state === 'suspended') {
    await activeAudioCtx.resume();
  }

  const arrayBuffer = base64ToArrayBuffer(base64);
  const audioBuffer = await activeAudioCtx.decodeAudioData(arrayBuffer.slice(0));
  const source = activeAudioCtx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(activeAudioCtx.destination);
  activeAudioSource = source;

  return new Promise((resolve) => {
    source.onended = () => {
      if (activeAudioSource === source) {
        activeAudioSource = null;
      }
      if (typeof onEnded === 'function') onEnded();
      resolve();
    };
    source.start(0);
  });
}

function pickBestBrowserVoice(langCode) {
  if (!window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (voices.length === 0) return null;

  const target = (langCode || 'en-US').toLowerCase();
  const prefix = target.split('-')[0];

  const matching = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith(prefix));
  if (matching.length === 0) return null;

  // Prefer Neural / Natural / Google voices
  const preferred = matching.find((v) => /natural|neural|google|online/i.test(v.name));
  return preferred || matching[0];
}

function playViaBrowserSpeech(text, langCode, onEnded) {
  return new Promise((resolve, reject) => {
    if (!window.speechSynthesis) {
      reject(new Error('当前浏览器不支持语音朗读'));
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const normalizedLang = langCode === 'en' ? 'en-US' : (langCode || 'en-US');
    utter.lang = normalizedLang;
    const voice = pickBestBrowserVoice(normalizedLang);
    if (voice) utter.voice = voice;

    utter.onend = () => {
      if (typeof onEnded === 'function') onEnded();
      resolve();
    };
    utter.onerror = () => {
      if (typeof onEnded === 'function') onEnded();
      resolve();
    };
    window.speechSynthesis.speak(utter);
  });
}

/**
 * Plays pronunciation strictly when invoked by user click.
 * Uses DeepSeek AI TTS (/v1/tools/tts) first, with graceful browser SpeechSynthesis fallback.
 */
export async function playAiSpeech({
  text,
  lang = 'en',
  voiceId = '',
  configOverride = null,
  onStateChange = null
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, error: '空文本' };

  stopActiveSpeech();
  onStateChange?.('loading');

  try {
    if (typeof chrome === 'undefined' || !chrome.runtime?.id) {
      throw new Error('插件刚已刷新，已使用本地发音');
    }
    const res = await chrome.runtime.sendMessage({
      type: 'SYNTHESIZE_SPEECH',
      text: cleanText,
      voiceId,
      config: configOverride || undefined
    });

    if (res?.ok && res.audioBase64) {
      onStateChange?.('playing');
      await playWavBase64ViaWebAudio(res.audioBase64, () => {
        onStateChange?.('idle');
      });
      return { ok: true, engine: 'deepseek-ai', fromCache: Boolean(res.fromCache) };
    }

    // Fallback to browser TTS if proxy doesn't support /v1/tools/tts
    onStateChange?.('playing');
    await playViaBrowserSpeech(cleanText, lang, () => {
      onStateChange?.('idle');
    });
    return {
      ok: true,
      engine: 'browser-fallback',
      fallbackReason: res?.error || 'AI TTS 不可用，已切换本地发音'
    };
  } catch (err) {
    try {
      onStateChange?.('playing');
      await playViaBrowserSpeech(cleanText, lang, () => {
        onStateChange?.('idle');
      });
      return {
        ok: true,
        engine: 'browser-fallback',
        fallbackReason: err?.message || 'AI TTS 不可用，已切换本地发音'
      };
    } catch {
      onStateChange?.('idle');
      return { ok: false, error: err?.message || '发音失败' };
    }
  }
}
