import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const nodeEnv = process.env.NODE_ENV ?? 'development';
const jwtSecret = process.env.JWT_SECRET;
const jwtExpiresInSeconds = Number.parseInt(
  process.env.JWT_EXPIRES_IN_SECONDS ?? '3600',
  10,
);
const corsOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

if (
  typeof jwtSecret !== 'string'
  || jwtSecret.length < 32
  || jwtSecret.toLowerCase().includes('replace_with')
) {
  throw new Error('Set JWT_SECRET to at least 32 random characters in server/.env.');
}

if (!Number.isInteger(jwtExpiresInSeconds) || jwtExpiresInSeconds < 60 || jwtExpiresInSeconds > 86400) {
  throw new Error('JWT_EXPIRES_IN_SECONDS must be an integer between 60 and 86400.');
}

if (nodeEnv === 'production' && (!process.env.CORS_ORIGIN || corsOrigins.includes('*'))) {
  throw new Error('Set an explicit CORS_ORIGIN for production; wildcard origins are not allowed.');
}

export const config = {
  port,
  corsOrigins,
  jwtSecret,
  jwtExpiresInSeconds,
  jwtCookieName: 'infradocs_session',
  nodeEnv,
};
