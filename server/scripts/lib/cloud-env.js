import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultEnvPath = fileURLToPath(new URL('../../.env', import.meta.url));

function parseEnvOccurrences(envPath) {
  const first = {};
  const last = {};
  if (!existsSync(envPath)) {
    return { first, last };
  }

  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    const key = match[1].trim();
    const value = match[2].trim().replace(/^['"]|['"]$/g, '');
    if (!(key in first)) first[key] = value;
    last[key] = value;
  }
  return { first, last };
}

function normalizeHttpsUrl(rawValue) {
  if (!rawValue) return '';
  const trimmed = rawValue.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function loadMigrationEnv(envPath = defaultEnvPath) {
  const { first, last } = parseEnvOccurrences(envPath);
  const b2Endpoint = normalizeHttpsUrl(
    process.env.B2_ENDPOINT ?? last.B2_ENDPOINT ?? last.bucket_endpoint ?? '',
  );
  const regionMatch = b2Endpoint.match(/^https?:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com$/i);

  return {
    localDatabaseUrl: process.env.SOURCE_DATABASE_URL ?? first.DATABASE_URL ?? '',
    cloudDatabaseUrl: process.env.TARGET_DATABASE_URL ?? last.DATABASE_URL ?? '',
    cloudDirectUrl: process.env.TARGET_DIRECT_URL ?? process.env.DIRECT_URL ?? last.DIRECT_URL ?? '',
    localQdrantUrl: (process.env.SOURCE_QDRANT_URL ?? first.QDRANT_URL ?? 'http://localhost:6333').replace(/\/+$/, ''),
    cloudQdrantUrl: (process.env.QDRANT_CLUSTER_ENDPOINT ?? last.QDRANT_CLUSTER_ENDPOINT ?? '').replace(/\/+$/, ''),
    cloudQdrantApiKey: process.env.QDRANT_API_KEY ?? last.QDRANT_API_KEY ?? '',
    qdrantCollection: process.env.QDRANT_COLLECTION ?? last.QDRANT_COLLECTION ?? 'infradocs_chunks_v1',
    geminiApiKey: process.env.GEMINI_API_KEY ?? last.GEMINI_API_KEY ?? '',
    geminiEmbeddingDimensions: Number.parseInt(
      process.env.GEMINI_EMBEDDING_DIMENSIONS ?? last.GEMINI_EMBEDDING_DIMENSIONS ?? '768',
      10,
    ),
    localUploadsDir: process.env.DOCUMENT_STORAGE_DIR
      ? path.resolve(process.env.DOCUMENT_STORAGE_DIR)
      : fileURLToPath(new URL('../../uploads', import.meta.url)),
    b2: {
      keyId: (process.env.B2_KEY_ID ?? last.B2_KEY_ID ?? last.keyID ?? '').trim(),
      applicationKey: (process.env.B2_APPLICATION_KEY ?? last.B2_APPLICATION_KEY ?? last.applicationKey ?? '').trim(),
      endpoint: b2Endpoint,
      bucketName: (process.env.B2_BUCKET_NAME ?? last.B2_BUCKET_NAME ?? last.B2_BUCKET ?? '').trim(),
      region: (process.env.B2_REGION ?? last.B2_REGION ?? (regionMatch ? regionMatch[1] : 'us-east-005')).trim(),
    },
  };
}
