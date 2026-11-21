import { useEffect, useState } from 'react';
import { api, ApiError } from '@cadlete/shared/api';
import { Button, FieldError, Input, Label, Notice, cx } from './components';

/**
 * Two-step sign-in pieces shared by the staff and admin consoles: the setup
 * key, the recovery codes screen, and the signed-in "Two-step sign-in" panel.
 */

/** The setup key in groups of four, with a copy button and a link for phone apps. */
export function SetupKey({ secret, otpauthUrl }: { secret: string; otpauthUrl: string }) {
  const [copied, setCopied] = useState(false);
  const grouped = secret.match(/.{1,4}/g)?.join(' ') ?? secret;
  return (
    <ol className="space-y-3 font-inter text-[13px] leading-relaxed text-brand-body">
      <li>
        <span className="font-semibold text-brand-black">1.</span> Open an authenticator app on your phone (Google Authenticator, Microsoft
        Authenticator, 1Password or similar) and add a new account.
      </li>
      <li>
        <span className="font-semibold text-brand-black">2.</span> Choose to enter a setup key, and type this one:
        <span className="mt-2 flex flex-wrap items-center gap-2">
          <code className="rounded-md bg-brand-surface px-3 py-2 font-mono text-[14px] tracking-[0.12em] text-brand-black">{grouped}</code>
          <button
            type="button"
            className="font-inter text-xs font-semibold text-brand-red hover:underline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(secret);
                setCopied(true);
              } catch {
                /* the key is on screen to type */
              }
            }}
          >
            {copied ? 'Copied' : 'Copy key'}
          </button>
          <a
            href={otpauthUrl}
            className="font-inter text-xs font-semibold text-brand-muted underline-offset-2 hover:text-brand-black hover:underline"
          >
            Open in an authenticator app on this device
          </a>
        </span>
      </li>
      <li>
        <span className="font-semibold text-brand-black">3.</span> Enter the six-digit code the app shows.
      </li>
    </ol>
  );
}

/** Shown once, right after two-step sign-in is turned on. */
export function RecoveryCodes({
  codes,
  onDone,
  doneLabel = 'I have saved them',
}: {
  codes: string[];
  onDone: () => void;
  doneLabel?: string;
}) {
  const download = () => {
    const blob = new Blob([`CADLETE recovery codes\nEach code works once, instead of a code from your phone.\n\n${codes.join('\n')}\n`], {
      type: 'text/plain',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cadlete-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-4">
      <Notice kind="warn" title="Save your recovery codes">
        If you lose your phone, each of these codes lets you sign in once. They are shown only now.
      </Notice>
      <ul className="grid grid-cols-2 gap-2 rounded-lg bg-brand-surface p-4">
        {codes.map((c) => (
          <li key={c} className="font-mono text-[14px] tracking-[0.08em] text-brand-black">
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onClick={download}>
          Download as a text file
        </Button>
        <Button onClick={onDone}>{doneLabel}</Button>
      </div>
    </div>
  );
}

/** A code field that accepts six digits, or a recovery code when `recovery` is set. */
export function CodeInput({
  value,
  onChange,
  recovery,
  invalid,
  id = 'mfa-code',
}: {
  value: string;
  onChange: (v: string) => void;
  recovery?: boolean;
  invalid?: boolean;
  id?: string;
}) {
  return (
    <Input
      id={id}
      autoComplete="one-time-code"
      inputMode={recovery ? 'text' : 'numeric'}
      maxLength={recovery ? 12 : 6}
      placeholder={recovery ? 'XXXX-XXXX' : '123456'}
      aria-invalid={invalid}
      value={value}
      onChange={(e) => onChange(recovery ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, ''))}
      className={cx('font-mono text-[18px] tracking-[0.3em]', !recovery && 'max-w-[200px]')}
    />
  );
}

type Status = { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number; required: boolean };

/** The signed-in person's own two-step sign-in: turn it on, see its state, turn it off. */
export function MfaSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [turningOff, setTurningOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<Status>('/auth/mfa')
      .then(setStatus)
      .catch(() => setError('Could not load your sign-in settings.'));
  useEffect(() => {
    void load();
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!status) return error ? <Notice kind="error">{error}</Notice> : null;

  if (codes) {
    return (
      <RecoveryCodes
        codes={codes}
        doneLabel="Done"
        onDone={() => {
          setCodes(null);
          void load();
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      {status.enabled ? (
        <>
          <p className="font-inter text-[14px] leading-relaxed text-brand-body">
            <span className="mr-2 inline-flex rounded-full bg-brand-ok-bg px-2.5 py-1 font-inter text-[11px] font-semibold text-brand-ok">
              On
            </span>
            Every sign-in asks for a code from your phone. {status.recoveryCodesLeft} recovery{' '}
            {status.recoveryCodesLeft === 1 ? 'code is' : 'codes are'} left.
          </p>
          {status.required ? (
            <p className="font-inter text-[13px] text-brand-muted">
              Two-step sign-in is required for every staff account. If you change phones, ask a super administrator to reset it.
            </p>
          ) : turningOff ? (
            <div className="max-w-sm space-y-3">
              <Label htmlFor="mfa-pw">Your password</Label>
              <Input
                id="mfa-pw"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <div className="flex gap-3">
                <Button
                  variant="dark"
                  busy={busy}
                  disabled={!password}
                  onClick={() =>
                    run(async () => {
                      await api('/auth/mfa/disable', { method: 'POST', body: { password } });
                      setTurningOff(false);
                      setPassword('');
                      await load();
                    })
                  }
                >
                  Turn off two-step sign-in
                </Button>
                <Button variant="ghost" onClick={() => setTurningOff(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setTurningOff(true)}>
              Turn off
            </Button>
          )}
        </>
      ) : setup ? (
        <div className="space-y-4">
          <SetupKey secret={setup.secret} otpauthUrl={setup.otpauthUrl} />
          <div>
            <Label htmlFor="mfa-code">Code from the app</Label>
            <CodeInput value={code} onChange={setCode} />
            <FieldError>{null}</FieldError>
          </div>
          <div className="flex gap-3">
            <Button
              busy={busy}
              disabled={code.length !== 6}
              onClick={() =>
                run(async () => {
                  const r = await api<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: { code } });
                  setSetup(null);
                  setCode('');
                  setCodes(r.recoveryCodes);
                })
              }
            >
              Turn on
            </Button>
            <Button variant="ghost" onClick={() => setSetup(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="font-inter text-[14px] leading-relaxed text-brand-body">
            Off. Turn it on so that a stolen password alone cannot open your account: each sign-in will also ask for a code from your phone.
          </p>
          <Button busy={busy} onClick={() => run(async () => setSetup(await api('/auth/mfa/setup', { method: 'POST' })))}>
            Set up two-step sign-in
          </Button>
        </>
      )}
    </div>
  );
}
