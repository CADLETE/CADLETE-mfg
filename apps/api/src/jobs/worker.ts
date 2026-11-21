import { randomUUID } from 'node:crypto';
import type { AppContext } from '../context';
import { claimJob, completeJob, failJob, type JobRow } from './queue';
import { analyzeFile } from '../files/service';
import { renderEmail, type EmailTemplate } from '../mail/templates';
import { expireQuotes, sendFollowUp } from '../quotes/manage';
import { escalateMissedDeadlines } from '../ownership/service';

type Handler = (ctx: AppContext, payload: any) => Promise<void>;

export const handlers: Record<string, Handler> = {
  'file.analyze': (ctx, p) => analyzeFile(ctx, String(p.fileId)),
  'email.send': (ctx, p) => ctx.mailer.send(renderEmail(p as EmailTemplate)),
  'quote.followup': (ctx, p) => sendFollowUp(ctx, String(p.quoteId), Number(p.version)),
};

async function runOne(ctx: AppContext, job: JobRow): Promise<void> {
  const handler = handlers[job.type];
  if (!handler) {
    await failJob(ctx.db, job, `No handler for job type ${job.type}`, false);
    return;
  }
  try {
    await handler(ctx, job.payload);
    await completeJob(ctx.db, job.id);
  } catch (err) {
    const outcome = await failJob(ctx.db, job, (err as Error)?.stack ?? String(err), true);
    ctx.logger.error({ jobId: job.id, type: job.type, outcome, err }, 'job failed');
  }
}

/** Processes every due job now. Used by tests and by the dev seed script. */
export async function drainJobs(ctx: AppContext, max = 100): Promise<number> {
  const id = `drain-${randomUUID()}`;
  let n = 0;
  while (n < max) {
    const job = await claimJob(ctx.db, id);
    if (!job) break;
    await runOne(ctx, job);
    n++;
  }
  return n;
}

export function startWorker(ctx: AppContext, opts: { concurrency?: number; pollMs?: number } = {}) {
  const concurrency = opts.concurrency ?? 2;
  const pollMs = opts.pollMs ?? 1000;
  let stopping = false;
  const loops: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++) {
    const workerId = `worker-${process.pid}-${i}`;
    loops.push(
      (async () => {
        while (!stopping) {
          try {
            const job = await claimJob(ctx.db, workerId);
            if (job) {
              await runOne(ctx, job);
              continue;
            }
          } catch (err) {
            ctx.logger.error({ err }, 'worker loop error');
          }
          await new Promise((r) => setTimeout(r, pollMs));
        }
      })(),
    );
  }
  // Housekeeping: expire quotations whose validity has passed (hourly).
  const housekeeping = setInterval(() => {
    expireQuotes(ctx.db)
      .then((n) => n && ctx.logger.info({ expired: n }, 'quotes expired'))
      .catch((err) => ctx.logger.error({ err }, 'quote expiry failed'));
  }, 60 * 60_000);
  housekeeping.unref();
  // Missed reply and quote deadlines are escalated once each (every 10 minutes).
  const deadlines = setInterval(() => {
    escalateMissedDeadlines(ctx)
      .then((n) => n && ctx.logger.info({ escalated: n }, 'missed deadlines escalated'))
      .catch((err) => ctx.logger.error({ err }, 'deadline check failed'));
  }, 10 * 60_000);
  deadlines.unref();
  ctx.logger.info({ concurrency }, 'background worker started');
  return {
    async stop() {
      stopping = true;
      clearInterval(housekeeping);
      clearInterval(deadlines);
      await Promise.all(loops);
    },
  };
}
