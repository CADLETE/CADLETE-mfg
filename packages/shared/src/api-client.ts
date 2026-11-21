import { API_PREFIX, CSRF_HEADER, CSRF_VALUE, type Audience } from './audience';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

let base: string | null = null;

/**
 * Each app calls this once (src/lib/api.ts) with the API's origin and its own
 * audience. Every path passed to the helpers below is then relative to that
 * audience's slice of the API, so the staff console can only ever address
 * /api/v1/staff/... and the admin console /api/v1/admin/...
 *
 * `origin` is the API origin, for example https://api.example.com. An empty
 * string means "same origin" (the app's host proxies /api to the API).
 */
export function configureApi(opts: { origin: string; audience: Audience }): void {
  base = `${opts.origin.replace(/\/+$/, '')}/api/v1${API_PREFIX[opts.audience]}`;
}

export function apiBase(): string {
  if (base === null) throw new Error('API client is not configured. Import the app’s src/lib/api.ts before calling the API.');
  return base;
}

async function parse(res: Response) {
  const text = await res.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    /* non-JSON error page from a proxy: fall through to the generic message */
  }
  if (!res.ok) {
    const e = body?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? 'Something went wrong. Please try again.', e.details);
  }
  return body;
}

/** JSON request with cookies and the CSRF header every write needs. */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    method: opts.method ?? 'GET',
    credentials: 'include',
    headers: {
      [CSRF_HEADER]: CSRF_VALUE,
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  return parse(res);
}

/** Multipart upload with progress to the file store (POST /files). */
export function uploadFile(file: File, onProgress: (pct: number) => void, fields: Record<string, string> = {}): Promise<{ file: any }> {
  return uploadTo('/files', file, onProgress, fields);
}

/** Multipart upload with progress to any route (fetch has no upload progress, XHR does). */
export function uploadTo<T = any>(
  path: string,
  file: File,
  onProgress: (pct: number) => void,
  fields: Record<string, string> = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${apiBase()}${path}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader(CSRF_HEADER, CSRF_VALUE);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: any = {};
      try {
        body = JSON.parse(xhr.responseText || '{}');
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else
        reject(new ApiError(xhr.status, body?.error?.code ?? 'upload_failed', body?.error?.message ?? 'Upload failed. Please try again.'));
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', 'Network error. Check your connection and try again.'));
    const form = new FormData();
    // Text fields go first so the server has them before the file stream starts.
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append('file', file);
    xhr.send(form);
  });
}

export async function fetchBinary(path: string): Promise<ArrayBuffer> {
  const res = await fetch(`${apiBase()}${path}`, { credentials: 'include', headers: { [CSRF_HEADER]: CSRF_VALUE } });
  if (!res.ok) throw new ApiError(res.status, 'preview_failed', 'Preview could not be loaded.');
  return res.arrayBuffer();
}

export const previewUrl = (fileId: string, kind: string) => `${apiBase()}/files/${fileId}/preview/${kind}`;
export const downloadUrl = (fileId: string) => `${apiBase()}/files/${fileId}/content`;
/** A PNG, JPEG or WebP photo, served for display (stage updates, mold passport). */
export const photoUrl = (fileId: string) => `${apiBase()}/files/${fileId}/photo`;
