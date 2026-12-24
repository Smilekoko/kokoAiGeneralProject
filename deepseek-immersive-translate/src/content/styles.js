const PAGE_IMMERSIVE_STYLE_ID = 'ds-immersive-page-styles';

const PAGE_IMMERSIVE_CSS = `
.ds-it-block {
  display: block;
  margin-top: 0.42em;
  margin-bottom: 0.25em;
  font-style: normal;
  font-weight: 400;
  text-decoration: none;
  word-break: break-word;
  white-space: pre-wrap;
  line-height: 1.62;
  transition: opacity 0.18s ease;
  box-sizing: border-box;
}

.ds-it-block.ds-it-inline {
  display: inline;
  margin-top: 0;
  margin-bottom: 0;
  margin-left: 0.45em;
}

/* Themes */
.ds-it-block[data-theme="subtle"] {
  opacity: 0.88;
}

.ds-it-block[data-theme="underline"] {
  padding-bottom: 2px;
  border-bottom: 1.5px dashed rgba(77, 107, 254, 0.52);
}

.ds-it-block[data-theme="quote"] {
  padding: 2px 0 2px 10px;
  border-left: 3px solid #4d6bfe;
  opacity: 0.94;
}

.ds-it-block[data-theme="card"] {
  padding: 7px 11px;
  border-radius: 7px;
  background: rgba(77, 107, 254, 0.075);
  border: 1px solid rgba(77, 107, 254, 0.18);
}

.ds-it-block[data-theme="highlight"] {
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(77, 107, 254, 0.14);
}

@media (prefers-color-scheme: dark) {
  .ds-it-block[data-theme="card"] {
    background: rgba(114, 140, 255, 0.13);
    border-color: rgba(114, 140, 255, 0.28);
  }
  .ds-it-block[data-theme="highlight"] {
    background: rgba(114, 140, 255, 0.22);
  }
  .ds-it-block[data-theme="quote"] {
    border-left-color: #728cff;
  }
}

/* Loading animation */
.ds-it-block.ds-it-loading {
  opacity: 0.65;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px !important;
  color: #4d6bfe !important;
  border: none !important;
  background: transparent !important;
  padding: 2px 0 !important;
}

.ds-it-dots {
  display: inline-flex;
  gap: 3px;
  align-items: center;
}

.ds-it-dots i {
  display: inline-block;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #4d6bfe;
  animation: ds-it-pulse 1.1s infinite ease-in-out;
}
.ds-it-dots i:nth-child(2) { animation-delay: 0.18s; }
.ds-it-dots i:nth-child(3) { animation-delay: 0.36s; }

@keyframes ds-it-pulse {
  0%, 80%, 100% { transform: scale(0.6); opacity: 0.35; }
  40% { transform: scale(1); opacity: 1; }
}

.ds-it-block.ds-it-error {
  font-size: 12px !important;
  color: #dc2626 !important;
  cursor: pointer;
  border-left: 2px solid #dc2626 !important;
  padding-left: 8px !important;
  background: rgba(220, 38, 38, 0.06) !important;
  border-radius: 4px;
}

/* Display Modes */
html[data-ds-it-mode="original"] .ds-it-block[data-ds-it-page="1"] {
  display: none !important;
}

html[data-ds-it-mode="translationOnly"] [data-ds-it-orig-hidden="1"] {
  display: none !important;
}

html[data-ds-it-mode="translationOnly"] .ds-it-block[data-ds-it-page="1"][data-ds-it-done="1"] {
  display: inline !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 0 !important;
  background: transparent !important;
  font-family: inherit !important;
  font-size: inherit !important;
  font-weight: inherit !important;
  font-style: inherit !important;
  line-height: inherit !important;
  letter-spacing: inherit !important;
  color: inherit !important;
  text-decoration: inherit !important;
  white-space: inherit !important;
  opacity: 1 !important;
}
`;

const SHADOW_UI_CSS = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Roboto, Helvetica, Arial, sans-serif;
  color: #0f172a;
}

*, *::before, *::after {
  box-sizing: border-box;
}

/* Floating Selection Trigger Button */
.ds-sel-trigger {
  position: fixed;
  z-index: 2147483646;
  display: flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px 0 7px;
  border: 1px solid rgba(77, 107, 254, 0.25);
  border-radius: 999px;
  background: linear-gradient(135deg, #4d6bfe 0%, #3451e8 100%);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(52, 81, 232, 0.34), 0 2px 6px rgba(15, 23, 42, 0.14);
  transition: transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
  user-select: none;
  animation: ds-pop-in 0.14s cubic-bezier(0.2, 0.9, 0.3, 1.15);
}

.ds-sel-trigger:hover {
  transform: translateY(-1px) scale(1.03);
  box-shadow: 0 8px 24px rgba(52, 81, 232, 0.44);
}

.ds-sel-trigger svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

@keyframes ds-pop-in {
  from { opacity: 0; transform: scale(0.86) translateY(4px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

/* Selection Translation Popover Card */
.ds-popover {
  position: fixed;
  z-index: 2147483647;
  width: 390px;
  max-width: calc(100vw - 24px);
  max-height: min(580px, calc(100vh - 24px));
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: #0f172a;
  border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 14px;
  box-shadow: 0 18px 46px rgba(15, 23, 42, 0.18), 0 4px 12px rgba(15, 23, 42, 0.08);
  overflow: hidden;
  transition: top 0.14s ease-out, left 0.14s ease-out;
  animation: ds-pop-in 0.16s ease-out;
}

.ds-popover.ds-dragging {
  transition: none;
}

.ds-pop-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  background: linear-gradient(135deg, rgba(77, 107, 254, 0.08) 0%, rgba(52, 81, 232, 0.03) 100%);
  border-bottom: 1px solid rgba(15, 23, 42, 0.07);
  cursor: move;
  user-select: none;
  flex-shrink: 0;
}

.ds-brand {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
  color: #2945d6;
  letter-spacing: -0.01em;
}

.ds-brand-dot {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: linear-gradient(135deg, #4d6bfe, #2c46d4);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
}

.ds-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ds-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: #475569;
  cursor: pointer;
  transition: background 0.14s, color 0.14s;
}

.ds-icon-btn:hover {
  background: rgba(15, 23, 42, 0.07);
  color: #0f172a;
}

.ds-icon-btn.active {
  background: rgba(77, 107, 254, 0.14);
  color: #3451e8;
}

.ds-pop-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.06);
  background: #f8fafc;
  flex-shrink: 0;
}

.ds-select {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid rgba(15, 23, 42, 0.13);
  border-radius: 7px;
  background: #ffffff;
  color: #1e293b;
  font-size: 12px;
  outline: none;
  cursor: pointer;
}

.ds-select:focus {
  border-color: #4d6bfe;
  box-shadow: 0 0 0 2px rgba(77, 107, 254, 0.16);
}

.ds-pop-body {
  padding: 12px 14px;
  overflow-y: auto;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ds-source-box {
  font-size: 12px;
  line-height: 1.5;
  color: #64748b;
  background: #f8fafc;
  border: 1px solid rgba(15, 23, 42, 0.06);
  border-radius: 8px;
  padding: 7px 10px;
  max-height: 76px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.ds-reasoning-details {
  font-size: 12px;
  background: #f8fafc;
  border: 1px solid rgba(77, 107, 254, 0.18);
  border-radius: 8px;
  padding: 6px 10px;
  color: #475569;
}

.ds-reasoning-details summary {
  cursor: pointer;
  font-weight: 600;
  color: #4d6bfe;
  user-select: none;
}

.ds-reasoning-text {
  margin-top: 6px;
  white-space: pre-wrap;
  line-height: 1.5;
  max-height: 120px;
  overflow-y: auto;
}

.ds-result-box {
  font-size: 14px;
  line-height: 1.7;
  color: #0f172a;
  white-space: pre-wrap;
  word-break: break-word;
  min-height: 36px;
}

/* Structured Word Dictionary Card */
.ds-dict-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ds-dict-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ds-dict-word {
  font-size: 19px;
  font-weight: 800;
  color: #0f172a;
  letter-spacing: -0.015em;
  line-height: 1.25;
}

.ds-tts-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(77, 107, 254, 0.28);
  background: rgba(77, 107, 254, 0.09);
  color: #2945d6;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.14s ease;
  flex-shrink: 0;
}

.ds-tts-btn:hover {
  background: rgba(77, 107, 254, 0.17);
  border-color: #4d6bfe;
}

.ds-tts-btn.playing,
.ds-tts-btn.loading {
  background: linear-gradient(135deg, #4d6bfe, #3451e8);
  border-color: transparent;
  color: #ffffff;
}

.ds-tts-btn.mini {
  height: 22px;
  padding: 0 7px;
  font-size: 11px;
  gap: 3px;
}

.ds-phonetics {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ds-phonetic-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 7px;
  background: #f1f5f9;
  border: 1px solid rgba(15, 23, 42, 0.07);
  font-size: 12px;
  color: #334155;
}

.ds-phonetic-label {
  font-size: 10.5px;
  font-weight: 700;
  color: #4d6bfe;
}

.ds-phonetic-ipa {
  font-family: "Segoe UI", "Lucida Sans Unicode", "Arial Unicode MS", sans-serif;
  letter-spacing: 0.01em;
}

.ds-meanings {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ds-meaning-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 13.5px;
  line-height: 1.55;
}

.ds-pos-tag {
  display: inline-block;
  min-width: 34px;
  padding: 1px 6px;
  border-radius: 5px;
  background: rgba(77, 107, 254, 0.11);
  color: #2945d6;
  font-size: 11.5px;
  font-weight: 700;
  font-style: italic;
  text-align: center;
  flex-shrink: 0;
}

.ds-def-text {
  color: #0f172a;
}

.ds-forms-box {
  font-size: 11.5px;
  color: #64748b;
  background: #f8fafc;
  border-radius: 7px;
  padding: 5px 9px;
  border: 1px solid rgba(15, 23, 42, 0.06);
}

.ds-examples-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 8px;
  border-top: 1px dashed rgba(15, 23, 42, 0.12);
}

.ds-examples-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ds-examples-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px dashed rgba(77, 107, 254, 0.38);
  background: rgba(77, 107, 254, 0.05);
  color: #2945d6;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.14s ease;
}

.ds-examples-trigger:hover:not(:disabled) {
  background: rgba(77, 107, 254, 0.12);
  border-color: #4d6bfe;
}

.ds-examples-trigger:disabled {
  opacity: 0.7;
  cursor: wait;
}

.ds-examples-err {
  font-size: 12px;
  color: #dc2626;
}

.ds-section-label {
  font-size: 11.5px;
  font-weight: 700;
  color: #64748b;
  letter-spacing: 0.02em;
}

.ds-example-item {
  padding: 8px 10px;
  border-radius: 9px;
  background: #f8fafc;
  border: 1px solid rgba(15, 23, 42, 0.06);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ds-example-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ds-example-src {
  font-size: 12.8px;
  line-height: 1.55;
  color: #1e293b;
  flex: 1;
}

.ds-example-src mark {
  background: rgba(77, 107, 254, 0.15);
  color: #2945d6;
  padding: 0 3px;
  border-radius: 4px;
  font-weight: 600;
}

.ds-example-tr {
  font-size: 12.2px;
  line-height: 1.5;
  color: #64748b;
}

.ds-cursor {
  display: inline-block;
  width: 7px;
  height: 14px;
  margin-left: 2px;
  background: #4d6bfe;
  border-radius: 2px;
  vertical-align: -2px;
  animation: ds-blink 0.9s infinite;
}

@keyframes ds-blink {
  0%, 49% { opacity: 1; }
  50%, 100% { opacity: 0.15; }
}

.ds-error-box {
  padding: 10px 12px;
  border-radius: 9px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 13px;
  line-height: 1.55;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ds-primary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: linear-gradient(135deg, #4d6bfe, #3451e8);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  align-self: flex-start;
}

.ds-primary-btn:hover {
  filter: brightness(1.06);
}

.ds-pop-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-top: 1px solid rgba(15, 23, 42, 0.07);
  background: #f8fafc;
  font-size: 11.5px;
  color: #64748b;
  flex-shrink: 0;
}

.ds-footer-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ds-text-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 25px;
  padding: 0 8px;
  border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 6px;
  background: #ffffff;
  color: #334155;
  font-size: 11.5px;
  cursor: pointer;
  transition: all 0.12s;
}

.ds-text-btn:hover {
  border-color: #4d6bfe;
  color: #3451e8;
}

/* Floating Page-Edge Immersive Control Pill */
.ds-fab-wrap {
  position: fixed;
  right: 0;
  top: 56%;
  transform: translateY(-50%);
  z-index: 2147483645;
  display: flex;
  align-items: center;
  user-select: none;
  pointer-events: none;
  /* 允许用手指上下拖动，而不是触发页面滚动 */
  touch-action: none;
}

.ds-fab-wrap.ds-fab-dragging .ds-fab-panel {
  cursor: grabbing;
  transition: none;
}

.ds-fab-panel {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 8px 5px 6px;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-right: none;
  border-radius: 999px 0 0 999px;
  box-shadow: 0 8px 26px rgba(15, 23, 42, 0.14);
  pointer-events: auto;
  cursor: grab;
  transform: translateX(calc(100% - 40px));
  transition: transform 0.22s cubic-bezier(0.2, 0.85, 0.3, 1);
}

.ds-fab-panel.expanded {
  transform: translateX(0);
}

.ds-fab-main {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: none;
  background: linear-gradient(135deg, #4d6bfe, #3451e8);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  box-shadow: 0 3px 10px rgba(77, 107, 254, 0.38);
  position: relative;
  transition: transform 0.14s ease, filter 0.14s ease, box-shadow 0.14s ease;
}

.ds-fab-main:hover {
  filter: brightness(1.08);
  transform: scale(1.05);
}

.ds-fab-main:active {
  transform: scale(0.96);
}

.ds-fab-main.active {
  background: linear-gradient(135deg, #10b981, #059669);
  box-shadow: 0 3px 10px rgba(16, 185, 129, 0.38);
}

.ds-fab-badge {
  position: absolute;
  top: -5px;
  left: -5px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: #0f172a;
  color: #fff;
  font-size: 9.5px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ds-fab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 8px;
  border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 999px;
  background: #ffffff;
  color: #334155;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.12s;
}

.ds-fab-btn:hover {
  border-color: #4d6bfe;
  color: #3451e8;
}

.ds-fab-btn.active {
  background: rgba(77, 107, 254, 0.12);
  border-color: rgba(77, 107, 254, 0.35);
  color: #2945d6;
}

/* Toast Notification */
.ds-toast {
  position: fixed;
  right: 18px;
  bottom: 22px;
  z-index: 2147483647;
  max-width: 340px;
  padding: 11px 14px;
  border-radius: 12px;
  background: #0f172a;
  color: #f8fafc;
  font-size: 13px;
  line-height: 1.5;
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.28);
  display: flex;
  align-items: center;
  gap: 10px;
  animation: ds-pop-in 0.18s ease-out;
}

.ds-toast-action {
  padding: 4px 9px;
  border: none;
  border-radius: 6px;
  background: #4d6bfe;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

@media (prefers-color-scheme: dark) {
  .ds-popover {
    background: #111827;
    color: #f1f5f9;
    border-color: rgba(255, 255, 255, 0.12);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
  }
  .ds-pop-header {
    background: linear-gradient(135deg, rgba(77, 107, 254, 0.18), rgba(52, 81, 232, 0.06));
    border-bottom-color: rgba(255, 255, 255, 0.08);
  }
  .ds-brand { color: #93a8ff; }
  .ds-icon-btn { color: #94a3b8; }
  .ds-icon-btn:hover { background: rgba(255, 255, 255, 0.09); color: #f8fafc; }
  .ds-pop-controls, .ds-pop-footer {
    background: #0b1120;
    border-color: rgba(255, 255, 255, 0.08);
  }
  .ds-select, .ds-text-btn {
    background: #1e293b;
    border-color: rgba(255, 255, 255, 0.13);
    color: #e2e8f0;
  }
  .ds-source-box, .ds-reasoning-details {
    background: #1e293b;
    border-color: rgba(255, 255, 255, 0.08);
    color: #94a3b8;
  }
  .ds-result-box { color: #f8fafc; }
  .ds-dict-word, .ds-def-text { color: #f8fafc; }
  .ds-phonetic-pill, .ds-forms-box, .ds-example-item {
    background: #1e293b;
    border-color: rgba(255, 255, 255, 0.08);
    color: #cbd5e1;
  }
  .ds-phonetic-label, .ds-pos-tag { color: #93a8ff; background: rgba(77, 107, 254, 0.22); }
  .ds-example-src { color: #e2e8f0; }
  .ds-example-src mark { background: rgba(114, 140, 255, 0.26); color: #bfdbfe; }
  .ds-example-tr { color: #94a3b8; }
  .ds-examples-section { border-top-color: rgba(255, 255, 255, 0.12); }
  .ds-examples-trigger {
    background: rgba(77, 107, 254, 0.14);
    border-color: rgba(147, 168, 255, 0.35);
    color: #c7d2fe;
  }
  .ds-tts-btn {
    background: rgba(77, 107, 254, 0.2);
    border-color: rgba(147, 168, 255, 0.35);
    color: #c7d2fe;
  }
  .ds-error-box {
    background: rgba(127, 29, 29, 0.35);
    border-color: rgba(248, 113, 113, 0.35);
    color: #fca5a5;
  }
  .ds-fab-panel {
    background: rgba(17, 24, 39, 0.94);
    border-color: rgba(255, 255, 255, 0.14);
  }
  .ds-fab-btn {
    background: #1e293b;
    border-color: rgba(255, 255, 255, 0.13);
    color: #e2e8f0;
  }
}
`;

function ensurePageImmersiveStyles() {
  if (document.getElementById(PAGE_IMMERSIVE_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = PAGE_IMMERSIVE_STYLE_ID;
  style.textContent = PAGE_IMMERSIVE_CSS;
  (document.head || document.documentElement).appendChild(style);
}
