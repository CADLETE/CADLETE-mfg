import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Notice, Textarea } from '@cadlete/ui';
import AdminFrame, { PageTitle, Panel, can, useMe } from './frame';
import Duties from './Duties';

function Settings({ canManage }: { canManage: boolean }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  useEffect(() => {
    for (const k of ['commercial', 'approvals', 'payments', 'ownership', 'tooling'])
      api<any>(`/settings/${k}`).then((r) => setVals((v) => ({ ...v, [k]: JSON.stringify(r.settings, null, 2) })));
  }, []);
  const help: Record<string, string> = {
    commercial: 'Tax rules by billing country (ISO code) and the note shown when no tax applies. Finance to confirm GST treatment.',
    approvals:
      'When a quotation needs a second approver: discount above maxDiscountPct, margin below minMarginPct, total above highValueThreshold, or tooling lines.',
    payments:
      'advancePct: share of the order total due before production starts. termsNote: the wording shown to customers. bankDetails: the account customers transfer to, shown on their order (leave empty until finance confirms it). bankAccounts: one account per quote currency (INR, USD for ACH or wire, EUR for SEPA with IBAN and BIC, GBP); an order shows the account for its currency, else bankDetails. Terms agreed with one company (advance, days to pay) are set on that customer in the staff console.',
    ownership:
      'autoAssign: give every new request a named DFM engineer automatically. keepCustomerEngineer: returning customers stay with their engineer. replyHours: first reply (questions, review or a rough price) due within this many hours. quoteHours: quote due within this many hours. Missed deadlines are emailed to the owner and the team inbox once.',
    tooling:
      'ownershipStatement: the ownership and right-to-move wording printed on every mold passport. {tool} and {company} are filled in. Have a lawyer check it before customers rely on it.',
  };
  const titles: Record<string, string> = {
    commercial: 'Commercial',
    approvals: 'Approvals',
    payments: 'Payments',
    ownership: 'Job owners',
    tooling: 'Tooling',
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2 2xl:grid-cols-3">
      {(['commercial', 'approvals', 'payments', 'ownership', 'tooling'] as const).map((k) => (
        <Panel key={k} title={titles[k] ?? k}>
          <p className="mb-3 font-inter text-xs leading-relaxed text-brand-muted">{help[k]}</p>
          {msg[k] && (
            <div className="mb-3">
              <Notice kind={msg[k]!.ok ? 'info' : 'error'}>{msg[k]!.text}</Notice>
            </div>
          )}
          <Textarea
            aria-label={`${k} settings`}
            spellCheck={false}
            readOnly={!canManage}
            className="min-h-[200px] font-mono text-[12px]"
            value={vals[k] ?? ''}
            onChange={(e) => setVals({ ...vals, [k]: e.target.value })}
          />
          {canManage && (
            <Button
              variant="secondary"
              className="mt-3"
              onClick={async () => {
                try {
                  await api(`/settings/${k}`, { method: 'PUT', body: JSON.parse(vals[k] ?? '{}') });
                  setMsg({ ...msg, [k]: { ok: true, text: 'Saved.' } });
                } catch (e) {
                  setMsg({
                    ...msg,
                    [k]: {
                      ok: false,
                      text:
                        e instanceof ApiError
                          ? `${e.message} ${(e.details ?? []).map((d) => `${d.path}: ${d.message}`).join('; ')}`
                          : 'Invalid JSON.',
                    },
                  });
                }
              }}
            >
              Save
            </Button>
          )}
        </Panel>
      ))}
    </div>
  );
}

function Body() {
  const me = useMe();
  return (
    <>
      <PageTitle
        title="Commercial settings"
        sub="Tax rules, approval limits, payment terms, job-owner deadlines and import duty rates used by every new request, quotation and order."
      />
      <Settings canManage={can(me, 'pricing:manage')} />
      <div className="mt-6">
        <Duties canManage={can(me, 'pricing:manage')} />
      </div>
    </>
  );
}

export default function SettingsPage() {
  return <AdminFrame active="Settings">{() => <Body />}</AdminFrame>;
}
