import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { bytes, dims, formatWeight, type FileDto, type PartWeight } from '@cadlete/shared';
import { fetchBinary } from '@cadlete/shared/api';
import { Spinner, cx } from '../components';
import { BrandCube } from '../brand';
import { PartWeightCard } from '../weight';
import { decodeCdm, partStats, type PartStats } from './cdm';

/**
 * The full 3D view of a part file: a model tree on the left, the model in the
 * middle (orbit, standard views, wireframe, measure, explode), every spec of
 * the selected part on the right, and a colour palette whose swatches can be
 * dragged onto parts. Colours are a viewing aid: they are remembered in this
 * browser for this file and never change the uploaded file.
 */

type View = 'iso' | 'front' | 'top' | 'right';
type Swatch = { name: string; hex: string; metal?: boolean; clear?: boolean };

export const PALETTE: Swatch[] = [
  { name: 'Black', hex: '#1c1c1e' },
  { name: 'Graphite', hex: '#3f444b' },
  { name: 'Grey', hex: '#8a9099' },
  { name: 'White', hex: '#f3f3f1' },
  { name: 'Ivory', hex: '#e6dcc4' },
  { name: 'Red', hex: '#e8251a' },
  { name: 'Orange', hex: '#f08a24' },
  { name: 'Yellow', hex: '#f2c230' },
  { name: 'Green', hex: '#3a9a5c' },
  { name: 'Blue', hex: '#2f6fd6' },
  { name: 'Navy', hex: '#1f3a68' },
  { name: 'Purple', hex: '#7a4bc2' },
  { name: 'Silver', hex: '#c9ced6', metal: true },
  { name: 'Brass', hex: '#b8964c', metal: true },
  { name: 'Copper', hex: '#b87333', metal: true },
  { name: 'Clear', hex: '#cfe4f2', clear: true },
];
const DRAG_TYPE = 'application/x-cadlete-colour';
const swatchOf = (hex: string) => PALETTE.find((p) => p.hex === hex) ?? { name: 'Custom', hex };

type PartRow = { name: string; visible: boolean; colour: string | null; stats: PartStats; watertight: boolean | null };

type StudioApi = {
  setView: (v: View) => void;
  fit: () => void;
  setWire: (on: boolean) => void;
  setMeasure: (on: boolean) => void;
  setVisible: (i: number, on: boolean) => void;
  setColour: (i: number, hex: string | null) => void;
  select: (i: number | null) => void;
  hover: (i: number | null) => void;
  explode: (f: number) => void;
  pick: (clientX: number, clientY: number) => number | null;
};

const storageKey = (fileId: string) => `cadlete:model-colours:${fileId}`;
function loadColours(fileId: string): Record<number, string> {
  try {
    return JSON.parse(localStorage.getItem(storageKey(fileId)) ?? '{}') as Record<number, string>;
  } catch {
    return {};
  }
}
function saveColours(fileId: string, colours: Record<number, string>) {
  try {
    if (Object.keys(colours).length) localStorage.setItem(storageKey(fileId), JSON.stringify(colours));
    else localStorage.removeItem(storageKey(fileId));
  } catch {
    // Storage is a convenience only.
  }
}

const css = (name: string, fallback: string) =>
  (typeof window !== 'undefined' && getComputedStyle(document.documentElement).getPropertyValue(name).trim()) || fallback;

const n = (v: number, d = 2) => v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });

function Icon({ d, className = 'h-4 w-4' }: { d: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}
const I = {
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff:
    'M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
  cube: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10',
  layers: 'M12 3 2 8l10 5 10-5zM2 13l10 5 10-5M2 17.5l10 5 10-5',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  exitFull: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  close: 'M6 6l12 12M18 6 6 18',
  fit: 'M3 8V3h5M21 8V3h-5M3 16v5h5M21 16v5h-5M9 9h6v6H9z',
  ruler: 'M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  wire: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5M12 12l9-5M12 12v10M7.5 4.5l9 5M16.5 4.5l-9 5',
  reset: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',
};

export default function ModelStudio({
  file,
  weight,
  onClose,
  buffer,
  inline = false,
}: {
  file: FileDto;
  weight?: PartWeight | null;
  onClose: () => void;
  /** A CDM1 mesh already in memory (the free viewer parses files in the browser); otherwise it is fetched. */
  buffer?: ArrayBuffer;
  /** Render in the page instead of as a full-window dialog. */
  inline?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<StudioApi | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [parts, setParts] = useState<PartRow[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [wire, setWire] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [distance, setDistance] = useState<number | null>(null);
  const [explode, setExplode] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState('');
  const [custom, setCustom] = useState('#e8251a');
  const [panel, setPanel] = useState<'tree' | 'info'>('info');
  const m = file.analysis?.metrics ?? {};

  // Load the preview and build the scene.
  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      try {
        const [THREE, { OrbitControls }, { toCreasedNormals }, buf] = await Promise.all([
          import('three'),
          import('three/examples/jsm/controls/OrbitControls.js'),
          import('three/examples/jsm/utils/BufferGeometryUtils.js'),
          buffer ?? fetchBinary(`/files/${file.id}/preview/mesh`),
        ]);
        if (disposed || !host.current) return;
        const { header, positions, indices, triangles } = decodeCdm(buf);
        const el = host.current;
        const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(el.clientWidth, el.clientHeight);
        renderer.domElement.setAttribute('role', 'img');
        renderer.domElement.setAttribute('aria-label', `3D model of ${file.name}`);
        renderer.domElement.style.touchAction = 'none';
        el.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(css('--viewer-bg', '#F3F4F6'));
        scene.add(new THREE.HemisphereLight(0xffffff, css('--hint', '#888888'), 1.5));
        const key = new THREE.DirectionalLight(0xffffff, 1.7);
        key.position.set(1, -1.4, 2);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0xffffff, 0.8);
        rim.position.set(-1.5, 1, -0.5);
        scene.add(rim);

        const big = triangles > 400_000;
        const partColour = css('--part', '#4B5563');
        const red = css('--red', '#E8251A');
        const edgeMaterial = new THREE.LineBasicMaterial({ color: css('--black', '#111111'), transparent: true, opacity: 0.5 });
        const edgeSelected = new THREE.LineBasicMaterial({ color: red });
        const group = new THREE.Group();
        const meshes: any[] = [];
        const edges: any[] = [];
        const stats = header.parts.map((p) => partStats(positions, indices, p));
        // Explode moves each part away from the middle of the assembly, from its own centre.
        const centres = stats.map((st) => new THREE.Vector3(...st.centreMm));
        for (const p of header.parts) {
          let g = new THREE.BufferGeometry();
          g.setAttribute(
            'position',
            new THREE.BufferAttribute(positions.subarray(p.vertexOffset * 3, (p.vertexOffset + p.vertexCount) * 3), 3),
          );
          g.setIndex(new THREE.BufferAttribute(indices.subarray(p.indexOffset, p.indexOffset + p.indexCount), 1));
          if (big) g.computeVertexNormals();
          else g = toCreasedNormals(g, Math.PI / 6);
          g.computeBoundingBox();
          const material = new THREE.MeshStandardMaterial({
            color: partColour,
            metalness: 0.15,
            roughness: 0.55,
            flatShading: big,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          });
          const mesh = new THREE.Mesh(g, material);
          mesh.name = p.name;
          let line = null;
          if (!big && p.indexCount / 3 < 250_000) {
            line = new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), edgeMaterial);
            mesh.add(line);
          }
          edges.push(line);
          group.add(mesh);
          meshes.push(mesh);
        }
        scene.add(group);

        const box = new THREE.Box3().setFromObject(group);
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const size = box.getSize(new THREE.Vector3());
        const grid = new THREE.GridHelper(Math.max(size.x, size.y) * 2.4 || 10, 24, css('--hint', '#888888'), css('--border', '#E8E8E8'));
        grid.rotation.x = Math.PI / 2; // CAD files are Z-up
        grid.position.set(sphere.center.x, sphere.center.y, box.min.z - 0.001);
        scene.add(grid);

        const camera = new THREE.PerspectiveCamera(
          32,
          el.clientWidth / Math.max(1, el.clientHeight),
          sphere.radius / 100,
          sphere.radius * 200,
        );
        camera.up.set(0, 0, 1);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.12;
        controls.target.copy(sphere.center);

        const dirs: Record<View, [number, number, number]> = {
          iso: [1, -1.15, 0.85],
          front: [0, -1, 0],
          top: [0, 0.0001, 1],
          right: [1, 0, 0],
        };
        const frame = (v: View, target: InstanceType<typeof THREE.Sphere>) => {
          const d = new THREE.Vector3(...dirs[v]).normalize();
          const dist = (target.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.08;
          camera.position.copy(target.center).addScaledVector(d, dist);
          controls.target.copy(target.center);
          controls.update();
        };
        const visibleSphere = () => {
          const b = new THREE.Box3();
          for (const mesh of meshes) if (mesh.visible) b.expandByObject(mesh);
          return b.isEmpty() ? sphere : b.getBoundingSphere(new THREE.Sphere());
        };
        const setView = (v: View) => {
          frame(v, visibleSphere());
        };
        // Zooms to the visible parts from the angle the user is looking from now.
        const fitHere = () => {
          const target = visibleSphere();
          const d = camera.position.clone().sub(controls.target).normalize();
          const dist = (target.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.08;
          camera.position.copy(target.center).addScaledVector(d, dist);
          controls.target.copy(target.center);
          controls.update();
        };
        setView('iso');

        // Selection, hover and colours live on each part's own material.
        let selectedIdx: number | null = null;
        let hoverIdx: number | null = null;
        const paint = () => {
          meshes.forEach((mesh, i) => {
            const on = i === selectedIdx;
            const hot = i === hoverIdx;
            mesh.material.emissive.set(hot ? red : on ? red : 0x000000);
            mesh.material.emissiveIntensity = hot ? 0.35 : on ? 0.18 : 0;
            if (edges[i]) edges[i].material = on ? edgeSelected : edgeMaterial;
          });
        };
        const setColour = (i: number, hex: string | null) => {
          const mesh = meshes[i];
          if (!mesh) return;
          const sw = hex ? swatchOf(hex) : null;
          mesh.material.color.set(hex ?? partColour);
          mesh.material.metalness = sw && 'metal' in sw && sw.metal ? 0.65 : 0.15;
          mesh.material.roughness = sw && 'metal' in sw && sw.metal ? 0.32 : 0.55;
          const clear = !!(sw && 'clear' in sw && sw.clear);
          mesh.material.transparent = clear;
          mesh.material.opacity = clear ? 0.38 : 1;
          mesh.material.depthWrite = !clear;
          mesh.material.needsUpdate = true;
        };

        const assemblyCentre = sphere.center.clone();
        const explodeTo = (f: number) => {
          meshes.forEach((mesh, i) => {
            // A strong spread, so parts nested inside others (a PCB in a housing) come out too.
            const off = centres[i]!.clone()
              .sub(assemblyCentre)
              .multiplyScalar(f * 3);
            mesh.position.copy(off);
          });
          // The floor follows the lowest part.
          const now = new THREE.Box3().setFromObject(group);
          if (!now.isEmpty()) grid.position.z = now.min.z - 0.001;
        };

        const raycaster = new THREE.Raycaster();
        const ndc = (x: number, y: number) => {
          const r = renderer.domElement.getBoundingClientRect();
          return new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
        };
        const pickAt = (x: number, y: number) => {
          raycaster.setFromCamera(ndc(x, y), camera);
          const hit = raycaster.intersectObjects(
            meshes.filter((mm) => mm.visible),
            false,
          )[0];
          return hit ? meshes.indexOf(hit.object) : null;
        };

        // Point-to-point measuring.
        const marks = new THREE.Group();
        scene.add(marks);
        let measureOn = false;
        let picked: InstanceType<typeof THREE.Vector3>[] = [];
        const dot = (p: InstanceType<typeof THREE.Vector3>) => {
          const s = new THREE.Mesh(new THREE.SphereGeometry(sphere.radius / 90, 12, 12), new THREE.MeshBasicMaterial({ color: red }));
          s.position.copy(p);
          marks.add(s);
        };
        let downAt: { x: number; y: number } | null = null;
        const onDown = (e: PointerEvent) => (downAt = { x: e.clientX, y: e.clientY });
        const onUp = (e: PointerEvent) => {
          if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;
          if (!measureOn) {
            const i = pickAt(e.clientX, e.clientY);
            selectedIdx = i;
            paint();
            setSelected(i);
            return;
          }
          raycaster.setFromCamera(ndc(e.clientX, e.clientY), camera);
          const hit = raycaster.intersectObjects(
            meshes.filter((mm) => mm.visible),
            false,
          )[0];
          if (!hit) return;
          if (picked.length === 2) {
            picked = [];
            marks.clear();
            setDistance(null);
          }
          picked.push(hit.point.clone());
          dot(hit.point);
          if (picked.length === 2) {
            marks.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(picked), new THREE.LineBasicMaterial({ color: red })));
            setDistance(picked[0]!.distanceTo(picked[1]!));
          }
        };
        renderer.domElement.addEventListener('pointerdown', onDown);
        renderer.domElement.addEventListener('pointerup', onUp);

        const ro = new ResizeObserver(() => {
          const w = el.clientWidth;
          const h = el.clientHeight;
          if (!w || !h) return;
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        });
        ro.observe(el);
        renderer.setAnimationLoop(() => {
          controls.update();
          renderer.render(scene, camera);
        });

        // Colours remembered from an earlier visit to this file.
        const saved = loadColours(file.id);
        for (const [i, hex] of Object.entries(saved)) setColour(Number(i), hex);

        const known = Array.isArray(m.parts) ? (m.parts as { name: string; watertight?: boolean }[]) : [];
        setParts(
          header.parts.map((p, i) => ({
            name: p.name || `Part ${i + 1}`,
            visible: true,
            colour: saved[i] ?? null,
            stats: stats[i]!,
            // The server's per-part check, when its list lines up with the preview.
            watertight:
              known[i]?.name === p.name && typeof known[i]?.watertight === 'boolean'
                ? known[i]!.watertight!
                : header.parts.length === 1 && typeof m.watertight === 'boolean'
                  ? m.watertight
                  : null,
          })),
        );

        api.current = {
          setView,
          fit: fitHere,
          setWire: (on) => meshes.forEach((mesh) => (mesh.material.wireframe = on)),
          setMeasure: (on) => {
            measureOn = on;
            picked = [];
            marks.clear();
            setDistance(null);
            renderer.domElement.style.cursor = on ? 'crosshair' : '';
          },
          setVisible: (i, on) => {
            if (meshes[i]) meshes[i].visible = on;
          },
          setColour,
          select: (i) => {
            selectedIdx = i;
            paint();
          },
          hover: (i) => {
            if (i === hoverIdx) return;
            hoverIdx = i;
            paint();
          },
          explode: explodeTo,
          pick: pickAt,
        };
        setState('ready');

        cleanup = () => {
          renderer.setAnimationLoop(null);
          ro.disconnect();
          controls.dispose();
          renderer.domElement.removeEventListener('pointerdown', onDown);
          renderer.domElement.removeEventListener('pointerup', onUp);
          scene.traverse((o: any) => {
            o.geometry?.dispose?.();
            if (o.material && o.material !== edgeMaterial && o.material !== edgeSelected) o.material.dispose?.();
          });
          edgeMaterial.dispose();
          edgeSelected.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
      } catch {
        if (!disposed) setState('error');
      }
    })();
    return () => {
      disposed = true;
      cleanup();
      api.current = null;
    };
    // The scene is built once per file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  // Escape closes the view (the browser leaves full screen first on its own).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement && !inline) onClose();
    };
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    const overflow = document.body.style.overflow;
    if (!inline) document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
      document.body.style.overflow = overflow;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, [onClose, inline]);

  const select = useCallback((i: number | null) => {
    setSelected(i);
    api.current?.select(i);
    if (i !== null) setPanel('info');
  }, []);

  const colour = useCallback(
    (targets: number[], hex: string | null) => {
      setParts((ps) => {
        const next = ps.map((p, i) => (targets.includes(i) ? { ...p, colour: hex } : p));
        saveColours(file.id, Object.fromEntries(next.flatMap((p, i) => (p.colour ? [[i, p.colour]] : []))));
        return next;
      });
      for (const i of targets) api.current?.setColour(i, hex);
    },
    [file.id],
  );

  const toggleVisible = (i: number) => {
    const on = !parts[i]!.visible;
    api.current?.setVisible(i, on);
    setParts((ps) => ps.map((p, j) => (j === i ? { ...p, visible: on } : p)));
  };
  const showAll = () => {
    parts.forEach((_, i) => api.current?.setVisible(i, true));
    setParts((ps) => ps.map((p) => ({ ...p, visible: true })));
  };
  const isolate = (i: number) => {
    parts.forEach((_, j) => api.current?.setVisible(j, j === i));
    setParts((ps) => ps.map((p, j) => ({ ...p, visible: j === i })));
    setTimeout(() => api.current?.fit(), 0);
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch {
      // Some browsers refuse full screen inside frames; the view still fills the window.
    }
  };

  // Drag and drop of colours onto the model.
  const dropTargets = (e: DragEvent) => {
    const i = api.current?.pick(e.clientX, e.clientY) ?? null;
    if (i !== null) return [i];
    if (selected !== null) return [selected];
    return parts.map((_, j) => j);
  };
  const onCanvasDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    api.current?.hover(api.current.pick(e.clientX, e.clientY));
  };
  const onCanvasDrop = (e: DragEvent<HTMLDivElement>) => {
    const hex = e.dataTransfer.getData(DRAG_TYPE);
    api.current?.hover(null);
    setDragging(false);
    if (!hex) return;
    e.preventDefault();
    colour(dropTargets(e), hex);
  };

  const totalVolume = useMemo(() => parts.reduce((s, p) => s + p.stats.volumeMm3, 0), [parts]);
  const part = selected !== null ? parts[selected] : null;
  const partGrams = part && weight?.ok && totalVolume > 0 ? (weight.gramsEach * part.stats.volumeMm3) / totalVolume : null;
  const shown = parts.map((p, i) => ({ p, i })).filter(({ p }) => !query || p.name.toLowerCase().includes(query.toLowerCase()));
  const multi = parts.length > 1;

  const tool =
    'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-inter text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-white';
  const off = 'text-white/70 hover:bg-white/10 hover:text-white';
  const onCls = 'bg-brand-red text-white';

  const tree = (
    <section aria-label="Model tree" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <h2 className="font-inter text-[11px] font-bold uppercase tracking-[0.12em] text-brand-hint">Model tree</h2>
        {parts.some((p) => !p.visible) && (
          <button type="button" onClick={showAll} className="font-inter text-xs font-semibold text-brand-red hover:underline">
            Show all
          </button>
        )}
      </div>
      {parts.length > 8 && (
        <div className="px-4 pb-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a part"
            aria-label="Find a part"
            className="w-full rounded-md border border-brand-border px-2.5 py-1.5 font-inter text-[13px] outline-none focus:border-brand-black"
          />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <button
          type="button"
          onClick={() => select(null)}
          className={cx(
            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-inter text-[13px] font-semibold',
            selected === null ? 'bg-brand-red-light text-brand-black' : 'text-brand-black hover:bg-brand-surface',
          )}
        >
          <Icon d={multi ? I.layers : I.cube} className="h-4 w-4 shrink-0 text-brand-red" />
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <span className="shrink-0 font-normal text-brand-hint">{parts.length}</span>
        </button>
        <ul className="mt-0.5 border-l border-brand-border pl-2 ml-3.5" role="list">
          {shown.map(({ p, i }) => (
            <li
              key={i}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                api.current?.hover(i);
              }}
              onDragLeave={() => api.current?.hover(null)}
              onDrop={(e) => {
                const hex = e.dataTransfer.getData(DRAG_TYPE);
                api.current?.hover(null);
                setDragging(false);
                if (hex) {
                  e.preventDefault();
                  colour([i], hex);
                }
              }}
              className={cx(
                'group flex items-center gap-1 rounded-md pr-1',
                selected === i ? 'bg-brand-red-light' : 'hover:bg-brand-surface',
              )}
            >
              <button
                type="button"
                onClick={() => select(selected === i ? null : i)}
                onMouseEnter={() => api.current?.hover(i)}
                onMouseLeave={() => api.current?.hover(null)}
                aria-pressed={selected === i}
                className={cx(
                  'flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left font-inter text-[13px]',
                  p.visible ? 'text-brand-body' : 'text-brand-hint line-through',
                )}
              >
                <span
                  className="h-3 w-3 shrink-0 rounded-sm border border-black/10"
                  style={{ background: p.colour ?? 'var(--part, #4B5563)' }}
                  aria-hidden="true"
                />
                <span className="truncate">{p.name}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleVisible(i)}
                aria-label={p.visible ? `Hide ${p.name}` : `Show ${p.name}`}
                className="rounded p-1 text-brand-hint hover:text-brand-black"
              >
                <Icon d={p.visible ? I.eye : I.eyeOff} className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );

  const palette = (
    <section aria-label="Colours" className="border-t border-brand-border px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-inter text-[11px] font-bold uppercase tracking-[0.12em] text-brand-hint">Colours</h2>
        {parts.some((p) => p.colour) && (
          <button
            type="button"
            onClick={() =>
              colour(
                parts.map((_, i) => i),
                null,
              )
            }
            className="font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
          >
            Reset
          </button>
        )}
      </div>
      <p className="mt-1 font-inter text-[12px] leading-snug text-brand-muted">
        Drag a colour onto a part, or select a part and click a colour.
      </p>
      <div className="mt-3 grid grid-cols-8 gap-1.5">
        {PALETTE.map((s) => (
          <button
            key={s.name}
            type="button"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_TYPE, s.hex);
              e.dataTransfer.effectAllowed = 'copy';
              setDragging(true);
            }}
            onDragEnd={() => {
              setDragging(false);
              api.current?.hover(null);
            }}
            onClick={() => colour(selected !== null ? [selected] : parts.map((_, i) => i), s.hex)}
            title={`${s.name}${selected !== null ? ` for ${parts[selected]?.name}` : ' for the whole model'}`}
            aria-label={`${s.name}${selected !== null ? ` for ${parts[selected]?.name}` : ' for the whole model'}`}
            className={cx(
              'aspect-square cursor-grab rounded-md border border-black/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] transition-transform hover:scale-110 active:cursor-grabbing',
              s.clear && 'bg-[linear-gradient(135deg,transparent_45%,rgba(0,0,0,0.25)_45%,rgba(0,0,0,0.25)_55%,transparent_55%)]',
            )}
            style={{ backgroundColor: s.hex }}
          />
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <label className="flex flex-1 items-center gap-2 font-inter text-[12px] text-brand-muted">
          <input
            type="color"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            className="h-7 w-9 cursor-pointer rounded border border-brand-border bg-transparent p-0.5"
            aria-label="Custom colour"
          />
          Custom
        </label>
        <button
          type="button"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, custom);
            setDragging(true);
          }}
          onDragEnd={() => setDragging(false)}
          onClick={() => colour(selected !== null ? [selected] : parts.map((_, i) => i), custom)}
          className="rounded-md border border-brand-border px-2.5 py-1 font-inter text-xs font-semibold text-brand-black hover:border-brand-black"
        >
          Apply
        </button>
      </div>
      <p className="mt-2 font-inter text-[11px] leading-snug text-brand-hint">
        A viewing aid, kept in this browser. Your uploaded file is not changed.
      </p>
    </section>
  );

  const spec = (label: string, value: ReactNode) =>
    value === '' || value === null || value === undefined ? null : (
      <div key={label} className="flex items-baseline justify-between gap-4 border-b border-brand-border/70 py-2">
        <dt className="font-inter text-[12px] text-brand-muted">{label}</dt>
        <dd className="text-right font-inter text-[13px] font-semibold text-brand-black tabular-nums">{value}</dd>
      </div>
    );

  const info = (
    <section aria-label="Part information" className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      {part ? (
        <>
          <p className="font-inter text-[11px] font-bold uppercase tracking-[0.12em] text-brand-red">
            Part {selected! + 1} of {parts.length}
          </p>
          <h2 className="mt-1 break-words font-poppins text-[18px] font-bold leading-snug text-brand-black">{part.name}</h2>
          <dl className="mt-3">
            {spec('Size (X × Y × Z)', `${part.stats.sizeMm.map((v) => n(v, 1)).join(' × ')} mm`)}
            {spec('Volume', `${n(part.stats.volumeMm3 / 1000)} cm³`)}
            {spec('Surface area', `${n(part.stats.surfaceMm2 / 100, 1)} cm²`)}
            {spec('Triangles', part.stats.triangles.toLocaleString('en-GB'))}
            {spec('Closed (watertight)', part.watertight === null ? '' : part.watertight ? 'Yes' : 'No')}
            {spec('Share of the model', totalVolume > 0 ? `${n((part.stats.volumeMm3 / totalVolume) * 100, 1)}% by volume` : '')}
            {spec('Weight', partGrams !== null && weight?.ok ? `≈ ${formatWeight(partGrams)} in ${weight.material}` : '')}
            {spec(
              'Colour',
              part.colour ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm border border-black/10" style={{ background: part.colour }} aria-hidden="true" />
                  {swatchOf(part.colour).name}
                </span>
              ) : (
                'Default'
              ),
            )}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            {multi && (
              <button
                type="button"
                onClick={() => isolate(selected!)}
                className="rounded-md bg-brand-black px-3 py-1.5 font-inter text-xs font-semibold text-white hover:bg-brand-dark-hover"
              >
                Show only this part
              </button>
            )}
            <button
              type="button"
              onClick={() => toggleVisible(selected!)}
              className="rounded-md border border-brand-border px-3 py-1.5 font-inter text-xs font-semibold text-brand-black hover:border-brand-black"
            >
              {part.visible ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              onClick={() => select(null)}
              className="rounded-md px-3 py-1.5 font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
            >
              Whole model
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="font-inter text-[11px] font-bold uppercase tracking-[0.12em] text-brand-red">{multi ? 'Assembly' : 'Part'}</p>
          <h2 className="mt-1 break-words font-poppins text-[18px] font-bold leading-snug text-brand-black">{file.name}</h2>
          <dl className="mt-3">
            {spec('Format', file.format?.label ?? file.extension.toUpperCase())}
            {spec('File size', bytes(file.sizeBytes))}
            {spec(
              'Units',
              m.unitsSource === 'file' ? 'Millimetres, from the file' : m.unitsSource === 'assumed' ? 'Read as millimetres' : '',
            )}
            {spec('Size (X × Y × Z)', Array.isArray(m.bboxMm?.size) ? `${dims(m.bboxMm.size)}` : '')}
            {spec(
              'Volume',
              m.volumeMm3 != null ? `${n(m.volumeMm3 / 1000)} cm³${m.volumeApproximate ? ' (approx.)' : ''}` : 'Not measurable',
            )}
            {spec('Surface area', m.surfaceAreaMm2 != null ? `${n(m.surfaceAreaMm2 / 100, 1)} cm²` : '')}
            {spec('Parts', parts.length ? parts.length.toLocaleString('en-GB') : '')}
            {spec('Bodies', m.bodies != null ? String(m.bodies) : '')}
            {spec('Triangles', m.triangles != null ? Number(m.triangles).toLocaleString('en-GB') : '')}
            {spec('Closed (watertight)', typeof m.watertight === 'boolean' ? (m.watertight ? 'Yes' : 'No') : '')}
            {spec('Open edges', typeof m.openEdges === 'number' && m.openEdges > 0 ? m.openEdges.toLocaleString('en-GB') : '')}
          </dl>
          {weight && <PartWeightCard weight={weight} className="mt-5" />}
          {(file.analysis?.issues.length ?? 0) > 0 && (
            <div className="mt-5">
              <h3 className="font-inter text-[11px] font-bold uppercase tracking-[0.12em] text-brand-hint">From the file check</h3>
              <ul className="mt-2 space-y-1.5">
                {file.analysis!.issues.map((iss) => (
                  <li key={iss.code} className="flex gap-2 font-inter text-[12px] leading-relaxed text-brand-body">
                    <span
                      className={cx(
                        'mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full',
                        iss.severity === 'error' ? 'bg-brand-red' : iss.severity === 'warning' ? 'bg-brand-warn' : 'bg-brand-hint',
                      )}
                      aria-hidden="true"
                    />
                    {iss.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {multi && (
            <p className="mt-5 font-inter text-[12px] text-brand-muted">
              Select a part in the tree or on the model to see its own size, volume and weight.
            </p>
          )}
        </>
      )}
    </section>
  );

  const view = (
    <div
      ref={root}
      role={inline ? 'region' : 'dialog'}
      aria-modal={inline ? undefined : true}
      aria-label={`3D view of ${file.name}`}
      className={
        inline && !fullscreen
          ? 'relative flex h-[min(80vh,860px)] min-h-[560px] flex-col overflow-hidden rounded-2xl border border-brand-border bg-brand-white'
          : 'fixed inset-0 z-[80] flex flex-col bg-brand-white'
      }
    >
      {/* Top bar */}
      <header className="flex shrink-0 items-center gap-3 bg-brand-black px-3 py-2 text-white sm:px-4">
        <BrandCube className="h-7 w-7" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-poppins text-[14px] font-semibold">{file.name}</p>
          <p className="font-inter text-[11px] text-white/55">
            {parts.length ? `${parts.length} ${parts.length === 1 ? 'part' : 'parts'}` : 'Loading'}
            {Array.isArray(m.bboxMm?.size) ? ` · ${dims(m.bboxMm.size)}` : ''}
          </p>
        </div>
        <div className="hidden items-center gap-1 md:flex">
          {(['iso', 'front', 'top', 'right'] as View[]).map((v) => (
            <button key={v} type="button" className={cx(tool, off)} onClick={() => api.current?.setView(v)}>
              {v === 'iso' ? 'Iso' : v[0]!.toUpperCase() + v.slice(1)}
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-white/15" aria-hidden="true" />
          <button type="button" className={cx(tool, off)} onClick={() => api.current?.fit()} title="Fit the visible parts">
            <Icon d={I.fit} /> Fit
          </button>
          <button
            type="button"
            aria-pressed={wire}
            className={cx(tool, wire ? onCls : off)}
            onClick={() => {
              setWire(!wire);
              api.current?.setWire(!wire);
            }}
          >
            <Icon d={I.wire} /> Wireframe
          </button>
          <button
            type="button"
            aria-pressed={measuring}
            className={cx(tool, measuring ? onCls : off)}
            onClick={() => {
              setMeasuring(!measuring);
              api.current?.setMeasure(!measuring);
            }}
          >
            <Icon d={I.ruler} /> Measure
          </button>
        </div>
        <span className="mx-1 hidden h-5 w-px bg-white/15 md:block" aria-hidden="true" />
        <button type="button" className={cx(tool, off)} onClick={() => void toggleFullscreen()} aria-pressed={fullscreen}>
          <Icon d={fullscreen ? I.exitFull : I.full} />
          <span className="hidden sm:inline">{fullscreen ? 'Exit full screen' : 'Full screen'}</span>
        </button>
        <button type="button" className={cx(tool, off)} onClick={onClose} aria-label="Close the 3D view">
          <Icon d={I.close} />
          <span className="hidden sm:inline">Close</span>
        </button>
      </header>

      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[272px_minmax(0,1fr)_340px] lg:grid-rows-1">
        {/* Left: model tree and colours */}
        <aside className="hidden min-h-0 flex-col border-r border-brand-border bg-brand-white lg:flex">
          {tree}
          {palette}
        </aside>

        {/* Model */}
        <div
          className="relative min-h-[300px] bg-brand-viewer-bg"
          onDragOver={onCanvasDragOver}
          onDragLeave={() => api.current?.hover(null)}
          onDrop={onCanvasDrop}
        >
          <div ref={host} className="absolute inset-0" />
          {state === 'loading' && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 font-inter text-sm text-brand-muted">
              <Spinner /> Loading the 3D model
            </div>
          )}
          {state === 'error' && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center font-inter text-sm text-brand-muted">
              The 3D model could not be displayed. Your file was still measured.
            </div>
          )}
          {state === 'ready' && (
            <>
              {dragging && (
                <div className="pointer-events-none absolute inset-3 rounded-xl border-2 border-dashed border-brand-red/60 bg-brand-red/[0.03]">
                  <p className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-brand-black px-3 py-1 font-inter text-xs font-semibold text-white">
                    Drop on a part to colour it, or on the background for {selected !== null ? 'the selected part' : 'the whole model'}
                  </p>
                </div>
              )}
              {measuring && (
                <div className="absolute right-3 top-3 rounded-md bg-brand-black px-3 py-2 font-inter text-xs text-white shadow-sm">
                  {distance === null ? (
                    'Click two points on the model'
                  ) : (
                    <span className="font-poppins text-sm font-semibold">{distance.toFixed(2)} mm</span>
                  )}
                </div>
              )}
              {part && !measuring && (
                <div className="absolute left-3 top-3 max-w-[60%] truncate rounded-md bg-white/95 px-3 py-1.5 font-inter text-xs font-semibold text-brand-black shadow-sm">
                  <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-brand-red align-middle" aria-hidden="true" />
                  {part.name}
                </div>
              )}
              <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-center gap-2">
                <div className="flex items-center gap-3 rounded-full bg-white/95 px-4 py-2 shadow-sm backdrop-blur">
                  <label htmlFor="explode" className="font-inter text-xs font-semibold text-brand-black">
                    Explode
                  </label>
                  <input
                    id="explode"
                    type="range"
                    min={0}
                    max={100}
                    value={explode}
                    disabled={!multi}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setExplode(v);
                      api.current?.explode(v / 100);
                    }}
                    onPointerUp={() => api.current?.fit()}
                    onKeyUp={() => api.current?.fit()}
                    className="w-36 accent-[var(--red)] disabled:opacity-40 sm:w-48"
                    aria-valuetext={`${explode}%`}
                  />
                  <span className="w-9 text-right font-inter text-xs tabular-nums text-brand-muted">
                    {multi ? `${explode}%` : '1 part'}
                  </span>
                </div>
                <div className="flex gap-1 rounded-full bg-white/95 p-1 shadow-sm md:hidden">
                  {(['iso', 'front', 'top'] as View[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => api.current?.setView(v)}
                      className="rounded-full px-2.5 py-1 font-inter text-xs font-semibold text-brand-muted"
                    >
                      {v === 'iso' ? 'Iso' : v[0]!.toUpperCase() + v.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Right: part information */}
        <aside className="hidden min-h-0 flex-col border-l border-brand-border bg-brand-white lg:flex">{info}</aside>

        {/* Phone and tablet: the panels under the model */}
        <div className="flex max-h-[46vh] min-h-0 flex-col border-t border-brand-border bg-brand-white lg:hidden">
          <div className="flex shrink-0 border-b border-brand-border" role="tablist" aria-label="Panels">
            {(
              [
                ['info', 'Details'],
                ['tree', 'Parts and colours'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={panel === k}
                onClick={() => setPanel(k)}
                className={cx(
                  'flex-1 px-3 py-2.5 font-inter text-[13px] font-semibold',
                  panel === k ? 'border-b-2 border-brand-red text-brand-black' : 'text-brand-muted',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {panel === 'info' ? (
              info
            ) : (
              <>
                {tree}
                {palette}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
  return inline ? view : createPortal(view, document.body);
}
