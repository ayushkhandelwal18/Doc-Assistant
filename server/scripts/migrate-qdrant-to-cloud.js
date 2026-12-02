import { PrismaClient } from '@prisma/client';
import { QdrantService } from '../src/services/qdrant.service.js';
import { loadMigrationEnv } from './lib/cloud-env.js';

async function scrollAllPoints(qdrantService) {
  const points = [];
  let offset = null;

  while (true) {
    const body = {
      limit: 64,
      with_payload: true,
      with_vector: true,
      ...(offset !== null && offset !== undefined ? { offset } : {}),
    };
    const response = await qdrantService.request(
      `/collections/${encodeURIComponent(qdrantService.collection)}/points/scroll`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
    const batch = response?.result?.points ?? [];
    points.push(...batch);
    offset = response?.result?.next_page_offset ?? null;
    if (offset === null || batch.length === 0) break;
  }

  return points;
}

async function main() {
  const env = loadMigrationEnv();
  if (!env.localQdrantUrl || !env.cloudQdrantUrl || !env.cloudQdrantApiKey) {
    throw new Error('Source Qdrant URL and target QDRANT_CLUSTER_ENDPOINT + QDRANT_API_KEY must be set.');
  }
  if (env.localQdrantUrl === env.cloudQdrantUrl) {
    throw new Error('Refusing migration: source and target Qdrant URLs must differ.');
  }

  const sourceQdrant = new QdrantService({
    baseUrl: env.localQdrantUrl,
    apiKey: '',
    collection: env.qdrantCollection,
    dimensions: env.geminiEmbeddingDimensions,
  });
  const targetQdrant = new QdrantService({
    baseUrl: env.cloudQdrantUrl,
    apiKey: env.cloudQdrantApiKey,
    collection: env.qdrantCollection,
    dimensions: env.geminiEmbeddingDimensions,
  });

  console.log(`[qdrant-migrate] Ensuring target collection "${env.qdrantCollection}" on Qdrant Cloud...`);
  await targetQdrant.ensureCollection();

  console.log('[qdrant-migrate] Scrolling existing points from local Qdrant...');
  const points = await scrollAllPoints(sourceQdrant);
  if (!points.length) {
    throw new Error('Local Qdrant collection returned 0 points.');
  }

  for (let i = 0; i < points.length; i += 32) {
    const batch = points.slice(i, i + 32);
    await targetQdrant.upsert(batch);
  }

  const info = await targetQdrant.request(
    `/collections/${encodeURIComponent(env.qdrantCollection)}`,
  );
  const targetCount = info?.result?.points_count ?? 0;

  // Cross-verify against active document chunks in Neon (or local PG fallback)
  const dbUrl = env.cloudDirectUrl || env.cloudDatabaseUrl || env.localDatabaseUrl;
  const db = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    const activeDocs = await db.document.findMany({
      where: { deletedAt: null, isEvaluationFixture: false, activeVersionId: { not: null } },
      select: { activeVersionId: true },
    });
    const activeVersionIds = activeDocs.map((d) => d.activeVersionId).filter(Boolean);
    const activeChunkCount = await db.documentChunk.count({
      where: { documentVersionId: { in: activeVersionIds } },
    });

    const sampleVector = points[0].vector;
    const sampleHits = await targetQdrant.searchActiveVersions(sampleVector, activeVersionIds, 5);
    if (sampleHits.length === 0) {
      throw new Error('Qdrant Cloud active-version filtered search returned 0 results after migration.');
    }

    console.log('[qdrant-migrate] Verification summary:', {
      collection: env.qdrantCollection,
      dimensions: info?.result?.config?.params?.vectors?.size,
      sourcePoints: points.length,
      targetPoints: targetCount,
      activeDbChunks: activeChunkCount,
      sampleFilteredSearchHits: sampleHits.length,
      samplePayloadKeys: Object.keys(sampleHits[0].payload ?? {}),
    });
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error('[qdrant-migrate] Failed:', error.message);
  process.exitCode = 1;
});
