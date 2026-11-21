import { Pill } from '@cadlete/ui';

/** Where a job stands against its reply or quote deadline (from the API). */
export type Deadline = { state: 'met' | 'due' | 'overdue' | 'paused' | 'none'; dueAt: string | null };

/** "45 min", "3 h 10 min", "2 days". */
export function span(ms: number): string {
  const min = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 && h < 10 ? `${h} h ${min % 60} min` : `${h} h`;
  return `${Math.round(h / 24)} days`;
}

export function DeadlineChip({ d, what }: { d: Deadline | undefined; what: 'Reply' | 'Quote' }) {
  if (!d || d.state === 'none' || !d.dueAt) return null;
  const left = new Date(d.dueAt).getTime() - Date.now();
  if (d.state === 'met') return <Pill kind="good">{what === 'Reply' ? 'Replied' : 'Quoted'}</Pill>;
  if (d.state === 'paused') return <Pill kind="neutral">{what}: customer’s move</Pill>;
  if (d.state === 'overdue')
    return (
      <Pill kind="bad">
        {what} overdue {span(left)}
      </Pill>
    );
  return (
    <Pill kind={left < 3_600_000 ? 'warn' : 'dark'}>
      {what} due in {span(left)}
    </Pill>
  );
}

/** The deadline that matters next: the reply until it is sent, then the quote. */
export function nextDeadline(
  reply: Deadline | undefined,
  quote: Deadline | undefined,
): { d: Deadline | undefined; what: 'Reply' | 'Quote' } {
  if (reply && reply.state !== 'met' && reply.state !== 'none') return { d: reply, what: 'Reply' };
  return { d: quote, what: 'Quote' };
}
