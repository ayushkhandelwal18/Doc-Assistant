import { prisma } from '../config/prisma.js';

const staleLockMilliseconds = 5 * 60 * 1000;
const defaultRetryMilliseconds = 5000;

function hasReadyPreviousVersion(document, documentVersionId) {
  return document?.activeVersionId !== documentVersionId
    && document?.activeVersion?.status === 'READY';
}

function safeErrorMessage(error) {
  const message = typeof error?.message === 'string'
    ? error.message
    : 'Document processing failed.';

  return message
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/AIza[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/[A-Z]:\\[^\s]+/gi, '[file path]')
    .slice(0, 500);
}

export async function claimNextDocumentJob(database = prisma, now = new Date()) {
  return database.$transaction(async (transaction) => {
    const staleBefore = new Date(now.getTime() - staleLockMilliseconds);
    const staleJobs = await transaction.$queryRaw`
      SELECT "id", "documentId", "documentVersionId", "attempts", "maxAttempts"
      FROM "DocumentJob"
      WHERE "status" = 'PROCESSING'::"DocumentJobStatus"
        AND "lockedAt" < ${staleBefore}
      FOR UPDATE SKIP LOCKED
    `;

    for (const staleJob of staleJobs) {
      const document = await transaction.document.findUnique({
        where: { id: staleJob.documentId },
        select: {
          deletedAt: true,
          activeVersionId: true,
          activeVersion: { select: { status: true } },
        },
      });

      if (!document || document.deletedAt) {
        await transaction.documentJob.update({
          where: { id: staleJob.id },
          data: { status: 'CANCELLED', lockedAt: null, finishedAt: now },
        });
        continue;
      }

      if (staleJob.attempts >= staleJob.maxAttempts) {
        const message = 'Worker stopped during document processing.';
        await transaction.documentJob.update({
          where: { id: staleJob.id },
          data: {
            status: 'FAILED',
            lockedAt: null,
            finishedAt: now,
            lastError: message,
          },
        });
        await transaction.documentVersion.update({
          where: { id: staleJob.documentVersionId },
          data: {
            status: 'FAILED',
            completedAt: now,
            errorMessage: message,
          },
        });
        await transaction.document.updateMany({
          where: { id: staleJob.documentId, deletedAt: null },
          data: {
            status: hasReadyPreviousVersion(document, staleJob.documentVersionId)
              ? 'READY'
              : 'FAILED',
          },
        });
      } else {
        const message = 'Worker restarted during document processing; retry scheduled.';
        await transaction.documentJob.update({
          where: { id: staleJob.id },
          data: {
            status: 'QUEUED',
            lockedAt: null,
            availableAt: now,
            lastError: message,
          },
        });
        await transaction.documentVersion.update({
          where: { id: staleJob.documentVersionId },
          data: { status: 'QUEUED', errorMessage: message },
        });
        await transaction.document.updateMany({
          where: { id: staleJob.documentId, deletedAt: null },
          data: {
            status: hasReadyPreviousVersion(document, staleJob.documentVersionId)
              ? 'READY'
              : 'QUEUED',
          },
        });
      }
    }

    const [candidate] = await transaction.$queryRaw`
      SELECT job."id", job."documentId", job."documentVersionId"
      FROM "DocumentJob" AS job
      JOIN "Document" AS document ON document."id" = job."documentId"
      WHERE job."status" = 'QUEUED'::"DocumentJobStatus"
        AND job."availableAt" <= ${now}
        AND document."deletedAt" IS NULL
      ORDER BY job."availableAt" ASC, job."createdAt" ASC
      LIMIT 1
      FOR UPDATE OF job SKIP LOCKED
    `;

    if (!candidate) return null;

    const claimed = await transaction.documentJob.updateMany({
      where: { id: candidate.id, status: 'QUEUED' },
      data: {
        status: 'PROCESSING',
        attempts: { increment: 1 },
        lockedAt: now,
        lastError: null,
      },
    });
    if (claimed.count !== 1) return null;

    await transaction.documentVersion.update({
      where: { id: candidate.documentVersionId },
      data: {
        status: 'PROCESSING',
        processingStartedAt: now,
        completedAt: null,
        errorMessage: null,
        attemptCount: { increment: 1 },
      },
    });
    const document = await transaction.document.findUnique({
      where: { id: candidate.documentId },
      select: {
        deletedAt: true,
        activeVersionId: true,
        activeVersion: { select: { status: true } },
      },
    });
    if (!hasReadyPreviousVersion(document, candidate.documentVersionId)) {
      await transaction.document.updateMany({
        where: { id: candidate.documentId, deletedAt: null },
        data: { status: 'PROCESSING' },
      });
    }

    return transaction.documentJob.findUnique({
      where: { id: candidate.id },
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
  });
}

export async function recordDocumentJobFailure(jobId, error, database = prisma, now = new Date()) {
  return database.$transaction(async (transaction) => {
    const job = await transaction.documentJob.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        status: true,
        attempts: true,
        maxAttempts: true,
        documentId: true,
        documentVersionId: true,
      },
    });

    if (!job || job.status !== 'PROCESSING') return null;
    const document = await transaction.document.findUnique({
      where: { id: job.documentId },
      select: {
        deletedAt: true,
        activeVersionId: true,
        activeVersion: { select: { status: true } },
      },
    });

    const message = safeErrorMessage(error);
    const failed = job.attempts >= job.maxAttempts;
    const retryMilliseconds = Math.min(
      defaultRetryMilliseconds * (2 ** Math.max(job.attempts - 1, 0)),
      5 * 60 * 1000,
    );

    await transaction.documentJob.update({
      where: { id: job.id },
      data: failed
        ? {
          status: 'FAILED',
          lockedAt: null,
          finishedAt: now,
          lastError: message,
        }
        : {
          status: 'QUEUED',
          lockedAt: null,
          availableAt: new Date(now.getTime() + retryMilliseconds),
          lastError: message,
        },
    });
    await transaction.documentVersion.update({
      where: { id: job.documentVersionId },
      data: {
        status: failed ? 'FAILED' : 'QUEUED',
        completedAt: failed ? now : null,
        errorMessage: message,
      },
    });
    await transaction.document.updateMany({
      where: { id: job.documentId, deletedAt: null },
      data: {
        status: hasReadyPreviousVersion(document, job.documentVersionId)
          ? 'READY'
          : failed
            ? 'FAILED'
            : 'QUEUED',
      },
    });

    return { status: failed ? 'FAILED' : 'QUEUED', message };
  });
}
