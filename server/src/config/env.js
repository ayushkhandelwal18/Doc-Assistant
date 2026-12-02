import dotenv from 'dotenv';
import path from 'node:path';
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
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const geminiEmbeddingDimensions = Number.parseInt(
  process.env.GEMINI_EMBEDDING_DIMENSIONS ?? '768',
  10,
);
const maxPdfBytes = Number.parseInt(process.env.MAX_PDF_BYTES ?? `${25 * 1024 * 1024}`, 10);
const maxConcurrentIndexingJobs = Number.parseInt(
  process.env.MAX_CONCURRENT_INDEXING_JOBS ?? '2',
  10,
);
const qdrantUrlRaw = nodeEnv === 'production'
  ? (process.env.QDRANT_CLUSTER_ENDPOINT ?? process.env.QDRANT_URL ?? 'http://localhost:6333')
  : (process.env.QDRANT_URL ?? process.env.QDRANT_CLUSTER_ENDPOINT ?? 'http://localhost:6333');
const qdrantUrl = qdrantUrlRaw.replace(/\/+$/, '');
const isLocalQdrant = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(qdrantUrl);
const qdrantApiKey = isLocalQdrant ? '' : (process.env.QDRANT_API_KEY ?? '');
const pdfServiceUrl = (process.env.PDF_SERVICE_URL ?? 'http://127.0.0.1:8001').replace(/\/+$/, '');

function normalizeHttpsUrl(rawValue) {
  if (!rawValue) return '';
  const trimmed = rawValue.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function inferB2Region(endpointUrl) {
  const match = endpointUrl.match(/^https?:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com$/i);
  return match ? match[1] : '';
}

const storageDriver = (process.env.STORAGE_DRIVER ?? (nodeEnv === 'production' ? 'b2' : 'local'))
  .trim()
  .toLowerCase();
const b2KeyId = (process.env.B2_KEY_ID ?? process.env.keyID ?? '').trim();
const b2ApplicationKey = (process.env.B2_APPLICATION_KEY ?? process.env.applicationKey ?? '').trim();
const b2Endpoint = normalizeHttpsUrl(process.env.B2_ENDPOINT ?? process.env.bucket_endpoint ?? '');
const b2BucketName = (process.env.B2_BUCKET_NAME ?? process.env.B2_BUCKET ?? '').trim();
const b2Region = (process.env.B2_REGION ?? inferB2Region(b2Endpoint) ?? 'us-east-005').trim();
const cookieSameSite = (process.env.COOKIE_SAME_SITE ?? (nodeEnv === 'production' ? 'none' : 'lax'))
  .trim()
  .toLowerCase();
const trustProxy = process.env.TRUST_PROXY !== undefined
  ? (process.env.TRUST_PROXY === 'true'
    ? true
    : process.env.TRUST_PROXY === 'false'
      ? false
      : Number.parseInt(process.env.TRUST_PROXY, 10) || 1)
  : (nodeEnv === 'production' ? 1 : false);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

if (!Number.isInteger(geminiEmbeddingDimensions)
  || geminiEmbeddingDimensions < 128
  || geminiEmbeddingDimensions > 3072) {
  throw new Error('GEMINI_EMBEDDING_DIMENSIONS must be an integer between 128 and 3072.');
}

if (!Number.isInteger(maxPdfBytes) || maxPdfBytes < 1024 || maxPdfBytes > 100 * 1024 * 1024) {
  throw new Error('MAX_PDF_BYTES must be an integer between 1024 and 104857600.');
}

if (!Number.isInteger(maxConcurrentIndexingJobs)
  || maxConcurrentIndexingJobs < 1
  || maxConcurrentIndexingJobs > 10) {
  throw new Error('MAX_CONCURRENT_INDEXING_JOBS must be an integer between 1 and 10.');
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

if (corsOrigins.includes('*')) {
  throw new Error('CORS_ORIGIN cannot use a wildcard when credentialed requests are enabled.');
}

if (nodeEnv === 'production' && !process.env.CORS_ORIGIN) {
  throw new Error('Set an explicit CORS_ORIGIN for production.');
}

if (!['lax', 'strict', 'none'].includes(cookieSameSite)) {
  throw new Error('COOKIE_SAME_SITE must be one of lax, strict, or none.');
}

if (!['local', 'b2'].includes(storageDriver)) {
  throw new Error('STORAGE_DRIVER must be either "local" or "b2".');
}

if (storageDriver === 'b2') {
  const missingB2 = [
    ['B2_KEY_ID', b2KeyId],
    ['B2_APPLICATION_KEY', b2ApplicationKey],
    ['B2_ENDPOINT', b2Endpoint],
    ['B2_BUCKET_NAME', b2BucketName],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missingB2.length) {
    throw new Error(`Backblaze B2 storage requires: ${missingB2.join(', ')}.`);
  }
}

export const config = {
  port,
  corsOrigins,
  trustProxy,
  cookieSameSite,
  jwtSecret,
  jwtExpiresInSeconds,
  jwtCookieName: 'infradocs_session',
  nodeEnv,
  directUrl: process.env.DIRECT_URL ?? '',
  storageDriver,
  documentStorageDir: process.env.DOCUMENT_STORAGE_DIR
    ? path.resolve(process.env.DOCUMENT_STORAGE_DIR)
    : fileURLToPath(new URL('../../uploads', import.meta.url)),
  b2KeyId,
  b2ApplicationKey,
  b2Endpoint,
  b2BucketName,
  b2Region,
  maxPdfBytes,
  maxConcurrentIndexingJobs,
  pdfServiceUrl,
  pdfServiceToken: process.env.PDF_SERVICE_TOKEN ?? '',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-2',
  geminiChatModel: process.env.GEMINI_CHAT_MODEL ?? 'gemini-3.5-flash-lite',
  geminiEmbeddingDimensions,
  qdrantUrl,
  qdrantApiKey,
  qdrantCollection: process.env.QDRANT_COLLECTION ?? 'infradocs_chunks_v1',
};
