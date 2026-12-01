import fs from 'fs';
import path from 'path';
import { z } from 'zod';

// Load backend/.env for local (non-Docker) runs. Real environment variables take precedence.
const envFile = path.resolve(__dirname, '..', '.env');
if (process.env.NODE_ENV !== 'test' && fs.existsSync(envFile)) process.loadEnvFile(envFile);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgres://postgres:postgres@localhost:5432/agentsphere'),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-me-please'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().default(7),
  // 32-byte key, base64 or hex. Used for AES-256-GCM secret encryption.
  ENCRYPTION_KEY: z.string().default('ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE='),
  AI_SERVICE_URL: z.string().default('http://localhost:8000'),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().default(15000),
  REDIS_URL: z.string().optional(),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  UPLOAD_MAX_BYTES: z.coerce.number().default(5 * 1024 * 1024),
  EXECUTION_TIMEOUT_MS: z.coerce.number().default(60000),
});

export const config = schema.parse(process.env);
export const isTest = config.NODE_ENV === 'test';
