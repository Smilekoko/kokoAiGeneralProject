/**
 * Computes a viewport-safe (left, top) position for the selection popover,
 * dynamically adapting as the popover's rendered height grows or shrinks.
 */
export function computePopoverPosition({
  anchor = {},
  popoverWidth = 390,
  popoverHeight = 240,
  viewportWidth = 1280,
  viewportHeight = 800,
  preferredPlacement = 'below',
  userDragged = false,
  currentLeft = 12,
  currentTop = 12,
  margin = 12,
  gap = 10
} = {}) {
  const safeMargin = Math.max(4, Number(margin) || 12);
  const safeGap = Math.max(0, Number(gap) || 10);
  const vw = Math.max(200, Number(viewportWidth) || 1280);
  const vh = Math.max(160, Number(viewportHeight) || 800);

  const w = Math.min(Math.max(120, Number(popoverWidth) || 390), Math.max(120, vw - safeMargin * 2));
  const h = Math.min(Math.max(80, Number(popoverHeight) || 240), Math.max(80, vh - safeMargin * 2));

  const maxLeft = Math.max(safeMargin, vw - safeMargin - w);
  const maxTop = Math.max(safeMargin, vh - safeMargin - h);
  const clamp = (val, min, max) => Math.min(Math.max(min, val), max);

  // If the user manually dragged the popover, preserve their placement and only clamp inside viewport
  if (userDragged) {
    return {
      left: Math.round(clamp(Number(currentLeft) || safeMargin, safeMargin, maxLeft)),
      top: Math.round(clamp(Number(currentTop) || safeMargin, safeMargin, maxTop)),
      placement: preferredPlacement === 'above' ? 'above' : 'below'
    };
  }

  const anchorLeft = Number.isFinite(anchor.left)
    ? anchor.left
    : (Number.isFinite(anchor.x) ? anchor.x : safeMargin);
  const anchorTop = Number.isFinite(anchor.top)
    ? anchor.top
    : (Number.isFinite(anchor.y) ? anchor.y : safeMargin);
  const anchorBottom = Number.isFinite(anchor.bottom)
    ? anchor.bottom
    : (Number.isFinite(anchor.y) ? anchor.y : anchorTop);

  const left = Math.round(clamp(anchorLeft, safeMargin, maxLeft));

  const spaceBelow = vh - anchorBottom - safeGap - safeMargin;
  const spaceAbove = anchorTop - safeGap - safeMargin;

  let placement = preferredPlacement === 'above' ? 'above' : 'below';
  let top;

  if (placement === 'above') {
    if (h <= spaceAbove) {
      top = anchorTop - safeGap - h;
    } else if (h <= spaceBelow) {
      placement = 'below';
      top = anchorBottom + safeGap;
    } else if (spaceAbove >= spaceBelow) {
      top = clamp(anchorTop - safeGap - h, safeMargin, maxTop);
    } else {
      placement = 'below';
      top = clamp(anchorBottom + safeGap, safeMargin, maxTop);
    }
  } else {
    if (h <= spaceBelow) {
      top = anchorBottom + safeGap;
    } else if (h <= spaceAbove) {
      placement = 'above';
      top = anchorTop - safeGap - h;
    } else if (spaceBelow >= spaceAbove) {
      top = clamp(anchorBottom + safeGap, safeMargin, maxTop);
    } else {
      placement = 'above';
      top = clamp(anchorTop - safeGap - h, safeMargin, maxTop);
    }
  }

  return {
    left,
    top: Math.round(clamp(top, safeMargin, maxTop)),
    placement
  };
}
