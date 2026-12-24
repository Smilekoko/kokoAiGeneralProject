/**
 * 仅看译文模式下的非破坏性原文遮罩与注入容器定位工具。
 * - 不修改宿主元素的 font-size / line-height，保留原有排版间距、标题字重、列表序号与深浅色主题继承。
 * - 不迁移已有 DOM 节点，仅对文本节点暂存置空、对纯文本子元素加隐藏属性，兼容 React/Vue 等 SPA。
 * - 保留图片、SVG 图标、表单控件等媒体元素，并尽量保持单链接标题/卡片的可点击性。
 */

export const PRESERVED_MEDIA_TAGS = new Set([
  'IMG', 'PICTURE', 'SVG', 'VIDEO', 'AUDIO', 'CANVAS',
  'IFRAME', 'OBJECT', 'EMBED', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'HR', 'MATH'
]);

const IGNORED_NON_VISUAL_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'
]);

const FLEX_OR_GRID_DISPLAY = /^(inline-)?(flex|grid)$/;

function isExtensionNode(node) {
  return Boolean(
    node?.classList?.contains?.('ds-it-block') ||
    node?.hasAttribute?.('data-ds-it-ui')
  );
}

/** 判断元素自身或后代是否包含需要保留的媒体 / 交互控件 */
export function hasPreservedMedia(el) {
  if (!el || el.nodeType !== 1) return false;
  if (isExtensionNode(el) || IGNORED_NON_VISUAL_TAGS.has(el.tagName)) return false;
  if (PRESERVED_MEDIA_TAGS.has(el.tagName)) return true;

  for (const child of el.children || []) {
    if (hasPreservedMedia(child)) return true;
  }
  return false;
}

function hasDirectNonWhitespaceText(el) {
  for (const node of el.childNodes || []) {
    if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim().length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * 为待翻译块寻找最贴近真实文字的注入容器：
 * 例如 <h2><a href="...">Title</a></h2> 会定位到 <a>，
 * <li><a style="display:inline-flex"><svg/><span>Item</span></a></li> 会定位到 <span>，
 * 从而保留原有字体样式、颜色与超链接点击行为。
 */
export function findInjectionContainer(el, {
  getCleanText,
  getComputedStyleFn = (node) => (typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(node) : null),
  skipTags = null,
  maxDepth = 5
} = {}) {
  if (!el || el.nodeType !== 1 || typeof getCleanText !== 'function') return el;

  const rootText = getCleanText(el);
  if (!rootText) return el;

  const findSingleTextChild = (parent) => {
    if (hasDirectNonWhitespaceText(parent)) return null;
    let found = null;
    for (const child of parent.children || []) {
      if (isExtensionNode(child)) continue;
      if (IGNORED_NON_VISUAL_TAGS.has(child.tagName)) continue;
      if (PRESERVED_MEDIA_TAGS.has(child.tagName)) continue;
      if (skipTags && skipTags.has(child.tagName)) continue;
      const text = getCleanText(child);
      if (!text) continue;
      if (found) return null; // 多于一个含文本的子节点，不能下钻
      found = child;
    }
    if (!found || getCleanText(found) !== rootText) return null;
    return found;
  };

  let curr = el;
  for (let depth = 0; depth < maxDepth; depth++) {
    const onlyChild = findSingleTextChild(curr);
    if (!onlyChild) break;

    const cs = getComputedStyleFn(onlyChild);
    const display = cs?.display || '';
    if (FLEX_OR_GRID_DISPLAY.test(display)) {
      // flex/grid 容器（如带图标的链接）：如果内部还有单一文本子节点则继续下钻；
      // 若本身是 <a> 且直接包含文字，也允许注入到 <a> 以保留可点击性。
      const nested = findSingleTextChild(onlyChild);
      if (nested) {
        curr = onlyChild;
        continue;
      }
      if (onlyChild.tagName === 'A') {
        curr = onlyChild;
      }
      break;
    }

    curr = onlyChild;
  }

  return curr;
}

/**
 * 隐藏容器内的原文（仅保留译文与图片/图标等媒体元素）。
 * 使用 WeakMap 记录原始状态，确保可无损还原。
 */
export function maskOriginalContent(container, stateMap) {
  if (!container || !stateMap || stateMap.has(container)) return false;

  const hiddenEls = [];
  const blankedTexts = [];

  const walk = (parent) => {
    for (const node of parent.childNodes || []) {
      if (node.nodeType === 3) {
        if (node.nodeValue && node.nodeValue.length > 0) {
          blankedTexts.push({ node, value: node.nodeValue });
          node.nodeValue = '';
        }
        continue;
      }

      if (node.nodeType !== 1) continue;
      if (isExtensionNode(node)) continue;
      if (IGNORED_NON_VISUAL_TAGS.has(node.tagName)) continue;
      if (PRESERVED_MEDIA_TAGS.has(node.tagName)) continue;

      if (hasPreservedMedia(node)) {
        walk(node);
      } else {
        node.setAttribute('data-ds-it-orig-hidden', '1');
        hiddenEls.push(node);
      }
    }
  };

  walk(container);
  stateMap.set(container, { hiddenEls, blankedTexts });
  return true;
}

/** 恢复由 maskOriginalContent 隐藏的原文节点与子元素 */
export function unmaskOriginalContent(container, stateMap) {
  if (!container || !stateMap) return false;
  const state = stateMap.get(container);
  if (!state) return false;

  stateMap.delete(container);

  for (const el of state.hiddenEls) {
    el.removeAttribute('data-ds-it-orig-hidden');
  }
  for (const entry of state.blankedTexts) {
    // 若页面自身框架已改写了该文本节点，则不覆盖最新内容
    if (entry.node.nodeValue === '') {
      entry.node.nodeValue = entry.value;
    }
  }
  return true;
}
