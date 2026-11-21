import { useEffect, useState, type ChangeEvent, type SubmitEvent } from 'react';
import { TITLES, fieldErrors, passwordStrength, registerFormSchema } from '@cadlete/shared/schemas';
import { Button, FieldError, Input, Label, Notice, Select, cx } from '@cadlete/ui';
import { AuthCard, ForgotForm, LoginForm, ResetForm, safeNext, useSubmit } from '@cadlete/ui/auth';
import { api, ApiError, WEBSITE_URL } from '../../lib/api';
import { CountrySelect } from '../settings/Settings';

const link = 'font-semibold text-brand-black underline underline-offset-2';

export function ClientLogin() {
  return (
    <LoginForm
      home="/dashboard/"
      eyebrow="Customer portal"
      title="Welcome back"
      sub="Sign in to get quotes, follow your jobs and reorder parts."
      footer={
        <>
          New to CADLETE?{' '}
          <a className={link} href={`/register/${window.location.search}`}>
            Create an account
          </a>{' '}
          and get your first quote in a few minutes.
        </>
      }
    />
  );
}

export function ClientForgot() {
  return <ForgotForm />;
}

export function ClientReset() {
  return <ResetForm />;
}

const STRENGTH_BAR = ['bg-brand-border', 'bg-brand-red', 'bg-brand-warn', 'bg-brand-ok'];

/** Sign-up: the details an engineer needs to send a quotation, and nothing more. */
export function RegisterForm() {
  const [f, setF] = useState({
    title: '',
    firstName: '',
    lastName: '',
    companyName: '',
    country: '',
    email: '',
    password: '',
    phone: '',
    postalCode: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const s = useSubmit();
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const strength = passwordStrength(f.password);

  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Empty optional fields are left out; the server applies the same rules again.
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== ''));
    const parsed = registerFormSchema.safeParse(body);
    if (!parsed.success) {
      s.setFields(fieldErrors(parsed.error));
      return;
    }
    void s.run(async () => {
      await api('/auth/register', { method: 'POST', body: parsed.data });
      window.location.href = safeNext() ?? '/dashboard/?welcome=1';
    });
  };

  return (
    <div className="w-full">
      <div>
        <p className="mb-3 flex items-center gap-2.5 font-inter text-[11px] font-bold uppercase tracking-[0.14em] text-brand-red lg:hidden">
          <span className="h-[2px] w-[22px] bg-brand-red" aria-hidden="true" />
          Customer portal
        </p>
        <h1 className="font-poppins text-[30px] font-extrabold leading-tight tracking-[-1px] text-brand-black md:text-[34px]">
          Create your account
        </h1>
        <p className="mt-2.5 font-inter text-[15px] leading-relaxed text-brand-muted">
          The details an engineer needs to send your quotation, asked once. Already have an account?{' '}
          <a className={link} href={`/login/${window.location.search}`}>
            Sign in
          </a>
        </p>

        <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
          {s.error && <Notice kind="error">{s.error}</Notice>}
          <div className="grid gap-4 sm:grid-cols-[104px_minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <Label htmlFor="title">Title</Label>
              <Select id="title" autoComplete="honorific-prefix" value={f.title} onChange={set('title')}>
                <option value="">None</option>
                {TITLES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="firstName" required>
                First name
              </Label>
              <Input
                id="firstName"
                autoComplete="given-name"
                value={f.firstName}
                onChange={set('firstName')}
                aria-invalid={!!s.fields.firstName}
              />
              <FieldError>{s.fields.firstName}</FieldError>
            </div>
            <div>
              <Label htmlFor="lastName" required>
                Last name
              </Label>
              <Input
                id="lastName"
                autoComplete="family-name"
                value={f.lastName}
                onChange={set('lastName')}
                aria-invalid={!!s.fields.lastName}
              />
              <FieldError>{s.fields.lastName}</FieldError>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="company" hint="Leave empty if you are ordering as an individual.">
                Company
              </Label>
              <Input id="company" autoComplete="organization" value={f.companyName} onChange={set('companyName')} />
            </div>
            <div>
              <Label htmlFor="country" required hint="Decides the taxes shown on your quotations.">
                Country
              </Label>
              <CountrySelect id="country" value={f.country} invalid={!!s.fields.country} onChange={(country) => setF({ ...f, country })} />
              <FieldError>{s.fields.country}</FieldError>
            </div>
          </div>

          <div>
            <Label htmlFor="email" required>
              Work email
            </Label>
            <Input id="email" type="email" autoComplete="email" value={f.email} onChange={set('email')} aria-invalid={!!s.fields.email} />
            <FieldError>{s.fields.email}</FieldError>
          </div>

          <div>
            <Label htmlFor="password" required>
              Create your password
            </Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                className="pr-16"
                value={f.password}
                onChange={set('password')}
                aria-invalid={!!s.fields.password}
                aria-describedby="password-help"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 px-3 font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <span className="flex flex-1 gap-1" aria-hidden="true">
                {[1, 2, 3].map((n) => (
                  <span
                    key={n}
                    className={cx('h-1 flex-1 rounded-full', strength.score >= n ? STRENGTH_BAR[strength.score] : STRENGTH_BAR[0])}
                  />
                ))}
              </span>
              <span id="password-help" className="font-inter text-xs text-brand-hint" aria-live="polite">
                {strength.label ? `Password strength: ${strength.label}` : 'At least 10 characters, with a letter and a number'}
              </span>
            </div>
            <FieldError>{s.fields.password}</FieldError>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="phone" hint="With country code. An engineer may call about your design.">
                Phone or WhatsApp
              </Label>
              <Input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                value={f.phone}
                onChange={set('phone')}
                aria-invalid={!!s.fields.phone}
              />
              <FieldError>{s.fields.phone}</FieldError>
            </div>
            <div>
              <Label htmlFor="postalCode" hint="Helps us estimate delivery.">
                Postal code
              </Label>
              <Input id="postalCode" autoComplete="postal-code" value={f.postalCode} onChange={set('postalCode')} />
            </div>
          </div>

          <Button type="submit" busy={s.busy} className="w-full !py-3.5">
            Create account
          </Button>
          <p className="font-inter text-xs leading-relaxed text-brand-hint">
            By creating an account you agree to our{' '}
            <a href={`${WEBSITE_URL}/privacy-policy/`} className="underline underline-offset-2" target="_blank" rel="noopener noreferrer">
              privacy policy
            </a>
            . We use your details to prepare quotations and to contact you about your requests.
          </p>
        </form>
      </div>
    </div>
  );
}

export function VerifyEmail() {
  const [state, setState] = useState<'working' | 'ok' | 'failed'>('working');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token') ?? '';
    api('/auth/verify-email', { method: 'POST', body: { token } })
      .then(() => setState('ok'))
      .catch((e) => {
        setMessage(e instanceof ApiError ? e.message : 'Verification failed.');
        setState('failed');
      });
  }, []);
  return (
    <AuthCard title="Confirm your email">
      {state === 'working' && (
        <p className="font-inter text-sm text-brand-muted" role="status">
          Confirming…
        </p>
      )}
      {state === 'ok' && (
        <Notice>
          Your email is confirmed. You can now approve quotes and place orders.{' '}
          <a href="/dashboard/" className="font-semibold underline underline-offset-2">
            Go to your account
          </a>
        </Notice>
      )}
      {state === 'failed' && <Notice kind="error">{message}</Notice>}
    </AuthCard>
  );
}
