import { createContext, useContext } from 'react';
import type { Me } from '../frame';

/**
 * Who is using the quote wizard: a signed-in customer, or a visitor without an
 * account (null) on the public quote page. Guests can upload, configure and
 * see prices; sending the request needs an account, which takes the guest's
 * draft over at sign-up (the API moves the guest workspace into the company).
 */
const QuoteViewer = createContext<Me | null>(null);

export const QuoteViewerProvider = QuoteViewer.Provider;
export const useQuoteViewer = () => useContext(QuoteViewer);

/** Where a guest goes to create an account (or sign in) and come back to this draft. */
export function accountLinks(draftId: string | null) {
  const back = draftId ? `/quote/?draft=${encodeURIComponent(draftId)}` : '/quote/';
  const next = encodeURIComponent(back);
  return { register: `/register/?next=${next}`, login: `/login/?next=${next}` };
}
