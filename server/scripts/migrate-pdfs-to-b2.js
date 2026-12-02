import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { BackblazeB2Storage } from '../src/services/document-storage.service.js';
import { loadMigrationEnv } from './lib/cloud-env.js';

function parseArgs(argv) {
  const args = { bucket: '', dryRun: false, reportPath: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--bucket' && argv[i + 1]) {
      args.bucket = argv[++i];
    } else if (argv[i] === '--dry-run') {
      args.dryRun = true;
    } else if (argv[i] === '--report' && argv[i + 1]) {
      args.reportPath = argv[++i];
    }
  }
  return args;
}

async function resolveTargetBucketName(b2Config, cliBucket) {
  if (cliBucket) return cliBucket;
  if (b2Config.bucketName) return b2Config.bucketName;
  if (b2Config.keyId.length === 12) {
    const auth = Buffer.from(`${b2Config.keyId}:${b2Config.applicationKey}`).toString('base64');
    const authRes = await fetch('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
      headers: { Authorization: `Basic ${auth}` },
    });
    const authData = await authRes.json();
    if (authRes.ok && authData.accountId) {
      const bRes = await fetch(`${authData.apiUrl}/b2api/v2/b2_list_buckets`, {
        method: 'POST',
        headers: { Authorization: authData.authorizationToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: authData.accountId }),
      });
      const bData = await bRes.json();
      const privateBuckets = (bData.buckets ?? []).filter((b) => b.bucketType === 'allPrivate');
      if (privateBuckets.length === 1) {
        return privateBuckets[0].bucketName;
      }
    }
  }
  throw new Error('Set B2_BUCKET_NAME or pass --bucket <bucket-name>.');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = loadMigrationEnv();
  const databaseUrl = env.cloudDirectUrl || env.cloudDatabaseUrl || env.localDatabaseUrl;
  if (!databaseUrl) {
    throw new Error('No database URL available for PDF migration.');
  }

  const bucketName = await resolveTargetBucketName(env.b2, args.bucket);
  const b2Storage = new BackblazeB2Storage({
    ...env.b2,
    bucketName,
  });

  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const report = {
    startedAt: new Date().toISOString(),
    bucketName,
    dryRun: args.dryRun,
    totalVersionsInspected: 0,
    activeVersionsCount: 0,
    uploadedAndVerified: [],
    alreadyVerified: [],
    skippedSoftDeletedWithoutLocalFile: [],
    failures: [],
  };

  try {
    const versions = await db.documentVersion.findMany({
      include: {
        document: {
          select: {
            id: true,
            title: true,
            deletedAt: true,
            activeVersionId: true,
          },
        },
      },
      orderBy: [{ documentId: 'asc' }, { version: 'asc' }],
    });

    report.totalVersionsInspected = versions.length;

    for (const version of versions) {
      const isActive = !version.document.deletedAt && version.id === version.document.activeVersionId;
      if (isActive) report.activeVersionsCount += 1;

      if (!version.storageKey) {
        report.failures.push({
          versionId: version.id,
          documentId: version.documentId,
          title: version.document.title,
          reason: 'Missing storageKey in DocumentVersion.',
        });
        continue;
      }

      const fileName = path.posix.basename(version.storageKey);
      const localPath = path.join(env.localUploadsDir, fileName);
      const targetKey = version.storageKey.startsWith(`documents/${version.documentId}/`)
        ? version.storageKey
        : `documents/${version.documentId}/${fileName}`;

      if (!existsSync(localPath)) {
        if (version.document.deletedAt) {
          // Soft-deleted documents have their files removed at deletion time; skip cleanly.
          report.skippedSoftDeletedWithoutLocalFile.push({
            versionId: version.id,
            documentId: version.documentId,
            title: version.document.title,
            storageKey: version.storageKey,
          });
          continue;
        }
        report.failures.push({
          versionId: version.id,
          documentId: version.documentId,
          title: version.document.title,
          reason: `Local backup file missing: ${fileName}`,
        });
        continue;
      }

      const buffer = await readFile(localPath);
      const sha256 = createHash('sha256').update(buffer).digest('hex');

      try {
        const existingHead = await b2Storage.head(targetKey);
        if (existingHead.exists && existingHead.sizeBytes === buffer.length) {
          if (!args.dryRun && (version.storageKey !== targetKey || !version.sha256 || !version.sizeBytes)) {
            await db.documentVersion.update({
              where: { id: version.id },
              data: {
                storageKey: targetKey,
                sizeBytes: version.sizeBytes ?? BigInt(buffer.length),
                sha256: version.sha256 ?? sha256,
                contentType: version.contentType ?? 'application/pdf',
              },
            });
          }
          report.alreadyVerified.push({
            versionId: version.id,
            documentId: version.documentId,
            title: version.document.title,
            isActive,
            storageKey: targetKey,
            sizeBytes: buffer.length,
          });
          continue;
        }

        if (args.dryRun) {
          report.uploadedAndVerified.push({
            versionId: version.id,
            documentId: version.documentId,
            title: version.document.title,
            isActive,
            storageKey: targetKey,
            sizeBytes: buffer.length,
            dryRun: true,
          });
          continue;
        }

        await b2Storage.save(buffer, {
          storageKey: targetKey,
          documentId: version.documentId,
          fileName: version.fileName || fileName,
          sha256,
          contentType: 'application/pdf',
        });

        const verifiedHead = await b2Storage.head(targetKey);
        if (!verifiedHead.exists || verifiedHead.sizeBytes !== buffer.length) {
          throw new Error(
            `Verification mismatch for ${targetKey}: expected ${buffer.length} bytes, got ${verifiedHead.sizeBytes}`,
          );
        }

        // Update DB storage reference ONLY after B2 verification passes.
        await db.documentVersion.update({
          where: { id: version.id },
          data: {
            storageKey: targetKey,
            sizeBytes: BigInt(buffer.length),
            sha256: version.sha256 ?? sha256,
            contentType: version.contentType ?? 'application/pdf',
          },
        });

        report.uploadedAndVerified.push({
          versionId: version.id,
          documentId: version.documentId,
          title: version.document.title,
          isActive,
          storageKey: targetKey,
          sizeBytes: verifiedHead.sizeBytes,
          contentType: verifiedHead.contentType,
        });
      } catch (error) {
        report.failures.push({
          versionId: version.id,
          documentId: version.documentId,
          title: version.document.title,
          storageKey: targetKey,
          reason: error.message,
        });
      }
    }
  } finally {
    await db.$disconnect();
  }

  report.completedAt = new Date().toISOString();
  console.log('[b2-migrate] Migration summary:', {
    bucketName: report.bucketName,
    totalVersionsInspected: report.totalVersionsInspected,
    activeVersionsCount: report.activeVersionsCount,
    uploadedAndVerified: report.uploadedAndVerified.length,
    alreadyVerified: report.alreadyVerified.length,
    skippedSoftDeletedWithoutLocalFile: report.skippedSoftDeletedWithoutLocalFile.length,
    failures: report.failures.length,
  });

  if (args.reportPath) {
    await writeFile(args.reportPath, JSON.stringify(report, null, 2));
  }
  if (report.failures.length > 0) {
    console.error('[b2-migrate] Failures:', report.failures);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[b2-migrate] Failed:', error.message);
  process.exitCode = 1;
});
