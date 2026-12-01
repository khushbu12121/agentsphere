import { createApp } from './app';
import { config } from './config';
import { pool } from './db/pool';
import { migrate } from './db/migrate';
import { logger } from './lib/logger';
import { processDocument } from './modules/knowledge/pipeline';
import { seed } from './db/seed';

/** Recover work interrupted by a crash/restart so nothing stays "running" forever. */
async function recover() {
  const stuck = await pool.query(
    `UPDATE executions SET status='failed', error='Interrupted by a service restart', finished_at=now()
      WHERE status IN ('running','queued') AND created_at < now() - interval '10 seconds' RETURNING id`,
  );
  if (stuck.rowCount) logger.warn({ count: stuck.rowCount }, 'marked interrupted executions as failed');
  const docs = await pool.query(`SELECT id, org_id FROM knowledge_documents WHERE status IN ('queued','processing')`);
  for (const d of docs.rows) setImmediate(() => processDocument(d.id, d.org_id));
}

async function main() {
  await migrate(false);
  if (process.env.SEED_ON_START === 'true') {
    const { rows } = await pool.query('SELECT count(*)::int n FROM organizations');
    if (rows[0].n === 0) {
      logger.info('empty database — seeding demo data');
      await seed({ reset: false });
    }
  }
  await recover();
  const server = createApp().listen(config.PORT, () => logger.info(`AgentSphere API listening on :${config.PORT}`));

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down gracefully');
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => {
  logger.error(e, 'failed to start');
  process.exit(1);
});
