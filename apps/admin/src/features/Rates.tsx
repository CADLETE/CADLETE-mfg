import { useCallback, useEffect, useRef, useState } from 'react';
import { date } from '@cadlete/shared';
import { Button, Notice, Pill, Spinner, Table, Td, Th } from '@cadlete/ui';
import { api, ApiError, uploadTo } from '../lib/api';
import AdminFrame, { PageTitle, Panel, can, useMe } from './frame';

/**
 * CADLETE's rate card: upload the filled rate sheet, check what changed,
 * publish it, then create the instant-quote rules from it. The cost
 * estimators in the staff console read the published card.
 */

type Rate = { value: number | null; offered: boolean; unit: string; item: string; sheet: string; note: string | null; order?: number };
type CardRow = { id: string; version: number; status: string; sourceName: string; publishedAt: string | null; createdAt: string };
type Card = CardRow & {
  rates: Record<string, Rate>;
  problems: { code: string; sheet: string; item: string; problem: string }[];
  summary: { rows: number; filled: number; notOffered: number; approximate: number };
  changes: { code: string; item: string; sheet: string; unit: string; from: number | null; to: number | null }[];
  comparedWith: number | null;
};
type Report = { rateCard: number; rules: { slug: string; version: number; used: string[]; kept: string[]; notes: string[] }[] };

const fmt = (n: number | null) => (n === null ? 'not offered' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }));
const SERVICE_NAME: Record<string, string> = {
  '3d-printing': '3D printing',
  'laser-cutting': 'Laser cutting',
  'pcb-fabrication': 'PCB fabrication',
};
const statusKind = (s: string) => (s === 'PUBLISHED' ? 'good' : s === 'DRAFT' ? 'warn' : 'neutral');

function Body() {
  const me = useMe();
  const manage = can(me, 'pricing:manage');
  const [cards, setCards] = useState<CardRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const loadList = useCallback(
    () =>
      api<{ cards: CardRow[] }>('/rates').then((r) => {
        setCards(r.cards);
        setOpen((o) => o ?? r.cards[0]?.id ?? null);
      }),
    [],
  );
  useEffect(() => {
    void loadList().catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load rate cards.'));
  }, [loadList]);
  useEffect(() => {
    if (!open) return;
    setCard(null);
    setConfirm(false);
    api<{ card: Card }>(`/rates/${open}`)
      .then((r) => setCard(r.card))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the card.'));
  }, [open]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }

  // In the sheet's own order: by row position when the card has it, else by the number the sheet name starts with.
  const sheetNo = (name: string) => Number(name.match(/^\d+/)?.[0] ?? 999);
  const ordered = card
    ? Object.entries(card.rates).sort(
        ([ac, a], [bc, b]) => (a.order ?? Infinity) - (b.order ?? Infinity) || sheetNo(a.sheet) - sheetNo(b.sheet) || ac.localeCompare(bc),
      )
    : [];
  const sheets = [...new Set(ordered.map(([, r]) => r.sheet))].sort((a, b) => sheetNo(a) - sheetNo(b));

  return (
    <>
      <PageTitle
        title="Rate card"
        sub="CADLETE’s own costs and prices, from the rate sheet. Engineers’ cost estimates use the published card, and the instant-quote rules are created from it."
      />
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {note && (
        <div className="mb-4">
          <Notice>{note}</Notice>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-6">
          {manage && (
            <Panel title="Upload a rate sheet">
              <p className="mb-3 font-inter text-[13px] leading-relaxed text-brand-muted">
                The filled CADLETE rate sheet (.xlsx). Rows are read by the code in column G. It becomes a draft you check before
                publishing.
              </p>
              <Button className="w-full" busy={busy === 'upload'} onClick={() => file.current?.click()}>
                Choose the .xlsx file
              </Button>
              <input
                ref={file}
                type="file"
                accept=".xlsx"
                className="sr-only"
                aria-label="Rate sheet"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  void run('upload', async () => {
                    const r = await uploadTo<{ id: string; version: number }>('/rates/import', f, () => {});
                    setNote(`Imported as draft v${r.version}. Check it, then publish.`);
                    await loadList();
                    setOpen(r.id);
                    if (file.current) file.current.value = '';
                  });
                }}
              />
            </Panel>
          )}
          <Panel title="Versions">
            {!cards ? (
              <Spinner className="h-4 w-4" />
            ) : cards.length === 0 ? (
              <p className="font-inter text-[13px] text-brand-muted">No rate card yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {cards.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setOpen(c.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left ${open === c.id ? 'bg-brand-surface' : 'hover:bg-brand-surface'}`}
                    >
                      <span>
                        <span className="block font-poppins text-[14px] font-semibold text-brand-black">v{c.version}</span>
                        <span className="block font-inter text-xs text-brand-hint">
                          {c.sourceName} · {date(c.createdAt)}
                        </span>
                      </span>
                      <Pill kind={statusKind(c.status)}>{c.status.toLowerCase()}</Pill>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          {open && !card && <Spinner className="h-4 w-4" />}
          {card && (
            <>
              <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {(
                  [
                    ['Rows', card.summary.rows],
                    ['Filled', card.summary.filled],
                    ['Not offered', card.summary.notOffered],
                    ['Marked approximate', card.summary.approximate],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-brand-border bg-brand-white px-4 py-3">
                    <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{k}</dt>
                    <dd className="mt-1 font-poppins text-2xl font-extrabold text-brand-black">{v}</dd>
                  </div>
                ))}
              </dl>

              {card.status === 'DRAFT' && manage && (
                <Panel title={`Publish v${card.version}`}>
                  {card.summary.approximate > 0 && (
                    <div className="mb-3">
                      <Notice kind="warn">
                        {card.summary.approximate} rows are marked “Approx.” in the sheet. Check them before you publish: published rates
                        are used for engineers’ estimates and, once the rules are made from them, for instant quotes.
                      </Notice>
                    </div>
                  )}
                  <label className="flex items-start gap-2 font-inter text-[13px] text-brand-body">
                    <input type="checkbox" className="mt-1" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                    Every number on this card is a real CADLETE rate, checked by finance and engineering.
                  </label>
                  <Button
                    className="mt-3"
                    disabled={!confirm}
                    busy={busy === 'publish'}
                    onClick={() =>
                      run('publish', async () => {
                        await api(`/rates/${card.id}/publish`, { method: 'POST', body: { confirmRealRates: true } });
                        setNote(`Rate card v${card.version} is published.`);
                        await loadList();
                        setCard({ ...card, status: 'PUBLISHED' });
                      })
                    }
                  >
                    Publish
                  </Button>
                </Panel>
              )}

              {card.status === 'PUBLISHED' && manage && (
                <Panel title="Instant-quote rules">
                  <p className="mb-3 font-inter text-[13px] leading-relaxed text-brand-muted">
                    Create draft pricing versions for 3D printing, laser cutting and PCB fabrication from this card. Technical values the
                    card does not hold (printer speeds, build sizes) are kept from the current versions. Check each draft in Pricing rules,
                    then publish it.
                  </p>
                  <Button
                    variant="dark"
                    busy={busy === 'rules'}
                    onClick={() =>
                      run('rules', async () => {
                        setReport(await api<Report>('/rates/generate-rules', { method: 'POST' }));
                      })
                    }
                  >
                    Create draft rules from this card
                  </Button>
                  {report && (
                    <div className="mt-4 space-y-3">
                      {report.rules.map((r) => (
                        <div key={r.slug} className="rounded-lg bg-brand-surface p-3">
                          <p className="font-poppins text-[14px] font-semibold text-brand-black">
                            {SERVICE_NAME[r.slug] ?? r.slug}: draft v{r.version}{' '}
                            <a href="/" className="font-inter text-xs font-semibold text-brand-red hover:underline">
                              Open in Pricing rules
                            </a>
                          </p>
                          <p className="font-inter text-xs text-brand-hint">
                            {r.used.length} rates used. Kept: {r.kept.join('; ')}.
                          </p>
                          {r.notes.map((n) => (
                            <p key={n} className="mt-1 font-inter text-[13px] text-brand-body">
                              {n}
                            </p>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>
              )}

              {card.problems.length > 0 && (
                <Panel title={`Rows to check (${card.problems.length})`}>
                  <ul className="space-y-1 font-inter text-[13px] text-brand-body">
                    {card.problems.slice(0, 60).map((p) => (
                      <li key={p.code}>
                        <span className="font-semibold text-brand-black">{p.item}</span> ({p.sheet}): {p.problem}
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}

              {card.comparedWith !== null && (
                <Panel title={`Changes from published v${card.comparedWith} (${card.changes.length})`}>
                  {card.changes.length === 0 ? (
                    <p className="font-inter text-[13px] text-brand-muted">No differences.</p>
                  ) : (
                    <Table
                      head={
                        <>
                          <Th>Rate</Th>
                          <Th>Was</Th>
                          <Th>Now</Th>
                        </>
                      }
                    >
                      {card.changes.slice(0, 80).map((c) => (
                        <tr key={c.code}>
                          <Td>
                            <span className="block font-semibold text-brand-black">{c.item}</span>
                            <span className="text-xs text-brand-hint">
                              {c.sheet} · {c.unit}
                            </span>
                          </Td>
                          <Td>{fmt(c.from)}</Td>
                          <Td>{fmt(c.to)}</Td>
                        </tr>
                      ))}
                    </Table>
                  )}
                </Panel>
              )}

              <Panel title="All rates">
                <div className="space-y-2">
                  {sheets.map((s) => {
                    const rows = ordered.filter(([, r]) => r.sheet === s);
                    return (
                      <details key={s} className="rounded-lg border border-brand-border">
                        <summary className="cursor-pointer px-4 py-2.5 font-poppins text-[14px] font-semibold text-brand-black">
                          {s} <span className="font-inter text-xs font-normal text-brand-hint">({rows.length})</span>
                        </summary>
                        <table className="w-full border-t border-brand-border text-left font-inter text-[13px]">
                          <tbody className="divide-y divide-brand-border">
                            {rows.map(([code, r]) => (
                              <tr key={code}>
                                <td className="px-4 py-2 text-brand-black">
                                  {r.item}
                                  {r.note && <span className="mt-0.5 block text-xs text-brand-hint">{r.note}</span>}
                                </td>
                                <td className="px-4 py-2 text-brand-hint">{r.unit}</td>
                                <td className="px-4 py-2 text-right font-semibold text-brand-black">{r.offered ? fmt(r.value) : 'NO'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </details>
                    );
                  })}
                </div>
              </Panel>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default function Rates() {
  return <AdminFrame active="Rates">{() => <Body />}</AdminFrame>;
}
