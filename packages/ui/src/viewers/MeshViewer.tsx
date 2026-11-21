import { useEffect, useRef, useState } from 'react';
import { fetchBinary } from '@cadlete/shared/api';
import { Spinner, cx } from '../components';
import { decodeCdm as decode } from './cdm';

type View = 'iso' | 'front' | 'top' | 'right';
type Part = { name: string; visible: boolean };

interface Props {
  fileId: string;
  name: string;
  sizeMm?: number[];
  /** Opens the full 3D view (model tree, explode, specs, colours, full screen). */
  onExpand?: () => void;
}

const css = (name: string, fallback: string) =>
  (typeof window !== 'undefined' && getComputedStyle(document.documentElement).getPropertyValue(name).trim()) || fallback;

export default function MeshViewer({ fileId, name, sizeMm, onExpand }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{
    setView: (v: View) => void;
    setWire: (w: boolean) => void;
    setPartVisible: (i: number, v: boolean) => void;
    setMeasure: (on: boolean) => void;
    fit: () => void;
  } | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [parts, setParts] = useState<Part[]>([]);
  const [wire, setWire] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [distance, setDistance] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      try {
        const [THREE, { OrbitControls }, { toCreasedNormals }, buf] = await Promise.all([
          import('three'),
          import('three/examples/jsm/controls/OrbitControls.js'),
          import('three/examples/jsm/utils/BufferGeometryUtils.js'),
          fetchBinary(`/files/${fileId}/preview/mesh`),
        ]);
        if (disposed || !host.current) return;
        const { header, positions, indices, triangles } = decode(buf);
        const el = host.current;
        const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(el.clientWidth, el.clientHeight);
        renderer.domElement.setAttribute('role', 'img');
        renderer.domElement.setAttribute('aria-label', `3D preview of ${name}`);
        el.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(css('--viewer-bg', '#F3F4F6'));
        scene.add(new THREE.HemisphereLight(0xffffff, css('--hint', '#888888'), 1.6));
        const key = new THREE.DirectionalLight(0xffffff, 1.6);
        key.position.set(1, -1.4, 2);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0xffffff, 0.7);
        rim.position.set(-1.5, 1, -0.5);
        scene.add(rim);

        const big = triangles > 400_000;
        const material = new THREE.MeshStandardMaterial({
          color: css('--part', '#4B5563'),
          metalness: 0.15,
          roughness: 0.55,
          flatShading: big,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        });
        const edgeMaterial = new THREE.LineBasicMaterial({ color: css('--black', '#111111'), transparent: true, opacity: 0.55 });
        const group = new THREE.Group();
        const meshes: InstanceType<typeof THREE.Mesh>[] = [];
        for (const p of header.parts) {
          let g = new THREE.BufferGeometry();
          g.setAttribute(
            'position',
            new THREE.BufferAttribute(positions.subarray(p.vertexOffset * 3, (p.vertexOffset + p.vertexCount) * 3), 3),
          );
          g.setIndex(new THREE.BufferAttribute(indices.subarray(p.indexOffset, p.indexOffset + p.indexCount), 1));
          if (big) g.computeVertexNormals();
          else g = toCreasedNormals(g, Math.PI / 6);
          const mesh = new THREE.Mesh(g, material);
          mesh.name = p.name;
          if (!big && p.indexCount / 3 < 250_000) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), edgeMaterial));
          group.add(mesh);
          meshes.push(mesh);
        }
        scene.add(group);

        const box = new THREE.Box3().setFromObject(group);
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const size = box.getSize(new THREE.Vector3());
        const grid = new THREE.GridHelper(Math.max(size.x, size.y) * 2.2 || 10, 20, css('--hint', '#888888'), css('--border', '#E8E8E8'));
        grid.rotation.x = Math.PI / 2; // CAD files are Z-up
        grid.position.set(sphere.center.x, sphere.center.y, box.min.z - 0.001);
        scene.add(grid);

        const camera = new THREE.PerspectiveCamera(32, el.clientWidth / el.clientHeight, sphere.radius / 100, sphere.radius * 100);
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
        const setView = (v: View) => {
          const d = new THREE.Vector3(...dirs[v]).normalize();
          const dist = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.08;
          camera.position.copy(sphere.center).addScaledVector(d, dist);
          controls.target.copy(sphere.center);
          controls.update();
        };
        setView('iso');

        // Point-to-point measurement on the surface.
        const raycaster = new THREE.Raycaster();
        const marks = new THREE.Group();
        scene.add(marks);
        let measureOn = false;
        let picked: InstanceType<typeof THREE.Vector3>[] = [];
        const dot = (p: InstanceType<typeof THREE.Vector3>) => {
          const s = new THREE.Mesh(
            new THREE.SphereGeometry(sphere.radius / 90, 12, 12),
            new THREE.MeshBasicMaterial({ color: css('--red', '#E8251A') }),
          );
          s.position.copy(p);
          marks.add(s);
        };
        let downAt: { x: number; y: number } | null = null;
        const onDown = (e: PointerEvent) => (downAt = { x: e.clientX, y: e.clientY });
        const onUp = (e: PointerEvent) => {
          if (!measureOn || !downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;
          const r = renderer.domElement.getBoundingClientRect();
          raycaster.setFromCamera(
            new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1),
            camera,
          );
          const hit = raycaster.intersectObjects(
            meshes.filter((m) => m.visible),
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
            marks.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(picked),
                new THREE.LineBasicMaterial({ color: css('--red', '#E8251A') }),
              ),
            );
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

        api.current = {
          setView,
          fit: () => setView('iso'),
          setWire: (w) => {
            material.wireframe = w;
          },
          setPartVisible: (i, v) => {
            if (meshes[i]) meshes[i]!.visible = v;
          },
          setMeasure: (on) => {
            measureOn = on;
            picked = [];
            marks.clear();
            setDistance(null);
            renderer.domElement.style.cursor = on ? 'crosshair' : '';
          },
        };
        setParts(header.parts.map((p) => ({ name: p.name, visible: true })));
        setState('ready');

        cleanup = () => {
          renderer.setAnimationLoop(null);
          ro.disconnect();
          controls.dispose();
          renderer.domElement.removeEventListener('pointerdown', onDown);
          renderer.domElement.removeEventListener('pointerup', onUp);
          scene.traverse((o: any) => {
            o.geometry?.dispose?.();
            if (o.material && o.material !== material && o.material !== edgeMaterial) o.material.dispose?.();
          });
          material.dispose();
          edgeMaterial.dispose();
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
  }, [fileId, name]);

  const tool =
    'rounded px-2.5 py-1.5 font-inter text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-brand-black';
  return (
    <div className="relative h-full min-h-[320px] w-full overflow-hidden rounded-lg bg-brand-viewer-bg">
      <div ref={host} className="absolute inset-0" />
      {state === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 font-inter text-sm text-brand-muted">
          <Spinner /> Loading 3D preview
        </div>
      )}
      {state === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center font-inter text-sm text-brand-muted">
          The 3D preview could not be displayed. Your file was still measured.
        </div>
      )}
      {state === 'ready' && (
        <>
          <div className="absolute left-3 top-3 flex flex-wrap gap-1 rounded-md bg-white/90 p-1 shadow-sm backdrop-blur">
            {(['iso', 'front', 'top', 'right'] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                className={cx(tool, 'text-brand-muted hover:bg-brand-surface hover:text-brand-black')}
                onClick={() => api.current?.setView(v)}
              >
                {v === 'iso' ? 'Iso' : v[0]!.toUpperCase() + v.slice(1)}
              </button>
            ))}
            <span className="mx-0.5 w-px bg-brand-border" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={wire}
              className={cx(tool, wire ? 'bg-brand-black text-white' : 'text-brand-muted hover:bg-brand-surface hover:text-brand-black')}
              onClick={() => {
                setWire(!wire);
                api.current?.setWire(!wire);
              }}
            >
              Wireframe
            </button>
            <button
              type="button"
              aria-pressed={measuring}
              className={cx(
                tool,
                measuring ? 'bg-brand-black text-white' : 'text-brand-muted hover:bg-brand-surface hover:text-brand-black',
              )}
              onClick={() => {
                setMeasuring(!measuring);
                api.current?.setMeasure(!measuring);
              }}
            >
              Measure
            </button>
          </div>
          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-md bg-brand-black px-3 py-2 font-inter text-xs font-semibold text-white shadow-sm transition-colors hover:bg-brand-dark-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-black"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              </svg>
              Full 3D view
            </button>
          )}
          {measuring && (
            <div className="absolute right-3 top-3 rounded-md bg-brand-black px-3 py-2 font-inter text-xs text-white shadow-sm">
              {distance === null ? (
                'Click two points on the part'
              ) : (
                <span className="font-poppins text-sm font-semibold">{distance.toFixed(2)} mm</span>
              )}
            </div>
          )}
          {sizeMm && (
            <div className="absolute bottom-3 left-3 rounded bg-white/90 px-2.5 py-1.5 font-inter text-xs font-semibold text-brand-black shadow-sm">
              {sizeMm.map((v) => Number(v).toFixed(1)).join(' × ')} mm
            </div>
          )}
          {parts.length > 1 && !onExpand && (
            <details className="absolute bottom-3 right-3 max-h-[60%] w-56 overflow-auto rounded-md bg-white/95 shadow-sm">
              <summary className="cursor-pointer px-3 py-2 font-inter text-xs font-semibold text-brand-black">{parts.length} parts</summary>
              <ul className="px-1 pb-2">
                {parts.map((p, i) => (
                  <li key={i}>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 font-inter text-xs text-brand-body hover:bg-brand-surface">
                      <input
                        type="checkbox"
                        checked={p.visible}
                        onChange={(e) => {
                          api.current?.setPartVisible(i, e.target.checked);
                          setParts((ps) => ps.map((x, j) => (j === i ? { ...x, visible: e.target.checked } : x)));
                        }}
                      />
                      <span className="truncate">{p.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
