import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { createDocumentChunks } from './document-chunking.service.js';
import { documentStorage } from './document-storage.service.js';
import { createEmbedding } from './gemini-embeddings.service.js';
import { extractPdf } from './pdf-extraction.client.js';
import { qdrantService } from './qdrant.service.js';
import { logSafeFailure } from '../utils/safe-diagnostics.js';

export class CancelledDocumentJobError extends Error {
  constructor() {
    super('Document processing was cancelled.');
    this.name = 'CancelledDocumentJobError';
  }
}

function dateOnly(date) {
  return date?.toISOString().slice(0, 10) ?? null;
}

async function activateVersion(
  database,
  job,
  now,
  previousActiveVersionId,
  pageCount,
  ocrPages,
) {
  return database.$transaction(async (transaction) => {
    const currentJob = await transaction.documentJob.findUnique({
      where: { id: job.id },
      select: { status: true },
    });
    const currentDocument = await transaction.document.findUnique({
      where: { id: job.documentId },
      select: { deletedAt: true, activeVersionId: true },
    });

    if (currentJob?.status !== 'PROCESSING'
      || !currentDocument
      || currentDocument.deletedAt
      || currentDocument.activeVersionId !== previousActiveVersionId) {
      throw new CancelledDocumentJobError();
    }

    const versionUpdate = await transaction.documentVersion.updateMany({
      where: { id: job.documentVersionId, status: 'PROCESSING' },
      data: {
        status: 'READY',
        completedAt: now,
        errorMessage: null,
        pageCount,
        ocrPages,
      },
    });
    if (versionUpdate.count !== 1) {
      throw new Error('Document version is no longer processing.');
    }

    const documentUpdate = await transaction.document.updateMany({
      where: {
        id: job.documentId,
        deletedAt: null,
        activeVersionId: previousActiveVersionId,
      },
      data: {
        activeVersionId: job.documentVersionId,
        status: 'READY',
      },
    });
    if (documentUpdate.count !== 1) {
      throw new CancelledDocumentJobError();
    }

    const jobUpdate = await transaction.documentJob.updateMany({
      where: { id: job.id, status: 'PROCESSING' },
      data: { status: 'COMPLETED', lockedAt: null, finishedAt: now, lastError: null },
    });
    if (jobUpdate.count !== 1) {
      throw new CancelledDocumentJobError();
    }

    return { previousActiveVersionId };
  }, { maxWait: 10_000, timeout: 25_000 });
}

export async function processDocumentJob(jobId, {
  database = prisma,
  storage = documentStorage,
  extract = extractPdf,
  embed = createEmbedding,
  vectorStore = qdrantService,
  now = () => new Date(),
  onStage,
} = {}) {
  const job = await database.documentJob.findUnique({
    where: { id: jobId },
    include: {
      document: {
        include: {
          package: { select: { id: true } },
          documentPackages: { select: { packageId: true } },
        },
      },
      documentVersion: true,
    },
  });

  if (!job || job.status !== 'PROCESSING' || !job.documentVersion.storageKey) {
    throw new Error('The claimed document job or its stored PDF is unavailable.');
  }

  const { document, documentVersion } = job;
  const previousActiveVersionId = document.activeVersionId;
  let collectionReady = false;
  let activated = false;

  try {
    onStage?.('extracting-pdf');
    const pdf = await storage.read(documentVersion.storageKey);
    const pages = await extract(pdf, documentVersion.fileName);
    const chunks = createDocumentChunks(pages);
    const packageIds = document.isGlobal
      ? []
      : [...new Set([
        document.package?.id,
        ...document.documentPackages.map(({ packageId }) => packageId),
      ].filter(Boolean))];

    onStage?.('embedding-indexing');
    await vectorStore.ensureCollection();
    collectionReady = true;
    await vectorStore.deleteVersion(documentVersion.id);
    await database.documentChunk.deleteMany({
      where: { documentVersionId: documentVersion.id },
    });

    const storedChunks = chunks.map((chunk) => ({
      id: randomUUID(),
      vectorId: randomUUID(),
      documentId: document.id,
      documentVersionId: documentVersion.id,
      documentType: document.type,
      documentTitle: document.title,
      packageIds,
      chunkIndex: chunk.chunkIndex,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      clauseNumber: chunk.clauseNumber,
      heading: chunk.heading,
      content: chunk.content,
    }));

    await database.documentChunk.createMany({ data: storedChunks });

    let points = [];
    for (const chunk of storedChunks) {
      let vector;
      try {
        vector = await embed(chunk.content, { title: document.title });
      } catch (error) {
        if (error && typeof error === 'object') {
          error.providerDetail = {
            ...(error.providerDetail && typeof error.providerDetail === 'object' ? error.providerDetail : {}),
            documentId: document.id,
            documentVersionId: documentVersion.id,
            chunkId: chunk.id,
            chunkIndex: chunk.chunkIndex,
            totalChunks: storedChunks.length,
            pageStart: chunk.pageStart,
            pageEnd: chunk.pageEnd,
          };
        }
        logSafeFailure({
          event: 'document.embedding.chunk.failed',
          resourceId: documentVersion.id,
          stage: 'embedding-indexing',
          error,
        });
        throw error;
      }
      points.push({
        id: chunk.vectorId,
        vector,
        payload: {
          chunkId: chunk.id,
          documentId: document.id,
          documentVersionId: documentVersion.id,
          documentType: document.type,
          documentTitle: document.title,
          documentNumber: document.documentNumber,
          description: document.description,
          issueDate: dateOnly(document.issueDate),
          effectiveDate: dateOnly(document.effectiveDate),
          packageIds,
          isGlobal: document.isGlobal,
          isEvaluationFixture: Boolean(document.isEvaluationFixture),
          amendsDocumentId: document.amendsDocumentId,
          targetClauseNumber: document.targetClauseNumber,
          amendmentDescription: document.amendmentDescription,
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          clauseNumber: chunk.clauseNumber,
          heading: chunk.heading,
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
        },
      });

      if (points.length === 32) {
        await vectorStore.upsert(points);
        points = [];
      }
    }
    if (points.length) await vectorStore.upsert(points);

    onStage?.('activating');
    const activatedAt = now();
    const ocrPages = pages
      .filter((page) => page.isOcr)
      .map((page) => page.pageNumber);
    await activateVersion(
      database,
      job,
      activatedAt,
      previousActiveVersionId,
      pages.length,
      ocrPages,
    );
    activated = true;
  } catch (error) {
    if (!activated) {
      try {
        const currentDocument = await database.document.findUnique({
          where: { id: document.id },
          select: { activeVersionId: true },
        });
        activated = currentDocument?.activeVersionId === documentVersion.id;
      } catch (inspectionError) {
        logSafeFailure({
          event: 'document.activation.inspect.failed',
          resourceId: documentVersion.id,
          stage: 'activation-recovery',
          error: inspectionError,
        });
      }
    }

    if (!activated && collectionReady) {
      try {
        await vectorStore.deleteVersion(documentVersion.id);
      } catch (cleanupError) {
        logSafeFailure({
          event: 'document.version.cleanup.failed',
          resourceId: documentVersion.id,
          stage: 'vector-cleanup',
          error: cleanupError,
        });
      }
    }

    if (!activated) throw error;
  }

  if (previousActiveVersionId && previousActiveVersionId !== documentVersion.id) {
    try {
      await vectorStore.deleteVersion(previousActiveVersionId);
    } catch (error) {
      logSafeFailure({
        event: 'document.superseded-version.cleanup.failed',
        resourceId: previousActiveVersionId,
        stage: 'vector-cleanup',
        error,
      });
    }
  }

  return { documentId: document.id, documentVersionId: documentVersion.id };
}
