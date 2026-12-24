class ImmersiveController {
  constructor(shadowRoot, getConfig) {
    this.shadowRoot = shadowRoot;
    this.getConfig = getConfig;

    this.active = false;
    this.displayMode = 'bilingual'; // 'bilingual' | 'translationOnly' | 'original'
    this.sessionToken = 0;

    this.trackedBlocks = new Set();
    this.pendingQueue = [];
    this.inFlightBlocks = new Set();
    this.blockContainerMap = new WeakMap();
    this.maskStateMap = new WeakMap();
    this.maskedContainers = new Set();
    this.translatedCount = 0;
    this.totalCount = 0;
    this.batchTimer = null;

    this.intersectionObserver = null;
    this.mutationObserver = null;
    this.mutationTimer = null;

    this.fabWrap = null;
    this.fabExpanded = false;
    this.toastEl = null;
    this.toastTimer = null;
    this.fabHiddenForTab = false;

    // Hover shortcut state
    this.lastHoveredEl = null;

    this.setupHoverShortcut();
    this.renderFloatingBall();
  }

  getStatus() {
    return {
      active: this.active,
      displayMode: this.displayMode,
      translatedCount: this.translatedCount,
      totalCount: this.totalCount
    };
  }

  applyConfigUpdate() {
    const config = this.getConfig();
    // Update theme on all injected blocks live
    document.querySelectorAll('.ds-it-block').forEach((node) => {
      node.setAttribute('data-theme', config.bilingualTheme || 'quote');
    });

    if (this.active) {
      if (this.activeTargetLang && this.activeTargetLang !== config.targetLang) {
        // Re-translate page cleanly when user changes target language while active
        this.startImmersive({ preserveDisplayMode: true });
      }
    }

    this.renderFloatingBall();
  }

  setDisplayMode(mode) {
    this.displayMode = mode === 'translationOnly' ? 'translationOnly' : 'bilingual';
    if (this.active) {
      document.documentElement.setAttribute('data-ds-it-mode', this.displayMode);
    } else {
      document.documentElement.setAttribute('data-ds-it-mode', 'original');
    }
    this.syncTranslationOnlyMasks();
    this.updateFloatingBall();
  }

  toggleImmersive() {
    if (this.active) {
      this.stopImmersive();
    } else {
      this.startImmersive();
    }
    return this.getStatus();
  }

  notifyContextInvalidated() {
    if (this.active) {
      this.stopImmersive();
    }
    this.showToast('插件已更新或重新加载，请刷新当前网页后再使用。', {
      actionText: '立即刷新',
      onAction: () => window.location.reload(),
      duration: 7000
    });
  }

  startImmersive({ preserveDisplayMode = false } = {}) {
    if (!isExtensionContextValid()) {
      this.notifyContextInvalidated();
      return;
    }

    const config = this.getConfig();
    if (!config.apiKey || !config.apiKey.trim()) {
      this.showToast('请先配置 DeepSeek API Key 再开启沉浸式翻译。', {
        actionText: '去配置',
        onAction: () => safeRuntimeSendMessage({ type: 'OPEN_OPTIONS' })
      });
      return;
    }

    ensurePageImmersiveStyles();
    // 重新扫描前先恢复所有遮罩，确保 getCleanText 读取的是完整原文
    this.unmaskAll();
    this.active = true;
    this.sessionToken++;
    this.activeTargetLang = config.targetLang;
    // 每次开启翻译默认进入双语对照模式；仅在翻译中切换目标语言时保留当前显示模式
    this.displayMode = preserveDisplayMode ? this.displayMode : 'bilingual';
    this.trackedBlocks.clear();
    this.pendingQueue = [];
    this.inFlightBlocks.clear();
    this.translatedCount = 0;
    this.totalCount = 0;
    document.documentElement.setAttribute('data-ds-it-mode', this.displayMode);

    this.setupObservers();
    this.scanAndObserve(document.body);
    this.updateFloatingBall();
  }

  stopImmersive() {
    this.active = false;
    this.sessionToken++;
    this.unmaskAll();
    document.documentElement.setAttribute('data-ds-it-mode', 'original');
    this.teardownObservers();
    // Clean up any in-progress loading placeholders so restarting is clean
    for (const el of this.inFlightBlocks) {
      const loading = this.findBlockInHost(el, '.ds-it-block.ds-it-loading');
      if (loading) loading.remove();
    }
    this.pendingQueue = [];
    this.inFlightBlocks.clear();
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    this.updateFloatingBall();
  }

  setupObservers() {
    this.teardownObservers();

    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        if (!this.active) return;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const el = entry.target;
            this.intersectionObserver.unobserve(el);
            this.enqueueBlock(el);
          }
        }
      },
      {
        rootMargin: '350px 0px 450px 0px',
        threshold: 0.01
      }
    );

    this.mutationObserver = new MutationObserver((mutations) => {
      if (!this.active) return;
      let hasAdded = false;
      for (const m of mutations) {
        if (m.addedNodes && m.addedNodes.length > 0) {
          for (const node of m.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE && !node.classList?.contains('ds-it-block') && !node.hasAttribute?.('data-ds-it-ui')) {
              hasAdded = true;
              break;
            }
          }
        }
        if (hasAdded) break;
      }
      if (!hasAdded) return;

      clearTimeout(this.mutationTimer);
      this.mutationTimer = setTimeout(() => {
        if (this.active) {
          this.scanAndObserve(document.body);
        }
      }, 420);
    });

    this.mutationObserver.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  teardownObservers() {
    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
      this.intersectionObserver = null;
    }
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
    if (this.mutationTimer) {
      clearTimeout(this.mutationTimer);
      this.mutationTimer = null;
    }
  }

  scanAndObserve(root) {
    const config = this.getConfig();
    const candidates = extractTranslatableBlocks(root, config.targetLang);

    for (const el of candidates) {
      if (this.trackedBlocks.has(el)) continue;
      this.trackedBlocks.add(el);
      this.totalCount++;

      // If already translated in the same target language, reuse it cleanly
      const existingBlock = this.findBlockInHost(el, '.ds-it-block[data-ds-it-done="1"]');
      if (existingBlock && existingBlock.getAttribute('data-ds-it-lang') === config.targetLang) {
        if (existingBlock.parentElement) {
          this.blockContainerMap.set(el, existingBlock.parentElement);
        }
        existingBlock.setAttribute('data-ds-it-page', '1');
        el.setAttribute('data-ds-it-page', '1');
        if (this.active && this.displayMode === 'translationOnly') {
          this.maskBlock(el);
        }
        this.translatedCount++;
        continue;
      } else if (existingBlock) {
        this.unmaskBlock(el);
        existingBlock.remove();
      }

      if (this.intersectionObserver) {
        this.intersectionObserver.observe(el);
      }
    }
    this.updateFloatingBall();
  }

  enqueueBlock(el) {
    if (!this.active) return;
    if (!document.contains(el)) return;
    if (this.inFlightBlocks.has(el)) return;
    if (this.findBlockInHost(el, '.ds-it-block[data-ds-it-done="1"]')) return;

    const text = getCleanText(el);
    if (!text) return;

    this.inFlightBlocks.add(el);
    this.attachLoadingPlaceholder(el, true);
    this.pendingQueue.push({ el, text });

    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        this.flushPendingQueue();
      }, 65);
    }
  }

  async flushPendingQueue() {
    if (!this.active || this.pendingQueue.length === 0) return;

    const config = this.getConfig();
    const maxItems = Math.max(1, Math.min(8, Number(config.batchSize) || 4));
    const maxChars = 1600;
    const token = this.sessionToken;

    // Partition pending items into compact batches
    const batches = [];
    while (this.pendingQueue.length > 0) {
      const batch = [];
      let charCount = 0;
      while (this.pendingQueue.length > 0 && batch.length < maxItems) {
        const next = this.pendingQueue[0];
        if (batch.length > 0 && charCount + next.text.length > maxChars) break;
        batch.push(this.pendingQueue.shift());
        charCount += next.text.length;
      }
      if (batch.length > 0) batches.push(batch);
    }

    for (const batch of batches) {
      this.translateBatchItems(batch, token, config.targetLang);
    }
  }

  async translateBatchItems(batch, token, targetLang) {
    const texts = batch.map((item) => item.text);

    try {
      const res = await safeRuntimeSendMessage({
        type: 'TRANSLATE_BATCH',
        texts,
        targetLang
      });

      if (token !== this.sessionToken) return;

      if (!res?.ok) {
        const errCode = res?.code || 'ERROR';
        const errMsg = res?.error || '翻译失败';

        if (errCode === 'CONTEXT_INVALIDATED') {
          batch.forEach(({ el }) => {
            this.inFlightBlocks.delete(el);
            this.removeBlockPlaceholder(el);
          });
          this.notifyContextInvalidated();
          return;
        }

        batch.forEach(({ el, text }) => {
          this.inFlightBlocks.delete(el);
          this.renderBlockError(el, text, errMsg, true);
        });

        if (errCode === 'MISSING_API_KEY' || errCode === 'UNAUTHORIZED' || errCode === 'INSUFFICIENT_BALANCE') {
          this.stopImmersive();
          this.showToast(errMsg, {
            actionText: '打开设置',
            onAction: () => safeRuntimeSendMessage({ type: 'OPEN_OPTIONS' })
          });
        }
        return;
      }

      const translations = res.translations || [];
      batch.forEach(({ el }, idx) => {
        this.inFlightBlocks.delete(el);
        const tr = translations[idx];
        if (tr) {
          this.renderBlockTranslation(el, tr, true);
          this.translatedCount++;
        } else {
          this.removeBlockPlaceholder(el);
        }
      });
      this.updateFloatingBall();
    } catch (err) {
      if (token !== this.sessionToken) return;
      if (!isExtensionContextValid() || /Extension context invalidated/i.test(String(err?.message || ''))) {
        batch.forEach(({ el }) => {
          this.inFlightBlocks.delete(el);
          this.removeBlockPlaceholder(el);
        });
        this.notifyContextInvalidated();
        return;
      }
      batch.forEach(({ el, text }) => {
        this.inFlightBlocks.delete(el);
        this.renderBlockError(el, text, err?.message || '连接中断', true);
      });
    }
  }

  getInjectionContainer(el) {
    const cached = this.blockContainerMap.get(el);
    if (cached && el.contains(cached)) return cached;
    const container = findInjectionContainer(el, {
      getCleanText,
      skipTags: SKIP_TAGS
    });
    this.blockContainerMap.set(el, container);
    return container;
  }

  findBlockInHost(el, selector = '.ds-it-block') {
    const cached = this.blockContainerMap.get(el);
    if (cached && el.contains(cached)) {
      const direct = cached.querySelector(`:scope > ${selector}`);
      if (direct) return direct;
    }
    return el.querySelector(selector);
  }

  maskBlock(el) {
    const doneBlock = this.findBlockInHost(el, '.ds-it-block[data-ds-it-done="1"][data-ds-it-page="1"]');
    if (!doneBlock) return;
    const container = doneBlock.parentElement || this.getInjectionContainer(el);
    if (maskOriginalContent(container, this.maskStateMap)) {
      this.maskedContainers.add(container);
    }
  }

  unmaskBlock(el) {
    const block = this.findBlockInHost(el);
    const container = block?.parentElement || this.blockContainerMap.get(el) || el;
    if (unmaskOriginalContent(container, this.maskStateMap)) {
      this.maskedContainers.delete(container);
    }
  }

  unmaskAll() {
    for (const container of this.maskedContainers) {
      unmaskOriginalContent(container, this.maskStateMap);
    }
    this.maskedContainers.clear();
  }

  syncTranslationOnlyMasks() {
    if (!this.active || this.displayMode !== 'translationOnly') {
      this.unmaskAll();
      return;
    }
    for (const el of this.trackedBlocks) {
      if (!document.contains(el)) continue;
      this.maskBlock(el);
    }
  }

  attachLoadingPlaceholder(el, isPageBlock) {
    ensurePageImmersiveStyles();
    this.unmaskBlock(el);
    this.removeBlockPlaceholder(el);

    const config = this.getConfig();
    const container = this.getInjectionContainer(el);
    const block = document.createElement('font');
    block.className = 'ds-it-block ds-it-loading';
    block.setAttribute('data-theme', config.bilingualTheme || 'quote');
    if (isPageBlock) {
      block.setAttribute('data-ds-it-page', '1');
      el.setAttribute('data-ds-it-page', '1');
    }
    el.setAttribute('data-ds-it-host', '1');

    block.innerHTML = `<span class="ds-it-dots"><i></i><i></i><i></i></span>`;
    container.appendChild(block);
    return block;
  }

  renderBlockTranslation(el, translation, isPageBlock) {
    const config = this.getConfig();
    const container = this.getInjectionContainer(el);
    let block = this.findBlockInHost(el);
    if (!block) {
      block = document.createElement('font');
      container.appendChild(block);
    }

    const cs = window.getComputedStyle(el);
    const useInline = cs.display === 'inline' || cs.display === 'inline-block' || el.tagName === 'TH' || el.tagName === 'TD';

    block.className = `ds-it-block${useInline ? ' ds-it-inline' : ''}`;
    block.setAttribute('data-theme', config.bilingualTheme || 'quote');
    block.setAttribute('data-ds-it-done', '1');
    block.setAttribute('data-ds-it-lang', config.targetLang || 'zh-CN');
    if (isPageBlock) {
      block.setAttribute('data-ds-it-page', '1');
      el.setAttribute('data-ds-it-page', '1');
    }
    el.setAttribute('data-ds-it-host', '1');
    block.textContent = translation;

    if (isPageBlock && this.active && this.displayMode === 'translationOnly') {
      this.maskBlock(el);
    }
  }

  renderBlockError(el, originalText, message, isPageBlock) {
    this.unmaskBlock(el);
    const container = this.getInjectionContainer(el);
    let block = this.findBlockInHost(el);
    if (!block) {
      block = document.createElement('font');
      container.appendChild(block);
    }
    block.className = 'ds-it-block ds-it-error';
    block.removeAttribute('data-ds-it-done');
    if (isPageBlock) block.setAttribute('data-ds-it-page', '1');
    block.textContent = `翻译失败（点击重试）：${message}`;
    block.onclick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.translateSingleParagraph(el, originalText, isPageBlock);
    };
  }

  removeBlockPlaceholder(el) {
    this.unmaskBlock(el);
    const existing = this.findBlockInHost(el);
    if (existing) existing.remove();
  }

  async translateSingleParagraph(el, explicitText = null, isPageBlock = false) {
    if (!isExtensionContextValid()) {
      this.notifyContextInvalidated();
      return;
    }

    const config = this.getConfig();
    if (!config.apiKey || !config.apiKey.trim()) {
      this.showToast('请先配置 DeepSeek API Key。', {
        actionText: '去配置',
        onAction: () => safeRuntimeSendMessage({ type: 'OPEN_OPTIONS' })
      });
      return;
    }

    // If already translated on hover-toggle (non-page mode), toggle visibility cleanly
    const doneBlock = this.findBlockInHost(el, '.ds-it-block[data-ds-it-done="1"]');
    if (doneBlock && !isPageBlock) {
      this.unmaskBlock(el);
      doneBlock.remove();
      el.removeAttribute('data-ds-it-host');
      return;
    }

    const text = explicitText || getCleanText(el);
    if (!text) return;

    this.attachLoadingPlaceholder(el, isPageBlock);
    try {
      const res = await safeRuntimeSendMessage({
        type: 'TRANSLATE_SINGLE',
        text,
        targetLang: config.targetLang
      });
      if (res?.code === 'CONTEXT_INVALIDATED') {
        this.removeBlockPlaceholder(el);
        this.notifyContextInvalidated();
        return;
      }
      if (res?.ok && res.translation) {
        this.renderBlockTranslation(el, res.translation, isPageBlock);
      } else {
        this.renderBlockError(el, text, res?.error || '翻译失败', isPageBlock);
      }
    } catch (err) {
      if (!isExtensionContextValid() || /Extension context invalidated/i.test(String(err?.message || ''))) {
        this.removeBlockPlaceholder(el);
        this.notifyContextInvalidated();
        return;
      }
      this.renderBlockError(el, text, err?.message || '翻译失败', isPageBlock);
    }
  }

  setupHoverShortcut() {
    document.addEventListener('mousemove', (e) => {
      this.lastHoveredEl = e.target;
    }, { passive: true });

    document.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const config = this.getConfig();
      if (!config.enableHoverShortcut) return;
      if (isDomainExcluded(window.location.hostname, config.excludedDomains)) return;

      const modifier = config.hoverModifier || 'Alt';
      const matched =
        (modifier === 'Alt' && e.key === 'Alt') ||
        (modifier === 'Control' && e.key === 'Control') ||
        (modifier === 'Shift' && e.key === 'Shift');

      if (!matched) return;

      // Require quick double-tap of modifier OR modifier key while hovering with pointer still?
      // Better UX (just like Immersive Translate): single modifier press while hovering,
      // cancelled if user presses another key combo (e.g. Alt+Tab, Ctrl+C)!
      this._pendingModifier = modifier;
      this._modifierComboUsed = false;
    }, true);

    document.addEventListener('keydown', (e) => {
      if (!this._pendingModifier) return;
      if (e.key !== this._pendingModifier) {
        this._modifierComboUsed = true;
      }
    }, true);

    document.addEventListener('keyup', (e) => {
      if (!this._pendingModifier) return;
      const expected = this._pendingModifier;
      const comboUsed = this._modifierComboUsed;
      this._pendingModifier = null;
      this._modifierComboUsed = false;

      if (comboUsed || e.key !== expected) return;
      if (!this.lastHoveredEl) return;

      const config = this.getConfig();
      const block = findNearestTranslatableBlock(this.lastHoveredEl, config.targetLang);
      if (block) {
        this.translateSingleParagraph(block, null, false);
      }
    }, true);
  }

  renderFloatingBall() {
    const config = this.getConfig();
    const shouldShow =
      config.showFloatingBall &&
      !this.fabHiddenForTab &&
      !isDomainExcluded(window.location.hostname, config.excludedDomains);

    if (!shouldShow) {
      if (this.fabWrap) {
        this.fabWrap.remove();
        this.fabWrap = null;
      }
      this.fabExpanded = false;
      if (this._fabDragCleanup) {
        this._fabDragCleanup();
        this._fabDragCleanup = null;
      }
      return;
    }

    if (this.fabWrap) {
      this.updateFloatingBall();
      this.applyFloatingBallPosition();
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'ds-fab-wrap';
    wrap.innerHTML = `
      <div class="ds-fab-panel">
        <button class="ds-fab-main" type="button" aria-expanded="false" title="点击展开翻译菜单 · 按住上下拖动可移动">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 8l6 6"/><path d="M4 14l6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/>
            <path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/>
          </svg>
          <span class="ds-fab-badge" style="display:none">0</span>
        </button>
        <button class="ds-fab-btn ds-fab-toggle" type="button">沉浸翻译</button>
        <button class="ds-fab-btn ds-fab-mode" type="button" style="display:none">仅看译文</button>
        <button class="ds-fab-btn ds-fab-settings" type="button" title="打开设置">设置</button>
        <button class="ds-fab-btn ds-fab-hide" type="button" title="本次浏览隐藏悬浮球">×</button>
      </div>
    `;

    const panel = wrap.querySelector('.ds-fab-panel');
    wrap.querySelector('.ds-fab-main').addEventListener('click', () => {
      this.setFabExpanded(!this.fabExpanded);
    });
    panel.addEventListener('click', (e) => {
      if (!this.fabExpanded && e.target === panel) {
        this.setFabExpanded(true);
      }
    });
    wrap.querySelector('.ds-fab-toggle').addEventListener('click', () => this.toggleImmersive());
    wrap.querySelector('.ds-fab-mode').addEventListener('click', () => {
      const next = this.displayMode === 'bilingual' ? 'translationOnly' : 'bilingual';
      this.setDisplayMode(next);
    });
    wrap.querySelector('.ds-fab-settings').addEventListener('click', () => {
      if (!isExtensionContextValid()) {
        this.notifyContextInvalidated();
        return;
      }
      safeRuntimeSendMessage({ type: 'OPEN_OPTIONS' });
    });
    wrap.querySelector('.ds-fab-hide').addEventListener('click', () => {
      this.fabHiddenForTab = true;
      this.fabExpanded = false;
      this.renderFloatingBall();
    });

    this.shadowRoot.appendChild(wrap);
    this.fabWrap = wrap;
    this.applyFloatingBallPosition();
    this.setupFloatingBallDrag(wrap);
    this.updateFloatingBall();
  }

  /** 按保存的百分比摆放侧边悬浮条（中心点对齐 top 值） */
  applyFloatingBallPosition() {
    if (!this.fabWrap) return;
    if (this.fabWrap.classList.contains('ds-fab-dragging')) return;
    const rect = this.fabWrap.getBoundingClientRect();
    const percent = clampFabTopPercent(this.getConfig().fabTopPercent, {
      height: rect.height || 40,
      viewportHeight: window.innerHeight
    });
    this.fabWrap.style.top = `${percent}%`;
  }

  /** 小侧边栏：按住上下拖动调整位置，拖动结果写入 fabTopPercent 并跨页面记忆 */
  setupFloatingBallDrag(wrap) {
    if (this._fabDragCleanup) {
      this._fabDragCleanup();
      this._fabDragCleanup = null;
    }

    let drag = null;
    let suppressClick = false;

    const onPointerMove = (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const deltaY = e.clientY - drag.startY;
      if (!drag.moved) {
        if (Math.abs(deltaY) < 4) return;
        drag.moved = true;
        wrap.classList.add('ds-fab-dragging');
      }
      e.preventDefault();
      const height = Math.max(drag.height, wrap.getBoundingClientRect().height);
      const centerY = clampFabCenterY(drag.startCenterY + deltaY, {
        height,
        viewportHeight: window.innerHeight
      });
      wrap.style.top = `${Math.round(centerY)}px`;
    };

    const finishDrag = (e) => {
      if (!drag || (e && e.pointerId !== drag.pointerId)) return;
      const moved = drag.moved;
      drag = null;
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', finishDrag, true);
      window.removeEventListener('pointercancel', finishDrag, true);
      wrap.classList.remove('ds-fab-dragging');
      if (!moved) return;

      // 拖动结束后紧跟的 click 不应该误触发按钮
      suppressClick = true;
      setTimeout(() => {
        suppressClick = false;
      }, 300);

      const rect = wrap.getBoundingClientRect();
      const centerY = rect.top + rect.height / 2;
      const percent = clampFabTopPercent(centerYToPercent(centerY, window.innerHeight), {
        height: rect.height,
        viewportHeight: window.innerHeight
      });
      wrap.style.top = `${percent}%`;
      saveConfig({ fabTopPercent: Number(percent.toFixed(2)) }).catch(() => {});
    };

    const onPointerDown = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.isPrimary === false) return;
      suppressClick = false;
      const rect = wrap.getBoundingClientRect();
      drag = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startCenterY: rect.top + rect.height / 2,
        height: rect.height,
        moved: false
      };
      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('pointerup', finishDrag, true);
      window.addEventListener('pointercancel', finishDrag, true);
    };

    const onClickCapture = (e) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
    };

    const onWindowResize = () => {
      this.applyFloatingBallPosition();
    };

    wrap.addEventListener('pointerdown', onPointerDown);
    wrap.addEventListener('click', onClickCapture, true);
    window.addEventListener('resize', onWindowResize, { passive: true });
    this._fabDragCleanup = () => {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', finishDrag, true);
      window.removeEventListener('pointercancel', finishDrag, true);
      window.removeEventListener('resize', onWindowResize);
    };
  }

  setFabExpanded(expanded) {
    this.fabExpanded = Boolean(expanded);
    this.updateFloatingBall();
  }

  updateFloatingBall() {
    if (!this.fabWrap) return;
    const panel = this.fabWrap.querySelector('.ds-fab-panel');
    const mainBtn = this.fabWrap.querySelector('.ds-fab-main');
    const toggleBtn = this.fabWrap.querySelector('.ds-fab-toggle');
    const modeBtn = this.fabWrap.querySelector('.ds-fab-mode');
    const badge = this.fabWrap.querySelector('.ds-fab-badge');

    panel.classList.toggle('expanded', this.fabExpanded);
    mainBtn.setAttribute('aria-expanded', String(this.fabExpanded));
    mainBtn.title = this.fabExpanded
      ? '点击收起翻译菜单 · 按住上下拖动可移动'
      : '点击展开翻译菜单 · 按住上下拖动可移动';

    mainBtn.classList.toggle('active', this.active);
    toggleBtn.textContent = this.active ? '还原原文' : '沉浸翻译';
    toggleBtn.classList.toggle('active', this.active);

    modeBtn.style.display = this.active ? '' : 'none';
    modeBtn.textContent = this.displayMode === 'bilingual' ? '仅看译文' : '双语对照';
    modeBtn.title = this.displayMode === 'bilingual' ? '切换为仅看译文模式' : '切换为双语对照模式';

    if (this.active && this.translatedCount > 0) {
      badge.style.display = 'flex';
      badge.textContent = this.translatedCount > 99 ? '99+' : String(this.translatedCount);
    } else {
      badge.style.display = 'none';
    }
  }

  showToast(message, { actionText = '', onAction = null, duration = 4500 } = {}) {
    if (this.toastEl) {
      this.toastEl.remove();
      this.toastEl = null;
    }
    clearTimeout(this.toastTimer);

    const toast = document.createElement('div');
    toast.className = 'ds-toast';
    const msgSpan = document.createElement('span');
    msgSpan.textContent = message;
    toast.appendChild(msgSpan);

    if (actionText && onAction) {
      const btn = document.createElement('button');
      btn.className = 'ds-toast-action';
      btn.type = 'button';
      btn.textContent = actionText;
      btn.addEventListener('click', () => {
        onAction();
        toast.remove();
      });
      toast.appendChild(btn);
    }

    this.shadowRoot.appendChild(toast);
    this.toastEl = toast;

    this.toastTimer = setTimeout(() => {
      if (this.toastEl === toast) {
        toast.remove();
        this.toastEl = null;
      }
    }, duration);
  }
}
