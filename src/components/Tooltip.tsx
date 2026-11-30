import React, { useState, useRef, useCallback, useLayoutEffect } from 'react';
import ReactDOM from 'react-dom';
import { useInlineFormulaString } from './InlineFormulaText';

interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  placement?: 'above' | 'below' | 'left';
}

const OFFSET = 12;

// Track whether the user has interacted via touch recently.
// A single global window listener catches all touches, including ones
// that are stopped by child handlers, so nothing slips through.
let recentTouch = false;
let recentTouchTimer: ReturnType<typeof setTimeout> | null = null;
function markRecentTouch() {
  recentTouch = true;
  if (recentTouchTimer) clearTimeout(recentTouchTimer);
  // 1 s is enough for the browser to fire its synthetic mouse events after touchend
  recentTouchTimer = setTimeout(() => { recentTouch = false; }, 1000);
}
window.addEventListener('touchstart', markRecentTouch, { passive: true, capture: true });

export function Tooltip({ content: rawContent, children, placement = 'above' }: TooltipProps) {
  const resolvedText = useInlineFormulaString(typeof rawContent === 'string' ? rawContent : undefined);
  const content = typeof rawContent === 'string' ? resolvedText : rawContent;
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const tooltipElRef = useRef<HTMLDivElement>(null);

  // After the tooltip renders, clamp it to keep it inside the viewport
  useLayoutEffect(() => {
    if (!visible || !tooltipElRef.current) return;
    const el = tooltipElRef.current;
    const rect = el.getBoundingClientRect();
    const PAD = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (rect.right > vw - PAD) {
      el.style.left = `${parseFloat(el.style.left) - (rect.right - (vw - PAD))}px`;
    } else if (rect.left < PAD) {
      el.style.left = `${parseFloat(el.style.left) + (PAD - rect.left)}px`;
    }
    if (rect.bottom > vh - PAD) {
      el.style.top = `${parseFloat(el.style.top) - (rect.bottom - (vh - PAD))}px`;
    } else if (rect.top < PAD) {
      el.style.top = `${parseFloat(el.style.top) + (PAD - rect.top)}px`;
    }
  }, [visible, coords]);

  const calcCoords = useCallback((e: React.MouseEvent) => {
    if (placement === 'below') {
      return { top: e.clientY + window.scrollY + OFFSET, left: e.clientX + window.scrollX + OFFSET };
    }
    if (placement === 'left') {
      return { top: e.clientY + window.scrollY + OFFSET, left: e.clientX + window.scrollX - OFFSET };
    }
    return { top: e.clientY + window.scrollY - OFFSET, left: e.clientX + window.scrollX + OFFSET };
  }, [placement]);

  const onMouseMove = useCallback((e: React.MouseEvent) => {
    if (recentTouch) return;
    setCoords(calcCoords(e));
  }, [calcCoords]);

  const show = useCallback((e: React.MouseEvent) => {
    if (recentTouch) return;
    setCoords(calcCoords(e));
    setVisible(true);
  }, [calcCoords]);

  const hide = useCallback(() => setVisible(false), []);

  // cloneElement keeps the child's own ref (menu anchors rely on it).
  const child = React.cloneElement(children, {
    onMouseEnter: content ? (e: React.MouseEvent) => {
      show(e);
      children.props.onMouseEnter?.(e);
    } : children.props.onMouseEnter,
    onMouseLeave: content ? (e: React.MouseEvent) => {
      hide();
      children.props.onMouseLeave?.(e);
    } : children.props.onMouseLeave,
    onMouseMove: content ? (e: React.MouseEvent) => {
      onMouseMove(e);
      children.props.onMouseMove?.(e);
    } : children.props.onMouseMove,
    onPointerDown: content ? (e: React.PointerEvent) => {
      hide();
      children.props.onPointerDown?.(e);
    } : children.props.onPointerDown,
  });

  return (
    <>
      {child}
      {visible && content && ReactDOM.createPortal(
        <div
          ref={tooltipElRef}
          style={{
            position: 'absolute',
            top: coords.top,
            left: coords.left,
            transform: placement === 'below' ? 'translateY(0)' : placement === 'left' ? 'translate(-100%, 0)' : 'translateY(-100%)',
            zIndex: 11500,
            maxWidth: '260px',
            padding: '6px 10px',
            fontSize: '0.82rem',
            lineHeight: '1.5',
            fontFamily: 'var(--font-body)',
            color: 'var(--color-paper)',
            backgroundColor: 'var(--color-ink)',
            border: '1px solid var(--color-border)',
            boxShadow: 'var(--shadow-style)',
            borderRadius: 'var(--border-radius)',
            whiteSpace: 'pre-wrap',
            pointerEvents: 'none',
          }}
          className="animate-fade-in"
        >
          {content}
        </div>,
        document.body
      )}
    </>
  );
}
