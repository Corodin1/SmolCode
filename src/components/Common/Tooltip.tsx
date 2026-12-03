import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// Shared module-level timestamp so adjacent tooltips open instantaneously
// after the user has already hovered one toolbar control (Emil Kowalski rule).
let lastTooltipClosedAt = 0;
let activeTooltipCount = 0;

interface TooltipProps {
  label: string;
  shortcut?: string;
  placement?: 'top' | 'bottom';
  children: ReactNode;
}

const EDGE_MARGIN = 8;
const TOOLTIP_GAP = 6;

export function Tooltip({
  label,
  shortcut,
  placement = 'bottom',
  children,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const tooltipRef = useRef<HTMLSpanElement | null>(null);
  const isOpenRef = useRef(false);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimer();
      if (isOpenRef.current) {
        activeTooltipCount = Math.max(0, activeTooltipCount - 1);
        lastTooltipClosedAt = Date.now();
        isOpenRef.current = false;
      }
    };
  }, []);

  const positionTooltip = useCallback(() => {
    const anchorEl = anchorRef.current;
    const tipEl = tooltipRef.current;
    if (!anchorEl || !tipEl || typeof window === 'undefined') return;

    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const anchor = anchorEl.getBoundingClientRect();
    const tip = tipEl.getBoundingClientRect();
    const tipW = tip.width || 120;
    const tipH = tip.height || 26;

    let resolvedPlacement: 'top' | 'bottom' = placement;
    if (
      placement === 'bottom' &&
      anchor.bottom + TOOLTIP_GAP + tipH > vh - EDGE_MARGIN &&
      anchor.top - TOOLTIP_GAP - tipH >= EDGE_MARGIN
    ) {
      resolvedPlacement = 'top';
    } else if (
      placement === 'top' &&
      anchor.top - TOOLTIP_GAP - tipH < EDGE_MARGIN &&
      anchor.bottom + TOOLTIP_GAP + tipH <= vh - EDGE_MARGIN
    ) {
      resolvedPlacement = 'bottom';
    }

    const rawTop =
      resolvedPlacement === 'top'
        ? anchor.top - TOOLTIP_GAP - tipH
        : anchor.bottom + TOOLTIP_GAP;
    const clampedTop = Math.max(
      EDGE_MARGIN,
      Math.min(Math.max(EDGE_MARGIN, vh - tipH - EDGE_MARGIN), rawTop),
    );

    const anchorCenterX = anchor.left + anchor.width / 2;
    const rawLeft = anchorCenterX - tipW / 2;
    const clampedLeft = Math.max(
      EDGE_MARGIN,
      Math.min(Math.max(EDGE_MARGIN, vw - tipW - EDGE_MARGIN), rawLeft),
    );

    const originX = Math.max(8, Math.min(tipW - 8, Math.round(anchorCenterX - clampedLeft)));
    const originY = resolvedPlacement === 'top' ? '100%' : '0%';

    tipEl.style.left = `${Math.round(clampedLeft)}px`;
    tipEl.style.top = `${Math.round(clampedTop)}px`;
    tipEl.style.maxWidth = `${Math.max(120, vw - EDGE_MARGIN * 2)}px`;
    tipEl.style.setProperty('--transform-origin', `${originX}px ${originY}`);
    tipEl.setAttribute('data-placement', resolvedPlacement);
  }, [placement]);

  useLayoutEffect(() => {
    if (!open) return;
    positionTooltip();
    const onViewportChange = () => positionTooltip();
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, label, shortcut, positionTooltip]);

  const handleEnter = () => {
    clearTimer();
    const recentlyOpen = activeTooltipCount > 0 || Date.now() - lastTooltipClosedAt < 600;
    if (recentlyOpen) {
      setInstant(true);
      if (!isOpenRef.current) {
        activeTooltipCount += 1;
        isOpenRef.current = true;
      }
      setOpen(true);
    } else {
      setInstant(false);
      timerRef.current = setTimeout(() => {
        if (!isOpenRef.current) {
          activeTooltipCount += 1;
          isOpenRef.current = true;
        }
        setOpen(true);
      }, 360);
    }
  };

  const handleLeave = () => {
    clearTimer();
    if (isOpenRef.current) {
      activeTooltipCount = Math.max(0, activeTooltipCount - 1);
      lastTooltipClosedAt = Date.now();
      isOpenRef.current = false;
    }
    setOpen(false);
  };

  const origin = placement === 'top' ? 'bottom center' : 'top center';
  const tooltipNode = open ? (
    <span
      ref={tooltipRef}
      role="tooltip"
      className="codex-tooltip glass-popover"
      data-placement={placement}
      data-instant={instant ? 'true' : 'false'}
      style={{ '--transform-origin': origin } as React.CSSProperties}
    >
      <span className="codex-tooltip-label">{label}</span>
      {shortcut && <kbd className="mono codex-tooltip-kbd">{shortcut}</kbd>}
    </span>
  ) : null;

  return (
    <span
      ref={anchorRef}
      className="codex-tooltip-anchor"
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onFocus={handleEnter}
      onBlur={handleLeave}
      onPointerDown={handleLeave}
    >
      {children}
      {tooltipNode && (typeof document !== 'undefined' ? createPortal(tooltipNode, document.body) : tooltipNode)}
    </span>
  );
}
