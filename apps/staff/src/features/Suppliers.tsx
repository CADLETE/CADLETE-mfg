import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Label, Notice, Pill, Select, Spinner, Textarea, cx } from '@cadlete/ui';
import { countryName, money } from '@cadlete/shared';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';

/**
 * Partner workshops and where each order is made. Internal only: customers
 * deal with CADLETE alone and never see a partner's name, purchase order or cost.
 */

type Supplier = {
  id: string;
  name: string;
  city: string | null;
  country: string;
  services: string[];
  contactName: string | null;
  email: string | null;
  phone: string | null;
  ndaSigned: boolean;
  ndaUntil: string | null;
  ndaExpired: boolean;
  rating: number | null;
  notes: string | null;
  active: boolean;
  openOrders?: number;
};

/** The manufacturing services a partner can take (catalogue slugs). */
const SERVICES: [string, string][] = [
  ['cnc-machining', 'CNC machining'],
  ['sheet-metal-fabrication', 'Sheet metal'],
  ['laser-cutting', 'Laser cutting'],
  ['3d-printing', '3D printing'],
  ['injection-molding', 'Injection molding'],
  ['vacuum-casting', 'Vacuum casting'],
  ['die-casting', 'Die and other casting'],
  ['pcb-fabrication', 'PCB fabrication'],
  ['pcb-assembly', 'PCB assembly'],
  ['box-build', 'Box build'],
  ['packaging', 'Packaging'],
];
const SERVICE_NAME = Object.fromEntries(SERVICES);

const blank = {
  name: '',
  city: '',
  country: 'IN',
  services: [] as string[],
  contactName: '',
  email: '',
  phone: '',
  ndaSigned: false,
  ndaUntil: '',
  rating: '',
  notes: '',
  active: true,
};
type Form = typeof blank;

const toForm = (s: Supplier): Form => ({
  name: s.name,
  city: s.city ?? '',
  country: s.country,
  services: s.services,
  contactName: s.contactName ?? '',
  email: s.email ?? '',
  phone: s.phone ?? '',
  ndaSigned: s.ndaSigned,
  ndaUntil: s.ndaUntil ?? '',
  rating: s.rating ? String(s.rating) : '',
  notes: s.notes ?? '',
  active: s.active,
});
const toBody = (f: Form) => ({
  name: f.name,
  city: f.city.trim() || null,
  country: f.country,
  services: f.services,
  contactName: f.contactName.trim() || null,
  email: f.email.trim() || null,
  phone: f.phone.trim() || null,
  ndaSigned: f.ndaSigned,
  ndaUntil: f.ndaUntil || null,
  rating: f.rating ? Number(f.rating) : null,
  notes: f.notes.trim() || null,
  active: f.active,
});

function SupplierForm({ initial, onSaved, onCancel, id }: { initial: Form; id?: string; onSaved: () => void; onCancel: () => void }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; details?: { path: string; message: string }[] } | null>(null);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(id ? `/suppliers/${id}` : '/suppliers', { method: id ? 'PUT' : 'POST', body: toBody(f) });
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? { message: e.message, details: e.details } : { message: 'Could not save the supplier.' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <div className="md:col-span-1">
          <Label htmlFor="s-name" required>
            Name
          </Label>
          <Input id="s-name" value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="s-city">City</Label>
          <Input id="s-city" value={f.city} maxLength={80} onChange={(e) => set({ city: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="s-country">Country code</Label>
          <Input
            id="s-country"
            className="uppercase"
            maxLength={2}
            value={f.country}
            onChange={(e) => set({ country: e.target.value.toUpperCase() })}
          />
        </div>
      </div>
      <fieldset>
        <legend className="mb-2 font-inter text-[13px] font-semibold text-brand-black">Makes</legend>
        <div className="flex flex-wrap gap-2">
          {SERVICES.map(([slug, label]) => {
            const on = f.services.includes(slug);
            return (
              <button
                key={slug}
                type="button"
                aria-pressed={on}
                onClick={() => set({ services: on ? f.services.filter((x) => x !== slug) : [...f.services, slug] })}
                className={cx(
                  'rounded-full border px-3 py-1.5 font-inter text-xs font-semibold',
                  on
                    ? 'border-brand-black bg-brand-black text-brand-white'
                    : 'border-brand-border text-brand-body hover:border-brand-black',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="grid gap-3 md:grid-cols-3">
        <div>
          <Label htmlFor="s-contact">Contact</Label>
          <Input id="s-contact" value={f.contactName} maxLength={120} onChange={(e) => set({ contactName: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="s-email">Email</Label>
          <Input id="s-email" type="email" value={f.email} maxLength={200} onChange={(e) => set({ email: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="s-phone">Phone</Label>
          <Input id="s-phone" value={f.phone} maxLength={40} onChange={(e) => set({ phone: e.target.value })} />
        </div>
      </div>
      <div className="grid items-end gap-3 md:grid-cols-4">
        <label className="flex items-center gap-2 pb-2.5 font-inter text-[13px] text-brand-body">
          <input type="checkbox" checked={f.ndaSigned} onChange={(e) => set({ ndaSigned: e.target.checked })} />
          NDA signed
        </label>
        <div>
          <Label htmlFor="s-nda">NDA valid until</Label>
          <Input id="s-nda" type="date" value={f.ndaUntil} onChange={(e) => set({ ndaUntil: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="s-rating">Our rating</Label>
          <Select id="s-rating" value={f.rating} onChange={(e) => set({ rating: e.target.value })}>
            <option value="">Not rated</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} of 5
              </option>
            ))}
          </Select>
        </div>
        <label className="flex items-center gap-2 pb-2.5 font-inter text-[13px] text-brand-body">
          <input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} />
          Taking work
        </label>
      </div>
      <div>
        <Label htmlFor="s-notes" hint="machines, tolerances they hold, quality history">
          Notes
        </Label>
        <Textarea id="s-notes" className="min-h-[70px]" value={f.notes} maxLength={2000} onChange={(e) => set({ notes: e.target.value })} />
      </div>
      {error && (
        <Notice kind="error" title={error.message}>
          {error.details?.length ? (
            <ul className="mt-1 list-disc pl-5">
              {error.details.map((d) => (
                <li key={d.path}>
                  {d.path}: {d.message}
                </li>
              ))}
            </ul>
          ) : null}
        </Notice>
      )}
      <div className="flex gap-2">
        <Button busy={busy} disabled={f.name.trim().length < 2} onClick={() => void save()}>
          Save supplier
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Body() {
  const me = useMe();
  const manage = can(me, 'orders:manage');
  const [rows, setRows] = useState<Supplier[] | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [service, setService] = useState('');
  const load = useCallback(
    () =>
      api<{ suppliers: Supplier[] }>(`/suppliers?all=1${service ? `&service=${service}` : ''}`)
        .then((r) => setRows(r.suppliers))
        .catch(() => setRows([])),
    [service],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PageTitle
        title="Suppliers"
        sub="Partner workshops CADLETE routes production to. Internal only: customers deal with CADLETE and never see who made a part."
        actions={
          manage && editing === null ? (
            <Button className="!py-2 text-xs" onClick={() => setEditing('new')}>
              Add a supplier
            </Button>
          ) : null
        }
      />
      {editing === 'new' && (
        <Panel title="New supplier" className="mb-6">
          <SupplierForm
            initial={blank}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void load();
            }}
          />
        </Panel>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select aria-label="Service" className="!w-auto !py-2 text-[13px]" value={service} onChange={(e) => setService(e.target.value)}>
          <option value="">Every service</option>
          {SERVICES.map(([slug, label]) => (
            <option key={slug} value={slug}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      {!rows ? (
        <Spinner className="h-4 w-4" />
      ) : rows.length === 0 ? (
        <p className="font-inter text-[13px] text-brand-muted">No suppliers yet.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((s) => (
            <li key={s.id} className={cx('rounded-xl border border-brand-border bg-brand-white p-4', !s.active && 'opacity-60')}>
              {editing === s.id ? (
                <SupplierForm
                  id={s.id}
                  initial={toForm(s)}
                  onCancel={() => setEditing(null)}
                  onSaved={() => {
                    setEditing(null);
                    void load();
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-poppins text-[15px] font-bold text-brand-black">
                      {s.name}{' '}
                      <span className="font-inter text-[13px] font-normal text-brand-muted">
                        · {[s.city, countryName(s.country)].filter(Boolean).join(', ')}
                      </span>
                    </p>
                    <p className="mt-0.5 font-inter text-xs text-brand-hint">
                      {s.services.map((x) => SERVICE_NAME[x] ?? x).join(', ') || 'No services listed'}
                    </p>
                    <p className="mt-1 font-inter text-xs text-brand-body">
                      {[s.contactName, s.email, s.phone].filter(Boolean).join(' · ')}
                    </p>
                    {s.notes && <p className="mt-1 whitespace-pre-wrap font-inter text-xs text-brand-muted">{s.notes}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!s.active && <Pill>not taking work</Pill>}
                    {s.ndaSigned ? (
                      <Pill kind={s.ndaExpired ? 'warn' : 'good'}>{s.ndaExpired ? 'NDA expired' : 'NDA signed'}</Pill>
                    ) : (
                      <Pill kind="bad">no NDA</Pill>
                    )}
                    {s.rating && <Pill>{s.rating} of 5</Pill>}
                    {!!s.openOrders && <Pill kind="dark">{s.openOrders} open</Pill>}
                    {manage && (
                      <button
                        type="button"
                        className="font-inter text-xs font-semibold text-brand-red hover:underline"
                        onClick={() => setEditing(s.id)}
                      >
                        Edit
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function Suppliers() {
  return <StaffFrame active="Suppliers">{() => <Body />}</StaffFrame>;
}

type Routing = {
  madeBy: 'CADLETE' | 'SUPPLIER';
  supplier: { id: string; name: string; city: string | null; country: string; ndaSigned: boolean } | null;
  supplierPo: string | null;
  supplierDueAt: string | null;
  routingNote: string | null;
  supplierCost?: string | null;
  supplierCurrency?: string | null;
};

/** Where an order is made, on the staff order page. */
export function RoutingPanel({
  orderId,
  routing,
  service,
  canManage,
  canSeeCosts,
}: {
  orderId: string;
  routing: Routing;
  service: string | null;
  canManage: boolean;
  canSeeCosts: boolean;
}) {
  const [r, setR] = useState(routing);
  const [edit, setEdit] = useState(false);
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [f, setF] = useState({
    supplierId: routing.supplier?.id ?? '',
    supplierPo: routing.supplierPo ?? '',
    supplierDueAt: routing.supplierDueAt ?? '',
    supplierCost: routing.supplierCost ?? '',
    supplierCurrency: routing.supplierCurrency ?? 'INR',
    routingNote: routing.routingNote ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!edit || suppliers) return;
    api<{ suppliers: Supplier[] }>(`/suppliers${service ? `?service=${service}` : ''}`)
      .then((x) => setSuppliers(x.suppliers))
      .catch(() => setSuppliers([]));
  }, [edit, suppliers, service]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const partner = !!f.supplierId;
      const x = await api<{ routing: Routing }>(`/orders/${orderId}/routing`, {
        method: 'PUT',
        body: {
          supplierId: f.supplierId || null,
          supplierPo: partner ? f.supplierPo.trim() || null : null,
          supplierDueAt: partner ? f.supplierDueAt || null : null,
          routingNote: f.routingNote.trim() || null,
          ...(canSeeCosts && partner
            ? { supplierCost: f.supplierCost === '' ? null : Number(f.supplierCost), supplierCurrency: f.supplierCurrency }
            : {}),
        },
      });
      setR(x.routing);
      setEdit(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the production route.');
    } finally {
      setBusy(false);
    }
  }

  const selected = suppliers?.find((s) => s.id === f.supplierId);
  return (
    <Panel
      title="Production"
      actions={
        canManage && !edit ? (
          <button type="button" className="font-inter text-xs font-semibold text-brand-red hover:underline" onClick={() => setEdit(true)}>
            Change
          </button>
        ) : null
      }
    >
      <p className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
        Internal: never shown to the customer
      </p>
      {!edit ? (
        <dl className="mt-2 space-y-1.5 font-inter text-[13px]">
          <div className="flex justify-between gap-3">
            <dt className="text-brand-muted">Made</dt>
            <dd className="text-right font-semibold text-brand-black">
              {r.supplier ? `${r.supplier.name}${r.supplier.city ? `, ${r.supplier.city}` : ''}` : 'CADLETE factory'}
            </dd>
          </div>
          {r.supplier && !r.supplier.ndaSigned && (
            <p className="rounded bg-brand-red-light px-2 py-1 text-xs font-semibold text-brand-red">No NDA on file with this supplier.</p>
          )}
          {r.supplierPo && (
            <div className="flex justify-between gap-3">
              <dt className="text-brand-muted">Our PO</dt>
              <dd className="font-semibold text-brand-black">{r.supplierPo}</dd>
            </div>
          )}
          {r.supplierDueAt && (
            <div className="flex justify-between gap-3">
              <dt className="text-brand-muted">Due from supplier</dt>
              <dd className="font-semibold text-brand-black">{r.supplierDueAt}</dd>
            </div>
          )}
          {canSeeCosts && r.supplierCost && (
            <div className="flex justify-between gap-3">
              <dt className="text-brand-muted">Supplier cost</dt>
              <dd className="font-semibold text-brand-black">{money(r.supplierCost, r.supplierCurrency ?? 'INR')}</dd>
            </div>
          )}
          {r.routingNote && <p className="whitespace-pre-wrap text-xs text-brand-body">{r.routingNote}</p>}
        </dl>
      ) : (
        <div className="mt-3 space-y-3">
          <div>
            <Label htmlFor="rt-sup">Made by</Label>
            {!suppliers ? (
              <Spinner className="h-4 w-4" />
            ) : (
              <Select id="rt-sup" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}>
                <option value="">CADLETE factory</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.city ? `, ${s.city}` : ''}
                    {s.ndaSigned ? '' : ' (no NDA)'}
                  </option>
                ))}
              </Select>
            )}
            {suppliers && suppliers.length === 0 && (
              <p className="mt-1 font-inter text-xs text-brand-hint">
                No active supplier takes this service. Add one on the Suppliers page.
              </p>
            )}
          </div>
          {selected && !selected.ndaSigned && (
            <Notice kind="warn">This supplier has no NDA on file. Sign one before sharing the customer&rsquo;s files.</Notice>
          )}
          {f.supplierId && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="rt-po">Our PO number</Label>
                <Input id="rt-po" maxLength={60} value={f.supplierPo} onChange={(e) => setF({ ...f, supplierPo: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="rt-due">Due from supplier</Label>
                <Input id="rt-due" type="date" value={f.supplierDueAt} onChange={(e) => setF({ ...f, supplierDueAt: e.target.value })} />
              </div>
              {canSeeCosts && (
                <>
                  <div>
                    <Label htmlFor="rt-cost">Supplier cost</Label>
                    <Input
                      id="rt-cost"
                      type="number"
                      min={0}
                      step="0.01"
                      value={f.supplierCost}
                      onChange={(e) => setF({ ...f, supplierCost: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="rt-cur">Currency</Label>
                    <Select id="rt-cur" value={f.supplierCurrency} onChange={(e) => setF({ ...f, supplierCurrency: e.target.value })}>
                      {['INR', 'USD', 'EUR', 'GBP'].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </Select>
                  </div>
                </>
              )}
            </div>
          )}
          <div>
            <Label htmlFor="rt-note">Note</Label>
            <Textarea
              id="rt-note"
              className="min-h-[60px]"
              maxLength={1000}
              value={f.routingNote}
              onChange={(e) => setF({ ...f, routingNote: e.target.value })}
            />
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="flex gap-2">
            <Button className="!px-3 !py-1.5 text-xs" busy={busy} onClick={() => void save()}>
              Save
            </Button>
            <Button variant="ghost" className="!px-3 !py-1.5 text-xs" onClick={() => setEdit(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
