import type { FileDto } from '@cadlete/shared';
import { api, ApiError, uploadFile } from '../../lib/api';
import { baseName, draftStore, isPart, roleFor } from '../wizard/parts';

/**
 * Starts a quote from outside the quote page (the homepage quote bar, a
 * service page, the free viewers): creates a draft for the service (in the
 * browser's guest workspace when there is no account), uploads the files,
 * saves the first choices and opens /quote/ on that draft. Prices are always
 * worked out by the API afterwards; nothing here decides a price.
 */
export async function startQuote({
  service,
  files,
  quantity = 1,
  configuration = {},
  options = {},
  cta,
  onStatus = () => {},
}: {
  service: string;
  files: File[];
  quantity?: number;
  /** Per-part choices to keep (anything left out is filled from the file's analysis). */
  configuration?: Record<string, unknown>;
  /** Answers to the service's questions. */
  options?: Record<string, unknown>;
  /** Where the visitor started, for attribution. */
  cta: string;
  onStatus?: (text: string) => void;
}): Promise<void> {
  try {
    onStatus('Starting your quote');
    const { request } = await api<{ request: { id: string } }>('/quote-requests', {
      method: 'POST',
      body: { serviceSlug: service, source: 'website', attribution: { cta } },
    });
    const uploaded: FileDto[] = [];
    for (const [i, f] of files.entries()) {
      onStatus(files.length > 1 ? `Uploading ${i + 1} of ${files.length}` : 'Uploading your file');
      const { file } = await uploadFile(f, () => {});
      uploaded.push(file as FileDto);
    }
    onStatus('Opening your quote');
    const answers = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== '' && v !== undefined && v !== null));
    await api(`/quote-requests/${request.id}`, {
      method: 'PATCH',
      body: {
        items: uploaded.filter(isPart).map((f) => ({ fileId: f.id, name: baseName(f.name), quantity, configuration, note: null })),
        attachments: uploaded.filter((f) => !isPart(f)).map((f) => ({ fileId: f.id, role: roleFor(f) })),
        options: answers,
      },
    });
    draftStore.set(request.id);
    window.location.href = `/quote/?draft=${encodeURIComponent(request.id)}`;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      // Guest quotes are switched off on this server: an account comes first.
      window.location.href = `/register/?next=${encodeURIComponent(`/quote/?service=${service}`)}`;
      return new Promise(() => {});
    }
    throw e instanceof ApiError ? e : new Error('Something went wrong. Please try again.');
  }
}
