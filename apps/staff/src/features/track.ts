import { TRACK_LABEL, type Track } from '@cadlete/shared';

/** A job's position in staff words: whose move it is, then the stop. */
export function staffTrack(t: Track): string {
  const who = t.paused
    ? 'On hold'
    : t.turn === 'you'
      ? 'Waiting for customer'
      : t.turn === 'cadlete'
        ? 'With us'
        : t.turn === 'done'
          ? 'Delivered'
          : 'Closed';
  return `${who} · ${TRACK_LABEL[t.stop]}`;
}
