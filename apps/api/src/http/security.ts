import type { RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { CSRF_HEADER, CSRF_VALUE, type Audience } from '@cadlete/shared';
import type { Config } from '../config';
import { AppError } from './errors';

export function securityHeaders(): RequestHandler {
  return helmet({
    // The API only returns JSON and binary files; nothing here should ever render as a page.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
  });
}

/** CORS for one audience's routes: only that audience's app may read responses. */
export function audienceCors(config: Config, audience: Audience): RequestHandler {
  const allowed = config.origins[audience];
  return cors({
    origin(origin, cb) {
      // No Origin header: direct navigation, curl, server-to-server. Nothing to
      // grant; originGuard below decides whether the request may proceed.
      if (!origin || origin === allowed) return cb(null, true);
      return cb(null, false);
    },
    credentials: true,
    allowedHeaders: ['Content-Type', CSRF_HEADER, 'Idempotency-Key'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  });
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Binds one audience's routes to that audience's app.
 *
 * - A request that names its Origin must come from this audience's app. This
 *   is what stops script running in the client app (or anywhere else) from
 *   using a staff or admin session that happens to sit in the same browser.
 * - Reads that carry no Origin (images, file downloads, PDFs opened in a new
 *   tab) are checked against the Referer when the browser sends one.
 * - Every write must also carry the custom header, which plain HTML forms and
 *   simple cross-site requests cannot set (CSRF).
 */
export function originGuard(config: Config, audience: Audience): RequestHandler {
  const allowed = config.origins[audience];
  const denied = () => new AppError(403, 'origin_not_allowed', 'This request is not allowed from here.');
  return (req, _res, next) => {
    const safe = SAFE_METHODS.has(req.method);
    const origin = req.get('origin');
    if (origin !== undefined) {
      if (origin !== allowed) return next(denied());
    } else if (safe) {
      const referer = req.get('referer');
      if (referer !== undefined) {
        let refererOrigin: string | null = null;
        try {
          refererOrigin = new URL(referer).origin;
        } catch {
          /* malformed header: treated as a mismatch */
        }
        if (refererOrigin !== allowed) return next(denied());
      }
    }
    if (!safe && req.get(CSRF_HEADER) !== CSRF_VALUE) {
      return next(new AppError(403, 'csrf_failed', 'Request blocked by CSRF protection.'));
    }
    next();
  };
}

const limiterDefaults = {
  standardHeaders: 'draft-8' as const,
  legacyHeaders: false,
  handler: (_req: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }) =>
    res.status(429).json({
      error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' },
    }),
};

export function rateLimiters(config: Config) {
  const skip = () => config.NODE_ENV === 'test';
  return {
    api: rateLimit({ ...limiterDefaults, windowMs: 60_000, limit: 300, skip }),
    auth: rateLimit({
      ...limiterDefaults,
      windowMs: 15 * 60_000,
      limit: 20,
      skip,
      keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}:${String(req.body?.email ?? '').toLowerCase()}`,
    }),
    upload: rateLimit({ ...limiterDefaults, windowMs: 10 * 60_000, limit: 40, skip }),
    pricing: rateLimit({ ...limiterDefaults, windowMs: 60_000, limit: 60, skip }),
  };
}
