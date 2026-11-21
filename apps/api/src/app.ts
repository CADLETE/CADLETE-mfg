import express, { type Router } from 'express';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import { API_PREFIX, type Audience } from '@cadlete/shared';
import type { AppContext } from './context';
import { audienceCors, originGuard, rateLimiters, securityHeaders } from './http/security';
import { errorHandler, notFoundHandler } from './http/errors';
import { actorMiddleware } from './auth/actor';
import { clientAuthRoutes, consoleAuthRoutes } from './auth/routes';
import { fileRoutes } from './files/routes';
import { catalogRoutes } from './catalog/routes';
import { quoteRequestRoutes, quoteRoutes } from './quotes/routes';
import { staffRoutes } from './staff/routes';
import { staffQuoteOrderRoutes } from './staff/quotes-orders';
import { adminRoutes } from './admin/routes';
import { billingRoutes, orderRoutes, paymentWebhookRoutes } from './orders/routes';
import { staffFulfilmentRoutes } from './orders/staff-routes';
import { projectRoutes } from './projects/routes';
import { accountRoutes } from './account/routes';
import { homeRoutes } from './home/routes';
import { clientReviewRoutes, staffReviewRoutes } from './review/routes';
import { clientRepeatRoutes, staffRepeatRoutes } from './repeat/routes';
import { handoffRoutes, teamRoutes } from './team/routes';
import { clientSupportRoutes, staffSupportRoutes } from './support/routes';
import { staffCrmRoutes } from './staff/crm';
import { clientToolRoutes, staffToolRoutes } from './tooling/routes';
import { staffCostingRoutes } from './costing/routes';
import { clientDeliveryRoutes, staffDeliveryRoutes } from './delivery/routes';
import { staffSupplierRoutes } from './suppliers/routes';
import { staffAiRoutes } from './ai/routes';
import { rateRoutes } from './rates/routes';
import { staffUserRoutes } from './admin/staff-users';

export function createApp(ctx: AppContext) {
  const app = express();
  app.disable('x-powered-by');
  if (ctx.config.TRUST_PROXY) app.set('trust proxy', ctx.config.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger: ctx.logger,
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: ctx.config.NODE_ENV !== 'test',
    }),
  );
  app.use(securityHeaders());

  // Monitoring probe: no cookies, no data.
  app.get('/api/v1/health', async (_req, res) => {
    await ctx.db.$queryRaw`SELECT 1`;
    res.set('Cache-Control', 'no-store').json({ ok: true });
  });

  // Provider webhooks need the raw body for signature checks and carry no browser
  // origin, so they are mounted before the JSON parser and the audience guards.
  app.use('/api/v1/payments/webhooks', paymentWebhookRoutes(ctx));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const limits = rateLimiters(ctx.config);

  /**
   * One router per app. Each has its own CORS allowlist (that app's origin
   * only), its own origin + CSRF guard and its own session cookie, so a
   * session from one app is never read on another app's routes.
   */
  const slice = (audience: Audience): Router => {
    const r = express.Router();
    r.use(audienceCors(ctx.config, audience));
    r.use(limits.api);
    r.use(originGuard(ctx.config, audience));
    r.use(actorMiddleware(ctx.db, ctx.config, audience));
    return r;
  };

  const staff = slice('staff');
  staff.use('/auth', consoleAuthRoutes(ctx, limits.auth, 'staff'));
  staff.use(staffRoutes(ctx));
  staff.use(staffQuoteOrderRoutes(ctx));
  staff.use(staffReviewRoutes(ctx));
  staff.use(staffFulfilmentRoutes(ctx, limits.upload));
  staff.use(staffRepeatRoutes(ctx));
  staff.use(staffSupportRoutes(ctx));
  staff.use(staffCrmRoutes(ctx));
  staff.use(staffToolRoutes(ctx));
  staff.use(staffCostingRoutes(ctx));
  staff.use(staffDeliveryRoutes(ctx));
  staff.use(staffSupplierRoutes(ctx));
  staff.use(staffAiRoutes(ctx));
  staff.use(notFoundHandler);

  const admin = slice('admin');
  admin.use('/auth', consoleAuthRoutes(ctx, limits.auth, 'admin'));
  admin.use(adminRoutes(ctx));
  admin.use(staffUserRoutes(ctx));
  admin.use(rateRoutes(ctx, limits.upload));
  admin.use(notFoundHandler);

  const client = slice('client');
  client.use('/auth', clientAuthRoutes(ctx, limits.auth));
  client.use('/services', catalogRoutes(ctx, limits.pricing));
  client.use('/files', fileRoutes(ctx, limits.upload));
  client.use('/quote-requests', quoteRequestRoutes(ctx, limits.pricing));
  client.use('/quote-requests', clientReviewRoutes(ctx));
  client.use('/quote-requests', clientDeliveryRoutes(ctx));
  client.use('/quotes', quoteRoutes(ctx));
  client.use('/quotes', handoffRoutes(ctx));
  client.use('/team', teamRoutes(ctx));
  client.use('/support', clientSupportRoutes(ctx));
  client.use('/orders', orderRoutes(ctx));
  client.use('/tools', clientToolRoutes(ctx));
  client.use('/billing', billingRoutes(ctx));
  client.use('/repeat-parts', clientRepeatRoutes(ctx));
  client.use('/projects', projectRoutes(ctx));
  client.use('/account', accountRoutes(ctx, limits.auth));
  client.use(homeRoutes(ctx));

  // The staff and admin slices are mounted first and end in their own 404, so
  // a request for them can never fall through to the client routes.
  app.use(`/api/v1${API_PREFIX.staff}`, staff);
  app.use(`/api/v1${API_PREFIX.admin}`, admin);
  app.use(`/api/v1${API_PREFIX.client}`, client);

  app.use(notFoundHandler);
  app.use(errorHandler());
  return app;
}
