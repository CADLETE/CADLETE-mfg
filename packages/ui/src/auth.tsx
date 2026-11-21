import { useState, type ReactNode, type SubmitEvent } from 'react';
import { api, ApiError } from '@cadlete/shared/api';
import { fieldErrors, loginSchema, passwordResetConfirmSchema, passwordResetRequestSchema } from '@cadlete/shared/schemas';
import { Button, FieldError, Input, Label, Notice } from './components';
import { CodeInput, RecoveryCodes, SetupKey } from './security';

/** Only same-app relative paths are accepted as post-login redirects. */
export function safeNext(): string | null {
  const n = new URLSearchParams(window.location.search).get('next');
  return n && n.startsWith('/') && !n.startsWith('//') && !n.includes('\\') ? n : null;
}

/** The form side of a sign-in screen: a red section label, the heading, a line under it, then the form. */
export function AuthCard({ title, sub, eyebrow, children }: { title: string; sub?: ReactNode; eyebrow?: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[440px]">
      {eyebrow && (
        <p className="mb-3 flex items-center gap-2.5 font-inter text-[11px] font-bold uppercase tracking-[0.14em] text-brand-red lg:hidden">
          <span className="h-[2px] w-[22px] bg-brand-red" aria-hidden="true" />
          {eyebrow}
        </p>
      )}
      <h1 className="font-poppins text-[30px] font-extrabold leading-tight tracking-[-1px] text-brand-black md:text-[34px]">{title}</h1>
      {sub && <p className="mt-2.5 font-inter text-[15px] leading-relaxed text-brand-muted">{sub}</p>}
      <div className="mt-8">{children}</div>
    </div>
  );
}

/** Runs a form submission and collects the API's error message and per-field errors. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        if (e.details) setFields(Object.fromEntries(e.details.map((d) => [d.path, d.message])));
      } else setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, fields, setFields, run };
}

type Step =
  | { kind: 'password' }
  | { kind: 'code'; challenge: string }
  | { kind: 'setup'; challenge: string; secret: string; otpauthUrl: string }
  | { kind: 'codes'; codes: string[] };

type LoginReply =
  | { ok: true }
  | { ok: false; mfa: 'code'; challenge: string }
  | { ok: false; mfa: 'setup'; challenge: string; secret: string; otpauthUrl: string };

export function LoginForm({
  title = 'Sign in',
  sub,
  eyebrow,
  footer,
  home = '/',
  forgotHref = '/forgot-password/',
}: {
  title?: string;
  sub?: ReactNode;
  eyebrow?: string;
  /** Shown under the form, for example the way to create an account. */
  footer?: ReactNode;
  /** Where to go after signing in when no ?next= is given. */
  home?: string;
  forgotHref?: string;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [show, setShow] = useState(false);
  const s = useSubmit();
  const go = () => {
    window.location.href = safeNext() ?? home;
  };

  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      s.setFields(fieldErrors(parsed.error));
      return;
    }
    void s.run(async () => {
      const r = await api<LoginReply>('/auth/login', { method: 'POST', body: parsed.data });
      if (r.ok) go();
      else if (r.mfa === 'code') setStep({ kind: 'code', challenge: r.challenge });
      else setStep({ kind: 'setup', challenge: r.challenge, secret: r.secret, otpauthUrl: r.otpauthUrl });
    });
  };

  const second = (challenge: string) => (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void s.run(async () => {
      try {
        const r = await api<{ ok: true; recoveryCodes: string[] | null }>('/auth/login/mfa', { method: 'POST', body: { challenge, code } });
        if (r.recoveryCodes) setStep({ kind: 'codes', codes: r.recoveryCodes });
        else go();
      } catch (err) {
        // An expired challenge means starting again from the password.
        if (err instanceof ApiError && err.code === 'mfa_expired') {
          setStep({ kind: 'password' });
          setCode('');
        }
        throw err;
      }
    });
  };

  if (step.kind === 'codes') {
    return (
      <AuthCard title="Two-step sign-in is on" sub="From now on, each sign-in asks for a code from your phone.">
        <RecoveryCodes codes={step.codes} onDone={go} doneLabel="I have saved them, continue" />
      </AuthCard>
    );
  }

  if (step.kind === 'code' || step.kind === 'setup') {
    const setup = step.kind === 'setup';
    return (
      <AuthCard
        title={setup ? 'Set up two-step sign-in' : 'Enter your code'}
        sub={
          setup
            ? 'Your administrator asks every staff account to use a code from a phone app as well as the password. It takes a minute.'
            : 'Open your authenticator app and enter the six-digit code for CADLETE.'
        }
      >
        <form onSubmit={second(step.challenge)} className="space-y-4" noValidate>
          {s.error && <Notice kind="error">{s.error}</Notice>}
          {setup && <SetupKey secret={step.secret} otpauthUrl={step.otpauthUrl} />}
          <div>
            <Label htmlFor="mfa-code">{recovery ? 'Recovery code' : 'Six-digit code'}</Label>
            <CodeInput value={code} onChange={setCode} recovery={recovery} invalid={!!s.error} />
          </div>
          <Button type="submit" busy={s.busy} className="w-full" disabled={recovery ? code.length < 8 : code.length !== 6}>
            {setup ? 'Turn on and sign in' : 'Sign in'}
          </Button>
          {!setup && (
            <button
              type="button"
              onClick={() => {
                setRecovery(!recovery);
                setCode('');
              }}
              className="w-full text-center font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
            >
              {recovery ? 'Use a code from my phone' : 'Lost your phone? Use a recovery code'}
            </button>
          )}
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={title} sub={sub} eyebrow={eyebrow}>
      <form onSubmit={submit} className="space-y-5" noValidate>
        {s.error && <Notice kind="error">{s.error}</Notice>}
        <div>
          <Label htmlFor="email">Work email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!s.fields.email}
          />
          <FieldError>{s.fields.email}</FieldError>
        </div>
        <div>
          <div className="flex items-baseline justify-between">
            <Label htmlFor="password">Password</Label>
            <a href={forgotHref} className="font-inter text-xs font-semibold text-brand-muted hover:text-brand-black">
              Forgot password?
            </a>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              required
              className="pr-16"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!s.fields.password}
            />
            <button
              type="button"
              onClick={() => setShow(!show)}
              aria-pressed={show}
              aria-label={show ? 'Hide password' : 'Show password'}
              className="absolute inset-y-0 right-0 px-3 font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
            >
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
          <FieldError>{s.fields.password}</FieldError>
        </div>
        <Button type="submit" busy={s.busy} className="w-full !py-3.5">
          Sign in
        </Button>
      </form>
      {footer && <div className="mt-8 border-t border-brand-border pt-6 font-inter text-[14px] text-brand-muted">{footer}</div>}
    </AuthCard>
  );
}

export function ForgotForm({ loginHref = '/login/' }: { loginHref?: string }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const s = useSubmit();
  return (
    <AuthCard title="Reset your password" sub="We will email you a link to choose a new password.">
      {sent ? (
        <Notice>If an account exists for {email}, a reset link is on its way. The link works once and expires in 1 hour.</Notice>
      ) : (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = passwordResetRequestSchema.safeParse({ email });
            if (!parsed.success) {
              s.setFields(fieldErrors(parsed.error));
              return;
            }
            void s.run(async () => {
              await api('/auth/password-reset/request', { method: 'POST', body: parsed.data });
              setSent(true);
            });
          }}
        >
          {s.error && <Notice kind="error">{s.error}</Notice>}
          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={!!s.fields.email}
            />
            <FieldError>{s.fields.email}</FieldError>
          </div>
          <Button type="submit" busy={s.busy} className="w-full">
            Send reset link
          </Button>
          <p className="text-center font-inter text-xs text-brand-muted">
            <a href={loginHref} className="font-semibold underline underline-offset-2 hover:text-brand-black">
              Back to sign in
            </a>
          </p>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetForm({ loginHref = '/login/' }: { loginHref?: string }) {
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const s = useSubmit();
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  return (
    <AuthCard title="Choose your password">
      {done ? (
        <Notice>
          Your password is saved. Any other sign-ins of this account were ended.{' '}
          <a href={loginHref} className="font-semibold underline underline-offset-2">
            Sign in
          </a>
        </Notice>
      ) : (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = passwordResetConfirmSchema.safeParse({ token, password });
            if (!parsed.success) {
              const errs = fieldErrors(parsed.error);
              s.setFields(errs.token ? { password: 'This link is invalid or has expired. Please request a new one.' } : errs);
              return;
            }
            void s.run(async () => {
              await api('/auth/password-reset/confirm', { method: 'POST', body: parsed.data });
              setDone(true);
            });
          }}
        >
          {s.error && <Notice kind="error">{s.error}</Notice>}
          <div>
            <Label htmlFor="password" hint="At least 10 characters, with a letter and a number.">
              New password
            </Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!s.fields.password}
            />
            <FieldError>{s.fields.password}</FieldError>
          </div>
          <Button type="submit" busy={s.busy} className="w-full">
            Save password
          </Button>
        </form>
      )}
    </AuthCard>
  );
}
