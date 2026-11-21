import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Notice, Spinner } from '@cadlete/ui';
import { date, money } from '@cadlete/shared';
import StaffFrame, { PageTitle, Panel, useMe } from './frame';

type Row = {
  id: string;
  reasons: string[];
  createdAt: string;
  requestedById: string;
  quote: { id: string; reference: string; quoteRequestId: string | null };
  version: number;
  grandTotal: string;
  currency: string;
};

function Body() {
  const me = useMe();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api<{ approvals: Row[] }>('/approvals').then((r) => setRows(r.approvals));
  useEffect(() => {
    void load();
  }, []);

  async function decide(id: string, decision: 'approve' | 'reject') {
    setBusy(id + decision);
    setError(null);
    try {
      await api(`/approvals/${id}/decide`, {
        method: 'POST',
        body: { decision, ...(notes[id]?.trim() ? { note: notes[id]!.trim() } : {}) },
      });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageTitle
        title="Approvals"
        sub="Quotations that need a second pair of eyes under the approval policy (discounts, margin, value, tooling, manual price overrides)."
      />
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {!rows ? (
        <div className="flex items-center gap-2 font-inter text-sm text-brand-muted">
          <Spinner className="h-4 w-4" /> Loading
        </div>
      ) : rows.length === 0 ? (
        <Panel>
          <p className="font-inter text-sm text-brand-muted">Nothing is waiting for approval.</p>
        </Panel>
      ) : (
        <div className="space-y-4">
          {rows.map((a) => (
            <Panel key={a.id}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <a href={`/quote/?id=${a.quote.id}`} className="font-poppins text-[16px] font-bold text-brand-black hover:text-brand-red">
                    {a.quote.reference} v{a.version}
                  </a>
                  <p className="font-inter text-xs text-brand-hint">Requested {date(a.createdAt)}</p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 font-inter text-[13px] text-brand-body">
                    {a.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
                <p className="font-poppins text-xl font-extrabold text-brand-black">{money(a.grandTotal, a.currency)}</p>
              </div>
              {a.requestedById === me.id && me.staffRole !== 'SUPER_ADMIN' ? (
                <p className="mt-4 font-inter text-xs text-brand-muted">You submitted this quotation, so another approver must decide.</p>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Input
                    aria-label="Note"
                    placeholder="Note (optional)"
                    className="max-w-sm !py-2 text-[13px]"
                    value={notes[a.id] ?? ''}
                    onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })}
                  />
                  <Button busy={busy === a.id + 'approve'} onClick={() => decide(a.id, 'approve')}>
                    Approve and issue
                  </Button>
                  <Button variant="secondary" busy={busy === a.id + 'reject'} onClick={() => decide(a.id, 'reject')}>
                    Send back
                  </Button>
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}

export default function Approvals() {
  return <StaffFrame active="Approvals">{() => <Body />}</StaffFrame>;
}
