import { lazy, Suspense, useState } from 'react';
import type { FileDto, Issue, PartWeight } from '@cadlete/shared';
import { Pill, Spinner, Stat, cx } from '../components';
import { dims } from '@cadlete/shared';
import { downloadUrl } from '@cadlete/shared/api';

const MeshViewer = lazy(() => import('./MeshViewer'));
const DrawingViewer = lazy(() => import('./DrawingViewer'));
const PcbViewer = lazy(() => import('./PcbViewer'));
const ModelStudio = lazy(() => import('./ModelStudio'));

export function readinessPill(f: Pick<FileDto, 'status'>) {
  switch (f.status) {
    case 'QUEUED':
    case 'PROCESSING':
      return (
        <Pill>
          <Spinner className="h-3 w-3" /> Analysing
        </Pill>
      );
    case 'READY':
      return <Pill kind="good">Ready to quote</Pill>;
    case 'READY_WITH_WARNINGS':
      return <Pill kind="warn">Ready, with notes</Pill>;
    case 'REVIEW_RECOMMENDED':
      return <Pill kind="warn">Engineer check needed</Pill>;
    case 'UNABLE_TO_PROCESS':
      return <Pill kind="bad">Could not read</Pill>;
    case 'STORED':
      return <Pill>Attached for review</Pill>;
    default:
      return <Pill>{f.status}</Pill>;
  }
}

const dot: Record<Issue['severity'], string> = { error: 'bg-brand-red', warning: 'bg-brand-warn', advisory: 'bg-brand-hint' };

export function IssueList({ issues }: { issues: Issue[] }) {
  const order = { error: 0, warning: 1, advisory: 2 };
  const sorted = [...issues].sort((a, b) => order[a.severity] - order[b.severity]);
  if (!sorted.length) return null;
  return (
    <ul className="space-y-2">
      {sorted.map((i) => (
        <li key={i.code} className="flex gap-2.5 font-inter text-[13px] leading-relaxed text-brand-body">
          <span className={cx('mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full', dot[i.severity])} aria-hidden="true" />
          <span>
            <span className="sr-only">{i.severity}: </span>
            {i.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Metrics({ f }: { f: FileDto }) {
  const m = f.analysis?.metrics ?? {};
  const cat = f.format?.category;
  const items: [string, string][] = [];
  if (cat === 'mesh3d' || cat === 'brep3d') {
    items.push(['Size', dims(m.bboxMm?.size)]);
    items.push([
      'Volume',
      m.volumeMm3 != null ? `${(m.volumeMm3 / 1000).toFixed(2)} cm³${m.volumeApproximate ? ' (approx.)' : ''}` : 'Not measurable',
    ]);
    items.push(['Surface', m.surfaceAreaMm2 != null ? `${(m.surfaceAreaMm2 / 100).toFixed(1)} cm²` : '']);
    items.push([m.partCount > 1 ? 'Parts' : 'Bodies', String(m.partCount > 1 ? m.partCount : (m.bodies ?? ''))]);
    items.push(['Watertight', m.watertight ? 'Yes' : 'No']);
  } else if (cat === 'drawing2d') {
    items.push(['Size', dims(m.bboxMm?.size)]);
    items.push(['Cut length', m.cutLengthMm != null ? `${(m.cutLengthMm / 1000).toFixed(2)} m` : '']);
    items.push(['Pierces', String(m.pierceCount ?? '')]);
    items.push(['Holes', String(m.holes ?? '')]);
    items.push(['Units', m.unitsSource === 'file' ? 'From file (mm)' : 'Assumed mm']);
  } else if (cat === 'pcb') {
    items.push(['Board', m.boardWidthMm ? `${m.boardWidthMm} × ${m.boardHeightMm} mm` : 'Unknown']);
    items.push(['Copper layers', String(m.layerCount ?? '')]);
    items.push(['Drill hits', String(m.drill?.holes ?? 0)]);
    items.push(['Smallest hole', m.drill?.minMm ? `${m.drill.minMm} mm` : '-']);
    items.push(['Layers found', String(m.layers?.length ?? 0)]);
  }
  const shown = items.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {shown.map(([k, v]) => (
        <Stat key={k} label={k} value={v} />
      ))}
    </dl>
  );
}

export function Viewer({ f, height = 'h-[380px]', onExpand }: { f: FileDto; height?: string; onExpand?: () => void }) {
  const m = f.analysis?.metrics ?? {};
  const fallback = (
    <div className={cx('flex items-center justify-center gap-2 rounded-lg bg-brand-viewer-bg font-inter text-sm text-brand-muted', height)}>
      <Spinner /> Loading preview
    </div>
  );
  if (f.status === 'QUEUED' || f.status === 'PROCESSING') {
    return (
      <div className={cx('flex flex-col items-center justify-center gap-3 rounded-lg bg-brand-viewer-bg text-center', height)}>
        <Spinner className="h-6 w-6 text-brand-black" />
        <p className="font-inter text-sm text-brand-muted">Measuring your file. This usually takes a few seconds.</p>
      </div>
    );
  }
  let node: React.ReactNode = null;
  if (f.previews.includes('mesh')) node = <MeshViewer fileId={f.id} name={f.name} sizeMm={m.bboxMm?.size} onExpand={onExpand} />;
  else if (f.previews.includes('drawing2d')) node = <DrawingViewer fileId={f.id} sizeMm={m.bboxMm?.size} />;
  else if (f.previews.includes('pcb-top')) node = <PcbViewer fileId={f.id} widthMm={m.boardWidthMm} heightMm={m.boardHeightMm} />;
  if (!node) {
    return (
      <div className={cx('flex flex-col items-center justify-center gap-2 rounded-lg bg-brand-viewer-bg px-8 text-center', height)}>
        <p className="font-poppins text-sm font-semibold text-brand-black">No preview for this file</p>
        <p className="max-w-sm font-inter text-[13px] leading-relaxed text-brand-muted">
          {f.format?.note ?? 'It will be reviewed by an engineer.'}
        </p>
        <a href={downloadUrl(f.id)} className="mt-1 font-inter text-xs font-semibold text-brand-red hover:underline">
          Download original
        </a>
      </div>
    );
  }
  return (
    <div className={height}>
      <Suspense fallback={fallback}>{node}</Suspense>
    </div>
  );
}

/**
 * A file's preview, measurements and check results. 3D files open in the full
 * 3D view (model tree, explode, part specs, colours, full screen).
 */
export default function FileInspector({ f, weight }: { f: FileDto; weight?: PartWeight | null }) {
  const [studio, setStudio] = useState(false);
  return (
    <div className="space-y-4">
      <Viewer f={f} onExpand={f.previews.includes('mesh') ? () => setStudio(true) : undefined} />
      {studio && (
        <Suspense fallback={null}>
          <ModelStudio file={f} weight={weight} onClose={() => setStudio(false)} />
        </Suspense>
      )}
      {f.analysis && (
        <>
          <Metrics f={f} />
          <IssueList issues={f.analysis.issues} />
        </>
      )}
      {!f.analysis && f.statusMessage && <p className="font-inter text-[13px] text-brand-muted">{f.statusMessage}</p>}
    </div>
  );
}
