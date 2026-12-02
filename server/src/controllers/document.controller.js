import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { DocumentStatus, UserRole } from '@prisma/client';
import { config } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { documentIndexingRunner } from '../services/document-indexing-runner.service.js';
import { documentStorage } from '../services/document-storage.service.js';
import { qdrantService } from '../services/qdrant.service.js';
import { documentAccessWhere, isDummyOrTestDocument } from '../utils/document-access.js';
import { HttpError } from '../utils/http-error.js';
import { logSafeFailure } from '../utils/safe-diagnostics.js';

const versionSelect = {
  id: true,
  version: true,
  status: true,
  fileName: true,
  contentType: true,
  sizeBytes: true,
  pageCount: true,
  ocrPages: true,
  sha256: true,
  processingStartedAt: true,
  completedAt: true,
  errorMessage: true,
  attemptCount: true,
  createdAt: true,
  job: {
    select: {
      status: true,
      attempts: true,
      maxAttempts: true,
      lastError: true,
    },
  },
};

const documentSelect = {
  id: true,
  title: true,
  description: true,
  documentNumber: true,
  type: true,
  status: true,
  packageId: true,
  isGlobal: true,
  isEvaluationFixture: true,
  issueDate: true,
  effectiveDate: true,
  targetClauseNumber: true,
  amendmentDescription: true,
  amendsDocumentId: true,
  activeVersionId: true,
  createdAt: true,
  updatedAt: true,
  package: { select: { id: true, code: true, name: true } },
  documentPackages: {
    select: { package: { select: { id: true, code: true, name: true } } },
  },
  activeVersion: { select: versionSelect },
  versions: {
    orderBy: { version: 'desc' },
    take: 1,
    select: versionSelect,
  },
};

function formatVersion(version) {
  if (!version) return null;
  return {
    ...version,
    sizeBytes: version.sizeBytes === null ? null : Number(version.sizeBytes),
  };
}

function formatDocument(document, user) {
  const packages = new Map();
  if (document.package) packages.set(document.package.id, document.package);
  for (const entry of document.documentPackages ?? []) {
    packages.set(entry.package.id, entry.package);
  }

  return {
    ...document,
    isDummyContent: isDummyOrTestDocument(document),
    package: document.isGlobal ? null : document.package ?? [...packages.values()][0] ?? null,
    packages: document.isGlobal ? [] : [...packages.values()],
    amendsDocumentId: user.role === UserRole.ENGINEER ? null : document.amendsDocumentId,
    processingStage: user.role === UserRole.ADMIN
      ? (documentIndexingRunner.getProgress(document.id)?.stage ?? null)
      : null,
    activeVersion: formatVersion(document.activeVersion),
    latestVersion: formatVersion(document.versions?.[0]),
    versions: undefined,
    documentPackages: undefined,
  };
}

function safeOriginalFileName(fileName) {
  const baseName = path.posix.basename(path.win32.basename(fileName || 'document.pdf'));
  const safeName = baseName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .slice(0, 200);
  return safeName || 'document.pdf';
}

function validateUploadedPdf(file) {
  if (!file?.buffer || !Buffer.isBuffer(file.buffer)) {
    throw new HttpError(400, 'A PDF file is required in the "file" field.');
  }
  if (file.size > config.maxPdfBytes) {
    throw new HttpError(413, 'PDF exceeds the configured upload size limit.');
  }
  if (file.mimetype !== 'application/pdf' || !file.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    throw new HttpError(415, 'The uploaded file is not a valid PDF.');
  }
}

async function resolvePackageRecords(packageCodes, database = prisma) {
  const packages = await database.package.findMany({
    where: { code: { in: packageCodes } },
    select: { id: true, code: true },
  });
  if (packages.length !== packageCodes.length) {
    throw new HttpError(400, 'One or more selected packages do not exist.');
  }
  return packages;
}

async function validateAmendedDocument(metadata, documentId) {
  if (metadata.type !== 'CIRCULAR' || !metadata.amendsDocumentId) return;
  if (metadata.amendsDocumentId === documentId) {
    throw new HttpError(400, 'A circular cannot amend itself.');
  }

  const target = await prisma.document.findFirst({
    where: { id: metadata.amendsDocumentId, deletedAt: null },
    select: { id: true, type: true },
  });
  if (!target || target.type === 'CIRCULAR') {
    throw new HttpError(400, 'Select an existing non-circular document to amend.');
  }
}

function documentMetadataPayload(document, packageIds) {
  return {
    documentTitle: document.title,
    documentType: document.type,
    documentNumber: document.documentNumber,
    description: document.description,
    issueDate: document.issueDate?.toISOString().slice(0, 10) ?? null,
    effectiveDate: document.effectiveDate?.toISOString().slice(0, 10) ?? null,
    isGlobal: document.isGlobal,
    isEvaluationFixture: Boolean(document.isEvaluationFixture),
    packageIds,
    amendsDocumentId: document.amendsDocumentId,
    targetClauseNumber: document.targetClauseNumber,
    amendmentDescription: document.amendmentDescription,
  };
}

async function createStoredVersion({
  documentId,
  version,
  file,
  createdById,
  storageKey,
  database = prisma,
}) {
  const versionId = randomUUID();
  await database.documentVersion.create({
    data: {
      id: versionId,
      documentId,
      version,
      status: DocumentStatus.QUEUED,
      storageKey,
      fileName: safeOriginalFileName(file.originalname),
      contentType: 'application/pdf',
      sizeBytes: BigInt(file.size),
      sha256: createHash('sha256').update(file.buffer).digest('hex'),
      createdById,
    },
  });

  await database.documentJob.create({
    data: {
      documentId,
      documentVersionId: versionId,
      dedupeKey: `version:${versionId}`,
    },
  });
  return versionId;
}

async function saveNewVersion({
  documentId,
  file,
  createdById,
  storageKey,
  database = prisma,
}) {
  return database.$transaction(async (transaction) => {
    const document = await transaction.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: {
        id: true,
        status: true,
        activeVersionId: true,
        activeVersion: { select: { status: true } },
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { version: true, status: true, job: { select: { status: true } } },
        },
      },
    });
    if (!document) throw new HttpError(404, 'Document not found.');
    const latestVersion = document.versions[0];
    if ([DocumentStatus.QUEUED, DocumentStatus.PROCESSING].includes(latestVersion?.status)
      || ['QUEUED', 'PROCESSING'].includes(latestVersion?.job?.status)) {
      throw new HttpError(409, 'Wait for the current document job to finish before replacing it.');
    }

    const nextVersion = (document.versions[0]?.version ?? 0) + 1;
    const versionId = await createStoredVersion({
      documentId,
      version: nextVersion,
      file,
      createdById,
      storageKey,
      database: transaction,
    });

    await transaction.document.update({
      where: { id: documentId },
      data: {
        status: document.activeVersion?.status === DocumentStatus.READY
          ? DocumentStatus.READY
          : DocumentStatus.QUEUED,
      },
    });
    return versionId;
  }, { isolationLevel: 'Serializable', maxWait: 10_000, timeout: 25_000 });
}

export async function listDocuments(request, response) {
  const where = documentAccessWhere(request.user);
  const records = await prisma.document.findMany({
    where,
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    select: documentSelect,
  });
  const stats = {
    total: records.length,
    ready: records.filter((document) => (
      document.status === DocumentStatus.READY
      && document.activeVersion?.status === DocumentStatus.READY
    )).length,
    processing: records.filter((document) => (
      [DocumentStatus.QUEUED, DocumentStatus.PROCESSING].includes(document.latestVersion?.status)
    )).length,
    failed: records.filter((document) => (
      document.latestVersion?.status === DocumentStatus.FAILED
    )).length,
  };

  response.status(200).json({
    documents: records.map((document) => formatDocument(document, request.user)),
    stats,
  });
}

export async function getDocument(request, response) {
  const document = await prisma.document.findFirst({
    where: { id: request.params.documentId, ...documentAccessWhere(request.user) },
    select: documentSelect,
  });
  if (!document) throw new HttpError(404, 'Document not found.');

  let amendsDocument = null;
  if (document.amendsDocumentId && request.user.role !== UserRole.ENGINEER) {
    amendsDocument = await prisma.document.findFirst({
      where: { id: document.amendsDocumentId, deletedAt: null },
      select: { id: true, title: true, documentNumber: true, type: true },
    });
  } else if (document.amendsDocumentId) {
    amendsDocument = await prisma.document.findFirst({
      where: { id: document.amendsDocumentId, ...documentAccessWhere(request.user) },
      select: { id: true, title: true, documentNumber: true, type: true },
    });
  }

  response.status(200).json({
    document: {
      ...formatDocument(document, request.user),
      amendsDocument,
    },
  });
}

export async function getDocumentStatus(request, response) {
  const document = await prisma.document.findFirst({
    where: { id: request.params.documentId, ...documentAccessWhere(request.user) },
    select: {
      id: true,
      status: true,
      activeVersionId: true,
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
        select: versionSelect,
      },
    },
  });
  if (!document) throw new HttpError(404, 'Document not found.');

  response.status(200).json({
    status: document.status,
    activeVersionId: document.activeVersionId,
    processingStage: request.user.role === UserRole.ADMIN
      ? (documentIndexingRunner.getProgress(document.id)?.stage ?? null)
      : null,
    latestVersion: formatVersion(document.versions[0]),
  });
}

export async function getDocumentVersions(request, response) {
  const document = await prisma.document.findFirst({
    where: { id: request.params.documentId, ...documentAccessWhere(request.user) },
    select: {
      id: true,
      activeVersionId: true,
      activeVersion: { select: { status: true } },
      versions: {
        orderBy: { version: 'desc' },
        select: versionSelect,
      },
    },
  });
  if (!document) throw new HttpError(404, 'Document not found.');

  response.status(200).json({
    versions: document.versions.map((version) => ({
      ...formatVersion(version),
      isActive: version.id === document.activeVersionId,
    })),
  });
}

function buildContentDisposition(disposition, fileName) {
  const raw = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'document.pdf';
  const asciiFallback = raw
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\;\r\n]/g, '_');
  const ensuredPdf = asciiFallback.toLowerCase().endsWith('.pdf')
    ? asciiFallback
    : `${asciiFallback}.pdf`;
  return `${disposition}; filename="${ensuredPdf}"; filename*=UTF-8''${encodeURIComponent(raw)}`;
}

async function readStoredPdf(storageKey) {
  try {
    return await documentStorage.read(storageKey);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new HttpError(404, 'PDF file could not be found in storage.');
    }
    throw error;
  }
}

export async function downloadDocument(request, response) {
  const document = await prisma.document.findFirst({
    where: { id: request.params.documentId, ...documentAccessWhere(request.user) },
    select: {
      id: true,
      activeVersion: { select: { storageKey: true, sizeBytes: true, fileName: true } },
    },
  });
  if (!document) throw new HttpError(404, 'Document not found.');
  if (!document.activeVersion?.storageKey) {
    throw new HttpError(409, 'This document does not have a processed active version yet.');
  }

  const pdf = await readStoredPdf(document.activeVersion.storageKey);
  response
    .status(200)
    .set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.length),
      'Content-Disposition': buildContentDisposition('attachment', document.activeVersion.fileName),
      'X-Content-Type-Options': 'nosniff',
    })
    .send(pdf);
}

export async function viewDocumentPage(request, response) {
  const pageNumber = Number(request.params.pageNumber);
  const document = await prisma.document.findFirst({
    where: {
      id: request.params.documentId,
      ...documentAccessWhere(request.user),
      status: DocumentStatus.READY,
      activeVersion: { is: { status: DocumentStatus.READY } },
    },
    select: {
      id: true,
      activeVersion: { select: { storageKey: true, pageCount: true, fileName: true } },
    },
  });
  if (!document?.activeVersion?.storageKey) throw new HttpError(404, 'Document not found.');
  if (document.activeVersion.pageCount && pageNumber > document.activeVersion.pageCount) {
    throw new HttpError(404, 'Document page not found.');
  }

  const pdf = await readStoredPdf(document.activeVersion.storageKey);
  response.removeHeader('X-Frame-Options');
  response
    .status(200)
    .set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.length),
      'Content-Disposition': buildContentDisposition('inline', document.activeVersion.fileName),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `frame-ancestors ${config.corsOrigins.join(' ')}`,
    })
    .set('X-Document-Page', String(pageNumber))
    .send(pdf);
}

export async function getDocumentCitation(request, response) {
  const document = await prisma.document.findFirst({
    where: {
      id: request.params.documentId,
      ...documentAccessWhere(request.user),
      status: DocumentStatus.READY,
      activeVersionId: { not: null },
      activeVersion: { is: { status: DocumentStatus.READY } },
    },
    select: {
      id: true,
      title: true,
      description: true,
      isEvaluationFixture: true,
      activeVersionId: true,
      activeVersion: { select: { pageCount: true } },
    },
  });
  if (!document) throw new HttpError(404, 'Citation not found.');

  const chunk = await prisma.documentChunk.findFirst({
    where: {
      id: request.params.citationId,
      documentId: document.id,
      documentVersionId: document.activeVersionId,
    },
    select: {
      id: true,
      documentId: true,
      documentVersionId: true,
      pageStart: true,
      pageEnd: true,
      clauseNumber: true,
      content: true,
    },
  });
  if (!chunk) throw new HttpError(404, 'Citation not found.');

  response.status(200).json({
    citation: {
      ...chunk,
      pageNumber: chunk.pageStart,
      documentTitle: document.title,
      isDummyContent: isDummyOrTestDocument(document),
      pageCount: document.activeVersion?.pageCount ?? null,
    },
  });
}

export async function uploadDocument(request, response) {
  validateUploadedPdf(request.file);
  const metadata = request.metadata;
  const packageRecords = metadata.allPackages
    ? []
    : await resolvePackageRecords(metadata.packageCodes);
  await validateAmendedDocument(metadata);

  const documentId = randomUUID();
  const storageKey = await documentStorage.save(request.file.buffer, {
    documentId,
    fileName: request.file.originalname,
  });

  try {
    await prisma.$transaction(async (transaction) => {
      await transaction.document.create({
        data: {
          id: documentId,
          title: metadata.title,
          description: metadata.description || null,
          documentNumber: metadata.documentNumber || null,
          type: metadata.type,
          status: DocumentStatus.QUEUED,
          packageId: packageRecords[0]?.id ?? null,
          isGlobal: metadata.allPackages,
          isEvaluationFixture: Boolean(metadata.isEvaluationFixture),
          issueDate: metadata.issueDate ?? null,
          effectiveDate: metadata.effectiveDate ?? null,
          amendsDocumentId: metadata.type === 'CIRCULAR' ? metadata.amendsDocumentId : null,
          targetClauseNumber: metadata.type === 'CIRCULAR' ? metadata.targetClauseNumber : null,
          amendmentDescription: metadata.type === 'CIRCULAR' ? metadata.amendmentDescription : null,
          createdById: request.user.id,
          documentPackages: {
            create: packageRecords.map(({ id }) => ({ package: { connect: { id } } })),
          },
        },
      });

      await createStoredVersion({
        documentId,
        version: 1,
        file: request.file,
        createdById: request.user.id,
        storageKey,
        database: transaction,
      });
    }, { maxWait: 10_000, timeout: 25_000 });
  } catch (error) {
    try {
      await documentStorage.remove(storageKey);
    } catch (cleanupError) {
      logSafeFailure({
        event: 'document.upload.cleanup.failed',
        requestId: request.id,
        resourceId: documentId,
        stage: 'cleanup',
        error: cleanupError,
      });
    }
    if (error?.code === 'P2003') {
      throw new HttpError(400, 'A selected package or amendment target no longer exists.');
    }
    throw error;
  }

  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: documentSelect,
  });
  response.status(202).json({ document: formatDocument(document, request.user) });
}

export async function updateDocument(request, response) {
  const documentId = request.params.documentId;
  const patch = request.body;
  const current = await prisma.document.findFirst({
    where: { id: documentId, deletedAt: null },
    select: {
      ...documentSelect,
      status: true,
    },
  });
  if (!current) throw new HttpError(404, 'Document not found.');
  if (current.status === DocumentStatus.PROCESSING) {
    throw new HttpError(409, 'Document details cannot be edited while indexing is in progress.');
  }

  const scopeChanged = patch.packageCodes !== undefined;
  const packageRecords = scopeChanged
    ? (patch.allPackages ? [] : await resolvePackageRecords(patch.packageCodes))
    : [...new Map([
      ...(current.package ? [[current.package.id, current.package]] : []),
      ...current.documentPackages.map(({ package: packageRecord }) => [packageRecord.id, packageRecord]),
    ]).values()];
  const nextIsGlobal = scopeChanged ? patch.allPackages : current.isGlobal;
  const packageIds = nextIsGlobal ? [] : packageRecords.map(({ id }) => id);
  const nextDocument = {
    title: patch.title ?? current.title,
    type: patch.type ?? current.type,
    documentNumber: patch.documentNumber === undefined
      ? current.documentNumber
      : patch.documentNumber || null,
    description: patch.description === undefined
      ? current.description
      : patch.description || null,
    issueDate: patch.issueDate === undefined ? current.issueDate : patch.issueDate,
    effectiveDate: patch.effectiveDate === undefined ? current.effectiveDate : patch.effectiveDate,
    isGlobal: nextIsGlobal,
    isEvaluationFixture: patch.isEvaluationFixture === undefined
      ? current.isEvaluationFixture
      : patch.isEvaluationFixture,
    packageIds,
    amendsDocumentId: patch.type && patch.type !== 'CIRCULAR'
      ? null
      : patch.amendsDocumentId === undefined
        ? current.amendsDocumentId
        : patch.amendsDocumentId,
    targetClauseNumber: patch.type && patch.type !== 'CIRCULAR'
      ? null
      : patch.targetClauseNumber === undefined
        ? current.targetClauseNumber
        : patch.targetClauseNumber || null,
    amendmentDescription: patch.type && patch.type !== 'CIRCULAR'
      ? null
      : patch.amendmentDescription === undefined
        ? current.amendmentDescription
        : patch.amendmentDescription || null,
  };

  if (nextDocument.type === 'CIRCULAR' && (
    !nextDocument.amendsDocumentId
    || !nextDocument.targetClauseNumber
    || !nextDocument.amendmentDescription
  )) {
    throw new HttpError(400, 'Circular documents require an amendment target, clause, and description.');
  }

  if (nextDocument.issueDate && nextDocument.effectiveDate
    && nextDocument.effectiveDate < nextDocument.issueDate) {
    throw new HttpError(400, 'Effective date cannot be earlier than issue date.');
  }
  await validateAmendedDocument(nextDocument, documentId);

  const metadataChanged = current.activeVersionId && (
    nextDocument.title !== current.title
    || nextDocument.type !== current.type
    || nextDocument.isGlobal !== current.isGlobal
    || nextDocument.isEvaluationFixture !== current.isEvaluationFixture
    || packageIds.sort().join(',') !== [
      ...new Set([
        current.package?.id,
        ...current.documentPackages.map(({ package: packageRecord }) => packageRecord.id),
      ].filter(Boolean)),
    ].sort().join(',')
    || nextDocument.documentNumber !== current.documentNumber
    || nextDocument.description !== current.description
    || nextDocument.issueDate?.toISOString() !== current.issueDate?.toISOString()
    || nextDocument.effectiveDate?.toISOString() !== current.effectiveDate?.toISOString()
    || nextDocument.amendsDocumentId !== current.amendsDocumentId
    || nextDocument.targetClauseNumber !== current.targetClauseNumber
    || nextDocument.amendmentDescription !== current.amendmentDescription
  );
  const currentPackageIds = current.isGlobal
    ? []
    : [...new Set([
      current.package?.id,
      ...current.documentPackages.map(({ package: packageRecord }) => packageRecord.id),
    ].filter(Boolean))];
  const oldPayload = documentMetadataPayload(current, currentPackageIds);
  const newPayload = documentMetadataPayload(nextDocument, packageIds);

  if (metadataChanged) {
    try {
      await qdrantService.setDocumentPayload(documentId, newPayload);
    } catch (error) {
      logSafeFailure({
        event: 'document.metadata.update.failed',
        requestId: request.id,
        resourceId: documentId,
        stage: 'qdrant-metadata-update',
        error,
      });
      throw new HttpError(503, 'The vector index could not update document metadata; no changes were saved.');
    }
  }

  let updated;
  try {
    updated = await prisma.$transaction(async (transaction) => {
      const saved = await transaction.document.update({
        where: { id: documentId },
        data: {
          title: nextDocument.title,
          type: nextDocument.type,
          documentNumber: nextDocument.documentNumber,
          description: nextDocument.description,
          issueDate: nextDocument.issueDate,
          effectiveDate: nextDocument.effectiveDate,
          isGlobal: nextDocument.isGlobal,
          isEvaluationFixture: nextDocument.isEvaluationFixture,
          packageId: nextDocument.isGlobal ? null : packageIds[0] ?? null,
          amendsDocumentId: nextDocument.amendsDocumentId,
          targetClauseNumber: nextDocument.targetClauseNumber,
          amendmentDescription: nextDocument.amendmentDescription,
          ...(scopeChanged
            ? {
              documentPackages: {
                deleteMany: {},
                create: packageRecords.map(({ id }) => ({ package: { connect: { id } } })),
              },
            }
            : {}),
        },
        select: { id: true },
      });

      await transaction.documentChunk.updateMany({
        where: { documentId },
        data: {
          documentTitle: nextDocument.title,
          documentType: nextDocument.type,
          packageIds,
        },
      });
      return saved;
    }, { maxWait: 10_000, timeout: 25_000 });
  } catch (error) {
    if (metadataChanged) {
      try {
        await qdrantService.setDocumentPayload(documentId, oldPayload);
      } catch (rollbackError) {
        logSafeFailure({
          event: 'document.metadata.rollback.failed',
          requestId: request.id,
          resourceId: documentId,
          stage: 'qdrant-metadata-rollback',
          error: rollbackError,
        });
      }
    }
    throw error;
  }

  const result = await prisma.document.findUnique({
    where: { id: updated.id },
    select: documentSelect,
  });
  response.status(200).json({ document: formatDocument(result, request.user) });
}

export async function replaceDocument(request, response) {
  validateUploadedPdf(request.file);
  const document = await prisma.document.findFirst({
    where: { id: request.params.documentId, deletedAt: null },
    select: { id: true },
  });
  if (!document) throw new HttpError(404, 'Document not found.');

  const storageKey = await documentStorage.save(request.file.buffer, {
    documentId: document.id,
    fileName: request.file.originalname,
  });
  try {
    await saveNewVersion({
      documentId: document.id,
      file: request.file,
      createdById: request.user.id,
      storageKey,
    });
  } catch (error) {
    try {
      await documentStorage.remove(storageKey);
    } catch (cleanupError) {
      logSafeFailure({
        event: 'document.replacement.cleanup.failed',
        requestId: request.id,
        resourceId: document.id,
        stage: 'cleanup',
        error: cleanupError,
      });
    }
    if (error?.code === 'P2002' || error?.code === 'P2034') {
      throw new HttpError(409, 'Another document replacement is already in progress.');
    }
    throw error;
  }

  const result = await prisma.document.findUnique({
    where: { id: document.id },
    select: documentSelect,
  });
  response.status(202).json({ document: formatDocument(result, request.user) });
}

export async function retryDocument(request, response) {
  const document = await prisma.document.findFirst({
    where: { id: request.params.documentId, deletedAt: null },
    select: {
      id: true,
      activeVersionId: true,
      activeVersion: { select: { status: true } },
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
        select: {
          id: true,
          status: true,
          job: { select: { id: true, status: true } },
        },
      },
    },
  });
  if (!document) throw new HttpError(404, 'Document not found.');

  const failedVersion = document.versions[0];
  if (!failedVersion
    || failedVersion.id === document.activeVersionId
    || failedVersion.status !== DocumentStatus.FAILED
    || failedVersion.job?.status !== 'FAILED') {
    throw new HttpError(409, 'Only a failed, inactive document version can be retried.');
  }

  await prisma.$transaction(async (transaction) => {
    const retried = await transaction.documentJob.updateMany({
      where: { id: failedVersion.job.id, status: 'FAILED' },
      data: {
        status: 'QUEUED',
        attempts: 0,
        availableAt: new Date(),
        lockedAt: null,
        finishedAt: null,
        lastError: null,
      },
    });
    if (retried.count !== 1) {
      throw new HttpError(409, 'The failed document job has already changed.');
    }
    await transaction.documentVersion.update({
      where: { id: failedVersion.id },
      data: { status: 'QUEUED', completedAt: null, errorMessage: null },
    });
    await transaction.document.update({
      where: { id: document.id },
      data: {
        status: document.activeVersion?.status === DocumentStatus.READY
          ? DocumentStatus.READY
          : 'QUEUED',
      },
    });
  }, { maxWait: 10_000, timeout: 25_000 });

  response.status(202).json({
    documentId: document.id,
    documentVersionId: failedVersion.id,
    status: 'QUEUED',
  });
}

export async function processDocument(request, response) {
  const result = await documentIndexingRunner.startProcessingDocument(request.params.documentId);
  const document = await prisma.document.findUnique({
    where: { id: request.params.documentId },
    select: documentSelect,
  });
  if (!document) throw new HttpError(404, 'Document not found.');

  response.status(202).json({
    document: formatDocument(document, request.user),
    job: result.job,
    queuedForSlot: result.queuedForSlot,
  });
}

export async function deleteDocument(request, response) {
  const document = await prisma.document.findUnique({
    where: { id: request.params.documentId },
    select: {
      id: true,
      versions: { select: { storageKey: true } },
    },
  });
  if (!document) throw new HttpError(404, 'Document not found.');

  await prisma.$transaction(async (transaction) => {
    await transaction.document.updateMany({
      where: { id: document.id, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await transaction.documentJob.updateMany({
      where: {
        documentId: document.id,
        status: { in: ['QUEUED', 'PROCESSING'] },
      },
      data: { status: 'CANCELLED', lockedAt: null, finishedAt: new Date() },
    });
  }, { maxWait: 10_000, timeout: 25_000 });

  try {
    const chunkCount = await prisma.documentChunk.count({
      where: { documentId: document.id },
    });
    if (chunkCount) await qdrantService.deleteDocument(document.id);
    await Promise.all(
      document.versions
        .filter((version) => version.storageKey)
        .map((version) => documentStorage.remove(version.storageKey)),
    );
  } catch (error) {
    logSafeFailure({
      event: 'document.delete.cleanup.failed',
      requestId: request.id,
      resourceId: document.id,
      stage: 'physical-cleanup',
      error,
    });
    throw new HttpError(503, 'Document access is disabled, but storage cleanup failed. Retry deletion.');
  }

  response.status(204).end();
}
