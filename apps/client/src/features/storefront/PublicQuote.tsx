import { useEffect, useState } from 'react';
import type { ClientMe } from '@cadlete/shared';
import { Loading } from '@cadlete/ui';
import { api } from '../../lib/api';
import type { Me } from '../frame';
import QuoteWizard from '../wizard/QuoteWizard';
import { QuoteViewerProvider } from '../wizard/viewer';

/**
 * The quote flow on the public site. Works for visitors without an account
 * (a guest workspace on the API) and for signed-in customers alike; a guest
 * creates an account at the last step and comes back to the same draft.
 */
export default function PublicQuote() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    api<ClientMe>('/auth/me')
      .then((m) => setMe(m.authenticated ? m : null))
      .catch(() => setMe(null));
  }, []);
  if (me === undefined) return <Loading label="Opening the quote" />;
  return (
    <div className="space-y-4">
      {me ? (
        <p className="font-inter text-[13px] text-brand-muted">
          Signed in as <strong className="text-brand-black">{me.user.name}</strong>.{' '}
          <a href="/dashboard/" className="font-semibold text-brand-red hover:underline">
            Go to your account
          </a>
        </p>
      ) : (
        <p className="font-inter text-[13px] text-brand-muted">
          No account needed to see prices.{' '}
          <a
            href={`/login/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
            className="font-semibold text-brand-red hover:underline"
          >
            Sign in
          </a>{' '}
          if you already have one.
        </p>
      )}
      <QuoteViewerProvider value={me}>
        <QuoteWizard />
      </QuoteViewerProvider>
    </div>
  );
}
