import type { FileDto, RequirementField, ServiceDetail } from '@cadlete/shared';
import { FieldError, Input, Label, Segmented, Select, Textarea } from '@cadlete/ui';

type Cfg = Record<string, any>;
type SetCfg = (patch: Cfg) => void;
type Errors = Record<string, string>;

function UnitsField({ cfg, set, file }: { cfg: Cfg; set: SetCfg; file: FileDto | null }) {
  const assumed = file?.analysis?.metrics?.unitsSource === 'assumed' || file?.analysis?.metrics?.unitsSource === undefined;
  if (!assumed) return null;
  return (
    <div>
      <Label hint="Your file format does not store units. Pick the units it was exported in.">File units</Label>
      <Segmented
        name="Units"
        value={cfg.units ?? 'mm'}
        onChange={(v) => set({ units: v, unitsConfirmed: true })}
        options={[
          { value: 'mm', label: 'Millimetres' },
          { value: 'cm', label: 'Centimetres' },
          { value: 'in', label: 'Inches' },
        ]}
      />
      <label className="mt-2 flex items-start gap-2 font-inter text-[13px] text-brand-body">
        <input
          type="checkbox"
          className="mt-0.5 accent-[var(--black)]"
          checked={!!cfg.unitsConfirmed}
          onChange={(e) => set({ unitsConfirmed: e.target.checked })}
        />
        <span>The size shown matches my part ({cfg.units ?? 'mm'}).</span>
      </label>
    </div>
  );
}

const TECH_TAGLINE: Record<string, string> = { FDM: 'Economical prototypes', SLA: 'Smooth, fine detail', MJF: 'Strong nylon parts' };

export function ThreeDForm({
  options,
  cfg,
  set,
  file,
  errors,
}: {
  options: any;
  cfg: Cfg;
  set: SetCfg;
  file: FileDto | null;
  errors: Errors;
}) {
  const techs: any[] = options.technologies ?? [];
  const tech = techs.find((t) => t.code === cfg.technology) ?? techs[0];
  if (!tech) return null;
  const material = tech.materials.find((m: any) => m.code === cfg.material) ?? tech.materials[0];
  const switchTech = (code: string) => {
    const t = techs.find((x) => x.code === code)!;
    const m = t.materials[0];
    set({
      technology: code,
      material: m?.code,
      color: m?.colors[0],
      layer: t.quality[0]?.code,
      finish: t.finishes[0]?.code,
      infill: code === 'FDM' ? (cfg.infill ?? options.infill?.[0]?.code) : undefined,
    });
  };
  return (
    <div className="space-y-5">
      <div>
        <Label>Process</Label>
        <Segmented
          name="Process"
          value={tech.code}
          onChange={switchTech}
          options={techs.map((t) => ({ value: t.code, label: t.name, sub: TECH_TAGLINE[t.code] ?? t.description.split('.')[0] }))}
        />
        <p className="mt-2 font-inter text-xs leading-relaxed text-brand-muted">{tech.description}</p>
        <FieldError>{errors.technology}</FieldError>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="material">Material</Label>
          <Select
            id="material"
            value={material?.code}
            onChange={(e) => {
              const m = tech.materials.find((x: any) => x.code === e.target.value);
              set({ material: e.target.value, color: m?.colors[0] });
            }}
          >
            {tech.materials.map((m: any) => (
              <option key={m.code} value={m.code}>
                {m.name}
              </option>
            ))}
          </Select>
          <FieldError>{errors.material}</FieldError>
        </div>
        <div>
          <Label htmlFor="color">Colour</Label>
          <Select id="color" value={cfg.color ?? material?.colors[0]} onChange={(e) => set({ color: e.target.value })}>
            {(material?.colors ?? []).map((c: string) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </div>
      </div>
      {tech.quality.length > 1 && (
        <div>
          <Label>Quality</Label>
          <Segmented
            name="Quality"
            value={cfg.layer}
            onChange={(v) => set({ layer: v })}
            options={tech.quality.map((q: any) => ({ value: q.code, label: q.name, sub: `${q.layerHeightMm} mm layers` }))}
          />
        </div>
      )}
      {tech.code === 'FDM' && (
        <div>
          <Label hint="Higher infill is stronger and heavier, and takes longer to print.">Infill</Label>
          <Segmented
            name="Infill"
            value={cfg.infill}
            onChange={(v) => set({ infill: v })}
            options={(options.infill ?? []).map((i: any) => ({ value: i.code, label: i.name }))}
          />
        </div>
      )}
      <div>
        <Label htmlFor="finish">Finish</Label>
        <Select id="finish" value={cfg.finish} onChange={(e) => set({ finish: e.target.value })}>
          {tech.finishes.map((f: any) => (
            <option key={f.code} value={f.code}>
              {f.name}
            </option>
          ))}
        </Select>
      </div>
      <UnitsField cfg={cfg} set={set} file={file} />
      <p className="font-inter text-xs leading-relaxed text-brand-hint">
        Build volume {tech.buildVolumeMm.join(' × ')} mm. Smallest reliable feature about {tech.minFeatureMm} mm.
      </p>
    </div>
  );
}

export function LaserForm({
  options,
  cfg,
  set,
  file,
  errors,
}: {
  options: any;
  cfg: Cfg;
  set: SetCfg;
  file: FileDto | null;
  errors: Errors;
}) {
  const mats: any[] = options.materials ?? [];
  const mat = mats.find((m) => m.code === cfg.material) ?? mats[0];
  return (
    <div className="space-y-5">
      <div>
        <Label htmlFor="material">Material</Label>
        <Select
          id="material"
          value={mat?.code}
          onChange={(e) => {
            const m = mats.find((x) => x.code === e.target.value);
            set({ material: e.target.value, thicknessMm: m?.thicknessesMm[0] });
          }}
        >
          {mats.map((m) => (
            <option key={m.code} value={m.code}>
              {m.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label>Thickness</Label>
        <Segmented
          name="Thickness"
          value={cfg.thicknessMm}
          onChange={(v) => set({ thicknessMm: v })}
          options={(mat?.thicknessesMm ?? []).map((t: number) => ({ value: t, label: `${t} mm` }))}
        />
        <FieldError>{errors.thicknessMm}</FieldError>
      </div>
      <div>
        <Label htmlFor="finish">Finish</Label>
        <Select id="finish" value={cfg.finish} onChange={(e) => set({ finish: e.target.value })}>
          {(options.finishes ?? []).map((f: any) => (
            <option key={f.code} value={f.code}>
              {f.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-2">
        <label className="flex items-start gap-2 font-inter text-[13px] text-brand-body">
          <input
            type="checkbox"
            className="mt-0.5 accent-[var(--black)]"
            checked={cfg.deburr ?? true}
            onChange={(e) => set({ deburr: e.target.checked })}
          />
          <span>Deburr edges</span>
        </label>
        <label className="flex items-start gap-2 font-inter text-[13px] text-brand-body">
          <input
            type="checkbox"
            className="mt-0.5 accent-[var(--black)]"
            checked={!!cfg.hasBends}
            onChange={(e) => set({ hasBends: e.target.checked })}
          />
          <span>
            This part is bent after cutting <span className="text-brand-hint">(an engineer prices bending)</span>
          </span>
        </label>
      </div>
      <UnitsField cfg={cfg} set={set} file={file} />
    </div>
  );
}

export function PcbForm({
  options,
  cfg,
  set,
  file,
  errors,
}: {
  options: any;
  cfg: Cfg;
  set: SetCfg;
  file: FileDto | null;
  errors: Errors;
}) {
  const m = file?.analysis?.metrics ?? {};
  const thick = (options.thicknesses ?? []).filter((t: any) => t.layers.includes(cfg.layers));
  return (
    <div className="space-y-5">
      <div>
        <Label hint={m.layerCount ? `Your Gerbers contain ${m.layerCount} copper layers.` : undefined}>Layers</Label>
        <Segmented
          name="Layers"
          value={cfg.layers}
          onChange={(v) =>
            set({
              layers: v,
              thicknessMm: (options.thicknesses ?? []).find((t: any) => t.mm === cfg.thicknessMm && t.layers.includes(v))
                ? cfg.thicknessMm
                : 1.6,
            })
          }
          options={(options.layers ?? []).map((l: number) => ({ value: l, label: String(l) }))}
        />
        <FieldError>{errors.layers}</FieldError>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <Label htmlFor="w" hint={m.sizeFromOutline ? 'From your board outline' : 'Enter the board size'}>
            Width (mm)
          </Label>
          <Input
            id="w"
            type="number"
            min={1}
            step="0.1"
            value={cfg.widthMm ?? ''}
            onChange={(e) => set({ widthMm: e.target.value === '' ? undefined : Number(e.target.value) })}
          />
          <FieldError>{errors.widthMm}</FieldError>
        </div>
        <div>
          <Label htmlFor="h" hint={' '}>
            Height (mm)
          </Label>
          <Input
            id="h"
            type="number"
            min={1}
            step="0.1"
            value={cfg.heightMm ?? ''}
            onChange={(e) => set({ heightMm: e.target.value === '' ? undefined : Number(e.target.value) })}
          />
          <FieldError>{errors.heightMm}</FieldError>
        </div>
      </div>
      <div>
        <Label>Thickness</Label>
        <Segmented
          name="Thickness"
          value={cfg.thicknessMm}
          onChange={(v) => set({ thicknessMm: v })}
          options={thick.map((t: any) => ({ value: t.mm, label: `${t.mm} mm` }))}
        />
        <FieldError>{errors.thicknessMm}</FieldError>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label>Copper weight</Label>
          <Segmented
            name="Copper"
            value={cfg.copperOz}
            onChange={(v) => set({ copperOz: v })}
            options={(options.copperWeights ?? []).map((o: number) => ({ value: o, label: `${o} oz` }))}
          />
        </div>
        <div>
          <Label htmlFor="sf">Surface finish</Label>
          <Select id="sf" value={cfg.surfaceFinish} onChange={(e) => set({ surfaceFinish: e.target.value })}>
            {(options.surfaceFinishes ?? []).map((f: any) => (
              <option key={f.code} value={f.code}>
                {f.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="mask">Solder mask</Label>
          <Select id="mask" value={cfg.solderMask} onChange={(e) => set({ solderMask: e.target.value })}>
            {(options.solderMaskColors ?? []).map((f: any) => (
              <option key={f.code} value={f.code}>
                {f.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="silk">Silkscreen</Label>
          <Select id="silk" value={cfg.silkscreen} onChange={(e) => set({ silkscreen: e.target.value })}>
            {(options.silkscreenColors ?? []).map((f: any) => (
              <option key={f.code} value={f.code}>
                {f.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <label className="flex items-start gap-2 font-inter text-[13px] text-brand-body">
        <input
          type="checkbox"
          className="mt-0.5 accent-[var(--black)]"
          checked={cfg.electricalTest ?? true}
          onChange={(e) => set({ electricalTest: e.target.checked })}
        />
        <span>Electrical test every board (flying probe)</span>
      </label>
    </div>
  );
}

/** Fields the customer can see, given the answers so far (same rule as the API). */
export function visibleFields(fields: RequirementField[], values: Cfg): RequirementField[] {
  const matches = (rule: { key: string; equals: string[] }) => rule.equals.includes(String(values[rule.key] ?? ''));
  return fields.filter((f) => (!f.showIf || matches(f.showIf)) && !(f.hideIf && matches(f.hideIf)));
}

const SECTIONS: { key: NonNullable<RequirementField['section']>; title: string; sub: string }[] = [
  { key: 'essentials', title: 'Essentials', sub: 'What we need to start your quotation.' },
  { key: 'tooling', title: 'Tooling', sub: 'Leave on "Not sure" and an engineer will recommend the right tool.' },
  { key: 'finish', title: 'Finish and extra operations', sub: 'Optional.' },
  { key: 'quality', title: 'Quality and documents', sub: 'Optional. Standard inspection applies if you leave this empty.' },
  { key: 'delivery', title: 'Delivery and commercial', sub: 'Optional.' },
];

const today = () => new Date().toISOString().slice(0, 10);
const answered = (v: unknown) => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && v.length === 0);

function Field({ f, values, set, errors }: { f: RequirementField; values: Cfg; set: SetCfg; errors: Errors }) {
  const id = `req-${f.key}`;
  const err = errors[`options.${f.key}`];
  if (f.type === 'boolean') {
    return (
      <div className="sm:col-span-2">
        <label className="flex items-start gap-2.5 font-inter text-[13px] text-brand-body">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[var(--black)]"
            checked={!!values[f.key]}
            onChange={(e) => set({ [f.key]: e.target.checked })}
          />
          <span>
            {f.label}
            {f.help && <span className="mt-0.5 block text-xs text-brand-hint">{f.help}</span>}
          </span>
        </label>
        <FieldError>{err}</FieldError>
      </div>
    );
  }
  const wide = f.type === 'textarea' || f.type === 'multiselect';
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <Label htmlFor={id} hint={f.help} required={f.required}>
        {f.label}
        {f.unit ? <span className="font-normal text-brand-hint"> ({f.unit})</span> : null}
      </Label>
      {f.type === 'select' && (
        <Select id={id} aria-invalid={!!err} value={values[f.key] ?? ''} onChange={(e) => set({ [f.key]: e.target.value || undefined })}>
          <option value="">Choose…</option>
          {f.options!.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </Select>
      )}
      {f.type === 'multiselect' && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={f.label}>
          {f.options!.map((o) => {
            const cur: string[] = values[f.key] ?? [];
            const on = cur.includes(o);
            return (
              <button
                type="button"
                key={o}
                aria-pressed={on}
                onClick={() => set({ [f.key]: on ? cur.filter((x) => x !== o) : [...cur, o] })}
                className={
                  on
                    ? 'rounded-full border border-brand-black bg-brand-black px-3 py-1.5 font-inter text-xs font-semibold text-white'
                    : 'rounded-full border border-brand-border bg-brand-white px-3 py-1.5 font-inter text-xs font-semibold text-brand-body hover:border-brand-black'
                }
              >
                {o}
              </button>
            );
          })}
        </div>
      )}
      {f.type === 'number' && (
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          aria-invalid={!!err}
          min={f.min}
          max={f.max}
          placeholder={f.placeholder}
          value={values[f.key] ?? ''}
          onChange={(e) => set({ [f.key]: e.target.value === '' ? undefined : Number(e.target.value) })}
        />
      )}
      {f.type === 'date' && (
        <Input
          id={id}
          type="date"
          aria-invalid={!!err}
          min={today()}
          value={values[f.key] ?? ''}
          onChange={(e) => set({ [f.key]: e.target.value || undefined })}
        />
      )}
      {f.type === 'text' && (
        <Input
          id={id}
          aria-invalid={!!err}
          placeholder={f.placeholder}
          value={values[f.key] ?? ''}
          onChange={(e) => set({ [f.key]: e.target.value || undefined })}
        />
      )}
      {f.type === 'textarea' && (
        <Textarea
          id={id}
          aria-invalid={!!err}
          placeholder={f.placeholder}
          value={values[f.key] ?? ''}
          onChange={(e) => set({ [f.key]: e.target.value || undefined })}
        />
      )}
      <FieldError>{err}</FieldError>
    </div>
  );
}

/**
 * A service's intake, straight from the catalogue. The essentials are always
 * open; the optional blocks stay folded until the customer wants them, so the
 * common case is a handful of answers.
 */
export function RequirementsForm({
  fields,
  values,
  set,
  errors,
}: {
  fields: RequirementField[];
  values: Cfg;
  set: SetCfg;
  errors: Errors;
}) {
  const shown = visibleFields(fields, values);
  return (
    <div className="space-y-4">
      {SECTIONS.map((sec) => {
        const list = shown.filter((f) => (f.section ?? 'essentials') === sec.key);
        if (!list.length) return null;
        const grid = (
          <div className="grid gap-5 sm:grid-cols-2">
            {list.map((f) => (
              <Field key={f.key} f={f} values={values} set={set} errors={errors} />
            ))}
          </div>
        );
        if (sec.key === 'essentials') {
          return (
            <section key={sec.key}>
              <h3 className="font-poppins text-base font-bold text-brand-black">{sec.title}</h3>
              <p className="mb-4 font-inter text-[13px] text-brand-hint">{sec.sub}</p>
              {grid}
            </section>
          );
        }
        const done = list.filter((f) => answered(values[f.key])).length;
        const hasError = list.some((f) => errors[`options.${f.key}`]);
        return (
          <details key={sec.key} open={done > 0 || hasError} className="group rounded-xl border border-brand-border bg-brand-white">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 [&::-webkit-details-marker]:hidden">
              <span>
                <span className="block font-poppins text-[15px] font-bold text-brand-black">{sec.title}</span>
                <span className="font-inter text-[13px] text-brand-hint">{sec.sub}</span>
              </span>
              <span className="flex shrink-0 items-center gap-3 font-inter text-xs font-semibold text-brand-muted">
                {done > 0 ? `${done} answered` : 'Add'}
                <svg
                  className="h-4 w-4 transition-transform group-open:rotate-180"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </summary>
            <div className="border-t border-brand-border px-5 py-5">{grid}</div>
          </details>
        );
      })}
    </div>
  );
}

export function PartOptions(props: { service: ServiceDetail; cfg: Cfg; set: SetCfg; file: FileDto | null; errors: Errors }) {
  const o = props.service.options;
  if (!o) return null;
  if (props.service.slug === '3d-printing') return <ThreeDForm options={o} {...props} />;
  if (props.service.slug === 'laser-cutting') return <LaserForm options={o} {...props} />;
  if (props.service.slug === 'pcb-fabrication') return <PcbForm options={o} {...props} />;
  return null;
}
