import 'dotenv/config';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import request from 'supertest';
import type { Express } from 'express';
import { API_PREFIX, CSRF_HEADER, CSRF_VALUE, type Audience } from '@cadlete/shared';
import { createApp } from '../src/app';
import { createDb } from '../src/db';
import { createLogger } from '../src/logger';
import { LocalStorage } from '../src/files/storage';
import { LogMailer } from '../src/mail/mailer';
import { loadConfig } from '../src/config';
import type { AppContext } from '../src/context';
import { syncServiceCatalog } from '../src/catalog/routes';
import { DEMO_PARAMS } from '../src/pricing/demo-params';
import { hashPassword } from '../src/auth/service';
import { drainJobs } from '../src/jobs/worker';
import type { StaffRole } from '../src/generated/prisma/enums';

/** The three apps' origins in tests. */
export const ORIGINS: Record<Audience, string> = {
  client: 'http://localhost:4400',
  staff: 'http://localhost:4500',
  admin: 'http://localhost:4600',
};
/** Base path of each audience's slice of the API. */
export const BASE: Record<Audience, string> = {
  client: `/api/v1${API_PREFIX.client}`,
  staff: `/api/v1${API_PREFIX.staff}`,
  admin: `/api/v1${API_PREFIX.admin}`,
};
const STORAGE = path.resolve('storage-test');

export type TestCtx = AppContext & { mailer: LogMailer };

export function testContext(overrides: Record<string, string> = {}): TestCtx {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL!,
    CLIENT_APP_URL: ORIGINS.client,
    STAFF_APP_URL: ORIGINS.staff,
    ADMIN_APP_URL: ORIGINS.admin,
    WEBSITE_URL: 'http://localhost:4321',
    SESSION_SECRET: 'test-secret-test-secret-test-secret-123',
    STORAGE_DIR: STORAGE,
    ALLOW_DEMO_PRICING: 'true',
    // The older suites exercise the guest workspace, which production keeps switched off.
    // client-app.test.ts covers the default (account required).
    ALLOW_GUEST_QUOTES: 'true',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
  const logger = createLogger('silent');
  return {
    config,
    logger,
    db: createDb(config.DATABASE_URL),
    storage: new LocalStorage(STORAGE),
    mailer: new LogMailer(logger),
    payments: null,
    ai: null,
  };
}

const TABLES = [
  'AuditLog',
  'CostEstimate',
  'AiReview',
  'RateCard',
  'WebhookEvent',
  'OrderDocument',
  'OrderSample',
  'Shipment',
  'ReviewFinding',
  'RepeatPart',
  'SupportMessage',
  'SupportThread',
  'Invitation',
  'Payment',
  'OrderEvent',
  'OrderItem',
  'ToolPhoto',
  'ToolEvent',
  'Tool',
  'Order',
  'Supplier',
  'QuoteApproval',
  'QuoteLineItem',
  'QuoteVersion',
  'Quote',
  'CrmActivity',
  'QuoteRequestFile',
  'QuoteRequestItem',
  'QuoteRequest',
  'Project',
  'Lead',
  'ProcessingArtifact',
  'FileAnalysis',
  'FileAsset',
  'Job',
  'PricingRuleVersion',
  'Service',
  'Setting',
  'ReferenceCounter',
  'Session',
  'UserToken',
  'EngineerProfile',
  'CompanyMembership',
  'Address',
  'Company',
  'Guest',
  'User',
];

/** Fresh database state per test file: truncate, then catalogue + demo pricing. */
export async function resetDb(ctx: TestCtx, opts: { demoPricing?: boolean } = {}) {
  await ctx.db.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await rm(STORAGE, { recursive: true, force: true });
  await syncServiceCatalog(ctx);
  if (opts.demoPricing !== false) {
    for (const [slug, params] of Object.entries(DEMO_PARAMS)) {
      const service = await ctx.db.service.findUniqueOrThrow({ where: { slug } });
      await ctx.db.pricingRuleVersion.create({
        data: {
          serviceId: service.id,
          version: 1,
          status: 'PUBLISHED',
          isDemo: true,
          currency: 'INR',
          params: params as object,
          publishedAt: new Date(),
        },
      });
    }
  }
  await ctx.db.setting.create({
    data: {
      key: 'commercial',
      value: { taxRules: [{ country: 'IN', label: 'GST', ratePct: 18 }], untaxedNote: 'Taxes confirmed on the final quotation.' },
    },
  });
}

/** A browser tab in one of the apps: keeps cookies and always sends that app's
 * Origin plus the CSRF header, exactly like the real front end. */
export function browser(app: Express, audience: Audience = 'client') {
  const agent = request.agent(app);
  const h = (r: request.Test) => r.set(CSRF_HEADER, CSRF_VALUE).set('Origin', ORIGINS[audience]);
  return {
    agent,
    audience,
    get: (url: string) => h(agent.get(url)),
    post: (url: string, body?: object) => h(agent.post(url)).send(body ?? {}),
    patch: (url: string, body?: object) => h(agent.patch(url)).send(body ?? {}),
    put: (url: string, body?: object) => h(agent.put(url)).send(body ?? {}),
    del: (url: string) => h(agent.delete(url)),
    upload: (buf: Buffer, name: string) => h(agent.post('/api/v1/files')).attach('file', buf, name),
    /** Multipart upload to any route, with text fields sent before the file. */
    uploadTo: (url: string, buf: Buffer, name: string, fields: Record<string, string> = {}) => {
      let r = h(agent.post(url));
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r.attach('file', buf, name);
    },
  };
}

export function makeApp(ctx: TestCtx) {
  return createApp(ctx);
}

export async function createStaff(
  ctx: TestCtx,
  role: StaffRole,
  email = `${role.toLowerCase()}@cadlete.test`,
  password = 'Staff-password-123',
) {
  await ctx.db.user.create({
    data: { email, name: role, passwordHash: await hashPassword(password), kind: 'STAFF', staffRole: role, emailVerifiedAt: new Date() },
  });
  return { email, password };
}

/** Signs existing credentials in to the staff or admin console and returns that browser tab. */
export async function signIn(app: Express, audience: Audience, creds: { email: string; password: string }) {
  const b = browser(app, audience);
  await b.post(`${BASE[audience]}/auth/login`, creds).expect(200);
  return b;
}

/** Reads the raw session token an app set on sign-in. */
export function sessionToken(res: { headers: Record<string, unknown> }, audience: Audience): string {
  const header = ([] as string[]).concat((res.headers['set-cookie'] as string[] | string | undefined) ?? []).join('\n');
  const m = header.match(new RegExp(`cad_${audience}_sid=([^;]+)`));
  if (!m?.[1]) throw new Error(`no ${audience} session cookie in response`);
  return m[1];
}

export async function processJobs(ctx: TestCtx) {
  return drainJobs(ctx);
}
