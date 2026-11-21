import { buildContext } from './bootstrap';
import { createApp } from './app';
import { startWorker } from './jobs/worker';
import { syncServiceCatalog } from './catalog/routes';

const ctx = buildContext();
await syncServiceCatalog(ctx);
const app = createApp(ctx);
const server = app.listen(ctx.config.PORT, () => {
  ctx.logger.info(
    { port: ctx.config.PORT, env: ctx.config.NODE_ENV, demoPricing: ctx.config.ALLOW_DEMO_PRICING },
    'CADLETE portal API listening',
  );
});
const worker = ctx.config.RUN_WORKER ? startWorker(ctx) : null;

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  ctx.logger.info({ signal }, 'shutting down');
  server.close();
  await worker?.stop();
  await ctx.db.$disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
