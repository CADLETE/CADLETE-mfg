import { useState } from 'react';
import { previewUrl } from '@cadlete/shared/api';
import { cx } from '../components';
import { PanZoomFrame } from './PanZoom';

/** Board renders are SVGs generated from customer Gerbers. They are shown
 * through <img>, where SVG scripts never execute, and served with a
 * sandboxing CSP, so a crafted file cannot run code in the page. */
export default function PcbViewer({ fileId, widthMm, heightMm }: { fileId: string; widthMm?: number | null; heightMm?: number | null }) {
  const [side, setSide] = useState<'top' | 'bottom'>('top');
  const tab = (s: 'top' | 'bottom') => (
    <button
      type="button"
      aria-pressed={side === s}
      onClick={() => setSide(s)}
      className={cx(
        'rounded px-2.5 py-1.5 font-inter text-xs font-semibold',
        side === s ? 'bg-brand-black text-white' : 'text-brand-muted hover:bg-brand-surface hover:text-brand-black',
      )}
    >
      {s === 'top' ? 'Top' : 'Bottom'}
    </button>
  );
  return (
    <PanZoomFrame
      toolbar={
        <>
          {tab('top')}
          {tab('bottom')}
        </>
      }
      footer={
        widthMm && heightMm ? (
          <div className="absolute bottom-3 left-3 rounded bg-white/90 px-2.5 py-1.5 font-inter text-xs font-semibold text-brand-black shadow-sm">
            {widthMm} × {heightMm} mm
          </div>
        ) : null
      }
    >
      {(style) => (
        <div className="absolute inset-0 flex items-center justify-center p-8" style={style}>
          <img
            src={previewUrl(fileId, side === 'top' ? 'pcb-top' : 'pcb-bottom')}
            alt={`${side === 'top' ? 'Top' : 'Bottom'} side render of the circuit board`}
            draggable={false}
            className="max-h-full max-w-full"
          />
        </div>
      )}
    </PanZoomFrame>
  );
}
