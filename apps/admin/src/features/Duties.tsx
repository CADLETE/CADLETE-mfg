import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Notice, Select, Spinner } from '@cadlete/ui';
import { countryName } from '@cadlete/shared';
import { Panel } from './frame';

/**
 * Duty and import tax rates for delivered (DDP) prices. Rates change, so each
 * row carries the date it was checked and its source, and every quote that
 * uses it prints that date. Nothing is filled in by the platform.
 */

type Row = {
  country: string;
  hsPrefix: string;
  label: string;
  dutyPct: number | '';
  dutyBasis: 'FOB' | 'CIF';
  taxPct: number | '';
  taxLabel: string;
  taxBasis: 'FOB_DUTY' | 'CIF_DUTY';
  asOf: string;
  source: string;
};
const blank = (): Row => ({
  country: '',
  hsPrefix: '',
  label: '',
  dutyPct: '',
  dutyBasis: 'CIF',
  taxPct: '',
  taxLabel: '',
  taxBasis: 'CIF_DUTY',
  asOf: new Date().toISOString().slice(0, 10),
  source: '',
});

export default function Duties({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api<{ settings: { rows: Row[] } }>('/settings/duties')
      .then((r) => setRows(r.settings.rows))
      .catch(() => setRows([]));
  }, []);

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs && rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  async function save() {
    if (!rows) return;
    setBusy(true);
    setMsg(null);
    try {
      const body = {
        rows: rows
          .filter((r) => r.country.trim())
          .map((r) => ({ ...r, dutyPct: Number(r.dutyPct || 0), taxPct: Number(r.taxPct || 0), country: r.country.trim().toUpperCase() })),
      };
      await api('/settings/duties', { method: 'PUT', body });
      setMsg({ ok: true, text: 'Saved. New delivered prices use these rates.' });
    } catch (e) {
      setMsg({
        ok: false,
        text:
          e instanceof ApiError ? `${e.message} ${(e.details ?? []).map((d) => `${d.path}: ${d.message}`).join('; ')}` : 'Could not save.',
      });
    } finally {
      setBusy(false);
    }
  }

  const cell = '!py-1.5 text-[12px]';
  return (
    <Panel title="Duties and import taxes">
      <p className="mb-3 font-inter text-xs leading-relaxed text-brand-muted">
        Used for delivered duty paid (DDP) prices. Enter only rates you have checked, with the date and the source (the destination&rsquo;s
        tariff schedule or your customs broker); quotes print the date. A row with an empty HS prefix covers every product for that country;
        a longer prefix wins. The United States, Canada and Australia usually charge duty on the value without international freight (FOB);
        the EU, the UK and Singapore include freight and insurance (CIF). Confirm the basis with your broker.
      </p>
      {msg && (
        <div className="mb-3">
          <Notice kind={msg.ok ? 'info' : 'error'}>{msg.text}</Notice>
        </div>
      )}
      {!rows ? (
        <Spinner className="h-4 w-4" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-left">
              <thead>
                <tr className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
                  <th className="pb-2 pr-2">Country</th>
                  <th className="pb-2 pr-2">HS prefix</th>
                  <th className="pb-2 pr-2">Products</th>
                  <th className="pb-2 pr-2">Duty %</th>
                  <th className="pb-2 pr-2">Duty on</th>
                  <th className="pb-2 pr-2">Tax %</th>
                  <th className="pb-2 pr-2">Tax name</th>
                  <th className="pb-2 pr-2">Tax on</th>
                  <th className="pb-2 pr-2">Checked on</th>
                  <th className="pb-2 pr-2">Source</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="py-3 font-inter text-[13px] text-brand-muted">
                      No rates yet. Engineers enter duty by hand until you add them.
                    </td>
                  </tr>
                )}
                {rows.map((r, i) => (
                  <tr key={i} className="align-top">
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="Country code"
                        className={`${cell} w-16 uppercase`}
                        maxLength={2}
                        value={r.country}
                        readOnly={!canManage}
                        title={countryName(r.country)}
                        onChange={(e) => set(i, { country: e.target.value.toUpperCase() })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="HS prefix"
                        className={`${cell} w-24`}
                        inputMode="numeric"
                        maxLength={10}
                        value={r.hsPrefix}
                        readOnly={!canManage}
                        onChange={(e) => set(i, { hsPrefix: e.target.value.replace(/\D/g, '') })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="Products"
                        className={cell}
                        maxLength={80}
                        value={r.label}
                        readOnly={!canManage}
                        onChange={(e) => set(i, { label: e.target.value })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="Duty percent"
                        type="number"
                        min={0}
                        step="any"
                        className={`${cell} w-20`}
                        value={r.dutyPct}
                        readOnly={!canManage}
                        onChange={(e) => set(i, { dutyPct: e.target.value === '' ? '' : Number(e.target.value) })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <Select
                        aria-label="Duty basis"
                        className={`${cell} min-w-[124px]`}
                        value={r.dutyBasis}
                        disabled={!canManage}
                        onChange={(e) => set(i, { dutyBasis: e.target.value as Row['dutyBasis'] })}
                      >
                        <option value="FOB">FOB value</option>
                        <option value="CIF">CIF value</option>
                      </Select>
                    </td>
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="Tax percent"
                        type="number"
                        min={0}
                        step="any"
                        className={`${cell} w-20`}
                        value={r.taxPct}
                        readOnly={!canManage}
                        onChange={(e) => set(i, { taxPct: e.target.value === '' ? '' : Number(e.target.value) })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="Tax name"
                        className={`${cell} w-24`}
                        maxLength={20}
                        placeholder="VAT"
                        value={r.taxLabel}
                        readOnly={!canManage}
                        onChange={(e) => set(i, { taxLabel: e.target.value })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <Select
                        aria-label="Tax basis"
                        className={`${cell} min-w-[124px]`}
                        value={r.taxBasis}
                        disabled={!canManage}
                        onChange={(e) => set(i, { taxBasis: e.target.value as Row['taxBasis'] })}
                      >
                        <option value="FOB_DUTY">FOB + duty</option>
                        <option value="CIF_DUTY">CIF + duty</option>
                      </Select>
                    </td>
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="Checked on"
                        type="date"
                        className={cell}
                        value={r.asOf}
                        readOnly={!canManage}
                        onChange={(e) => set(i, { asOf: e.target.value })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <Input
                        aria-label="Source"
                        className={cell}
                        maxLength={300}
                        value={r.source}
                        readOnly={!canManage}
                        onChange={(e) => set(i, { source: e.target.value })}
                      />
                    </td>
                    <td className="py-1 text-right">
                      {canManage && (
                        <button
                          type="button"
                          aria-label="Remove row"
                          className="rounded p-1.5 text-brand-hint hover:bg-brand-surface hover:text-brand-black"
                          onClick={() => setRows(rows.filter((_, k) => k !== i))}
                        >
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManage && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" className="!py-2 text-xs" onClick={() => setRows([...rows, blank()])}>
                Add a rate
              </Button>
              <Button className="!py-2 text-xs" busy={busy} onClick={() => void save()}>
                Save rates
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
