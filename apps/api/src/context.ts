import type { Config } from './config';
import type { Db } from './db';
import type { Logger } from './logger';
import type { Mailer } from './mail/mailer';
import type { Storage } from './files/storage';
import type { PaymentProvider } from './payments/provider';
import type { DfmAi } from './ai/dfm';

/** Everything a route or service needs, passed explicitly (no globals) so
 * tests can build an isolated app against the test database. */
export type AppContext = {
  db: Db;
  config: Config;
  logger: Logger;
  mailer: Mailer;
  storage: Storage;
  /** Null until a payment gateway is configured. */
  payments: PaymentProvider | null;
  /** Null until ANTHROPIC_API_KEY is set: AI-drafted DFM reviews are off. */
  ai: DfmAi | null;
};
