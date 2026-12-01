import { Request, Response, NextFunction } from 'express';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

/** Consistent error envelope: { error: { code, message, details?, requestId } }. Never leaks stack traces. */
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  const requestId = (req as any).id;
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId } });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Malformed JSON body', requestId } });
  }
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'File exceeds upload limit', requestId } });
  }
  // Postgres constraint violations
  if (err?.code === '23505') {
    return res.status(409).json({ error: { code: 'CONFLICT', message: 'A record with these values already exists', requestId } });
  }
  if (err?.code === '22P02') {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Invalid identifier format', requestId } });
  }
  if (err?.code === '23514' || err?.code === '23503') {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Request violates a data constraint', requestId } });
  }
  logger.error({ err, requestId }, 'unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.', requestId } });
}
