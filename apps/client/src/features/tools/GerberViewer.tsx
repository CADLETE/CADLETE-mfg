import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { cx, Spinner } from '@cadlete/ui';
import { ServiceIcon, SiteIcon } from '@cadlete/ui/icons';
import { usePanZoom } from '@cadlete/ui/viewers/panzoom';
import { startQuote } from '../storefront/handoff';
import { readGerbers, type Board } from './gerbers';

type State =
  | { kind: 'idle' }
  | { kind: 'reading'; name: string }
  | { kind: 'ready'; board: Board; zip: File | null; urls: { top: string; bottom: string } }
  | { kind: 'error'; message: string };

const TYPE_LABEL: Record<string, string> = {
  copper: 'Copper',
  soldermask: 'Solder mask',
  silkscreen: 'Silkscreen',
  solderpaste: 'Paste',
  drill: 'Drill',
  outline: 'Outline',
  drawing: 'Drawing',
};

/**
 * Free Gerber viewer. The ZIP (or the loose Gerber and drill files) is read in
 * this browser; nothing is uploaded unless the visitor asks for a quote.
 */
export default function GerberViewer({ portal = false }: { portal?: boolean }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [side, setSide] = useState<'top' | 'bottom'>('top');
  const [drag, setDrag] = useState(false);
  const [quoting, setQuoting] = useState<string | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const pz = usePanZoom();

  useEffect(
    () => () => {
      if (state.kind === 'ready') {
        URL.revokeObjectURL(state.urls.top);
        URL.revokeObjectURL(state.urls.bottom);
      }
    },
    [state],
  );

  async function open(list: File[]) {
    if (!list.length) return;
    setQuoteError(null);
    setState({ kind: 'reading', name: list.length === 1 ? list[0]!.name : `${list.length} files` });
    try {
      const board = await readGerbers(list);
      const url = (svg: string) => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      const zip = list.length === 1 && /\.zip$/i.test(list[0]!.name) ? list[0]! : null;
      pz.reset();
      setSide('top');
      setState({ kind: 'ready', board, zip, urls: { top: url(board.topSvg), bottom: url(board.bottomSvg) } });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : 'These files could not be read.' });
    }
  }

  async function quote(service: string, zip: File) {
    setQuoteError(null);
    try {
      await startQuote({
        service,
        files: [zip],
        cta: portal ? 'portal-gerber-viewer' : 'gerber-viewer',
        quantity: 5,
        onStatus: setQuoting,
      });
    } catch (e) {
      setQuoting(null);
      setQuoteError(e instanceof Error ? e.message : 'Could not start the quote.');
    }
  }

  const fileInput = (
    <input
      ref={input}
      type="file"
      multiple
      className="sr-only"
      id="gerber-viewer-files"
      accept=".zip,.gbr,.ger,.gtl,.gbl,.gts,.gbs,.gto,.gbo,.gtp,.gbp,.gko,.gm1,.gml,.g1,.g2,.g3,.g4,.drl,.xln,.txt,.exc,.nc,.cmp,.sol,.stc,.sts,.plc,.pls,.crc,.crs"
      onChange={(e: ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) void open(Array.from(e.target.files));
        e.target.value = '';
      }}
    />
  );

  if (state.kind === 'ready') {
    const { board, zip, urls } = state;
    const copper = board.layers.filter((l) => l.type === 'copper').length;
    return (
      <div className="space-y-4">
        {fileInput}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="overflow-hidden rounded-2xl border border-brand-border bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-border px-4 py-3">
              <div className="inline-flex rounded-lg bg-brand-surface p-1" role="group" aria-label="Board side">
                {(['top', 'bottom'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSide(s)}
                    aria-pressed={side === s}
                    className={cx(
                      'rounded-md px-4 py-1.5 font-inter text-[13px] font-semibold capitalize',
                      side === s ? 'bg-brand-black text-white' : 'text-brand-muted hover:text-brand-black',
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <p className="font-inter text-[12px] text-brand-hint">Scroll to zoom, drag to move</p>
              <button
                type="button"
                onClick={pz.reset}
                className="font-inter text-[12.5px] font-semibold text-brand-black hover:text-brand-red"
              >
                Reset view
              </button>
            </div>
            <div
              className="relative h-[min(64vh,620px)] min-h-[360px] cursor-grab touch-none overflow-hidden bg-[#1d2128] active:cursor-grabbing"
              {...pz.handlers}
            >
              <div
                className="absolute inset-0 flex items-center justify-center p-6"
                style={{ transform: `translate(${pz.t.x}px, ${pz.t.y}px) scale(${pz.t.k})`, transformOrigin: '0 0' }}
              >
                <img
                  src={side === 'top' ? urls.top : urls.bottom}
                  alt={`${side === 'top' ? 'Top' : 'Bottom'} of the board`}
                  className="h-full w-full select-none object-contain drop-shadow-[0_10px_30px_rgba(0,0,0,0.5)]"
                  draggable={false}
                />
              </div>
            </div>
          </div>

          <aside className="space-y-4">
            <div className="rounded-2xl border border-brand-border bg-white p-5">
              <p className="font-inter text-[11px] font-semibold uppercase tracking-[0.1em] text-brand-hint">Board</p>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <dt className="font-inter text-[12px] text-brand-muted">Size</dt>
                  <dd className="font-poppins text-[16px] font-bold text-brand-black">
                    {board.widthMm} × {board.heightMm} mm
                  </dd>
                </div>
                <div>
                  <dt className="font-inter text-[12px] text-brand-muted">Copper layers</dt>
                  <dd className="font-poppins text-[16px] font-bold text-brand-black">{copper}</dd>
                </div>
              </dl>
              {!board.hasOutline && (
                <p className="mt-3 rounded-lg bg-brand-warn-bg px-3 py-2 font-inter text-[12px] text-brand-warn-ink">
                  No board outline layer was found, so the size is taken from the artwork and may be larger than the board.
                </p>
              )}
              <p className="mt-4 font-inter text-[11px] font-semibold uppercase tracking-[0.1em] text-brand-hint">Layers</p>
              <ul className="mt-2 max-h-[220px] space-y-1 overflow-y-auto">
                {board.layers.map((l) => (
                  <li key={l.filename} className="flex items-center justify-between gap-2 font-inter text-[12.5px]">
                    <span className="truncate text-brand-black">{l.filename}</span>
                    <span className="shrink-0 text-brand-hint">
                      {TYPE_LABEL[l.type] ?? l.type}
                      {l.side && l.side !== 'all' ? `, ${l.side}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              {board.unidentified.length > 0 && (
                <p className="mt-3 font-inter text-[12px] text-brand-hint">Not recognized: {board.unidentified.join(', ')}</p>
              )}
            </div>

            <div className="rounded-2xl bg-brand-black p-5 text-white">
              <p className="font-poppins text-[15px] font-bold">Make these boards</p>
              {zip ? (
                <>
                  <p className="mt-1 font-inter text-[12.5px] text-white/60">The ZIP is uploaded privately when you choose.</p>
                  <div className="mt-4 grid gap-2">
                    <button
                      type="button"
                      disabled={!!quoting}
                      onClick={() => void quote('pcb-fabrication', zip)}
                      className="flex items-center justify-center gap-2 rounded-md bg-brand-red px-4 py-3 font-poppins text-[13px] font-bold hover:bg-brand-red-hover disabled:opacity-60"
                    >
                      {quoting ? <Spinner className="h-4 w-4" /> : <ServiceIcon slug="pcb-fabrication" className="h-4 w-4" />}
                      {quoting ?? 'Get a PCB fabrication price'}
                    </button>
                    <button
                      type="button"
                      disabled={!!quoting}
                      onClick={() => void quote('pcb-assembly', zip)}
                      className="flex items-center justify-center gap-2 rounded-md border border-white/20 px-4 py-3 font-poppins text-[13px] font-bold hover:border-white/50 disabled:opacity-60"
                    >
                      <ServiceIcon slug="pcb-assembly" className="h-4 w-4" />
                      Quote assembly (PCBA)
                    </button>
                  </div>
                </>
              ) : (
                <p className="mt-2 font-inter text-[12.5px] leading-relaxed text-white/70">
                  To order, put all the Gerber and drill files in one ZIP and open it here, or upload it on the{' '}
                  <a href="/pcb-fabrication/" className="font-semibold text-white underline">
                    PCB fabrication
                  </a>{' '}
                  page.
                </p>
              )}
              {quoteError && <p className="mt-3 font-inter text-[12.5px] text-red-300">{quoteError}</p>}
            </div>

            <button
              type="button"
              onClick={() => input.current?.click()}
              className="w-full rounded-md border border-brand-border bg-white px-4 py-2.5 font-poppins text-[13px] font-bold text-brand-black hover:border-brand-black"
            >
              Open other files
            </button>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div>
      {fileInput}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setDrag(false);
          void open(Array.from(e.dataTransfer.files));
        }}
        className={cx(
          'flex min-h-[380px] flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
          drag ? 'border-brand-red bg-brand-red-light/50' : 'border-brand-border bg-white',
        )}
      >
        {state.kind === 'reading' ? (
          <>
            <Spinner className="h-8 w-8 text-brand-red" />
            <p className="mt-4 font-poppins text-[16px] font-bold text-brand-black">Rendering {state.name}</p>
            <p className="mt-1 font-inter text-[13px] text-brand-muted">Drawing every layer in your browser.</p>
          </>
        ) : (
          <>
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-black text-white">
              <SiteIcon name="layers" className="h-8 w-8" />
            </span>
            <p className="mt-5 font-poppins text-[18px] font-bold text-brand-black">
              Drop a Gerber ZIP here or{' '}
              <label htmlFor="gerber-viewer-files" className="cursor-pointer text-brand-red underline underline-offset-2">
                choose files
              </label>
            </p>
            <p className="mt-2 font-inter text-[13.5px] text-brand-muted">
              RS-274X Gerbers and Excellon drill files, as a ZIP or as separate files
            </p>
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-brand-surface px-3 py-1.5 font-inter text-[12px] text-brand-muted">
              <SiteIcon name="lock" className="h-3.5 w-3.5" /> Opened on your computer. Nothing is uploaded.
            </p>
            {state.kind === 'error' && (
              <p
                role="alert"
                className="mt-5 max-w-md rounded-lg border border-brand-error-border bg-brand-red-light px-3 py-2 font-inter text-[13px] text-brand-error-ink"
              >
                {state.message}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
