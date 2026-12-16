const WHEEL_PAN_MARGIN = 80;
const DRAG_SCROLL_EDGE = 72;
const DRAG_SCROLL_SPEED = 600;

export interface VerticalContentBounds {
  top: number;
  bottom: number;
}

export function getWheelPanLimits(bounds: VerticalContentBounds | null, viewportHeight: number, scale: number) {
  const margin = Math.min(WHEEL_PAN_MARGIN, viewportHeight / 4);
  if (!bounds) return { min: -margin, max: margin };
  const top = margin - bounds.top * scale;
  const bottom = viewportHeight - margin - bounds.bottom * scale;
  return { min: Math.min(top, bottom), max: Math.max(top, bottom) };
}

export function clampWheelPan(current: number, delta: number, limits: { min: number; max: number }) {
  return Math.max(Math.min(limits.min, current), Math.min(Math.max(limits.max, current), current + delta));
}

export function getDragScrollVelocity(pointerY: number, top: number, bottom: number) {
  const edge = Math.min(DRAG_SCROLL_EDGE, (bottom - top) / 2);
  if (edge <= 0) return 0;
  if (pointerY < top + edge) return DRAG_SCROLL_SPEED * Math.min(1, (top + edge - pointerY) / edge);
  if (pointerY > bottom - edge) return -DRAG_SCROLL_SPEED * Math.min(1, (pointerY - (bottom - edge)) / edge);
  return 0;
}
