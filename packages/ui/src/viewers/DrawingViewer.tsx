import { useEffect, useState } from 'react';
import { api } from '@cadlete/shared/api';
import { Spinner } from '../components';
import { PanZoomFrame } from './PanZoom';

type Preview = {
  bbox: [number, number, number, number];
  paths: { kind: 'cut' | 'open' | 'bend' | 'etch'; closed: boolean; pts: [number, number][] }[];
};

const STROKE: Record<string, { color: string; dash?: string; label: string }> = {
  cut: { color: 'var(--black)', label: 'Cut' },
  open: { color: 'var(--red)', label: 'Open outline' },
  bend: { color: 'var(--periw)', dash: '6 4', label: 'Bend' },
  etch: { color: 'var(--hint)', dash: '2 3', label: 'Etch' },
};

export default function DrawingViewer({ fileId, sizeMm }: { fileId: string; sizeMm?: number[] }) {
  const [data, setData] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api<Preview>(`/files/${fileId}/preview/drawing2d`)
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [fileId]);

  if (failed)
    return (
      <div className="flex h-full min-h-[320px] items-center justify-center rounded-lg bg-brand-viewer-bg font-inter text-sm text-brand-muted">
        Preview unavailable.
      </div>
    );
  if (!data)
    return (
      <div className="flex h-full min-h-[320px] items-center justify-center gap-2 rounded-lg bg-brand-viewer-bg font-inter text-sm text-brand-muted">
        <Spinner /> Loading drawing
      </div>
    );

  const [x0, y0, x1, y1] = data.bbox;
  const w = Math.max(x1 - x0, 1);
  const h = Math.max(y1 - y0, 1);
  const pad = Math.max(w, h) * 0.06;
  const kinds = [...new Set(data.paths.map((p) => p.kind))];

  return (
    <PanZoomFrame
      footer={
        <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded bg-white/90 px-2.5 py-1.5 font-inter text-xs text-brand-body shadow-sm">
          {sizeMm && <span className="font-semibold text-brand-black">{sizeMm.map((v) => Number(v).toFixed(1)).join(' × ')} mm</span>}
          {kinds.map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <svg width="18" height="4" aria-hidden="true">
                <line x1="0" y1="2" x2="18" y2="2" stroke={STROKE[k]!.color} strokeWidth="2" strokeDasharray={STROKE[k]!.dash} />
              </svg>
              {STROKE[k]!.label}
            </span>
          ))}
        </div>
      }
    >
      {(style) => (
        <div className="absolute inset-0" style={style}>
          <svg
            viewBox={`${x0 - pad} ${-(y1 + pad)} ${w + 2 * pad} ${h + 2 * pad}`}
            className="h-full w-full"
            role="img"
            aria-label="2D preview of the drawing"
          >
            {/* DXF is y-up; SVG is y-down. */}
            <g transform="scale(1,-1)">
              {data.paths.map((p, i) => {
                const s = STROKE[p.kind]!;
                const pts = p.pts.map((q) => q.join(',')).join(' ');
                const common = {
                  fill: 'none',
                  stroke: s.color,
                  strokeWidth: 1.4,
                  strokeDasharray: s.dash,
                  vectorEffect: 'non-scaling-stroke' as const,
                  strokeLinejoin: 'round' as const,
                };
                return p.closed ? <polygon key={i} points={pts} {...common} /> : <polyline key={i} points={pts} {...common} />;
              })}
            </g>
          </svg>
        </div>
      )}
    </PanZoomFrame>
  );
}
