import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { loadMigrationEnv } from './lib/cloud-env.js';

const serverDir = fileURLToPath(new URL('..', import.meta.url));
const env = loadMigrationEnv();

function assertDistinctHosts(sourceUrl, targetUrl) {
  const sourceHost = new URL(sourceUrl).host;
  const targetHost = new URL(targetUrl).host;
  if (!sourceHost || !targetHost || sourceHost === targetHost) {
    throw new Error(`Refusing migration: source host (${sourceHost}) and target host (${targetHost}) must differ.`);
  }
  return { sourceHost, targetHost };
}

function withConnectTimeout(urlString, seconds = 30) {
  const url = new URL(urlString);
  if (!url.searchParams.has('connect_timeout')) {
    url.searchParams.set('connect_timeout', String(seconds));
  }
  return url.toString();
}

async function wakeNeon(targetDb) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await targetDb.$queryRawUnsafe('SELECT 1');
      return;
    } catch (error) {
      if (attempt === 3) throw error;
      console.log(`[neon-migrate] Waiting for Neon compute wake-up (attempt ${attempt}/3)...`);
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
  }
}

async function runMigrations(databaseUrl, directUrl) {
  const prismaBin = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));
  const result = spawnSync(
    process.execPath,
    [prismaBin, 'migrate', 'deploy'],
    {
      cwd: serverDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        DATABASE_URL: withConnectTimeout(databaseUrl),
        DIRECT_URL: withConnectTimeout(directUrl || databaseUrl),
      },
    },
  );
  if (result.status !== 0) {
    throw new Error(`prisma migrate deploy exited with code ${result.status}`);
  }
}

async function collectCounts(db) {
  const [
    packages,
    users,
    userPackages,
    documents,
    documentPackages,
    documentVersions,
    documentJobs,
    documentChunks,
    conversations,
    messages,
    feedback,
  ] = await Promise.all([
    db.package.count(),
    db.user.count(),
    db.userPackage.count(),
    db.document.count(),
    db.documentPackage.count(),
    db.documentVersion.count(),
    db.documentJob.count(),
    db.documentChunk.count(),
    db.conversation.count(),
    db.message.count(),
    db.feedback.count(),
  ]);
  return {
    packages,
    users,
    userPackages,
    documents,
    documentPackages,
    documentVersions,
    documentJobs,
    documentChunks,
    conversations,
    messages,
    feedback,
  };
}

async function main() {
  if (!env.localDatabaseUrl || !env.cloudDatabaseUrl) {
    throw new Error('Both source DATABASE_URL and target Neon DATABASE_URL must be configured.');
  }
  const directTarget = withConnectTimeout(env.cloudDirectUrl || env.cloudDatabaseUrl);
  const pooledTarget = withConnectTimeout(env.cloudDatabaseUrl);
  const { sourceHost, targetHost } = assertDistinctHosts(env.localDatabaseUrl, directTarget);
  console.log(`[neon-migrate] Source host: ${sourceHost} -> Target host: ${targetHost}`);

  const source = new PrismaClient({ datasources: { db: { url: env.localDatabaseUrl } } });
  const target = new PrismaClient({ datasources: { db: { url: directTarget } } });

  try {
    await wakeNeon(target);
    console.log('[neon-migrate] Running Prisma migrations safely on Neon via DIRECT_URL...');
    await runMigrations(pooledTarget, directTarget);
    const packages = await source.package.findMany();
    for (const pkg of packages) {
      await target.package.upsert({
        where: { id: pkg.id },
        create: pkg,
        update: {
          code: pkg.code,
          name: pkg.name,
          description: pkg.description,
          updatedAt: pkg.updatedAt,
        },
      });
    }

    const users = await source.user.findMany();
    for (const user of users) {
      await target.user.upsert({
        where: { id: user.id },
        create: user,
        update: {
          email: user.email,
          passwordHash: user.passwordHash,
          fullName: user.fullName,
          role: user.role,
          isActive: user.isActive,
          isDemoAccount: user.isDemoAccount,
          updatedAt: user.updatedAt,
        },
      });
    }

    const userPackages = await source.userPackage.findMany();
    if (userPackages.length) {
      await target.userPackage.createMany({ data: userPackages, skipDuplicates: true });
    }

    // Break self/circular FKs carefully without dropping any existing rows:
    // Pass 1 inserts Documents without activeVersionId/amendsDocumentId; Pass 2 sets amendsDocumentId & activeVersionId.
    const documents = await source.document.findMany({ orderBy: { createdAt: 'asc' } });
    for (const doc of documents) {
      await target.document.upsert({
        where: { id: doc.id },
        create: {
          ...doc,
          amendsDocumentId: null,
          activeVersionId: null,
        },
        update: {
          title: doc.title,
          description: doc.description,
          documentNumber: doc.documentNumber,
          type: doc.type,
          status: doc.status,
          packageId: doc.packageId,
          isGlobal: doc.isGlobal,
          issueDate: doc.issueDate,
          effectiveDate: doc.effectiveDate,
          targetClauseNumber: doc.targetClauseNumber,
          amendmentDescription: doc.amendmentDescription,
          isEvaluationFixture: doc.isEvaluationFixture,
          createdById: doc.createdById,
          deletedAt: doc.deletedAt,
          updatedAt: doc.updatedAt,
        },
      });
    }

    const documentPackages = await source.documentPackage.findMany();
    if (documentPackages.length) {
      await target.documentPackage.createMany({ data: documentPackages, skipDuplicates: true });
    }

    const versions = await source.documentVersion.findMany({ orderBy: { createdAt: 'asc' } });
    for (const ver of versions) {
      await target.documentVersion.upsert({
        where: { id: ver.id },
        create: ver,
        update: {
          status: ver.status,
          fileName: ver.fileName,
          contentType: ver.contentType,
          sizeBytes: ver.sizeBytes,
          pageCount: ver.pageCount,
          ocrPages: ver.ocrPages,
          sha256: ver.sha256,
          processingStartedAt: ver.processingStartedAt,
          completedAt: ver.completedAt,
          errorMessage: ver.errorMessage,
          attemptCount: ver.attemptCount,
          createdById: ver.createdById,
          // Preserve storageKey if target already points to a B2 path unless missing
          ...(ver.storageKey ? {} : {}),
        },
      });
    }

    for (const doc of documents) {
      if (doc.amendsDocumentId || doc.activeVersionId) {
        await target.document.update({
          where: { id: doc.id },
          data: {
            amendsDocumentId: doc.amendsDocumentId,
            activeVersionId: doc.activeVersionId,
          },
        });
      }
    }

    const jobs = await source.documentJob.findMany({ orderBy: { createdAt: 'asc' } });
    for (const job of jobs) {
      await target.documentJob.upsert({
        where: { id: job.id },
        create: job,
        update: {
          status: job.status,
          attempts: job.attempts,
          maxAttempts: job.maxAttempts,
          availableAt: job.availableAt,
          lockedAt: job.lockedAt,
          finishedAt: job.finishedAt,
          lastError: job.lastError,
          updatedAt: job.updatedAt,
        },
      });
    }

    const chunks = await source.documentChunk.findMany();
    if (chunks.length) {
      for (let i = 0; i < chunks.length; i += 100) {
        await target.documentChunk.createMany({
          data: chunks.slice(i, i + 100),
          skipDuplicates: true,
        });
      }
    }

    const conversations = await source.conversation.findMany({ orderBy: { createdAt: 'asc' } });
    for (const conv of conversations) {
      await target.conversation.upsert({
        where: { id: conv.id },
        create: conv,
        update: {
          title: conv.title,
          packageId: conv.packageId,
          updatedAt: conv.updatedAt,
        },
      });
    }

    const messages = await source.message.findMany({ orderBy: { createdAt: 'asc' } });
    for (const msg of messages) {
      await target.message.upsert({
        where: { id: msg.id },
        create: { ...msg, inReplyToId: null },
        update: {
          content: msg.content,
          citations: msg.citations,
          relatedPassages: msg.relatedPassages,
        },
      });
    }
    for (const msg of messages) {
      if (msg.inReplyToId) {
        await target.message.update({
          where: { id: msg.id },
          data: { inReplyToId: msg.inReplyToId },
        });
      }
    }

    const feedback = await source.feedback.findMany({ orderBy: { createdAt: 'asc' } });
    for (const entry of feedback) {
      await target.feedback.upsert({
        where: { id: entry.id },
        create: entry,
        update: {
          rating: entry.rating,
          comment: entry.comment,
          updatedAt: entry.updatedAt,
        },
      });
    }

    const sourceCounts = await collectCounts(source);
    const targetCounts = await collectCounts(target);
    console.log('[neon-migrate] Verification counts:');
    for (const key of Object.keys(sourceCounts)) {
      console.log(`  - ${key}: source=${sourceCounts[key]}, target=${targetCounts[key]}`);
      if (targetCounts[key] < sourceCounts[key]) {
        throw new Error(`Row count mismatch on ${key}: expected >= ${sourceCounts[key]}, got ${targetCounts[key]}`);
      }
    }
    console.log('[neon-migrate] Neon PostgreSQL migration completed and verified cleanly.');
  } finally {
    await Promise.all([source.$disconnect(), target.$disconnect()]);
  }
}

main().catch((error) => {
  console.error('[neon-migrate] Failed:', error.message);
  process.exitCode = 1;
});
