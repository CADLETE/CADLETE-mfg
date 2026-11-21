import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please sign in to continue.') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have permission to do that.') => new AppError(403, 'forbidden', message);
// Objects outside the caller's tenant always surface as 404, never 403, so
// probing ids cannot confirm that another customer's record exists.
export const notFound = (what = 'Resource') => new AppError(404, 'not_found', `${what} not found.`);
export const conflict = (message: string, details?: unknown) => new AppError(409, 'conflict', message, details);

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(notFound('Endpoint'));

export function errorHandler(): ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'validation_failed',
          message: 'Some fields are missing or invalid.',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
      return;
    }
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    // body-parser / express errors carry a status; keep their messages generic.
    const status = typeof err?.status === 'number' ? err.status : 500;
    if (status >= 500) req.log?.error({ err }, 'unhandled error');
    res.status(status).json({
      error: {
        code: status === 413 ? 'payload_too_large' : status >= 500 ? 'internal_error' : 'bad_request',
        message: status >= 500 ? 'Something went wrong on our side. Please try again.' : 'The request could not be processed.',
      },
    });
  };
}
