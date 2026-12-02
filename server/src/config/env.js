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
  .map((origin) => origin.trim())
  .filter(Boolean);
const geminiEmbeddingDimensions = Number.parseInt(
  process.env.GEMINI_EMBEDDING_DIMENSIONS ?? '768',
  10,
);
const maxPdfBytes = Number.parseInt(process.env.MAX_PDF_BYTES ?? `${25 * 1024 * 1024}`, 10);
const qdrantUrl = (process.env.QDRANT_URL ?? 'http://localhost:6333').replace(/\/+$/, '');
const pdfServiceUrl = (process.env.PDF_SERVICE_URL ?? 'http://127.0.0.1:8001').replace(/\/+$/, '');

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

export const config = {
  port,
  corsOrigins,
  jwtSecret,
  jwtExpiresInSeconds,
  jwtCookieName: 'infradocs_session',
  nodeEnv,
  documentStorageDir: process.env.DOCUMENT_STORAGE_DIR
    ? path.resolve(process.env.DOCUMENT_STORAGE_DIR)
    : fileURLToPath(new URL('../../uploads', import.meta.url)),
  maxPdfBytes,
  pdfServiceUrl,
  pdfServiceToken: process.env.PDF_SERVICE_TOKEN ?? '',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-2',
  geminiChatModel: process.env.GEMINI_CHAT_MODEL ?? 'gemini-3.5-flash-lite',
  geminiEmbeddingDimensions,
  qdrantUrl,
  qdrantCollection: process.env.QDRANT_COLLECTION ?? 'infradocs_chunks_v1',
};
