import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/config/prisma.js';
import { seedDemoAccounts } from '../prisma/seed.js';
import { documentStorage } from '../src/services/document-storage.service.js';
import { processDocumentJob } from '../src/services/document-processing.service.js';
import { createEmbedding } from '../src/services/gemini-embeddings.service.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const sampleDir = path.resolve(scriptDir, '../sample-pdfs');
const manifestPath = path.join(sampleDir, 'manifest.json');

// Free-tier Gemini embedding quota is 30,000 tokens/min (~120,000 chars/min).
// Pace embedding requests smoothly under ~24,000 tokens/min (~1,600 chars/sec).
let nextAvailableAt = Date.now();
async function pacedEmbed(text, options) {
  const estimatedTokens = Math.max(50, Math.ceil((text?.length ?? 0) / 3.5));
  const waitMs = Math.max(0, nextAvailableAt - Date.now());
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
  const slotMs = Math.ceil((estimatedTokens / 25_000) * 60_000);
  nextAvailableAt = Date.now() + slotMs;
  return createEmbedding(text, options);
}

async function main() {
  await seedDemoAccounts();
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const admin = await prisma.user.findUniqueOrThrow({
    where: { email: 'admin@gmail.com' },
    select: { id: true },
  });
  const packages = await prisma.package.findMany({ select: { id: true, code: true } });
  const packageByCode = new Map(packages.map((p) => [p.code, p.id]));

  // Isolate any legacy "dummy dataset" upload so it does not mix into road-project chat retrieval
  await prisma.document.updateMany({
    where: { title: 'dummy dataset', deletedAt: null },
    data: { isEvaluationFixture: true },
  });

  const idByKey = new Map();
  let indexedCount = 0;
  let skippedCount = 0;

  for (const item of manifest.documents) {
    let existing = await prisma.document.findFirst({
      where: { documentNumber: item.documentNumber, deletedAt: null },
      select: { id: true, status: true, activeVersionId: true },
    });
    if (existing && existing.status === 'READY' && existing.activeVersionId) {
      if (item.key) idByKey.set(item.key, existing.id);
      skippedCount += 1;
      console.log(`Skipping already READY: ${item.documentNumber} (${item.title})`);
      continue;
    }
    if (existing) {
      await prisma.document.delete({ where: { id: existing.id } });
      existing = null;
    }

    const pdfPath = path.join(sampleDir, item.file);
    const pdfBuffer = await readFile(pdfPath);
    const storageKey = await documentStorage.save(pdfBuffer);
    const packageIds = item.allPackages
      ? []
      : item.packageCodes.map((code) => {
        const id = packageByCode.get(code);
        if (!id) throw new Error(`Missing package code ${code}`);
        return id;
      });
    const amendsDocumentId = item.amendsKey ? idByKey.get(item.amendsKey) ?? null : null;
    if (item.amendsKey && !amendsDocumentId) {
      throw new Error(`Circular target key "${item.amendsKey}" not found for ${item.file}`);
    }

    const documentId = existing?.id ?? randomUUID();
    const versionId = randomUUID();
    let jobId;

    await prisma.$transaction(async (tx) => {
      if (!existing) {
        await tx.document.create({
          data: {
            id: documentId,
            title: item.title,
            description: item.description,
            documentNumber: item.documentNumber,
            type: item.type,
            status: 'QUEUED',
            packageId: packageIds[0] ?? null,
            isGlobal: Boolean(item.allPackages),
            isEvaluationFixture: false,
            issueDate: item.issueDate ? new Date(`${item.issueDate}T00:00:00.000Z`) : null,
            effectiveDate: item.effectiveDate ? new Date(`${item.effectiveDate}T00:00:00.000Z`) : null,
            amendsDocumentId,
            targetClauseNumber: item.targetClauseNumber ?? null,
            amendmentDescription: item.amendmentDescription ?? null,
            createdById: admin.id,
            documentPackages: {
              create: packageIds.map((pid) => ({ package: { connect: { id: pid } } })),
            },
          },
        });
      }

      await tx.documentVersion.create({
        data: {
          id: versionId,
          documentId,
          version: 1,
          status: 'PROCESSING',
          storageKey,
          fileName: item.file,
          contentType: 'application/pdf',
          sizeBytes: BigInt(pdfBuffer.length),
          sha256: createHash('sha256').update(pdfBuffer).digest('hex'),
          processingStartedAt: new Date(),
          attemptCount: 1,
          createdById: admin.id,
        },
      });

      const job = await tx.documentJob.create({
        data: {
          documentId,
          documentVersionId: versionId,
          status: 'PROCESSING',
          attempts: 1,
          lockedAt: new Date(),
          dedupeKey: `version:${versionId}`,
        },
        select: { id: true },
      });
      jobId = job.id;
    });

    await processDocumentJob(jobId, { embed: pacedEmbed });
    if (item.key) idByKey.set(item.key, documentId);
    indexedCount += 1;
    console.log(`Indexed [${indexedCount}]: ${item.documentNumber} — ${item.title} (${item.pages} pages)`);
  }

  const totals = await prisma.document.findMany({
    where: { deletedAt: null, isEvaluationFixture: false, status: 'READY' },
    select: {
      id: true,
      title: true,
      type: true,
      activeVersion: { select: { pageCount: true, ocrPages: true, _count: { select: { chunks: true } } } },
    },
  });
  const totalPages = totals.reduce((sum, d) => sum + (d.activeVersion?.pageCount ?? 0), 0);
  const totalChunks = totals.reduce((sum, d) => sum + (d.activeVersion?._count?.chunks ?? 0), 0);
  const ocrDocs = totals.filter((d) => (d.activeVersion?.ocrPages?.length ?? 0) > 0);
  console.log(JSON.stringify({
    indexedCount,
    skippedCount,
    readyRoadDocs: totals.length,
    totalPages,
    totalChunks,
    ocrDocs: ocrDocs.map((d) => ({ title: d.title, ocrPages: d.activeVersion.ocrPages })),
  }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
