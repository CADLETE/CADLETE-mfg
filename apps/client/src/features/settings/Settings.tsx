import { useCallback, useEffect, useState, type ReactNode, type SubmitEvent } from 'react';
import type { AccountData, AddressDto } from '@cadlete/shared';
import { COMMON_COUNTRY_CODES, countryName, countryOptions } from '@cadlete/shared';
import {
  TITLES,
  addressSchema,
  changePasswordSchema,
  companySchema,
  fieldErrors,
  passwordStrength,
  profileSchema,
  type AnySchema,
} from '@cadlete/shared/schemas';
import { Button, Card, FieldError, Input, Label, Loading, Notice, PageHeader, Pill, Select } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { api, ApiError } from '../../lib/api';
import ClientFrame from '../frame';

const COUNTRIES = countryOptions();

export function CountrySelect({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  return (
    <Select id={id} value={value} aria-invalid={invalid} autoComplete="country" onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a country…</option>
      <optgroup label="Most used">
        {COMMON_COUNTRY_CODES.map((c) => (
          <option key={`top-${c}`} value={c}>
            {countryName(c)}
          </option>
        ))}
      </optgroup>
      <optgroup label="All countries">
        {COUNTRIES.map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </optgroup>
    </Select>
  );
}

/** One settings form: validates with the shared schema, saves, reports back. */
function useSection<T extends Record<string, unknown>>(schema: AnySchema, send: (body: unknown) => Promise<void>) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (value: T, success = 'Saved.') => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      setMessage(null);
      return false;
    }
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      await send(parsed.data);
      setMessage({ ok: true, text: success });
      return true;
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.details) setErrors(Object.fromEntries(e.details.map((d) => [d.path, d.message])));
        setMessage({ ok: false, text: e.message });
      } else setMessage({ ok: false, text: 'Could not save. Please try again.' });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { errors, message, busy, submit };
}

function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <Card className="p-5 md:p-6">
      <h2 className="font-poppins text-lg font-bold text-brand-black">{title}</h2>
      {sub && <p className="mt-1 font-inter text-[13px] leading-relaxed text-brand-muted">{sub}</p>}
      <div className="mt-5">{children}</div>
    </Card>
  );
}

const Message = ({ m }: { m: { ok: boolean; text: string } | null }) =>
  m ? <Notice kind={m.ok ? 'info' : 'error'}>{m.text}</Notice> : null;

// ---------------------------------------------------------------- profile

function Profile({ account, onSaved }: { account: AccountData; onSaved: () => void }) {
  const [v, setV] = useState({ title: account.user.title ?? '', name: account.user.name, phone: account.user.phone ?? '' });
  const s = useSection(profileSchema, (body) => api('/account/profile', { method: 'PATCH', body }));
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void s.submit(v).then((ok) => ok && onSaved());
  };
  return (
    <Section title="Your details" sub="Used on your quotations, and by the engineer who works on your request.">
      <form onSubmit={save} noValidate className="space-y-4">
        <Message m={s.message} />
        <div className="grid gap-4 sm:grid-cols-[120px_minmax(0,1fr)]">
          <div>
            <Label htmlFor="s-title">Title</Label>
            <Select id="s-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })}>
              <option value="">None</option>
              {TITLES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="s-name" required>
              Full name
            </Label>
            <Input
              id="s-name"
              autoComplete="name"
              value={v.name}
              aria-invalid={!!s.errors.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
            <FieldError>{s.errors.name}</FieldError>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="s-email" hint={account.user.emailVerified ? 'Confirmed.' : 'Not confirmed yet. Check your inbox for our link.'}>
              Email
            </Label>
            <Input id="s-email" value={account.user.email} disabled readOnly />
          </div>
          <div>
            <Label htmlFor="s-phone" hint="With country code, so an engineer can call about your design.">
              Phone or WhatsApp
            </Label>
            <Input
              id="s-phone"
              type="tel"
              autoComplete="tel"
              placeholder="+91 98765 43210"
              value={v.phone}
              aria-invalid={!!s.errors.phone}
              onChange={(e) => setV({ ...v, phone: e.target.value })}
            />
            <FieldError>{s.errors.phone}</FieldError>
          </div>
        </div>
        <Button type="submit" busy={s.busy}>
          Save details
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- company

function Company({ account, onSaved }: { account: AccountData; onSaved: () => void }) {
  const c = account.company;
  const [v, setV] = useState({
    name: c.isPersonal ? '' : c.name,
    country: c.country ?? '',
    postalCode: c.postalCode ?? '',
    taxId: c.taxId ?? '',
    website: c.website ?? '',
  });
  const s = useSection(companySchema, (body) => api('/account/company', { method: 'PATCH', body }));
  const locked = !account.canManageCompany;
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void s.submit(v).then((ok) => ok && onSaved());
  };
  return (
    <Section
      title="Company and billing"
      sub={
        locked
          ? 'Only a company owner or admin can change these.'
          : 'The billing country decides which taxes are shown on your quotations. Tax numbers are checked by our finance team.'
      }
    >
      <form onSubmit={save} noValidate className="space-y-4">
        <Message m={s.message} />
        {c.isPersonal && <Notice>You are quoting as an individual. Add a company name to quote and order as a business.</Notice>}
        <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="c-name" required>
              Company name
            </Label>
            <Input
              id="c-name"
              autoComplete="organization"
              value={v.name}
              aria-invalid={!!s.errors.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
            <FieldError>{s.errors.name}</FieldError>
          </div>
          <div>
            <Label htmlFor="c-country">Billing country</Label>
            <CountrySelect id="c-country" value={v.country} invalid={!!s.errors.country} onChange={(country) => setV({ ...v, country })} />
            <FieldError>{s.errors.country}</FieldError>
          </div>
          <div>
            <Label htmlFor="c-postal">Postal code</Label>
            <Input
              id="c-postal"
              autoComplete="postal-code"
              value={v.postalCode}
              onChange={(e) => setV({ ...v, postalCode: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="c-tax" hint="GSTIN, VAT number or similar.">
              Tax number
            </Label>
            <Input id="c-tax" value={v.taxId} onChange={(e) => setV({ ...v, taxId: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="c-web">Website</Label>
            <Input
              id="c-web"
              type="url"
              inputMode="url"
              placeholder="example.com"
              value={v.website}
              aria-invalid={!!s.errors.website}
              onChange={(e) => setV({ ...v, website: e.target.value })}
            />
            <FieldError>{s.errors.website}</FieldError>
          </div>
        </fieldset>
        {!locked && (
          <Button type="submit" busy={s.busy}>
            Save company
          </Button>
        )}
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- addresses

const emptyAddress = { label: '', line1: '', line2: '', city: '', region: '', postalCode: '', country: '', isDefault: false };

function AddressForm({ initial, onDone, onCancel }: { initial?: AddressDto; onDone: () => void; onCancel: () => void }) {
  const [v, setV] = useState(
    initial
      ? {
          label: initial.label ?? '',
          line1: initial.line1,
          line2: initial.line2 ?? '',
          city: initial.city,
          region: initial.region ?? '',
          postalCode: initial.postalCode ?? '',
          country: initial.country,
          isDefault: initial.isDefault,
        }
      : emptyAddress,
  );
  const s = useSection(addressSchema, (body) =>
    initial ? api(`/account/addresses/${initial.id}`, { method: 'PATCH', body }) : api('/account/addresses', { method: 'POST', body }),
  );
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void s.submit(v).then((ok) => ok && onDone());
  };
  return (
    <form onSubmit={save} noValidate className="space-y-4 rounded-xl border border-brand-border bg-brand-surface/60 p-5">
      <Message m={s.message} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="a-label" hint="Optional. For example Factory, Head office, Warehouse.">
            Name for this address
          </Label>
          <Input id="a-label" value={v.label} onChange={set('label')} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="a-line1" required>
            Street address
          </Label>
          <Input id="a-line1" autoComplete="address-line1" value={v.line1} aria-invalid={!!s.errors.line1} onChange={set('line1')} />
          <FieldError>{s.errors.line1}</FieldError>
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="a-line2">Building, floor, landmark</Label>
          <Input id="a-line2" autoComplete="address-line2" value={v.line2} onChange={set('line2')} />
        </div>
        <div>
          <Label htmlFor="a-city" required>
            City
          </Label>
          <Input id="a-city" autoComplete="address-level2" value={v.city} aria-invalid={!!s.errors.city} onChange={set('city')} />
          <FieldError>{s.errors.city}</FieldError>
        </div>
        <div>
          <Label htmlFor="a-region">State or region</Label>
          <Input id="a-region" autoComplete="address-level1" value={v.region} onChange={set('region')} />
        </div>
        <div>
          <Label htmlFor="a-postal">Postal code</Label>
          <Input id="a-postal" autoComplete="postal-code" value={v.postalCode} onChange={set('postalCode')} />
        </div>
        <div>
          <Label htmlFor="a-country" required>
            Country
          </Label>
          <CountrySelect id="a-country" value={v.country} invalid={!!s.errors.country} onChange={(country) => setV({ ...v, country })} />
          <FieldError>{s.errors.country}</FieldError>
        </div>
      </div>
      <label className="flex items-center gap-2.5 font-inter text-[13px] text-brand-body">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--black)]"
          checked={v.isDefault}
          onChange={(e) => setV({ ...v, isDefault: e.target.checked })}
        />
        Use as my default delivery address
      </label>
      <div className="flex gap-3">
        <Button type="submit" busy={s.busy}>
          {initial ? 'Save address' : 'Add address'}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Addresses({ account, onSaved }: { account: AccountData; onSaved: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = () => {
    setEditing(null);
    onSaved();
  };
  const remove = async (id: string) => {
    setError(null);
    try {
      await api(`/account/addresses/${id}`, { method: 'DELETE' });
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not remove the address.');
    }
  };
  return (
    <Section
      title="Delivery addresses"
      sub="Saved here so you do not have to retype them. The delivery details for each order are confirmed with you before dispatch."
    >
      <div className="space-y-3">
        {error && <Notice kind="error">{error}</Notice>}
        {account.addresses.length === 0 && editing !== 'new' && (
          <p className="font-inter text-[14px] text-brand-muted">No addresses saved yet.</p>
        )}
        {account.addresses.map((a) =>
          editing === a.id ? (
            <AddressForm key={a.id} initial={a} onDone={done} onCancel={() => setEditing(null)} />
          ) : (
            <div key={a.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-brand-border p-4">
              <address className="font-inter text-[14px] not-italic leading-relaxed text-brand-body">
                <span className="flex items-center gap-2 font-poppins font-semibold text-brand-black">
                  {a.label || 'Address'}
                  {a.isDefault && <Pill kind="dark">Default</Pill>}
                </span>
                {a.line1}
                {a.line2 ? `, ${a.line2}` : ''}
                <br />
                {[a.city, a.region, a.postalCode].filter(Boolean).join(', ')}
                <br />
                {countryName(a.country)}
              </address>
              {account.canManageCompany && (
                <span className="flex gap-4 font-inter text-[13px] font-semibold">
                  <button type="button" className="text-brand-black hover:text-brand-red" onClick={() => setEditing(a.id)}>
                    Edit
                  </button>
                  <button type="button" className="text-brand-muted hover:text-brand-red" onClick={() => remove(a.id)}>
                    Remove
                  </button>
                </span>
              )}
            </div>
          ),
        )}
        {editing === 'new' ? (
          <AddressForm onDone={done} onCancel={() => setEditing(null)} />
        ) : (
          account.canManageCompany && (
            <Button variant="secondary" onClick={() => setEditing('new')}>
              <Icon name="plus" className="h-4 w-4" />
              Add an address
            </Button>
          )
        )}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- password

function Password() {
  const [v, setV] = useState({ currentPassword: '', newPassword: '' });
  const s = useSection(changePasswordSchema, (body) => api('/account/password', { method: 'POST', body }));
  const strength = passwordStrength(v.newPassword);
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void s
      .submit(v, 'Password changed. Other devices have been signed out.')
      .then((ok) => ok && setV({ currentPassword: '', newPassword: '' }));
  };
  return (
    <Section title="Password" sub="Changing it signs you out on every other device.">
      <form onSubmit={save} noValidate className="space-y-4">
        <Message m={s.message} />
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="pw-current">Current password</Label>
            <Input
              id="pw-current"
              type="password"
              autoComplete="current-password"
              value={v.currentPassword}
              aria-invalid={!!s.errors.currentPassword}
              onChange={(e) => setV({ ...v, currentPassword: e.target.value })}
            />
            <FieldError>{s.errors.currentPassword}</FieldError>
          </div>
          <div>
            <Label htmlFor="pw-new">New password</Label>
            <Input
              id="pw-new"
              type="password"
              autoComplete="new-password"
              value={v.newPassword}
              aria-invalid={!!s.errors.newPassword}
              onChange={(e) => setV({ ...v, newPassword: e.target.value })}
            />
            <p className="mt-1 font-inter text-xs text-brand-hint">
              At least 10 characters, with a letter and a number.{strength.label ? ` Strength: ${strength.label}.` : ''}
            </p>
            <FieldError>{s.errors.newPassword}</FieldError>
          </div>
        </div>
        <Button type="submit" variant="dark" busy={s.busy}>
          Change password
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- page

function Body() {
  const [account, setAccount] = useState<AccountData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<AccountData>('/account')
      .then(setAccount)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your settings.'));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="space-y-6">
      <PageHeader label="Settings" title="Profile and settings" sub="Your contact details, company, delivery addresses and password." />
      {error && <Notice kind="error">{error}</Notice>}
      {!account && !error && <Loading />}
      {account && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Profile account={account} onSaved={load} />
          <Company account={account} onSaved={load} />
          <Addresses account={account} onSaved={load} />
          <Password />
        </div>
      )}
    </div>
  );
}

export default function Settings() {
  return <ClientFrame active="Settings">{() => <Body />}</ClientFrame>;
}
