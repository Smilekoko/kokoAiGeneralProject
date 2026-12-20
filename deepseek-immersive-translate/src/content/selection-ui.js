class SelectionTranslatorUI {
  constructor(shadowRoot, getConfig) {
    this.shadowRoot = shadowRoot;
    this.getConfig = getConfig;

    this.triggerEl = null;
    this.popoverEl = null;
    this.pinned = false;
    this.activePort = null;
    this.handshakeTimer = null;
    this.currentText = '';
    this.currentTargetLang = null;
    this.currentStyle = null;
    this.lastTranslation = '';
    this.lastDictionary = null;
    this.lastAnchor = { x: 0, y: 0, left: 0, right: 0, top: 0, bottom: 0 };
    this.currentAnchor = null;
    this.currentPlacement = 'below';
    this.userDragged = false;
    this.popoverResizeObserver = null;
    this.repositionRaf = null;
    this._dragCleanup = null;
    this._resizeCleanup = null;

    this.bindEvents();
  }

  bindEvents() {
    document.addEventListener('mouseup', (e) => {
      if (this.isInsideOwnUi(e)) return;
      // Delay slightly so browser finalizes selection range
      setTimeout(() => this.handleSelectionChange(e), 20);
    }, true);

    document.addEventListener('mousedown', (e) => {
      if (this.isInsideOwnUi(e)) return;
      this.hideTrigger();
      if (!this.pinned) {
        this.closePopover();
      }
    }, true);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.hideTrigger();
        this.closePopover(true);
      }
    });
  }

  isInsideOwnUi(event) {
    const path = event.composedPath ? event.composedPath() : [];
    return path.some((el) => el?.id === 'ds-translate-shadow-host' || el === this.shadowRoot);
  }

  isEditableTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
    return Boolean(target.isContentEditable);
  }

  handleSelectionChange(event) {
    const config = this.getConfig();
    if (!config.enableSelection || config.selectionTrigger === 'shortcut') return;
    if (isDomainExcluded(window.location.hostname, config.excludedDomains)) return;
    if (this.isEditableTarget(event?.target)) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length < 1 || text.length > 6000) return;

    const selRects = this.getSelectionAnchor(sel, event);
    this.lastAnchor = selRects.popoverAnchor;

    if (config.selectionTrigger === 'instant') {
      this.openAndTranslate(text, this.lastAnchor);
    } else {
      this.showTrigger(text, selRects.triggerPoint, this.lastAnchor);
    }
  }

  getSelectionAnchor(sel, event = null) {
    let fullRect = null;
    let endRect = null;
    try {
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const bounding = range.getBoundingClientRect();
        if (bounding && (bounding.width > 0 || bounding.height > 0)) {
          fullRect = bounding;
        }
        const rects = range.getClientRects();
        if (rects.length > 0) {
          endRect = rects[rects.length - 1];
        } else {
          endRect = fullRect;
        }
      }
    } catch {
      fullRect = null;
      endRect = null;
    }

    const fallbackX = Number.isFinite(event?.clientX)
      ? event.clientX
      : Math.round(window.innerWidth / 2 - 195);
    const fallbackY = Number.isFinite(event?.clientY) ? event.clientY : 120;

    const triggerX = endRect
      ? Math.min(window.innerWidth - 48, endRect.right + 6)
      : fallbackX + 10;
    const triggerY = endRect
      ? Math.min(window.innerHeight - 40, endRect.bottom + 8)
      : fallbackY + 12;

    const popoverAnchor = fullRect
      ? {
          left: fullRect.left,
          right: fullRect.right,
          top: fullRect.top,
          bottom: fullRect.bottom,
          x: fullRect.left,
          y: fullRect.bottom
        }
      : {
          left: fallbackX,
          right: fallbackX,
          top: fallbackY,
          bottom: fallbackY,
          x: fallbackX,
          y: fallbackY
        };

    return {
      triggerPoint: { x: Math.max(12, triggerX), y: Math.max(12, triggerY) },
      popoverAnchor
    };
  }

  showTrigger(text, triggerPoint, popoverAnchor = null) {
    this.hideTrigger();
    const btn = document.createElement('button');
    btn.className = 'ds-sel-trigger';
    btn.type = 'button';
    btn.title = '使用 DeepSeek 翻译';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 8l6 6"/><path d="M4 14l6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/>
        <path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/>
      </svg>
      <span>译</span>
    `;

    const left = Math.min(window.innerWidth - 72, Math.max(10, triggerPoint.x));
    const top = Math.min(window.innerHeight - 40, Math.max(10, triggerPoint.y));
    btn.style.left = `${left}px`;
    btn.style.top = `${top}px`;

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.hideTrigger();
      const anchor = popoverAnchor || {
        left,
        right: left + 56,
        top: Math.max(12, top - 28),
        bottom: top,
        x: left,
        y: top
      };
      this.openAndTranslate(text, anchor);
    });

    this.shadowRoot.appendChild(btn);
    this.triggerEl = btn;
  }

  hideTrigger() {
    if (this.triggerEl) {
      this.triggerEl.remove();
      this.triggerEl = null;
    }
  }

  translateCurrentSelection(explicitText = '') {
    const sel = window.getSelection();
    const text = (explicitText || sel?.toString() || '').trim();
    if (!text) return false;

    const { popoverAnchor } = this.getSelectionAnchor(sel, null);
    this.lastAnchor = popoverAnchor;

    this.hideTrigger();
    this.openAndTranslate(text, popoverAnchor);
    return true;
  }

  openAndTranslate(text, anchor) {
    const config = this.getConfig();
    this.currentText = text;
    this.currentTargetLang = this.currentTargetLang || config.targetLang;
    this.currentStyle = this.currentStyle || config.translationStyle;
    this.lastTranslation = '';

    this.ensurePopover(anchor);
    this.renderSourceText(text);
    this.startStream({ bypassCache: false });
  }

  ensurePopover(anchor) {
    if (this.popoverEl) {
      if (!this.pinned || !this.userDragged) {
        this.currentAnchor = anchor;
        this.currentPlacement = 'below';
        this.userDragged = false;
      }
      this.positionPopover(this.currentAnchor || anchor);
      return;
    }

    this.currentAnchor = anchor;
    this.currentPlacement = 'below';
    this.userDragged = false;

    const config = this.getConfig();
    const pop = document.createElement('div');
    pop.className = 'ds-popover';

    const langOptions = LANGUAGES.map(
      (l) => `<option value="${l.code}" ${l.code === (this.currentTargetLang || config.targetLang) ? 'selected' : ''}>${l.name}</option>`
    ).join('');

    const styleOptions = TRANSLATION_STYLES.map(
      (s) => `<option value="${s.id}" ${s.id === (this.currentStyle || config.translationStyle) ? 'selected' : ''}>${s.label}</option>`
    ).join('');

    pop.innerHTML = `
      <div class="ds-pop-header">
        <div class="ds-brand">
          <span class="ds-brand-dot">DS</span>
          <span>DeepSeek 翻译</span>
        </div>
        <div class="ds-header-actions">
          <button class="ds-icon-btn ds-pin-btn" type="button" title="固定窗口">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>
            </svg>
          </button>
          <button class="ds-icon-btn ds-settings-btn" type="button" title="插件设置">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
            </svg>
          </button>
          <button class="ds-icon-btn ds-close-btn" type="button" title="关闭 (Esc)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M18 6L6 18"/><path d="M6 6l12 12"/>
            </svg>
          </button>
        </div>
      </div>

      <div class="ds-pop-controls">
        <select class="ds-select ds-lang-select" aria-label="目标语言">${langOptions}</select>
        <select class="ds-select ds-style-select" aria-label="翻译风格">${styleOptions}</select>
      </div>

      <div class="ds-pop-body">
        <div class="ds-source-box"></div>
        <details class="ds-reasoning-details" style="display:none">
          <summary>深度思考过程 (DeepSeek-R1)</summary>
          <div class="ds-reasoning-text"></div>
        </details>
        <div class="ds-result-box"></div>
        <div class="ds-error-box" style="display:none"></div>
      </div>

      <div class="ds-pop-footer">
        <span class="ds-model-badge">DeepSeek</span>
        <div class="ds-footer-actions">
          <button class="ds-text-btn ds-speak-btn" type="button" title="点击触发 AI 发音">AI 朗读</button>
          <button class="ds-text-btn ds-retry-btn" type="button" title="重新翻译">重译</button>
          <button class="ds-text-btn ds-copy-btn" type="button" title="复制译文">复制</button>
        </div>
      </div>
    `;

    this.shadowRoot.appendChild(pop);
    this.popoverEl = pop;
    this.positionPopover(anchor);
    this.bindPopoverControls(pop);
    this.enableDragging(pop, pop.querySelector('.ds-pop-header'));
    this.observePopoverSize(pop);
  }

  observePopoverSize(pop) {
    this.teardownPositionObservers();

    if (typeof ResizeObserver !== 'undefined') {
      this.popoverResizeObserver = new ResizeObserver(() => {
        this.scheduleReposition();
      });
      this.popoverResizeObserver.observe(pop);
    }

    const onWindowResize = () => this.scheduleReposition();
    window.addEventListener('resize', onWindowResize, { passive: true });
    this._resizeCleanup = () => window.removeEventListener('resize', onWindowResize);
  }

  teardownPositionObservers() {
    if (this.repositionRaf) {
      cancelAnimationFrame(this.repositionRaf);
      this.repositionRaf = null;
    }
    if (this.popoverResizeObserver) {
      this.popoverResizeObserver.disconnect();
      this.popoverResizeObserver = null;
    }
    if (this._resizeCleanup) {
      this._resizeCleanup();
      this._resizeCleanup = null;
    }
  }

  scheduleReposition() {
    if (!this.popoverEl || this.repositionRaf) return;
    this.repositionRaf = requestAnimationFrame(() => {
      this.repositionRaf = null;
      this.positionPopover(this.currentAnchor);
    });
  }

  positionPopover(anchor = this.currentAnchor) {
    if (!this.popoverEl) return;
    const pop = this.popoverEl;
    const rect = pop.getBoundingClientRect();
    const popWidth = rect.width || pop.offsetWidth || 390;
    const popHeight = rect.height || pop.offsetHeight || 240;

    const currentLeft = Number.parseFloat(pop.style.left) || rect.left || 12;
    const currentTop = Number.parseFloat(pop.style.top) || rect.top || 12;

    const pos = computePopoverPosition({
      anchor: anchor || this.lastAnchor,
      popoverWidth: popWidth,
      popoverHeight: popHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      preferredPlacement: this.currentPlacement,
      userDragged: this.userDragged,
      currentLeft,
      currentTop,
      margin: 12,
      gap: 10
    });

    this.currentPlacement = pos.placement;
    pop.style.left = `${pos.left}px`;
    pop.style.top = `${pos.top}px`;
  }

  bindPopoverControls(pop) {
    const pinBtn = pop.querySelector('.ds-pin-btn');
    pinBtn.addEventListener('click', () => {
      this.pinned = !this.pinned;
      pinBtn.classList.toggle('active', this.pinned);
      pinBtn.title = this.pinned ? '取消固定' : '固定窗口';
    });

    pop.querySelector('.ds-settings-btn').addEventListener('click', () => {
      if (!isExtensionContextValid()) {
        const resultBox = pop.querySelector('.ds-result-box');
        const errorBox = pop.querySelector('.ds-error-box');
        this.renderContextInvalidatedError(resultBox, errorBox);
        return;
      }
      safeRuntimeSendMessage({ type: 'OPEN_OPTIONS' });
    });

    pop.querySelector('.ds-close-btn').addEventListener('click', () => {
      this.closePopover(true);
    });

    pop.querySelector('.ds-lang-select').addEventListener('change', (e) => {
      this.currentTargetLang = e.target.value;
      this.startStream({ bypassCache: false });
    });

    pop.querySelector('.ds-style-select').addEventListener('change', (e) => {
      this.currentStyle = e.target.value;
      this.startStream({ bypassCache: false });
    });

    pop.querySelector('.ds-retry-btn').addEventListener('click', () => {
      this.startStream({ bypassCache: true });
    });

    const copyBtn = pop.querySelector('.ds-copy-btn');
    copyBtn.addEventListener('click', async () => {
      if (!this.lastTranslation) return;
      try {
        await navigator.clipboard.writeText(this.lastTranslation);
        copyBtn.textContent = '已复制';
        setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
      } catch {
        copyBtn.textContent = '复制失败';
        setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
      }
    });

    const speakBtn = pop.querySelector('.ds-speak-btn');
    speakBtn.addEventListener('click', () => {
      const targetText = this.lastDictionary?.word || this.lastTranslation || this.currentText;
      const targetLang = this.lastDictionary?.lang || this.currentTargetLang || 'zh-CN';
      if (!targetText) return;
      this.triggerAiPronunciation(speakBtn, targetText, targetLang, 'AI 朗读');
    });
  }

  enableDragging(pop, handle) {
    if (this._dragCleanup) {
      this._dragCleanup();
      this._dragCleanup = null;
    }

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      pop.classList.add('ds-dragging');
      startX = e.clientX;
      startY = e.clientY;
      const rect = pop.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      e.preventDefault();
    });

    const onMove = (e) => {
      if (!dragging) return;
      this.userDragged = true;
      const rect = pop.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const nextLeft = Math.min(maxLeft, Math.max(8, origLeft + (e.clientX - startX)));
      const nextTop = Math.min(maxTop, Math.max(8, origTop + (e.clientY - startY)));
      pop.style.left = `${Math.round(nextLeft)}px`;
      pop.style.top = `${Math.round(nextTop)}px`;
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      pop.classList.remove('ds-dragging');
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    this._dragCleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }

  renderSourceText(text) {
    if (!this.popoverEl) return;
    const box = this.popoverEl.querySelector('.ds-source-box');
    box.textContent = text;
    box.style.display = 'block';
  }

  triggerAiPronunciation(btn, text, lang, idleLabel) {
    playAiSpeech({
      text,
      lang,
      onStateChange: (state) => {
        if (!btn.isConnected) return;
        btn.classList.toggle('loading', state === 'loading');
        btn.classList.toggle('playing', state === 'playing');
        const labelEl = btn.querySelector('.ds-tts-label');
        if (labelEl) {
          labelEl.textContent = state === 'loading' ? '生成中...' : state === 'playing' ? '发音中' : idleLabel;
        } else {
          btn.textContent = state === 'loading' ? '生成中...' : state === 'playing' ? '发音中' : idleLabel;
        }
      }
    });
  }

  buildHighlightedSentenceEl(sentence, word) {
    const container = document.createElement('div');
    container.className = 'ds-example-src';
    const cleanWord = String(word || '').trim();
    if (!cleanWord) {
      container.textContent = sentence;
      return container;
    }

    const escaped = cleanWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escaped})`, 'gi');
    const parts = String(sentence).split(regex);
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      if (i % 2 === 1) {
        const mark = document.createElement('mark');
        mark.textContent = parts[i];
        container.appendChild(mark);
      } else {
        container.appendChild(document.createTextNode(parts[i]));
      }
    }
    return container;
  }

  createSpeakerSvg(size = 13) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  }

  renderDictionaryCard(container, dict) {
    container.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'ds-dict-card';

    // 1. Headword + On-click AI Pronunciation Button
    const head = document.createElement('div');
    head.className = 'ds-dict-head';

    const wordEl = document.createElement('div');
    wordEl.className = 'ds-dict-word';
    wordEl.textContent = dict.word || this.currentText;
    head.appendChild(wordEl);

    const speakWordBtn = document.createElement('button');
    speakWordBtn.type = 'button';
    speakWordBtn.className = 'ds-tts-btn';
    speakWordBtn.title = '点击使用 DeepSeek AI 发音';
    speakWordBtn.innerHTML = `${this.createSpeakerSvg(13)}<span class="ds-tts-label">AI 发音</span>`;
    speakWordBtn.addEventListener('click', () => {
      this.triggerAiPronunciation(speakWordBtn, dict.word || this.currentText, dict.lang || 'en', 'AI 发音');
    });
    head.appendChild(speakWordBtn);
    card.appendChild(head);

    // 2. Phonetics (IPA / Reading)
    if (Array.isArray(dict.phonetics) && dict.phonetics.length > 0) {
      const phoneticsRow = document.createElement('div');
      phoneticsRow.className = 'ds-phonetics';
      for (const p of dict.phonetics) {
        const pill = document.createElement('span');
        pill.className = 'ds-phonetic-pill';
        const lbl = document.createElement('span');
        lbl.className = 'ds-phonetic-label';
        lbl.textContent = p.label;
        const ipa = document.createElement('span');
        ipa.className = 'ds-phonetic-ipa';
        ipa.textContent = p.text;
        pill.appendChild(lbl);
        pill.appendChild(ipa);
        phoneticsRow.appendChild(pill);
      }
      card.appendChild(phoneticsRow);
    }

    // 3. Meanings
    if (Array.isArray(dict.meanings) && dict.meanings.length > 0) {
      const meaningsEl = document.createElement('div');
      meaningsEl.className = 'ds-meanings';
      for (const m of dict.meanings) {
        const row = document.createElement('div');
        row.className = 'ds-meaning-row';
        if (m.pos) {
          const pos = document.createElement('span');
          pos.className = 'ds-pos-tag';
          pos.textContent = m.pos;
          row.appendChild(pos);
        }
        const def = document.createElement('span');
        def.className = 'ds-def-text';
        def.textContent = m.def;
        row.appendChild(def);
        meaningsEl.appendChild(row);
      }
      card.appendChild(meaningsEl);
    }

    // 4. Word forms
    if (dict.forms) {
      const formsEl = document.createElement('div');
      formsEl.className = 'ds-forms-box';
      formsEl.textContent = `词形变化：${dict.forms}`;
      card.appendChild(formsEl);
    }

    // 5. On-demand Bilingual Examples (triggered strictly on user click!)
    const exSection = document.createElement('div');
    exSection.className = 'ds-examples-section';

    const renderExamplesList = (examples) => {
      dict.examples = examples;
      this.lastTranslation = this.formatDictForCopy(dict);
      exSection.innerHTML = '';

      const exHead = document.createElement('div');
      exHead.className = 'ds-examples-head';

      const exTitle = document.createElement('div');
      exTitle.className = 'ds-section-label';
      exTitle.textContent = 'AI 双语例句';
      exHead.appendChild(exTitle);

      const refreshExBtn = document.createElement('button');
      refreshExBtn.type = 'button';
      refreshExBtn.className = 'ds-tts-btn mini';
      refreshExBtn.textContent = '换一批';
      refreshExBtn.title = '重新让 AI 生成例句';
      refreshExBtn.addEventListener('click', () => loadExamples(true));
      exHead.appendChild(refreshExBtn);
      exSection.appendChild(exHead);

      for (const ex of examples) {
        const item = document.createElement('div');
        item.className = 'ds-example-item';

        const top = document.createElement('div');
        top.className = 'ds-example-top';
        top.appendChild(this.buildHighlightedSentenceEl(ex.source, dict.word));

        const exSpeakBtn = document.createElement('button');
        exSpeakBtn.type = 'button';
        exSpeakBtn.className = 'ds-tts-btn mini';
        exSpeakBtn.title = '点击 AI 朗读例句';
        exSpeakBtn.innerHTML = `${this.createSpeakerSvg(11)}<span class="ds-tts-label">朗读</span>`;
        exSpeakBtn.addEventListener('click', () => {
          this.triggerAiPronunciation(exSpeakBtn, ex.source, dict.lang || 'en', '朗读');
        });
        top.appendChild(exSpeakBtn);
        item.appendChild(top);

        if (ex.translation) {
          const tr = document.createElement('div');
          tr.className = 'ds-example-tr';
          tr.textContent = ex.translation;
          item.appendChild(tr);
        }
        exSection.appendChild(item);
      }
    };

    const loadExamples = async (bypassCache = false) => {
      exSection.innerHTML = '';
      const loadingBtn = document.createElement('button');
      loadingBtn.type = 'button';
      loadingBtn.className = 'ds-examples-trigger';
      loadingBtn.disabled = true;
      loadingBtn.textContent = 'AI 正在生成双语例句...';
      exSection.appendChild(loadingBtn);

      try {
        const res = await safeRuntimeSendMessage({
          type: 'GENERATE_WORD_EXAMPLES',
          word: dict.word || this.currentText,
          meanings: dict.meanings || [],
          targetLang: this.currentTargetLang,
          bypassCache
        });
        if (!exSection.isConnected) return;
        if (res?.ok && Array.isArray(res.examples) && res.examples.length > 0) {
          renderExamplesList(res.examples);
        } else {
          renderExamplesTrigger(res?.error || '生成例句失败，点击重试');
        }
      } catch (err) {
        if (!exSection.isConnected) return;
        renderExamplesTrigger(err?.message || '生成例句失败，点击重试');
      }
    };

    const renderExamplesTrigger = (errorMsg = '') => {
      exSection.innerHTML = '';
      if (errorMsg) {
        const err = document.createElement('div');
        err.className = 'ds-examples-err';
        err.textContent = errorMsg;
        exSection.appendChild(err);
      }
      const triggerBtn = document.createElement('button');
      triggerBtn.type = 'button';
      triggerBtn.className = 'ds-examples-trigger';
      triggerBtn.textContent = errorMsg ? '↻ 重新生成 AI 双语例句' : '✨ 点击生成 AI 双语例句';
      triggerBtn.addEventListener('click', () => loadExamples(false));
      exSection.appendChild(triggerBtn);
    };

    if (Array.isArray(dict.examples) && dict.examples.length > 0) {
      renderExamplesList(dict.examples);
    } else {
      renderExamplesTrigger();
    }

    card.appendChild(exSection);
    container.appendChild(card);
  }

  formatDictForCopy(dict) {
    const lines = [];
    const ph = (dict.phonetics || []).map((p) => `${p.label} ${p.text}`).join('  ');
    lines.push(ph ? `${dict.word}  ${ph}` : dict.word);
    for (const m of dict.meanings || []) {
      lines.push(m.pos ? `${m.pos} ${m.def}` : m.def);
    }
    if (dict.forms) lines.push(`词形：${dict.forms}`);
    if (dict.examples?.length) {
      lines.push('');
      lines.push('例句：');
      dict.examples.forEach((ex, i) => {
        lines.push(`${i + 1}. ${ex.source}`);
        if (ex.translation) lines.push(`   ${ex.translation}`);
      });
    }
    return lines.join('\n').trim();
  }

  disconnectPort() {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.activePort) {
      try {
        this.activePort.postMessage({ type: 'CANCEL' });
        this.activePort.disconnect();
      } catch {
        // ignore
      }
      this.activePort = null;
    }
  }

  renderContextInvalidatedError(resultBox, errorBox) {
    if (resultBox) resultBox.style.display = 'none';
    if (!errorBox) return;
    errorBox.style.display = 'flex';
    errorBox.innerHTML = '';

    const textNode = document.createElement('div');
    textNode.textContent = '插件已更新或重新加载，请刷新当前网页后再使用滑词翻译。';
    errorBox.appendChild(textNode);

    const reloadBtn = document.createElement('button');
    reloadBtn.className = 'ds-primary-btn';
    reloadBtn.type = 'button';
    reloadBtn.textContent = '立即刷新当前网页';
    reloadBtn.addEventListener('click', () => {
      window.location.reload();
    });
    errorBox.appendChild(reloadBtn);
  }

  startStream({ bypassCache = false } = {}) {
    if (!this.popoverEl || !this.currentText) return;
    this.disconnectPort();

    const sourceBox = this.popoverEl.querySelector('.ds-source-box');
    const resultBox = this.popoverEl.querySelector('.ds-result-box');
    const errorBox = this.popoverEl.querySelector('.ds-error-box');
    const reasoningDetails = this.popoverEl.querySelector('.ds-reasoning-details');
    const reasoningText = this.popoverEl.querySelector('.ds-reasoning-text');
    const badge = this.popoverEl.querySelector('.ds-model-badge');

    this.lastDictionary = null;
    sourceBox.style.display = 'block';
    errorBox.style.display = 'none';
    errorBox.innerHTML = '';
    reasoningDetails.style.display = 'none';
    reasoningText.textContent = '';
    resultBox.style.display = 'block';
    resultBox.innerHTML = '<span style="color:#64748b;font-size:13px;">正在思考翻译...</span><span class="ds-cursor"></span>';

    let port;
    let streamFinished = false;
    try {
      if (!isExtensionContextValid()) {
        this.renderContextInvalidatedError(resultBox, errorBox);
        return;
      }
      port = chrome.runtime.connect({ name: 'ds-stream-translate' });
      this.activePort = port;

      // Guard against silent background disconnect / stalled handshake
      this.handshakeTimer = setTimeout(() => {
        if (this.activePort !== port || streamFinished || !this.popoverEl) return;
        this.disconnectPort();
        if (!isExtensionContextValid()) {
          this.renderContextInvalidatedError(resultBox, errorBox);
        } else {
          resultBox.style.display = 'none';
          errorBox.style.display = 'flex';
          errorBox.textContent = '扩展后台未响应，请刷新当前网页或点击“重译”重试。';
        }
      }, 8000);

      port.onDisconnect.addListener(() => {
        if (this.activePort !== port) return;
        if (this.handshakeTimer) {
          clearTimeout(this.handshakeTimer);
          this.handshakeTimer = null;
        }
        this.activePort = null;
        if (streamFinished || !this.popoverEl) return;

        if (!isExtensionContextValid()) {
          this.renderContextInvalidatedError(resultBox, errorBox);
        } else {
          resultBox.style.display = 'none';
          errorBox.style.display = 'flex';
          errorBox.textContent = '与扩展后台的连接已断开，请点击“重译”重试。';
        }
      });

      port.onMessage.addListener((msg) => {
        if (this.activePort !== port || !this.popoverEl) return;
        if (this.handshakeTimer) {
          clearTimeout(this.handshakeTimer);
          this.handshakeTimer = null;
        }

        if (msg.type === 'START') {
          badge.textContent = msg.model || 'DeepSeek';
          if (msg.isWord) {
            resultBox.innerHTML = '<span style="color:#64748b;font-size:13px;">正在解析音标与释义...</span><span class="ds-cursor"></span>';
          }
          return;
        }

        if (msg.type === 'CHUNK') {
          if (msg.fullReasoning) {
            reasoningDetails.style.display = 'block';
            reasoningText.textContent = msg.fullReasoning;
          }
          if (!msg.isWord && msg.fullContent) {
            this.lastTranslation = msg.fullContent;
            resultBox.textContent = msg.fullContent;
            const cursor = document.createElement('span');
            cursor.className = 'ds-cursor';
            resultBox.appendChild(cursor);
          }
          return;
        }

        if (msg.type === 'DONE') {
          streamFinished = true;
          this.lastTranslation = msg.translation || '';
          this.lastDictionary = msg.dictionary || null;
          if (msg.reasoning) {
            reasoningDetails.style.display = 'block';
            reasoningText.textContent = msg.reasoning;
          }
          if (msg.dictionary) {
            sourceBox.style.display = 'none';
            this.renderDictionaryCard(resultBox, msg.dictionary);
          } else {
            resultBox.textContent = this.lastTranslation;
          }
          badge.textContent = `${msg.model || 'DeepSeek'}${msg.fromCache ? ' · 缓存' : ''}`;
          this.disconnectPort();
          return;
        }

        if (msg.type === 'ERROR') {
          streamFinished = true;
          resultBox.style.display = 'none';
          errorBox.style.display = 'flex';
          errorBox.innerHTML = '';
          const textNode = document.createElement('div');
          textNode.textContent = msg.error || '翻译失败';
          errorBox.appendChild(textNode);

          if (msg.code === 'MISSING_API_KEY' || msg.code === 'UNAUTHORIZED') {
            const btn = document.createElement('button');
            btn.className = 'ds-primary-btn';
            btn.type = 'button';
            btn.textContent = '前往设置配置 API Key';
            btn.addEventListener('click', () => {
              safeRuntimeSendMessage({ type: 'OPEN_OPTIONS' });
            });
            errorBox.appendChild(btn);
          }
          this.disconnectPort();
        }
      });

      port.postMessage({
        type: 'START_STREAM',
        text: this.currentText,
        targetLang: this.currentTargetLang,
        style: this.currentStyle,
        bypassCache
      });
    } catch {
      this.activePort = null;
      this.renderContextInvalidatedError(resultBox, errorBox);
    }
  }

  closePopover(force = false) {
    if (this.pinned && !force) return;
    this.disconnectPort();
    this.teardownPositionObservers();
    if (this._dragCleanup) {
      this._dragCleanup();
      this._dragCleanup = null;
    }
    stopActiveSpeech();
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
    this.pinned = false;
    this.userDragged = false;
    this.currentAnchor = null;
    this.currentPlacement = 'below';
  }
}
