import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  MODELS,
  buildModelCatalog,
  getEffectiveModel,
  isDomainExcluded,
  isExtensionContextValid,
  mergeConfig,
  normalizeBaseUrl,
  normalizeModelsUrl,
  normalizeTtsUrl,
  safeRuntimeSendMessage
} from '../src/shared/config.js';
import {
  encodeBatchPayload,
  parseBatchResponse,
  parseModelsPayload,
  parseSseLines
} from '../src/shared/deepseek.js';
import { shouldSkipTextForImmersive } from '../src/shared/lang-detect.js';
import { computePopoverPosition } from '../src/shared/popover-layout.js';
import {
  DEFAULT_FAB_TOP_PERCENT,
  centerYToPercent,
  clampFabCenterY,
  clampFabTopPercent
} from '../src/shared/fab-position.js';
import {
  findInjectionContainer,
  hasPreservedMedia,
  maskOriginalContent,
  unmaskOriginalContent
} from '../src/shared/translation-mask.js';
import {
  formatWordDictionaryPlainText,
  isWordOrPhraseQuery,
  parseWordDictionaryResponse,
  parseWordExamplesResponse
} from '../src/shared/word-dict.js';

test('normalizeBaseUrl handles default, trailing slash, /v1, and full endpoint', () => {
  assert.equal(normalizeBaseUrl(''), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeBaseUrl('https://api.deepseek.com/'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeBaseUrl('https://proxy.example.com/v1'), 'https://proxy.example.com/v1/chat/completions');
  assert.equal(
    normalizeBaseUrl('https://proxy.example.com/v1/chat/completions'),
    'https://proxy.example.com/v1/chat/completions'
  );
});

test('getEffectiveModel defaults to DeepSeek V4 flash and prefers customModel when specified', () => {
  assert.equal(getEffectiveModel(DEFAULT_CONFIG), 'deepseek-flash');
  assert.ok(MODELS.some((m) => m.id === 'deepseek-flash'));
  assert.ok(MODELS.some((m) => m.id === 'deepseek-v4-pro'));
  assert.equal(
    getEffectiveModel({ ...DEFAULT_CONFIG, model: 'deepseek-v4-pro' }),
    'deepseek-v4-pro'
  );
  assert.equal(
    getEffectiveModel({ ...DEFAULT_CONFIG, customModel: '  my-deepseek-v4  ' }),
    'my-deepseek-v4'
  );
});

test('normalizeModelsUrl handles default, /v1, /chat/completions, and /models', () => {
  assert.equal(normalizeModelsUrl(''), 'https://api.deepseek.com/v1/models');
  assert.equal(normalizeModelsUrl('https://api.deepseek.com/'), 'https://api.deepseek.com/v1/models');
  assert.equal(normalizeModelsUrl('https://proxy.example.com/v1'), 'https://proxy.example.com/v1/models');
  assert.equal(
    normalizeModelsUrl('https://proxy.example.com/v1/chat/completions'),
    'https://proxy.example.com/v1/models'
  );
  assert.equal(normalizeModelsUrl('https://api.deepseek.com/models'), 'https://api.deepseek.com/models');
});

test('parseModelsPayload & buildModelCatalog display all API models and rank DeepSeek V4 first', () => {
  const payload = {
    object: 'list',
    data: [
      { id: 'gpt-4o-mini', owned_by: 'openai' },
      { id: 'deepseek-chat', owned_by: 'deepseek' },
      { id: 'deepseek-v4-pro', owned_by: 'deepseek', context_window: 1000000 },
      { id: 'deepseek-flash', owned_by: 'deepseek', context_window: 1000000 },
      { id: 'deepseek-flash', owned_by: 'deepseek' } // duplicate should be deduped
    ]
  };
  const parsed = parseModelsPayload(payload);
  assert.deepEqual(
    parsed.map((m) => m.id),
    ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat', 'gpt-4o-mini']
  );

  const catalog = buildModelCatalog(parsed);
  assert.equal(catalog.fetched.length, 4);
  assert.deepEqual(catalog.presets.map((m) => m.id), ['deepseek-reasoner']);
  assert.equal(catalog.all.length, 5);
});

test('isDomainExcluded matches exact domains and subdomains', () => {
  const rules = ['localhost', 'example.com'];
  assert.equal(isDomainExcluded('localhost', rules), true);
  assert.equal(isDomainExcluded('example.com', rules), true);
  assert.equal(isDomainExcluded('docs.example.com', rules), true);
  assert.equal(isDomainExcluded('notexample.com', rules), false);
});

test('mergeConfig preserves defaults and valid arrays', () => {
  const merged = mergeConfig({ apiKey: 'sk-test', batchSize: 6 });
  assert.equal(merged.apiKey, 'sk-test');
  assert.equal(merged.batchSize, 6);
  assert.deepEqual(merged.excludedDomains, DEFAULT_CONFIG.excludedDomains);
});

test('batch XML encode & parse preserves exact paragraph alignment', () => {
  const payload = encodeBatchPayload(['Hello world', 'Second </p> paragraph']);
  assert.match(payload, /<p id="0">Hello world<\/p>/);
  assert.match(payload, /<p id="1">Second &lt;\/p&gt; paragraph<\/p>/);

  const output = '```xml\n<p id="0">你好世界</p>\n<p id="1">第二段 &lt;/p&gt; 内容</p>\n```';
  const parsed = parseBatchResponse(output, 2);
  assert.deepEqual(parsed, ['你好世界', '第二段 </p> 内容']);
});

test('parseBatchResponse handles missing items gracefully as null for fallback retry', () => {
  const parsed = parseBatchResponse('<p id="0">第一段</p>', 2);
  assert.deepEqual(parsed, ['第一段', null]);
});

test('parseSseLines parses DeepSeek chat & reasoner streaming deltas', () => {
  const chunk = [
    'data: {"choices":[{"delta":{"reasoning_content":"先思考"}}]}',
    'data: {"choices":[{"delta":{"content":"你好"}}]}',
    'data: {"choices":[{"delta":{"content":"世界"}}]}',
    'data: [DONE]',
    'data: {"partial'
  ].join('\n');

  const { events, remainder } = parseSseLines(chunk);
  assert.equal(events.length, 4);
  assert.equal(events[0].reasoning, '先思考');
  assert.equal(events[1].content, '你好');
  assert.equal(events[2].content, '世界');
  assert.equal(events[3].done, true);
  assert.equal(remainder, 'data: {"partial');
});

test('shouldSkipTextForImmersive skips URLs, pure numbers, and already-target Chinese text', () => {
  assert.equal(shouldSkipTextForImmersive('https://deepseek.com', 'zh-CN'), true);
  assert.equal(shouldSkipTextForImmersive('2026-12-17 100%', 'zh-CN'), true);
  assert.equal(shouldSkipTextForImmersive('这是一段已经是简体中文的段落。', 'zh-CN'), true);
  assert.equal(
    shouldSkipTextForImmersive('DeepSeek provides fast reasoning and translation.', 'zh-CN'),
    false
  );
  assert.equal(
    shouldSkipTextForImmersive('这是一段需要翻译成英文的中文句子。', 'en'),
    false
  );
});

test('normalizeTtsUrl maps DeepSeek base URLs to /v1/tools/tts', () => {
  assert.equal(normalizeTtsUrl(''), 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(normalizeTtsUrl('https://api.deepseek.com/'), 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(normalizeTtsUrl('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(
    normalizeTtsUrl('https://api.deepseek.com/v1/chat/completions'),
    'https://api.deepseek.com/v1/tools/tts'
  );
});

test('isWordOrPhraseQuery distinguishes words/short phrases from full sentences', () => {
  assert.equal(isWordOrPhraseQuery('ephemeral'), true);
  assert.equal(isWordOrPhraseQuery('take off'), true);
  assert.equal(isWordOrPhraseQuery('state-of-the-art'), true);
  assert.equal(isWordOrPhraseQuery('machine learning'), true);
  assert.equal(isWordOrPhraseQuery('曖昧'), true);
  assert.equal(isWordOrPhraseQuery('This is a complete sentence.'), false);
  assert.equal(isWordOrPhraseQuery('DeepSeek models deliver strong reasoning and translation'), false);
  assert.equal(isWordOrPhraseQuery('https://deepseek.com'), false);
  assert.equal(isWordOrPhraseQuery('12345'), false);
});

test('parseWordDictionaryResponse & parseWordExamplesResponse handle core phonetics and on-demand examples separately', () => {
  const rawDict = '```json\n' + JSON.stringify({
    word: 'serendipity',
    lang: 'en',
    phonetics: { us: 'ˌser.ənˈdɪp.ə.ti', uk: '/ˌser.ənˈdɪp.ə.ti/' },
    meanings: [{ pos: 'n.', def: '机缘巧合；意外发现珍奇事物的运气' }],
    forms: '复数 serendipities'
  }) + '\n```';

  const dict = parseWordDictionaryResponse(rawDict, 'serendipity');
  assert.ok(dict);
  assert.equal(dict.word, 'serendipity');
  assert.deepEqual(dict.phonetics, [
    { label: '美', text: '/ˌser.ənˈdɪp.ə.ti/' },
    { label: '英', text: '/ˌser.ənˈdɪp.ə.ti/' }
  ]);
  assert.equal(dict.meanings[0].pos, 'n.');
  assert.equal(dict.examples.length, 0);

  const rawExamples = '```json\n' + JSON.stringify({
    examples: [
      { source: 'Finding this café was pure serendipity.', translation: '发现这家咖啡馆纯属机缘巧合。' },
      { source: 'Many breakthroughs happen through serendipity.', translation: '许多突破源于机缘巧合。' }
    ]
  }) + '\n```';
  const examples = parseWordExamplesResponse(rawExamples);
  assert.equal(examples.length, 2);

  const plain = formatWordDictionaryPlainText(dict, examples);
  assert.match(plain, /serendipity/);
  assert.match(plain, /\/ˌser\.ənˈdɪp\.ə\.ti\//);
  assert.match(plain, /Finding this café was pure serendipity\./);
});

test('safeRuntimeSendMessage handles invalidated extension context without throwing', async () => {
  const prevChrome = globalThis.chrome;
  try {
    globalThis.chrome = undefined;
    assert.equal(isExtensionContextValid(), false);
    const res1 = await safeRuntimeSendMessage({ type: 'PING' });
    assert.equal(res1.ok, false);
    assert.equal(res1.code, 'CONTEXT_INVALIDATED');

    globalThis.chrome = {
      runtime: {
        id: 'test-ext-id',
        sendMessage() {
          throw new Error('Extension context invalidated.');
        }
      }
    };
    assert.equal(isExtensionContextValid(), true);
    const res2 = await safeRuntimeSendMessage({ type: 'PING' });
    assert.equal(res2.ok, false);
    assert.equal(res2.code, 'CONTEXT_INVALIDATED');
  } finally {
    if (prevChrome === undefined) {
      delete globalThis.chrome;
    } else {
      globalThis.chrome = prevChrome;
    }
  }
});

test('computePopoverPosition keeps popover inside viewport as height grows dynamically', () => {
  // 1. Small loading popover fits below selection
  const anchor = { left: 200, right: 320, top: 520, bottom: 545 };
  const initial = computePopoverPosition({
    anchor,
    popoverWidth: 390,
    popoverHeight: 180,
    viewportWidth: 1280,
    viewportHeight: 800,
    preferredPlacement: 'below'
  });
  assert.equal(initial.placement, 'below');
  assert.equal(initial.top, 555);
  assert.ok(initial.top + 180 <= 800 - 12);

  // 2. Popover grows to 420px after dictionary + examples render -> flips cleanly above selection
  const grown = computePopoverPosition({
    anchor,
    popoverWidth: 390,
    popoverHeight: 420,
    viewportWidth: 1280,
    viewportHeight: 800,
    preferredPlacement: initial.placement
  });
  assert.equal(grown.placement, 'above');
  assert.equal(grown.top, 520 - 10 - 420);
  assert.ok(grown.top >= 12);
  assert.ok(grown.top + 420 <= 800 - 12);

  // 3. Tall popover in middle of short viewport never overflows top or bottom
  const tight = computePopoverPosition({
    anchor: { left: 1100, right: 1200, top: 300, bottom: 324 },
    popoverWidth: 390,
    popoverHeight: 520,
    viewportWidth: 1280,
    viewportHeight: 620,
    preferredPlacement: 'below'
  });
  assert.ok(tight.left >= 12 && tight.left + 390 <= 1280 - 12);
  assert.ok(tight.top >= 12 && tight.top + 520 <= 620 - 12);

  // 4. User-dragged popover keeps user X and only nudges Y upward when height grows
  const dragged = computePopoverPosition({
    anchor,
    popoverWidth: 390,
    popoverHeight: 460,
    viewportWidth: 1280,
    viewportHeight: 800,
    userDragged: true,
    currentLeft: 600,
    currentTop: 500
  });
  assert.equal(dragged.left, 600);
  assert.equal(dragged.top, 800 - 12 - 460);
});

test('floating sidebar drag helpers clamp position inside the viewport', () => {
  // 正常拖动：中心点跟随位移
  assert.equal(clampFabCenterY(400 + 60, { height: 40, viewportHeight: 800 }), 460);
  // 拖到最上面：中心点不能越过半个高度 + 边距
  assert.equal(clampFabCenterY(-100, { height: 40, viewportHeight: 800 }), 28);
  // 拖到最下面：中心点不能越过底部
  assert.equal(clampFabCenterY(9999, { height: 40, viewportHeight: 800 }), 800 - 28);
  // 视口很矮时上下界也不会反转
  assert.equal(clampFabCenterY(500, { height: 40, viewportHeight: 50 }), 28);
});

test('floating sidebar position converts between pixels and stored percentage', () => {
  assert.equal(centerYToPercent(400, 800), 50);
  assert.equal(clampFabTopPercent(50, { height: 40, viewportHeight: 800 }), 50);
  // 0% 会被拉到「刚好不露出屏幕」的最上方
  const top = clampFabTopPercent(0, { height: 40, viewportHeight: 800 });
  assert.ok(Math.abs(top - 3.5) < 1e-9);
  const bottom = clampFabTopPercent(120, { height: 40, viewportHeight: 800 });
  assert.ok(bottom <= 100 && Math.abs(bottom - 96.5) < 1e-9);
  // 非法值回落到默认位置（默认在视口内）
  assert.ok(
    Math.abs(clampFabTopPercent('abc', { height: 40, viewportHeight: 800 }) - DEFAULT_FAB_TOP_PERCENT) < 1e-9
  );
});

test('DEFAULT_CONFIG stores the floating sidebar position', () => {
  assert.equal(typeof DEFAULT_CONFIG.fabTopPercent, 'number');
  assert.equal(mergeConfig({ fabTopPercent: 30 }).fabTopPercent, 30);
  assert.equal(mergeConfig(null).fabTopPercent, 56);
});

test('floating sidebar expands and collapses on dot click rather than hover', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const stylesSrc = fs.readFileSync(path.resolve(testDir, '../src/content/styles.js'), 'utf8');
  const controllerSrc = fs.readFileSync(
    path.resolve(testDir, '../src/content/immersive-controller.js'),
    'utf8'
  );

  // CSS 不再通过 hover 弹出，只通过 .expanded 控制展开
  assert.doesNotMatch(stylesSrc, /\.ds-fab-wrap:hover\s+\.ds-fab-panel/);
  assert.match(stylesSrc, /\.ds-fab-panel\.expanded\s*\{[\s\S]*?transform:\s*translateX\(0\)/);
  assert.match(stylesSrc, /\.ds-fab-wrap\s*\{[\s\S]*?pointer-events:\s*none/);
  assert.match(stylesSrc, /\.ds-fab-panel\s*\{[\s\S]*?pointer-events:\s*auto/);

  // 运行轻量化模拟 DOM 验证点击小圆点弹出/收起，且不会误触发整页翻译
  const createEl = (tag) => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    return {
      tagName: tag.toUpperCase(),
      style: {},
      title: '',
      textContent: '',
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c);
          else classes.delete(c);
          return next;
        }
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch: (type, event = {}) => {
        for (const fn of listeners.get(type) || []) fn(event);
      },
      getBoundingClientRect: () => ({ top: 400, height: 40 }),
      remove: () => {}
    };
  };

  const panel = createEl('div');
  const mainBtn = createEl('button');
  const toggleBtn = createEl('button');
  const modeBtn = createEl('button');
  const settingsBtn = createEl('button');
  const hideBtn = createEl('button');
  const badge = createEl('span');
  const bySelector = {
    '.ds-fab-panel': panel,
    '.ds-fab-main': mainBtn,
    '.ds-fab-toggle': toggleBtn,
    '.ds-fab-mode': modeBtn,
    '.ds-fab-settings': settingsBtn,
    '.ds-fab-hide': hideBtn,
    '.ds-fab-badge': badge
  };

  const wrap = createEl('div');
  wrap.querySelector = (sel) => bySelector[sel] || null;
  const shadowRoot = { appendChild: () => {} };

  const sandbox = {
    window: {
      location: { hostname: 'example.com' },
      innerHeight: 800,
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    document: {
      addEventListener: () => {},
      createElement: () => wrap,
      documentElement: createEl('html')
    },
    isDomainExcluded,
    clampFabTopPercent,
    clampFabCenterY,
    centerYToPercent,
    findInjectionContainer,
    maskOriginalContent,
    unmaskOriginalContent,
    saveConfig: () => Promise.resolve(),
    isExtensionContextValid: () => true,
    safeRuntimeSendMessage: () => Promise.resolve({ ok: true }),
    setTimeout,
    clearTimeout
  };
  vm.createContext(sandbox);
  const ImmersiveController = vm.runInContext(`${controllerSrc}\nImmersiveController;`, sandbox);

  let toggleCount = 0;
  const ctrl = new ImmersiveController(shadowRoot, () => ({ ...DEFAULT_CONFIG, showFloatingBall: true }));
  ctrl.toggleImmersive = () => {
    toggleCount++;
  };

  // 默认收起
  assert.equal(ctrl.fabExpanded, false);
  assert.equal(panel.classList.contains('expanded'), false);
  assert.equal(mainBtn.getAttribute('aria-expanded'), 'false');

  // 第一次点击小圆点 -> 弹出，且不触发整页翻译
  mainBtn.dispatch('click', { target: mainBtn });
  assert.equal(ctrl.fabExpanded, true);
  assert.equal(panel.classList.contains('expanded'), true);
  assert.equal(mainBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(toggleCount, 0);

  // 点击“沉浸翻译”按钮 -> 触发整页翻译
  toggleBtn.dispatch('click', { target: toggleBtn });
  assert.equal(toggleCount, 1);

  // 第二次点击小圆点 -> 收起
  mainBtn.dispatch('click', { target: mainBtn });
  assert.equal(ctrl.fabExpanded, false);
  assert.equal(panel.classList.contains('expanded'), false);
  assert.equal(mainBtn.getAttribute('aria-expanded'), 'false');

  // 翻译后默认双语对照，按钮文案为“仅看译文 / 双语对照”，切换时不写入全局默认配置
  assert.equal(modeBtn.textContent, '仅看译文');
  ctrl.active = true;
  ctrl.setDisplayMode('translationOnly');
  assert.equal(modeBtn.textContent, '双语对照');
  ctrl.setDisplayMode('bilingual');
  assert.equal(modeBtn.textContent, '仅看译文');
});

test('translationOnly mask hides original text non-destructively and preserves media & single links', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const stylesSrc = fs.readFileSync(path.resolve(testDir, '../src/content/styles.js'), 'utf8');

  // 不再把宿主字号压成 0，改为继承真实排版样式
  assert.doesNotMatch(stylesSrc, /font-size:\s*0\s*!important/);
  assert.doesNotMatch(stylesSrc, /--ds-orig-fs/);
  assert.match(stylesSrc, /html\[data-ds-it-mode="translationOnly"\]\s+\[data-ds-it-orig-hidden="1"\]/);
  assert.match(stylesSrc, /font-weight:\s*inherit\s*!important/);

  const makeText = (value) => ({ nodeType: 3, nodeValue: value, parentNode: null });
  const makeEl = (tag, { classes = [], children = [], display = 'block' } = {}) => {
    const classSet = new Set(classes);
    const attrs = new Map();
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      childNodes: [],
      children: [],
      parentNode: null,
      _display: display,
      classList: {
        contains: (c) => classSet.has(c)
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k)
    };
    for (const child of children) {
      child.parentNode = el;
      el.childNodes.push(child);
      if (child.nodeType === 1) el.children.push(child);
    }
    return el;
  };
  const getCleanText = (node) => {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.classList?.contains('ds-it-block')) return '';
    return (node.childNodes || []).map(getCleanText).join('').replace(/\s+/g, ' ').trim();
  };
  const getComputedStyleFn = (node) => ({ display: node._display || 'block' });

  // 1. 单链接标题应定位到 <a>，保留可点击性
  const titleLink = makeEl('a', { display: 'inline', children: [makeText('Hello DeepSeek')] });
  const heading = makeEl('h2', { children: [titleLink] });
  assert.equal(findInjectionContainer(heading, { getCleanText, getComputedStyleFn }), titleLink);

  // 2. flex 链接内含图标 + span 文字时，应下钻到 <span>，图标保持原样
  const iconSvg = makeEl('svg', { display: 'inline-block' });
  const labelSpan = makeEl('span', { display: 'inline', children: [makeText('Read Guide')] });
  const flexLink = makeEl('a', { display: 'inline-flex', children: [iconSvg, labelSpan] });
  const listItem = makeEl('li', { children: [flexLink] });
  assert.equal(findInjectionContainer(listItem, { getCleanText, getComputedStyleFn }), labelSpan);

  // 3. 混合段落不迁移节点、保留图片/图标、隐藏纯文本子元素，并可无损恢复
  const rawText1 = makeText('Hello ');
  const strongEl = makeEl('strong', { display: 'inline', children: [makeText('world')] });
  const iconWrap = makeEl('span', {
    display: 'inline-flex',
    children: [makeEl('img'), makeText(' badge')]
  });
  const trBlock = makeEl('font', { classes: ['ds-it-block'], children: [makeText('你好世界')] });
  const para = makeEl('p', { children: [rawText1, strongEl, iconWrap, trBlock] });

  assert.equal(hasPreservedMedia(iconWrap), true);
  assert.equal(hasPreservedMedia(strongEl), false);

  const stateMap = new WeakMap();
  assert.equal(maskOriginalContent(para, stateMap), true);
  // 文本节点原位清空且未被迁移（React 安全）
  assert.equal(rawText1.parentNode, para);
  assert.equal(rawText1.nodeValue, '');
  // 纯文本子元素隐藏，含图片的容器不隐藏仅清空其内部文字
  assert.equal(strongEl.getAttribute('data-ds-it-orig-hidden'), '1');
  assert.equal(iconWrap.getAttribute('data-ds-it-orig-hidden'), null);
  assert.equal(iconWrap.childNodes[1].nodeValue, '');
  // 译文块不受影响
  assert.equal(trBlock.getAttribute('data-ds-it-orig-hidden'), null);
  assert.equal(trBlock.childNodes[0].nodeValue, '你好世界');

  // 恢复原文后完全还原
  assert.equal(unmaskOriginalContent(para, stateMap), true);
  assert.equal(rawText1.nodeValue, 'Hello ');
  assert.equal(strongEl.getAttribute('data-ds-it-orig-hidden'), null);
  assert.equal(iconWrap.childNodes[1].nodeValue, ' badge');
});

test('startImmersive always defaults to bilingual mode even if saved config had translationOnly', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const controllerSrc = fs.readFileSync(
    path.resolve(testDir, '../src/content/immersive-controller.js'),
    'utf8'
  );
  const docEl = {
    attrs: new Map(),
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    getAttribute(k) { return this.attrs.get(k); }
  };
  const sandbox = {
    window: { location: { hostname: 'example.com' }, innerHeight: 800, addEventListener: () => {}, removeEventListener: () => {} },
    document: { addEventListener: () => {}, documentElement: docEl, body: {} },
    isDomainExcluded,
    clampFabTopPercent,
    clampFabCenterY,
    centerYToPercent,
    findInjectionContainer,
    maskOriginalContent,
    unmaskOriginalContent,
    ensurePageImmersiveStyles: () => {},
    extractTranslatableBlocks: () => [],
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    isExtensionContextValid: () => true,
    safeRuntimeSendMessage: () => Promise.resolve({ ok: true }),
    saveConfig: () => Promise.resolve(),
    setTimeout,
    clearTimeout
  };
  vm.createContext(sandbox);
  const ImmersiveController = vm.runInContext(`${controllerSrc}\nImmersiveController;`, sandbox);

  const ctrl = new ImmersiveController(
    { appendChild: () => {} },
    () => ({ ...DEFAULT_CONFIG, apiKey: 'sk-test', showFloatingBall: false, displayMode: 'translationOnly' })
  );
  ctrl.startImmersive();
  assert.equal(ctrl.displayMode, 'bilingual');
  assert.equal(docEl.getAttribute('data-ds-it-mode'), 'bilingual');
});
