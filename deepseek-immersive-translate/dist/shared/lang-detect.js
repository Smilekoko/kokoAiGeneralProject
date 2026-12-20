/**
 * Lightweight language and translatability heuristics for web paragraphs.
 * Designed to avoid wasting DeepSeek tokens on pure numbers, URLs, code-like strings,
 * or text that is already written in the user's target language.
 */

const RE_CJK = /[\u4e00-\u9fff\u3400-\u4dbf]/g;
const RE_KANA = /[\u3040-\u309f\u30a0-\u30ff]/g;
const RE_HANGUL = /[\uac00-\ud7af\u1100-\u11ff]/g;
const RE_CYRILLIC = /[\u0400-\u04ff]/g;
const RE_LATIN = /[A-Za-z]/g;
const RE_LETTER_OR_CJK = /[A-Za-z\u00c0-\u024f\u0400-\u04ff\u3040-\u30ff\uac00-\ud7af\u4e00-\u9fff]/g;
const RE_URL_ONLY = /^(https?:\/\/|www\.|mailto:)[^\s]+$/i;
const RE_EMAIL_ONLY = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RE_NUMBER_UNIT_ONLY = /^[\s\d.,:%$€£¥+\-*/=<>()[\]{}|\\/~^@#!?'"`·•–—]+$/;

export function shouldSkipTextForImmersive(rawText, targetLang = 'zh-CN') {
  const text = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return true;
  if (text.length < 2) return true;
  if (RE_URL_ONLY.test(text) || RE_EMAIL_ONLY.test(text)) return true;
  if (RE_NUMBER_UNIT_ONLY.test(text)) return true;

  const meaningfulChars = text.match(RE_LETTER_OR_CJK) || [];
  if (meaningfulChars.length < 2) return true;

  const total = meaningfulChars.length;
  const cjkCount = (text.match(RE_CJK) || []).length;
  const kanaCount = (text.match(RE_KANA) || []).length;
  const hangulCount = (text.match(RE_HANGUL) || []).length;
  const cyrillicCount = (text.match(RE_CYRILLIC) || []).length;
  const latinCount = (text.match(RE_LATIN) || []).length;

  // Already in target language?
  if (targetLang === 'zh-CN' || targetLang === 'zh-TW') {
    // If predominantly Chinese without Japanese kana, skip translating
    if (cjkCount / total >= 0.65 && kanaCount === 0) return true;
  } else if (targetLang === 'ja') {
    if ((kanaCount + cjkCount) / total >= 0.7 && kanaCount >= 2) return true;
  } else if (targetLang === 'ko') {
    if (hangulCount / total >= 0.6) return true;
  } else if (targetLang === 'ru') {
    if (cyrillicCount / total >= 0.7) return true;
  } else if (targetLang === 'en') {
    // Only skip if text is almost purely ASCII English-looking AND has common English words
    if (latinCount / total >= 0.95 && /\b(the|and|is|are|of|to|in|for|that|with|on|as|this)\b/i.test(text)) {
      return true;
    }
  }

  return false;
}
