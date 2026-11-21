import { z } from 'zod';
import { AUDIENCES, type Audience } from '@cadlete/shared';

const bool = z.enum(['true', 'false', '1', '0', 'yes', 'no']).transform((v) => v === 'true' || v === '1' || v === 'yes');

/** A browser origin (scheme + host + port). Anything after the host is dropped. */
const origin = z
  .string()
  .url()
  .transform((u) => new URL(u).origin);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url(),
  /**
   * The three front ends. Each is the only browser origin allowed to use its
   * own slice of the API, and email links point at these addresses.
   */
  CLIENT_APP_URL: origin,
  STAFF_APP_URL: origin,
  ADMIN_APP_URL: origin,
  /** The public marketing website. Used for outbound links only; it is never allowed to call this API. */
  WEBSITE_URL: origin.default('https://cadletedesigns.com'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  STORAGE_DIR: z.string().default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(100),
  ANALYSIS_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
  ANALYSIS_MAX_MEMORY_MB: z.coerce.number().int().positive().default(1536),
  /**
   * Let visitors without an account upload files and start quote requests in a
   * guest workspace. Off by default. CADLETE Mfg switches it on so the public
   * quote bar and /quote/ show prices before sign-up; sending a request still
   * needs an account, which claims the guest workspace.
   */
  ALLOW_GUEST_QUOTES: bool.default(false),
  /** Allow pricing versions flagged isDemo. Forced off in production. */
  ALLOW_DEMO_PRICING: bool.default(false),
  /** Run the background worker inside the API process (fine for one instance). */
  RUN_WORKER: bool.default(true),
  /** Razorpay (India). Payments are unavailable until all three are set. */
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  /** Anthropic API key for AI-drafted DFM reviews. Off when unset. */
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-opus-5-5'),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('CADLETE Designs <info@cadletedesigns.com>'),
  /** Where new-request notifications go. */
  STAFF_NOTIFY_EMAIL: z.string().email().default('info@cadletedesigns.com'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Config = z.infer<typeof schema> & {
  isProduction: boolean;
  /** The one browser origin allowed per audience. */
  origins: Record<Audience, string>;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid server configuration: ${issues}`);
  }
  const c = parsed.data;
  const isProduction = c.NODE_ENV === 'production';
  if (isProduction && c.ALLOW_DEMO_PRICING) {
    // Refuse to boot rather than silently quote demo numbers to real customers.
    throw new Error('ALLOW_DEMO_PRICING must be false in production.');
  }

  const origins: Record<Audience, string> = { client: c.CLIENT_APP_URL, staff: c.STAFF_APP_URL, admin: c.ADMIN_APP_URL };
  // The apps are isolated from each other by origin. Two apps on one origin
  // would share a cookie jar and a script context, so that is a boot error.
  if (new Set(Object.values(origins)).size !== AUDIENCES.length) {
    throw new Error('CLIENT_APP_URL, STAFF_APP_URL and ADMIN_APP_URL must be three different origins.');
  }
  for (const audience of AUDIENCES) {
    if (origins[audience] === c.WEBSITE_URL) {
      throw new Error(`The ${audience} app must not share an origin with the marketing website (WEBSITE_URL).`);
    }
    if (isProduction && !origins[audience].startsWith('https://')) {
      throw new Error(`The ${audience} app URL must use https in production.`);
    }
  }
  return { ...c, isProduction, origins };
}

/** Absolute link into one of the apps, for emails and PDFs. `path` starts with "/". */
export function appUrl(config: Config, audience: Audience, path: string): string {
  return `${config.origins[audience]}${path}`;
}
