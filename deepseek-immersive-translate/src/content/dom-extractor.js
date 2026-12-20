const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR',
  'SVG', 'MATH', 'CANVAS', 'AUDIO', 'VIDEO', 'IFRAME', 'OBJECT', 'EMBED',
  'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'BUTTON', 'TEMPLATE', 'HEAD',
  'META', 'LINK', 'TITLE', 'MAP', 'AREA', 'TIME', 'FIGURE', 'FORM', 'LABEL'
]);

const PRIMARY_BLOCK_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'BLOCKQUOTE', 'FIGCAPTION', 'TD', 'TH',
  'DT', 'DD', 'SUMMARY', 'CAPTION'
]);

const CONTAINER_CANDIDATE_TAGS = new Set([
  'DIV', 'ARTICLE', 'SECTION', 'MAIN', 'ASIDE', 'SPAN'
]);

const STRUCTURAL_CHILD_BLOCK_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'UL', 'OL', 'BLOCKQUOTE', 'DIV', 'ARTICLE',
  'SECTION', 'TABLE', 'PRE', 'HEADER', 'FOOTER', 'NAV', 'ASIDE'
]);

function isElementVisible(el) {
  if (!el || el.nodeType !== Node.ELEMENT_NODE || !el.isConnected) return false;
  if (el.hidden) return false;
  const style = window.getComputedStyle(el);
  if (!style) return false;
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isInsideSkippedAncestor(el) {
  let curr = el;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    if (curr.nodeType !== Node.ELEMENT_NODE) {
      curr = curr.parentElement;
      continue;
    }
    if (SKIP_TAGS.has(curr.tagName)) return true;
    if (curr.isContentEditable) return true;
    if (curr.getAttribute('translate') === 'no') return true;
    if (curr.classList?.contains('notranslate')) return true;
    if (curr.hasAttribute('data-ds-it-ui') || curr.classList?.contains('ds-it-block')) return true;
    if (curr.tagName === 'NAV') return true;
    if (curr.getAttribute('role') === 'navigation' || curr.getAttribute('role') === 'menubar') return true;
    curr = curr.parentElement;
  }
  return false;
}

function getCleanText(el) {
  let out = '';
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('.ds-it-block')) return NodeFilter.FILTER_REJECT;
      if (parent.tagName === 'SCRIPT' || parent.tagName === 'STYLE' || parent.tagName === 'NOSCRIPT') {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  let n;
  while ((n = walker.nextNode())) {
    out += n.nodeValue;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function hasDirectMeaningfulText(el) {
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && child.nodeValue.trim().length > 0) {
      return true;
    }
  }
  return false;
}

function hasTranslatableBlockChildren(el) {
  for (const child of el.children) {
    if (child.classList?.contains('ds-it-block')) continue;
    if (STRUCTURAL_CHILD_BLOCK_TAGS.has(child.tagName)) {
      if (getCleanText(child).length >= 2) {
        return true;
      }
    }
  }
  return false;
}

function isLinkListOrChrome(el) {
  // Avoid translating navbar/menu items that are tiny single links inside header/footer
  const inChrome = Boolean(el.closest('header, footer, [role="banner"], [role="contentinfo"]'));
  if (!inChrome) return false;
  const text = getCleanText(el);
  if (/^H[1-3]$/.test(el.tagName) && text.length >= 6) return false;
  return text.length < 36;
}

function isCandidateBlock(el, targetLang) {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  if (SKIP_TAGS.has(el.tagName)) return false;
  if (isInsideSkippedAncestor(el)) return false;

  const isPrimary = PRIMARY_BLOCK_TAGS.has(el.tagName);
  const isContainer = CONTAINER_CANDIDATE_TAGS.has(el.tagName);
  if (!isPrimary && !isContainer) return false;

  // If element has child structural blocks with text, let children handle translation
  if (hasTranslatableBlockChildren(el)) return false;

  if (isContainer) {
    // Only pick DIV/SPAN/etc. if they directly contain meaningful prose or are clean leaf text containers
    if (el.tagName === 'SPAN') {
      const style = window.getComputedStyle(el);
      if (style.display === 'inline') return false;
    }
    if (!hasDirectMeaningfulText(el)) {
      // Allow leaf div wrapping pure inline elements (e.g. Twitter/X tweetText div > span)
      const hasAnyBlockDescendant = el.querySelector('p, div, h1, h2, h3, h4, h5, h6, li, blockquote, pre, table');
      if (hasAnyBlockDescendant) return false;
    }
  }

  if (isLinkListOrChrome(el)) return false;
  if (!isElementVisible(el)) return false;

  const text = getCleanText(el);
  if (text.length < 2 || text.length > 5000) return false;
  if (isContainer && text.length < 16) return false;
  if (shouldSkipTextForImmersive(text, targetLang)) return false;

  return true;
}

function extractTranslatableBlocks(root, targetLang) {
  const results = [];
  const seen = new Set();

  if (!root) return results;

  const scanRoot = root === document ? document.body : root;
  if (!scanRoot) return results;

  const walker = document.createTreeWalker(scanRoot, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (SKIP_TAGS.has(node.tagName)) return NodeFilter.FILTER_REJECT;
      if (node.classList?.contains('ds-it-block') || node.hasAttribute('data-ds-it-ui')) {
        return NodeFilter.FILTER_REJECT;
      }
      if (node.tagName === 'NAV') return NodeFilter.FILTER_REJECT;
      if (node.isContentEditable) return NodeFilter.FILTER_REJECT;
      if (node.getAttribute('translate') === 'no' || node.classList?.contains('notranslate')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  if (scanRoot !== document.body && isCandidateBlock(scanRoot, targetLang)) {
    seen.add(scanRoot);
    results.push(scanRoot);
  }

  let node;
  while ((node = walker.nextNode())) {
    // Don't extract descendants of an already selected block
    let ancestorSelected = false;
    let p = node.parentElement;
    while (p && p !== scanRoot) {
      if (seen.has(p) || p.hasAttribute('data-ds-it-host')) {
        ancestorSelected = true;
        break;
      }
      p = p.parentElement;
    }
    if (ancestorSelected) continue;

    if (isCandidateBlock(node, targetLang)) {
      seen.add(node);
      results.push(node);
    }
  }

  return results;
}

function findNearestTranslatableBlock(target, targetLang) {
  let curr = target?.nodeType === Node.TEXT_NODE ? target.parentElement : target;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    if (curr.hasAttribute('data-ds-it-host')) return curr;
    if (isCandidateBlock(curr, targetLang)) return curr;
    if (PRIMARY_BLOCK_TAGS.has(curr.tagName) && !isInsideSkippedAncestor(curr)) {
      const txt = getCleanText(curr);
      if (txt.length >= 2) return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}
