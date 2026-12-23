/**
 * 右侧悬浮翻译控制条（小侧边栏）的纵向位置计算。
 * 位置以「元素中心点占视口高度的百分比」保存（默认 56）。
 */

export const DEFAULT_FAB_TOP_PERCENT = 56;

/** 把中心点像素值限制在视口内（上下留出 margin，元素整体不超出屏幕） */
export function clampFabCenterY(centerY, { height = 0, viewportHeight = 0, margin = 8 } = {}) {
  const vh = Number(viewportHeight);
  const raw = Number(centerY);
  if (!Number.isFinite(vh) || vh <= 0) {
    return Number.isFinite(raw) ? raw : 0;
  }
  const safeMargin = Math.max(0, Number(margin) || 0);
  const half = Math.max(0, Number(height) || 0) / 2;
  const min = half + safeMargin;
  const max = Math.max(min, vh - half - safeMargin);
  if (!Number.isFinite(raw)) return min;
  return Math.min(max, Math.max(min, raw));
}

/** 中心点像素 → 视口高度百分比 */
export function centerYToPercent(centerY, viewportHeight) {
  const vh = Number(viewportHeight);
  if (!Number.isFinite(vh) || vh <= 0) return DEFAULT_FAB_TOP_PERCENT;
  const raw = Number(centerY);
  if (!Number.isFinite(raw)) return DEFAULT_FAB_TOP_PERCENT;
  return (raw / vh) * 100;
}

/** 把保存的百分比夹到合法范围；非法值回落到默认位置 */
export function clampFabTopPercent(percent, { height = 0, viewportHeight = 0, margin = 8 } = {}) {
  const raw = Number(percent);
  const vh = Number(viewportHeight);
  if (!Number.isFinite(vh) || vh <= 0) {
    if (!Number.isFinite(raw)) return DEFAULT_FAB_TOP_PERCENT;
    return Math.min(100, Math.max(0, raw));
  }
  const basePercent = Number.isFinite(raw) ? raw : DEFAULT_FAB_TOP_PERCENT;
  const centerPx = (basePercent / 100) * vh;
  return centerYToPercent(clampFabCenterY(centerPx, { height, viewportHeight: vh, margin }), vh);
}
