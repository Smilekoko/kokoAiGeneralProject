/**
 * Word & short-phrase detection, lean phonetic+meaning dictionary prompt,
 * and on-demand AI example sentence prompt/parser.
 */

const RE_SENTENCE_PUNCT = /[.?!。？！;；:：,，\n\r]/;
const RE_URL_OR_EMAIL = /^(https?:\/\/|www\.|mailto:|[^\s@]+@[^\s@]+\.[^\s@]+$)/i;
const RE_LATIN_WORD = /^[A-Za-zÀ-ÖØ-öø-ÿ'’-]+$/;
const RE_CJK_OR_KANA_OR_HANGUL = /^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+$/;

export function isWordOrPhraseQuery(rawText) {
  const text = String(rawText || '').trim();
  if (!text || text.length > 42) return false;
  if (RE_SENTENCE_PUNCT.test(text)) return false;
  if (RE_URL_OR_EMAIL.test(text)) return false;

  // Reject pure numbers/symbols
  if (/^[\d\s+\-*/=%$€£¥_()[\]{}<>@#&|^~`]+$/.test(text)) return false;

  // English / European word or short phrase (1 to 3 words)
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 1 && words.length <= 3 && words.every((w) => RE_LATIN_WORD.test(w))) {
    return /[A-Za-zÀ-ÖØ-öø-ÿ]/.test(text);
  }

  // Short CJK / Japanese / Korean lexical term (1 to 6 chars, no whitespace)
  if (words.length === 1 && text.length >= 1 && text.length <= 6 && RE_CJK_OR_KANA_OR_HANGUL.test(text)) {
    return true;
  }

  return false;
}

/**
 * Fast initial word lookup: ONLY word, REQUIRED phonetics (IPA/reading), concise meanings, and optional forms.
 * Example sentences are NOT generated here — they are triggered strictly on user click.
 */
export function buildWordDictionarySystemPrompt(targetLangMeta) {
  const langLabel = `${targetLangMeta.englishName} (${targetLangMeta.name})`;
  return [
    `You are an authoritative, fast bilingual dictionary engine. Explain the user's word or short phrase in ${langLabel}.`,
    'Output ONLY a single valid JSON object (no markdown fences, no extra text) with this exact schema:',
    '{',
    '  "word": "<normalized headword or phrase>",',
    '  "lang": "<ISO 639-1 source language code, e.g. en, ja, zh, fr, de>",',
    '  "phonetics": {',
    '    "us": "<REQUIRED for English: US IPA in slashes e.g. /ɪˈfem.ər.əl/>",',
    '    "uk": "<REQUIRED for English: UK IPA in slashes e.g. /ɪˈfem.ər.əl/>",',
    '    "reading": "<REQUIRED for non-English: Pinyin, Hiragana/Romaji, or IPA; empty string for English>"',
    '  },',
    '  "meanings": [',
    `    { "pos": "<part of speech e.g. n. / v. / adj. / phr.>", "def": "<concise accurate definitions in ${langLabel}>" }`,
    '  ],',
    '  "forms": "<optional concise inflections/word forms in target language, or empty string>"',
    '}',
    'Strict rules:',
    '- Phonetics are MANDATORY: always provide accurate IPA phonetics (both "us" and "uk" for English words/phrases, or "reading" + IPA for other languages). Never omit phonetics.',
    '- Provide 1 to 4 concise part-of-speech meaning entries.',
    '- Do NOT include example sentences in this response.'
  ].join('\n');
}

/**
 * On-demand example sentence generator — invoked ONLY when user clicks the Examples button.
 */
export function buildWordExamplesSystemPrompt(targetLangMeta) {
  const langLabel = `${targetLangMeta.englishName} (${targetLangMeta.name})`;
  return [
    `You are an expert language teacher. Create natural, practical bilingual example sentences for the given word/phrase, translated into ${langLabel}.`,
    'Output ONLY a single valid JSON object (no markdown fences, no commentary) with this exact schema:',
    '{',
    '  "examples": [',
    `    { "source": "<natural idiomatic example sentence in the word's original language>", "translation": "<accurate fluent translation in ${langLabel}>" },`,
    `    { "source": "<second natural example sentence in a distinct everyday or professional context>", "translation": "<accurate fluent translation in ${langLabel}>" }`,
    '  ]',
    '}',
    'Rules:',
    '- Provide exactly 2 clear, natural, modern example sentences using the target word/phrase.',
    '- Keep each sentence concise and easy to learn from.'
  ].join('\n');
}

function normalizePhoneticSlash(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  if ((s.startsWith('/') && s.endsWith('/')) || (s.startsWith('[') && s.endsWith(']'))) {
    return s;
  }
  return `/${s}/`;
}

function extractJsonObject(rawText) {
  if (!rawText) return null;
  const cleaned = String(rawText)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let jsonStr = cleaned;
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    jsonStr = cleaned.slice(firstBrace, lastBrace + 1);
  }

  try {
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

export function parseWordDictionaryResponse(rawText, fallbackWord = '') {
  const parsed = extractJsonObject(rawText);
  if (!parsed || typeof parsed !== 'object') return null;

  const word = String(parsed.word || fallbackWord || '').trim();
  const lang = String(parsed.lang || 'en').trim().toLowerCase();

  const phonetics = [];
  const p = parsed.phonetics || {};
  if (typeof p === 'string' && p.trim()) {
    phonetics.push({ label: '音标', text: normalizePhoneticSlash(p) });
  } else if (p && typeof p === 'object') {
    if (p.us && String(p.us).trim()) {
      phonetics.push({ label: '美', text: normalizePhoneticSlash(p.us) });
    }
    if (p.uk && String(p.uk).trim()) {
      phonetics.push({ label: '英', text: normalizePhoneticSlash(p.uk) });
    }
    if (p.reading && String(p.reading).trim()) {
      phonetics.push({ label: '读音', text: String(p.reading).trim() });
    }
    if (p.ipa && String(p.ipa).trim() && phonetics.length === 0) {
      phonetics.push({ label: '音标', text: normalizePhoneticSlash(p.ipa) });
    }
  }

  const meanings = Array.isArray(parsed.meanings)
    ? parsed.meanings
        .map((m) => ({
          pos: String(m?.pos || '').trim(),
          def: String(m?.def || m?.definition || '').trim()
        }))
        .filter((m) => m.def)
    : [];

  const forms = String(parsed.forms || '').trim();

  if (meanings.length === 0 && phonetics.length === 0) {
    return null;
  }

  return {
    word,
    lang,
    phonetics,
    meanings,
    forms,
    examples: []
  };
}

export function parseWordExamplesResponse(rawText) {
  const parsed = extractJsonObject(rawText);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.examples)
      ? parsed.examples
      : [];

  return list
    .map((ex) => ({
      source: String(ex?.source || ex?.en || ex?.sentence || '').trim(),
      translation: String(ex?.translation || ex?.zh || '').trim()
    }))
    .filter((ex) => ex.source);
}

export function formatWordDictionaryPlainText(dict, examplesOverride = null) {
  if (!dict) return '';
  const lines = [];
  const phoneticStr = (dict.phonetics || [])
    .map((p) => `${p.label} ${p.text}`)
    .join('  ');
  lines.push(phoneticStr ? `${dict.word}  ${phoneticStr}` : dict.word);

  for (const m of dict.meanings || []) {
    lines.push(m.pos ? `${m.pos} ${m.def}` : m.def);
  }

  if (dict.forms) {
    lines.push(`词形：${dict.forms}`);
  }

  const examples = Array.isArray(examplesOverride) ? examplesOverride : dict.examples;
  if (examples?.length) {
    lines.push('');
    lines.push('例句：');
    examples.forEach((ex, i) => {
      lines.push(`${i + 1}. ${ex.source}`);
      if (ex.translation) lines.push(`   ${ex.translation}`);
    });
  }

  return lines.join('\n').trim();
}
