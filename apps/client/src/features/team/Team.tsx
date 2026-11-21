import { useCallback, useEffect, useState, type ChangeEvent, type SubmitEvent } from 'react';
import type { CompanyRoleName, InvitationInfo, TeamData } from '@cadlete/shared';
import { COMPANY_ROLE_HELP, COMPANY_ROLE_LABEL, date } from '@cadlete/shared';
import { TITLES, passwordStrength } from '@cadlete/shared/schemas';
import { Button, Card, FieldError, Input, Label, Loading, Notice, PageHeader, Pill, Select, cx } from '@cadlete/ui';
import { AuthCard, useSubmit } from '@cadlete/ui/auth';
import { api, ApiError } from '../../lib/api';
import ClientFrame from '../frame';

/**
 * The people on a company account. Everyone sees the company's jobs; the role
 * decides who may place orders and who manages the team.
 */

const ROLES: CompanyRoleName[] = ['OWNER', 'ADMIN', 'BUYER', 'MEMBER'];

function Body() {
  const [data, setData] = useState<TeamData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ email: '', name: '', role: 'MEMBER' as CompanyRoleName });

  const load = useCallback(() => {
    api<TeamData>('/team')
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your team.'));
  }, []);
  useEffect(load, [load]);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  if (!data) return error ? <Notice kind="error">{error}</Notice> : <Loading />;
  const isOwner = data.myRole === 'OWNER';
  const assignable = ROLES.filter((r) => r !== 'OWNER' || isOwner);

  return (
    <div className="space-y-6">
      <PageHeader
        label="Team"
        title={`Team at ${data.company.name}`}
        sub="Everyone here sees the company’s jobs, projects, parts and billing. The role decides who places orders and who manages the team."
      />
      {error && <Notice kind="error">{error}</Notice>}
      {note && <Notice>{note}</Notice>}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Card>
            <ul className="divide-y divide-brand-border">
              {data.members.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-black font-poppins text-[13px] font-bold text-white">
                    {m.name
                      .split(' ')
                      .map((p) => p[0])
                      .slice(0, 2)
                      .join('')}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-poppins text-[15px] font-semibold text-brand-black">
                      {m.name}
                      {m.isYou && <span className="ml-2 font-inter text-xs font-normal text-brand-hint">you</span>}
                    </span>
                    <span className="block truncate font-inter text-[13px] text-brand-muted">
                      {m.email} · {m.lastSignInAt ? `last signed in ${date(m.lastSignInAt)}` : 'not signed in yet'}
                    </span>
                  </span>
                  {data.canManage && !m.isYou && (m.role !== 'OWNER' || isOwner) ? (
                    <span className="flex items-center gap-3">
                      <Select
                        aria-label={`Role of ${m.name}`}
                        className="!w-auto !py-1.5 text-[13px]"
                        value={m.role}
                        onChange={(e) =>
                          run(m.userId, () => api(`/team/members/${m.userId}`, { method: 'PATCH', body: { role: e.target.value } }))
                        }
                      >
                        {assignable.map((r) => (
                          <option key={r} value={r}>
                            {COMPANY_ROLE_LABEL[r]}
                          </option>
                        ))}
                      </Select>
                      <button
                        type="button"
                        className="font-inter text-xs font-semibold text-brand-muted hover:text-brand-red"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Remove ${m.name} from ${data.company.name}? They keep their login but lose access to the company’s work.`,
                            )
                          ) {
                            void run(
                              m.userId,
                              () => api(`/team/members/${m.userId}`, { method: 'DELETE' }),
                              `${m.name} was removed from the team.`,
                            );
                          }
                        }}
                      >
                        Remove
                      </button>
                    </span>
                  ) : (
                    <Pill kind={m.role === 'OWNER' ? 'dark' : 'neutral'}>{COMPANY_ROLE_LABEL[m.role]}</Pill>
                  )}
                </li>
              ))}
            </ul>
          </Card>

          {data.invitations.length > 0 && (
            <section aria-labelledby="pending">
              <h2 id="pending" className="mb-3 font-poppins text-lg font-bold text-brand-black">
                Invitations not yet accepted
              </h2>
              <Card>
                <ul className="divide-y divide-brand-border">
                  {data.invitations.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                      <span className="min-w-0 font-inter text-[13px] text-brand-body">
                        <span className="font-semibold text-brand-black">{i.name || i.email}</span>
                        {i.name ? ` · ${i.email}` : ''} · {COMPANY_ROLE_LABEL[i.role]}
                        <span className="block text-xs text-brand-hint">
                          Sent {date(i.createdAt)}
                          {i.invitedBy ? ` by ${i.invitedBy}` : ''} · link works until {date(i.expiresAt)}
                        </span>
                      </span>
                      {data.canManage && (
                        <button
                          type="button"
                          className="font-inter text-xs font-semibold text-brand-muted hover:text-brand-red"
                          onClick={() => run(i.id, () => api(`/team/invitations/${i.id}`, { method: 'DELETE' }), 'Invitation withdrawn.')}
                        >
                          Withdraw
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          )}

          {!data.members.find((m) => m.isYou && m.role === 'OWNER') && (
            <button
              type="button"
              className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-red"
              onClick={() => {
                const me = data.members.find((m) => m.isYou)!;
                if (window.confirm(`Leave ${data.company.name}? You keep your login, with an empty account of your own.`)) {
                  void run('leave', async () => {
                    await api(`/team/members/${me.userId}`, { method: 'DELETE' });
                    window.location.href = '/dashboard/';
                  });
                }
              }}
            >
              Leave this company account
            </button>
          )}
        </div>

        <div className="space-y-6">
          {data.canManage &&
            (data.company.isPersonal ? (
              <Card className="p-5">
                <h2 className="font-poppins text-[16px] font-bold text-brand-black">Invite colleagues</h2>
                <p className="mt-2 font-inter text-[13px] leading-relaxed text-brand-muted">
                  This is a personal account. Add your company name in{' '}
                  <a href="/settings/" className="font-semibold text-brand-red hover:underline">
                    Settings
                  </a>{' '}
                  first, then invite your team.
                </p>
              </Card>
            ) : (
              <Card className="p-5">
                <h2 className="font-poppins text-[16px] font-bold text-brand-black">Invite a colleague</h2>
                <p className="mt-1 font-inter text-[13px] text-brand-muted">They get an email with a link to create their login.</p>
                <form
                  className="mt-4 space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      'invite',
                      async () => {
                        await api('/team/invitations', {
                          method: 'POST',
                          body: { email: form.email.trim(), role: form.role, ...(form.name.trim() ? { name: form.name.trim() } : {}) },
                        });
                        setForm({ email: '', name: '', role: form.role });
                      },
                      `Invitation sent to ${form.email.trim()}.`,
                    );
                  }}
                >
                  <div>
                    <Label htmlFor="i-email">Work email</Label>
                    <Input id="i-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                  </div>
                  <div>
                    <Label htmlFor="i-name">Name (optional)</Label>
                    <Input id="i-name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </div>
                  <div role="radiogroup" aria-label="Role" className="space-y-2">
                    <p className="font-inter text-[13px] font-semibold text-brand-black">Role</p>
                    {assignable.map((r) => (
                      <button
                        key={r}
                        type="button"
                        role="radio"
                        aria-checked={form.role === r}
                        onClick={() => setForm({ ...form, role: r })}
                        className={cx(
                          'block w-full rounded-lg border px-3 py-2.5 text-left',
                          form.role === r ? 'border-brand-black bg-brand-surface' : 'border-brand-border hover:border-brand-black',
                        )}
                      >
                        <span className="block font-poppins text-[13px] font-semibold text-brand-black">{COMPANY_ROLE_LABEL[r]}</span>
                        <span className="block font-inter text-xs leading-snug text-brand-muted">{COMPANY_ROLE_HELP[r]}</span>
                      </button>
                    ))}
                  </div>
                  <Button type="submit" className="w-full" busy={busy === 'invite'} disabled={!form.email.includes('@')}>
                    Send invitation
                  </Button>
                </form>
              </Card>
            ))}
          <Card className="p-5">
            <h2 className="font-poppins text-[16px] font-bold text-brand-black">What each role can do</h2>
            <dl className="mt-3 space-y-3">
              {ROLES.map((r) => (
                <div key={r}>
                  <dt className="font-poppins text-[13px] font-semibold text-brand-black">{COMPANY_ROLE_LABEL[r]}</dt>
                  <dd className="font-inter text-[13px] leading-relaxed text-brand-muted">{COMPANY_ROLE_HELP[r]}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function Team() {
  return <ClientFrame active="Team">{() => <Body />}</ClientFrame>;
}

// ---------------------------------------------------------------- joining from an invitation

const STRENGTH_BAR = ['bg-brand-border', 'bg-brand-red', 'bg-brand-warn', 'bg-brand-ok'];

export function JoinForm() {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [info, setInfo] = useState<InvitationInfo | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [f, setF] = useState({ title: '', firstName: '', lastName: '', password: '', phone: '' });
  const s = useSubmit();
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const strength = passwordStrength(f.password);

  useEffect(() => {
    api<{ invitation: InvitationInfo }>('/auth/invitation/lookup', { method: 'POST', body: { token } })
      .then((r) => {
        setInfo(r.invitation);
        const [first, ...rest] = (r.invitation.name ?? '').split(' ');
        setF((x) => ({ ...x, firstName: first ?? '', lastName: rest.join(' ') }));
      })
      .catch((e) => setLookupError(e instanceof ApiError ? e.message : 'This invitation could not be opened.'));
  }, [token]);

  if (lookupError) {
    return (
      <AuthCard title="Invitation">
        <Notice kind="error">{lookupError}</Notice>
      </AuthCard>
    );
  }
  if (!info) return <Loading />;

  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void s.run(async () => {
      const body = Object.fromEntries(Object.entries({ ...f, token }).filter(([, v]) => v.trim() !== ''));
      await api('/auth/invitation/accept', { method: 'POST', body });
      window.location.href = '/dashboard/?welcome=team';
    });
  };

  return (
    <AuthCard
      title={`Join ${info.company}`}
      sub={`${info.invitedBy ?? 'A colleague'} invited you as ${COMPANY_ROLE_LABEL[info.role].toLowerCase()}. ${COMPANY_ROLE_HELP[info.role]}`}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {s.error && <Notice kind="error">{s.error}</Notice>}
        <div>
          <Label htmlFor="j-email">Email</Label>
          <Input id="j-email" value={info.email} disabled readOnly />
        </div>
        <div className="grid gap-3 sm:grid-cols-[96px_minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <Label htmlFor="j-title">Title</Label>
            <Select id="j-title" value={f.title} onChange={set('title')}>
              <option value="">None</option>
              {TITLES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="j-first" required>
              First name
            </Label>
            <Input
              id="j-first"
              autoComplete="given-name"
              value={f.firstName}
              onChange={set('firstName')}
              aria-invalid={!!s.fields.firstName}
            />
            <FieldError>{s.fields.firstName}</FieldError>
          </div>
          <div>
            <Label htmlFor="j-last" required>
              Last name
            </Label>
            <Input
              id="j-last"
              autoComplete="family-name"
              value={f.lastName}
              onChange={set('lastName')}
              aria-invalid={!!s.fields.lastName}
            />
            <FieldError>{s.fields.lastName}</FieldError>
          </div>
        </div>
        <div>
          <Label htmlFor="j-pw" required hint="At least 10 characters, with a letter and a number.">
            Choose a password
          </Label>
          <Input
            id="j-pw"
            type="password"
            autoComplete="new-password"
            value={f.password}
            onChange={set('password')}
            aria-invalid={!!s.fields.password}
          />
          <div className="mt-2 flex gap-1" aria-hidden="true">
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={cx('h-1 flex-1 rounded-full', strength.score >= n ? STRENGTH_BAR[strength.score] : 'bg-brand-border')}
              />
            ))}
          </div>
          <FieldError>{s.fields.password}</FieldError>
        </div>
        <div>
          <Label htmlFor="j-phone">Phone (optional)</Label>
          <Input id="j-phone" type="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} aria-invalid={!!s.fields.phone} />
          <FieldError>{s.fields.phone}</FieldError>
        </div>
        <Button type="submit" className="w-full" busy={s.busy}>
          Join {info.company}
        </Button>
        <p className="font-inter text-xs leading-relaxed text-brand-hint">By joining you accept the privacy policy of CADLETE Designs.</p>
      </form>
    </AuthCard>
  );
}
