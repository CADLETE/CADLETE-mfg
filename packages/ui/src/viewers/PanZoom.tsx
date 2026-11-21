import { useCallback, useRef, useState, type ReactNode } from 'react';

/** Wheel-to-zoom (around the cursor) and drag-to-pan for 2D previews. */
export function usePanZoom() {
  const [t, setT] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const onWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    setT((s) => {
      const k = Math.min(40, Math.max(0.5, s.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      return { k, x: px - ((px - s.x) * k) / s.k, y: py - ((py - s.y) * k) / s.k };
    });
  }, []);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ox: t.x, oy: t.y };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) setT((s) => ({ ...s, x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }));
  };
  const onPointerUp = () => (drag.current = null);
  const reset = () => setT({ x: 0, y: 0, k: 1 });
  return { t, reset, handlers: { onWheel, onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } };
}

export function PanZoomFrame({
  children,
  toolbar,
  footer,
}: {
  children: (style: React.CSSProperties) => ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
}) {
  const { t, reset, handlers } = usePanZoom();
  return (
    <div
      className="relative h-full min-h-[320px] w-full touch-none select-none overflow-hidden rounded-lg bg-brand-viewer-bg"
      {...handlers}
    >
      {children({ transform: `translate(${t.x}px, ${t.y}px) scale(${t.k})`, transformOrigin: '0 0' })}
      <div className="absolute left-3 top-3 flex gap-1 rounded-md bg-white/90 p-1 shadow-sm" onPointerDown={(e) => e.stopPropagation()}>
        {toolbar}
        <button
          type="button"
          onClick={reset}
          className="rounded px-2.5 py-1.5 font-inter text-xs font-semibold text-brand-muted hover:bg-brand-surface hover:text-brand-black"
        >
          Fit
        </button>
      </div>
      {footer}
    </div>
  );
}
