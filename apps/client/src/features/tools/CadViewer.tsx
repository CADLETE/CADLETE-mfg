import { lazy, Suspense, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import type { FileDto } from '@cadlete/shared';
import { cx, Spinner } from '@cadlete/ui';
import { ServiceIcon, SiteIcon } from '@cadlete/ui/icons';
import { readLocalModel, extOf, MODEL_EXTENSIONS, MAX_MODEL_MB, type LocalModel } from './localModel';
import { startQuote } from '../storefront/handoff';

const ModelStudio = lazy(() => import('@cadlete/ui/viewers/studio'));

/** Services a 3D part can be quoted for straight from the viewer. */
const QUOTE_FOR = [
  { slug: 'cnc-machining', label: 'CNC machining' },
  { slug: '3d-printing', label: '3D printing' },
  { slug: 'sheet-metal-fabrication', label: 'Sheet metal' },
  { slug: 'injection-molding', label: 'Injection molding' },
  { slug: 'vacuum-casting', label: 'Vacuum casting' },
  { slug: 'die-casting', label: 'Die casting' },
];
const QUOTE_FORMATS: Record<string, string[]> = {
  'cnc-machining': ['step', 'stp', 'iges', 'igs', 'stl'],
  '3d-printing': ['step', 'stp', 'iges', 'igs', 'stl', 'obj', '3mf'],
  'sheet-metal-fabrication': ['step', 'stp', 'iges', 'igs'],
  'injection-molding': ['step', 'stp', 'iges', 'igs', 'stl'],
  'vacuum-casting': ['step', 'stp', 'iges', 'igs', 'stl'],
  'die-casting': ['step', 'stp', 'iges', 'igs'],
};

type State =
  | { kind: 'idle' }
  | { kind: 'reading'; file: File }
  | { kind: 'ready'; file: File; model: LocalModel }
  | { kind: 'error'; message: string };

/**
 * Free CAD viewer. The file is read in this browser and never uploaded,
 * unless the visitor asks for a quote for it.
 */
export default function CadViewer({ portal = false }: { portal?: boolean }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [drag, setDrag] = useState(false);
  const [quoting, setQuoting] = useState<string | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function open(file: File) {
    setState({ kind: 'reading', file });
    setQuoteError(null);
    setPicker(false);
    try {
      const model = await readLocalModel(file);
      setState({ kind: 'ready', file, model });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : 'This file could not be opened.' });
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files[0];
    if (f) void open(f);
  };

  async function quote(service: string, file: File) {
    setQuoteError(null);
    try {
      await startQuote({ service, files: [file], cta: portal ? 'portal-cad-viewer' : 'cad-viewer', onStatus: setQuoting });
    } catch (e) {
      setQuoting(null);
      setQuoteError(e instanceof Error ? e.message : 'Could not start the quote.');
    }
  }

  const picker_ = (
    <input
      ref={input}
      type="file"
      className="sr-only"
      id="cad-viewer-file"
      accept={MODEL_EXTENSIONS.map((e) => `.${e}`).join(',')}
      onChange={(e: ChangeEvent<HTMLInputElement>) => {
        const f = e.target.files?.[0];
        if (f) void open(f);
        e.target.value = '';
      }}
    />
  );

  if (state.kind === 'ready') {
    const { file, model } = state;
    const stub = {
      id: `local:${file.name}:${file.size}:${file.lastModified}`,
      name: file.name,
      extension: extOf(file.name),
      sizeBytes: file.size,
      status: 'READY',
      format: { key: extOf(file.name), label: model.formatLabel, category: 'mesh3d' },
      analysis: { metrics: model.metrics, issues: [] },
    } as unknown as FileDto;
    const ext = extOf(file.name);
    const services = QUOTE_FOR.filter((s) => QUOTE_FORMATS[s.slug]!.includes(ext));
    return (
      <div className="space-y-4">
        {picker_}
        <div className="flex flex-col gap-3 rounded-2xl border border-brand-border bg-white p-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <p className="truncate font-poppins text-[15px] font-bold text-brand-black">{file.name}</p>
            <p className="mt-0.5 font-inter text-[12.5px] text-brand-muted">
              {model.formatLabel} · {model.parts} {model.parts === 1 ? 'part' : 'parts'} · {model.triangles.toLocaleString('en-US')}{' '}
              triangles · opened in your browser, not uploaded
            </p>
            {model.unitsNote && <p className="mt-1 font-inter text-[12px] text-brand-warn">{model.unitsNote}</p>}
          </div>
          <div className="relative flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => input.current?.click()}
              className="inline-flex items-center gap-2 rounded-md border border-brand-border px-4 py-2.5 font-poppins text-[13px] font-bold text-brand-black hover:border-brand-black"
            >
              Open another file
            </button>
            <button
              type="button"
              onClick={() => setPicker((p) => !p)}
              aria-expanded={picker}
              disabled={!!quoting}
              className="inline-flex items-center gap-2 rounded-md bg-brand-red px-4 py-2.5 font-poppins text-[13px] font-bold text-white hover:bg-brand-red-hover disabled:opacity-60"
            >
              {quoting ? <Spinner className="h-4 w-4" /> : <SiteIcon name="upload" className="h-4 w-4" strokeWidth={2} />}
              {quoting ?? 'Get a quote for this part'}
            </button>
            {picker && !quoting && (
              <div className="absolute right-0 top-full z-20 mt-2 w-[280px] rounded-xl border border-brand-border bg-white p-2 shadow-xl">
                <p className="px-2 pb-1 pt-1 font-inter text-[11px] font-semibold uppercase tracking-[0.1em] text-brand-hint">
                  Make it with
                </p>
                {services.map((s) => (
                  <button
                    key={s.slug}
                    type="button"
                    onClick={() => void quote(s.slug, file)}
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left font-inter text-[14px] text-brand-black hover:bg-brand-surface"
                  >
                    <ServiceIcon slug={s.slug} className="h-5 w-5 text-brand-red" />
                    {s.label}
                  </button>
                ))}
                <p className="px-2 pb-1 pt-2 font-inter text-[11.5px] leading-snug text-brand-hint">
                  The file is uploaded privately when you choose a service.
                </p>
              </div>
            )}
          </div>
        </div>
        {quoteError && (
          <p
            role="alert"
            className="rounded-lg border border-brand-error-border bg-brand-red-light px-3 py-2 font-inter text-[13px] text-brand-error-ink"
          >
            {quoteError}
          </p>
        )}
        <Suspense
          fallback={
            <div className="flex h-[560px] items-center justify-center rounded-2xl border border-brand-border bg-white">
              <Spinner className="h-6 w-6 text-brand-hint" />
            </div>
          }
        >
          <ModelStudio key={stub.id} file={stub} buffer={model.buffer} inline onClose={() => setState({ kind: 'idle' })} />
        </Suspense>
      </div>
    );
  }

  return (
    <div>
      {picker_}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        className={cx(
          'flex min-h-[380px] flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
          drag ? 'border-brand-red bg-brand-red-light/50' : 'border-brand-border bg-white',
        )}
      >
        {state.kind === 'reading' ? (
          <>
            <Spinner className="h-8 w-8 text-brand-red" />
            <p className="mt-4 font-poppins text-[16px] font-bold text-brand-black">Opening {state.file.name}</p>
            <p className="mt-1 font-inter text-[13px] text-brand-muted">
              {/\.(step|stp|iges|igs)$/i.test(state.file.name)
                ? 'Reading the solid model with OpenCASCADE in your browser. Large assemblies take a little longer.'
                : 'Reading the mesh in your browser.'}
            </p>
          </>
        ) : (
          <>
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-black text-white">
              <SiteIcon name="cube" className="h-8 w-8" />
            </span>
            <p className="mt-5 font-poppins text-[18px] font-bold text-brand-black">
              Drop a 3D file here or{' '}
              <label htmlFor="cad-viewer-file" className="cursor-pointer text-brand-red underline underline-offset-2">
                choose one
              </label>
            </p>
            <p className="mt-2 font-inter text-[13.5px] text-brand-muted">STEP, IGES, STL, OBJ or 3MF, up to {MAX_MODEL_MB} MB</p>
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
