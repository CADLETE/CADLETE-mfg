import type { FileDto } from '@cadlete/shared';

/** Helpers shared by the quote wizard and the homepage quote bar. */

export const DRAFT_KEY = 'cadlete.quoteDraft.v1';
/** The draft this browser is working on, so a refresh or a hand-off resumes it. */
export const draftStore = {
  get: () => {
    try {
      return localStorage.getItem(DRAFT_KEY);
    } catch {
      return null;
    }
  },
  set: (id: string) => {
    try {
      localStorage.setItem(DRAFT_KEY, id);
    } catch {
      /* private mode: drafts just are not resumable */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
  },
};

export const PART_CATEGORIES = new Set(['mesh3d', 'brep3d', 'drawing2d', 'native_cad']);
export const isPart = (f: FileDto) =>
  !!f.format &&
  (f.format.key === 'gerber-zip' || (PART_CATEGORIES.has(f.format.category) && !['gerber-layer', 'excellon'].includes(f.format.key)));
export const roleFor = (f: FileDto) =>
  f.format?.key === 'pdf'
    ? 'drawing'
    : f.format?.category === 'image'
      ? 'photo'
      : f.format?.category === 'electronics_data'
        ? 'bom'
        : f.format?.key === 'office-doc'
          ? 'specification'
          : 'other';
export const baseName = (n: string) => n.replace(/\.[^.]+$/, '').slice(0, 200) || 'Part';
export const processing = (f?: FileDto) => !!f && (f.status === 'QUEUED' || f.status === 'PROCESSING');
