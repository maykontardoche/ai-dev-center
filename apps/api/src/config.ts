import * as path from 'node:path';
import * as dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const EnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  API_PORT: z.coerce.number().int().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:3100'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET precisa de pelo menos 32 caracteres'),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  DEVICE_TOKEN_TTL_DAYS: z.coerce.number().positive().default(30),
  COOKIE_SECURE: bool(false),
  AUTH_DEV_LOGIN: bool(false),
  OIDC_ISSUER: z.string().optional().default(''),
  OIDC_CLIENT_ID: z.string().optional().default(''),
  OIDC_CLIENT_SECRET: z.string().optional().default(''),
  OIDC_REDIRECT_URI: z.string().optional().default('http://localhost:4000/api/v1/auth/oidc/callback'),
  OIDC_SCOPES: z.string().default('openid profile email'),
  ALLOWED_EMAIL_DOMAINS: z.string().optional().default(''),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('❌ Configuração inválida:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

if (env.NODE_ENV === 'production' && env.AUTH_DEV_LOGIN) {
  // eslint-disable-next-line no-console
  console.error('❌ AUTH_DEV_LOGIN não pode ser habilitado em produção.');
  process.exit(1);
}

export const config = {
  ...env,
  isProduction: env.NODE_ENV === 'production',
  oidcEnabled: Boolean(env.OIDC_ISSUER && env.OIDC_CLIENT_ID),
  allowedEmailDomains: env.ALLOWED_EMAIL_DOMAINS.split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean),
  sessionCookie: 'adc_session',
  oidcCookie: 'adc_oidc',
  version: '0.1.0',
};
export type AppConfig = typeof config;
