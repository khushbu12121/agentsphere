import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import crypto from 'crypto';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { config } from './config';
import { pool } from './db/pool';
import { logger } from './lib/logger';
import { authenticate } from './middleware/auth';
import { errorHandler } from './middleware/error';
import { rateLimitBackend } from './middleware/rateLimit';
import { authRouter } from './modules/auth/routes';
import { agentsRouter } from './modules/agents/routes';
import { toolsRouter } from './modules/tools/routes';
import { knowledgeRouter } from './modules/knowledge/routes';
import { workflowsRouter } from './modules/workflows/routes';
import { executionsRouter } from './modules/executions/routes';
import { approvalsRouter } from './modules/approvals/routes';
import { usageRouter, billingRouter } from './modules/usage/routes';
import { orgRouter, auditRouter } from './modules/org/routes';
import { dashboardRouter } from './modules/dashboard/routes';
import { openapi } from './openapi';
import { aiServiceHealth } from './providers/gateway';

const metrics = { requests: 0, errors5xx: 0, startedAt: Date.now() };

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: config.CORS_ORIGIN.split(','), credentials: true }));
  // Correlation id on every request + structured request logging
  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    (req as any).id = incoming && /^[\w-]{6,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.setHeader('x-request-id', (req as any).id);
    metrics.requests++;
    res.on('finish', () => {
      if (res.statusCode >= 500) metrics.errors5xx++;
    });
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(pinoHttp({ logger, genReqId: (req) => (req as any).id, autoLogging: { ignore: (req) => req.url === '/health' } }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'agentsphere-api' }));
  app.get('/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      const ai = await aiServiceHealth();
      res.json({ status: 'ready', database: 'ok', ai_service: ai.reachable ? 'ok' : 'unreachable (demo fallback active)', rate_limiter: rateLimitBackend() });
    } catch {
      res.status(503).json({ status: 'not_ready', database: 'unreachable' });
    }
  });
  app.get('/metrics', async (_req, res) => {
    const db = await pool.query(`SELECT status, count(*)::int n FROM executions GROUP BY status`).catch(() => ({ rows: [] as any[] }));
    res.json({
      uptime_s: Math.round((Date.now() - metrics.startedAt) / 1000),
      http_requests_total: metrics.requests,
      http_5xx_total: metrics.errors5xx,
      executions_by_status: Object.fromEntries(db.rows.map((r: any) => [r.status, r.n])),
      db_pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
    });
  });

  app.get('/openapi.json', (_req, res) => res.json(openapi));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'AgentSphere API' }));

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/billing', (req, res, next) => (req.path === '/plans' ? next() : authenticate(req, res, next)), billingRouter);
  v1.use(authenticate);
  v1.use('/org', orgRouter);
  v1.use('/audit-logs', auditRouter);
  v1.use('/agents', agentsRouter);
  v1.use('/tools', toolsRouter);
  v1.use('/knowledge', knowledgeRouter);
  v1.use('/workflows', workflowsRouter);
  v1.use('/executions', executionsRouter);
  v1.use('/approvals', approvalsRouter);
  v1.use('/usage', usageRouter);
  v1.use('/dashboard', dashboardRouter);
  app.use('/api/v1', v1);

  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found`, requestId: (req as any).id } }));
  app.use(errorHandler);
  return app;
}
