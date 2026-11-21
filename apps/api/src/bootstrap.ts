import path from 'node:path';
import { loadConfig, type Config } from './config';
import { createDb } from './db';
import { createLogger } from './logger';
import { LocalStorage } from './files/storage';
import { LogMailer, SmtpMailer } from './mail/mailer';
import { RazorpayProvider } from './payments/provider';
import type { AppContext } from './context';
import { AnthropicDfm } from './ai/dfm';

export function buildContext(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): AppContext {
  const config = { ...loadConfig(env), ...overrides };
  const logger = createLogger(config.LOG_LEVEL);
  return {
    config,
    logger,
    db: createDb(config.DATABASE_URL),
    storage: new LocalStorage(path.resolve(config.STORAGE_DIR)),
    mailer: config.SMTP_URL ? new SmtpMailer(config.SMTP_URL, config.MAIL_FROM) : new LogMailer(logger),
    payments:
      config.RAZORPAY_KEY_ID && config.RAZORPAY_KEY_SECRET
        ? new RazorpayProvider(config.RAZORPAY_KEY_ID, config.RAZORPAY_KEY_SECRET, config.RAZORPAY_WEBHOOK_SECRET)
        : null,
    ai: config.ANTHROPIC_API_KEY ? new AnthropicDfm(config.ANTHROPIC_API_KEY, config.AI_MODEL) : null,
  };
}
