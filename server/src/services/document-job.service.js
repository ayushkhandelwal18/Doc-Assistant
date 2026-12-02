import { prisma } from '../config/prisma.js';

const staleLockMilliseconds = 15 * 60 * 1000;
const defaultRetryMilliseconds = 30 * 1000;
const transactionOptions = { maxWait: 10_000, timeout: 25_000 };

function hasReadyPreviousVersion(document, excludedVersionId) {
  return Boolean(
    document?.activeVersionId
    && document.activeVersionId !== excludedVersionId
    && document.activeVersion?.status === 'READY',
  );
}

export function safeErrorMessage(error) {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!message) return 'Document indexing failed.';
  return message
    .replace(/(?:postgres|https?):\/\/\S+/gi, '[redacted]')
    .slice(0, 500);
}

async function recoverStaleJobsInTransaction(
  transaction,
  {
    maxAgeMs = staleLockMilliseconds,
    now = new Date(),
    reasonMessage = 'Backend restarted during document processing; retry or process again.',
  } = {},
) {
  const staleBefore = new Date(now.getTime() - maxAgeMs);
  const staleJobs = await transaction.$queryRaw`
    SELECT "id", "documentId", "documentVersionId", "attempts", "maxAttempts"
    FROM "DocumentJob"
    WHERE "status" = 'PROCESSING'::"DocumentJobStatus"
      AND "lockedAt" <= ${staleBefore}
    FOR UPDATE SKIP LOCKED
  `;

  let recoveredCount = 0;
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
      recoveredCount += 1;
      continue;
    }

    if (staleJob.attempts >= staleJob.maxAttempts) {
      const message = 'Processing stopped before completion after maximum attempts.';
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
      await transaction.documentJob.update({
        where: { id: staleJob.id },
        data: {
          status: 'QUEUED',
          lockedAt: null,
          availableAt: now,
          lastError: reasonMessage,
        },
      });
      await transaction.documentVersion.update({
        where: { id: staleJob.documentVersionId },
        data: { status: 'QUEUED', errorMessage: reasonMessage },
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
    recoveredCount += 1;
  }

  return recoveredCount;
}

export async function recoverStaleDocumentJobs(
  database = prisma,
  {
    maxAgeMs = staleLockMilliseconds,
    now = new Date(),
    reasonMessage = 'Backend restarted during document processing; retry or process again.',
  } = {},
) {
  return database.$transaction(
    (transaction) => recoverStaleJobsInTransaction(transaction, { maxAgeMs, now, reasonMessage }),
    transactionOptions,
  );
}

async function markJobClaimed(
  transaction,
  candidate,
  now,
  { resetAttempts = false } = {},
) {
  const claimed = await transaction.documentJob.updateMany({
    where: {
      id: candidate.id,
      status: { in: resetAttempts ? ['QUEUED', 'FAILED'] : ['QUEUED'] },
    },
    data: {
      status: 'PROCESSING',
      attempts: resetAttempts ? 1 : { increment: 1 },
      lockedAt: now,
      availableAt: now,
      finishedAt: null,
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
}

export async function claimNextDocumentJob(database = prisma, now = new Date()) {
  return database.$transaction(async (transaction) => {
    await recoverStaleJobsInTransaction(transaction, {
      maxAgeMs: staleLockMilliseconds,
      now,
      reasonMessage: 'Worker restarted during document processing; retry scheduled.',
    });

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
    return markJobClaimed(transaction, candidate, now);
  }, transactionOptions);
}

export async function claimDocumentJobByDocumentId(documentId, database = prisma, now = new Date()) {
  return database.$transaction(async (transaction) => {
    await recoverStaleJobsInTransaction(transaction, {
      maxAgeMs: staleLockMilliseconds,
      now,
      reasonMessage: 'Previous processing run timed out; job recovered for retry.',
    });

    const document = await transaction.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: {
        id: true,
        activeVersionId: true,
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { id: true, status: true },
        },
      },
    });
    if (!document) {
      return { outcome: 'not-found', job: null };
    }

    const latestVersion = document.versions[0];
    if (!latestVersion) {
      return { outcome: 'not-found', job: null };
    }
    if (latestVersion.id === document.activeVersionId && latestVersion.status === 'READY') {
      return { outcome: 'already-ready', job: null };
    }

    const existingJob = await transaction.documentJob.findUnique({
      where: { documentVersionId: latestVersion.id },
      select: { id: true, status: true, documentId: true, documentVersionId: true },
    });
    if (!existingJob) {
      return { outcome: 'not-found', job: null };
    }
    if (existingJob.status === 'PROCESSING') {
      return { outcome: 'already-processing', job: null };
    }
    if (!['QUEUED', 'FAILED'].includes(existingJob.status)) {
      return { outcome: 'already-ready', job: null };
    }

    const [lockedCandidate] = await transaction.$queryRaw`
      SELECT job."id", job."documentId", job."documentVersionId", job."status"
      FROM "DocumentJob" AS job
      WHERE job."id" = ${existingJob.id}::uuid
        AND job."status" IN ('QUEUED'::"DocumentJobStatus", 'FAILED'::"DocumentJobStatus")
      LIMIT 1
      FOR UPDATE OF job SKIP LOCKED
    `;
    if (!lockedCandidate) {
      return { outcome: 'already-processing', job: null };
    }

    const claimedJob = await markJobClaimed(transaction, lockedCandidate, now, {
      resetAttempts: lockedCandidate.status === 'FAILED',
    });
    if (!claimedJob) {
      return { outcome: 'already-processing', job: null };
    }

    return { outcome: 'claimed', job: claimedJob };
  }, transactionOptions);
}

export async function recordDocumentJobFailure(
  jobId,
  error,
  database = prisma,
  now = new Date(),
  { immediateFailure = false } = {},
) {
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
    const failed = immediateFailure || job.attempts >= job.maxAttempts;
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
  }, transactionOptions);
}
