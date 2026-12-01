import pino from 'pino';
import { isTest } from '../config';

// Structured JSON logs. Authorization headers and secrets are redacted.
export const logger = pino({
  level: isTest ? 'silent' : process.env.LOG_LEVEL ?? 'info',
  redact: ['req.headers.authorization', 'req.headers.cookie', '*.apiKey', '*.password'],
});
