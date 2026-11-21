import { pino } from 'pino';

// Structured JSON logs. Redaction keeps credentials, cookies and contact
// details out of log storage even when a whole request object is logged.
export function createLogger(level: string) {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.email',
        '*.phone',
      ],
      censor: '[redacted]',
    },
  });
}

export type Logger = ReturnType<typeof createLogger>;
