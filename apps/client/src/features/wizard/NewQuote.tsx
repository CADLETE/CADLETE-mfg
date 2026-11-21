import { SectionLabel } from '@cadlete/ui';
import ClientFrame from '../frame';
import QuoteWizard from './QuoteWizard';
import { QuoteViewerProvider } from './viewer';

/** The quote wizard, inside the signed-in frame. */
export default function NewQuote() {
  return (
    <ClientFrame active="New quote">
      {(me) => (
        <div className="space-y-6">
          <div>
            <SectionLabel>New quote</SectionLabel>
            <h1 className="font-poppins text-[28px] font-extrabold tracking-[-1px] text-brand-black md:text-[32px]">Start a quote</h1>
            <p className="mt-1 max-w-2xl font-inter text-[14px] leading-relaxed text-brand-muted">
              Choose a service and upload your files. Where a price cannot be worked out from the file alone, an engineer prepares your
              quotation.
            </p>
          </div>
          <QuoteViewerProvider value={me}>
            <QuoteWizard />
          </QuoteViewerProvider>
        </div>
      )}
    </ClientFrame>
  );
}
