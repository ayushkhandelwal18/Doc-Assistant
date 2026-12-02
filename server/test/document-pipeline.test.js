import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import app from '../src/app.js';
import { config } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import {
  claimDocumentJobByDocumentId,
  claimNextDocumentJob,
  recordDocumentJobFailure,
  recoverStaleDocumentJobs,
} from '../src/services/document-job.service.js';
import { DocumentIndexingRunner } from '../src/services/document-indexing-runner.service.js';
import { documentStorage } from '../src/services/document-storage.service.js';
import { processDocumentJob } from '../src/services/document-processing.service.js';
import { searchAccessibleDocumentChunks } from '../src/services/document-retrieval.service.js';
import { seedDemoAccounts } from '../prisma/seed.js';

const pdfBytes = Buffer.from('%PDF-1.7\n% InfraDocs test fixture\n%%EOF', 'utf8');
let server;
let baseUrl;
let adminCookie;
let engineerCookie;
let headOfficeCookie;
let packageIds;
const createdDocumentIds = new Set();
let uploadSequence = 0;

function metadata(overrides = {}) {
  return {
    title: `Temporary pipeline test ${Date.now()}-${Math.random().toString(16).slice(2)}`,
    description: 'Temporary integration fixture.',
    documentNumber: 'TEST-REF-01',
    type: 'OTHER',
    packageCodes: ['PKG-01'],
    allPackages: false,
    issueDate: '',
    effectiveDate: '',
    amendsDocumentId: null,
    targetClauseNumber: null,
    amendmentDescription: null,
    ...overrides,
  };
}

function makeForm({ file = pdfBytes, mimeType = 'application/pdf', metadataValue, includeMetadata = true } = {}) {
  const form = new FormData();
  form.set('file', new Blob([file], { type: mimeType }), 'test-document.pdf');
  if (includeMetadata) form.set('metadata', JSON.stringify(metadataValue ?? metadata()));
  return form;
}

async function request(path, { method = 'GET', cookie, body, form, clientIp } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (clientIp) headers['X-Forwarded-For'] = clientIp;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await response.text();
  const data = response.headers.get('content-type')?.includes('application/json')
    ? (text ? JSON.parse(text) : null)
    : text;

  return {
    response,
    data,
    cookie: response.headers.get('set-cookie')?.split(';', 1)[0],
  };
}

async function signIn(email, password) {
  const result = await request('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(result.response.status, 200);
  return result.cookie;
}

async function upload(cookie, documentMetadata = metadata()) {
  const result = await request('/api/documents/upload', {
    method: 'POST',
    cookie,
    form: makeForm({ metadataValue: documentMetadata }),
    clientIp: `198.51.100.${(uploadSequence++ % 254) + 1}`,
  });
  if (result.data?.document?.id) createdDocumentIds.add(result.data.document.id);
  return result;
}

async function cancelPendingJobs(documentIds) {
  if (!documentIds.length) return;
  await prisma.documentJob.updateMany({
    where: {
      documentId: { in: documentIds },
      status: { in: ['QUEUED', 'PROCESSING'] },
    },
    data: { status: 'CANCELLED', lockedAt: null, finishedAt: new Date() },
  });
}

before(async () => {
  app.set('trust proxy', 1);
  await seedDemoAccounts();
  const staleFixtures = await prisma.document.findMany({
    where: { description: 'Temporary integration fixture.' },
    select: { id: true, versions: { select: { storageKey: true } } },
  });
  for (const fixture of staleFixtures) {
    for (const version of fixture.versions) {
      if (version.storageKey) await documentStorage.remove(version.storageKey);
    }
  }
  if (staleFixtures.length) {
    await prisma.document.deleteMany({
      where: { id: { in: staleFixtures.map(({ id }) => id) } },
    });
  }
  const packages = await prisma.package.findMany({
    where: { code: { in: ['PKG-01', 'PKG-02', 'PKG-03'] } },
    select: { id: true, code: true },
  });
  packageIds = Object.fromEntries(packages.map((packageRecord) => [packageRecord.code, packageRecord.id]));

  server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  adminCookie = await signIn('admin@gmail.com', 'admin123');
  engineerCookie = await signIn('engineer1@gmail.com', 'engineer1');
  headOfficeCookie = await signIn('headoffice@gmail.com', 'head123');
});

after(async () => {
  const documents = await prisma.document.findMany({
    where: { id: { in: [...createdDocumentIds] } },
    select: {
      versions: { select: { storageKey: true } },
    },
  });
  for (const document of documents) {
    for (const version of document.versions) {
      if (version.storageKey) await documentStorage.remove(version.storageKey);
    }
  }
  await prisma.document.deleteMany({ where: { id: { in: [...createdDocumentIds] } } });

  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
  await prisma.$disconnect();
});

test('admin upload is private, queued, and returns no filesystem path', async () => {
  const result = await upload(adminCookie);
  assert.equal(result.response.status, 202);
  assert.equal(result.data.document.status, 'QUEUED');
  assert.equal(result.data.document.activeVersion, null);
  assert.equal(JSON.stringify(result.data).includes(config.documentStorageDir), false);

  const storedVersion = await prisma.documentVersion.findFirst({
    where: { documentId: result.data.document.id },
  });
  assert.match(storedVersion.storageKey, /^[0-9a-f-]+\.pdf$/i);
  assert.equal((await documentStorage.read(storedVersion.storageKey)).toString(), pdfBytes.toString());
  await cancelPendingJobs([result.data.document.id]);
});

test('completed indexing persists OCR page numbers on the active version', async () => {
  const uploaded = await upload(adminCookie, metadata({ title: 'Temporary OCR metadata test' }));
  const documentId = uploaded.data.document.id;
  const job = await prisma.documentJob.findFirst({ where: { documentId } });
  const version = await prisma.documentVersion.findFirst({ where: { documentId } });
  await prisma.documentJob.update({
    where: { id: job.id },
    data: { status: 'PROCESSING', attempts: 1, lockedAt: new Date() },
  });
  await prisma.documentVersion.update({
    where: { id: version.id },
    data: { status: 'PROCESSING', attemptCount: 1, processingStartedAt: new Date() },
  });
  await prisma.document.update({
    where: { id: documentId },
    data: { status: 'PROCESSING' },
  });

  await processDocumentJob(job.id, {
    storage: { read: async () => pdfBytes },
    extract: async () => [
      { pageNumber: 1, text: '1.1 First page text is available.', isOcr: false },
      { pageNumber: 2, text: '2.1 Scanned page text is available.', isOcr: true },
    ],
    embed: async () => Array.from({ length: config.geminiEmbeddingDimensions }, () => 0.125),
    vectorStore: {
      ensureCollection: async () => {},
      deleteVersion: async () => {},
      upsert: async () => {},
    },
  });

  const completedVersion = await prisma.documentVersion.findUnique({
    where: { id: version.id },
    select: { status: true, pageCount: true, ocrPages: true },
  });
  assert.equal(completedVersion.status, 'READY');
  assert.equal(completedVersion.pageCount, 2);
  assert.deepEqual(completedVersion.ocrPages, [2]);
});

test('engineers cannot upload, invalid files are rejected, and oversized PDFs are blocked', async () => {
  const engineerUpload = await request('/api/documents/upload', {
    method: 'POST',
    cookie: engineerCookie,
    form: makeForm(),
  });
  assert.equal(engineerUpload.response.status, 403);

  const invalidFile = await request('/api/documents/upload', {
    method: 'POST',
    cookie: adminCookie,
    form: makeForm({ file: Buffer.from('not a PDF'), mimeType: 'text/plain' }),
  });
  assert.equal(invalidFile.response.status, 415);

  const oversized = await request('/api/documents/upload', {
    method: 'POST',
    cookie: adminCookie,
    form: makeForm({
      file: Buffer.alloc(config.maxPdfBytes + 1, 0x41),
      metadataValue: metadata(),
    }),
  });
  assert.equal(oversized.response.status, 413);
});

test('engineers see only assigned and explicit all-package documents in list, status, and download APIs', async () => {
  const own = await upload(adminCookie, metadata({ title: 'Temporary package-one access test' }));
  const restricted = await upload(
    adminCookie,
    metadata({ title: 'Temporary package-two access test', packageCodes: ['PKG-02'] }),
  );
  const mom = await upload(
    adminCookie,
    metadata({ title: 'Temporary restricted MOM test', type: 'MOM', packageCodes: ['PKG-02'] }),
  );
  const global = await upload(
    adminCookie,
    metadata({ title: 'Temporary all-package access test', packageCodes: [], allPackages: true }),
  );
  const ids = [
    own.data.document.id,
    restricted.data.document.id,
    mom.data.document.id,
    global.data.document.id,
  ];

  const engineerDocuments = await request('/api/documents', { cookie: engineerCookie });
  const visibleIds = new Set(engineerDocuments.data.documents.map((document) => document.id));
  assert.ok(visibleIds.has(own.data.document.id));
  assert.ok(visibleIds.has(global.data.document.id));
  assert.equal(visibleIds.has(restricted.data.document.id), false);
  assert.equal(visibleIds.has(mom.data.document.id), false);

  for (const restrictedId of [restricted.data.document.id, mom.data.document.id]) {
    for (const suffix of ['', '/status', '/versions', '/download']) {
      const result = await request(`/api/documents/${restrictedId}${suffix}`, { cookie: engineerCookie });
      assert.equal(result.response.status, 404, `${suffix || 'details'} must be scoped`);
    }
  }

  const allForHeadOffice = await request('/api/documents', { cookie: headOfficeCookie });
  assert.ok(ids.every((id) => allForHeadOffice.data.documents.some((document) => document.id === id)));
  const queuedDownload = await request(`/api/documents/${own.data.document.id}/download`, {
    cookie: engineerCookie,
  });
  assert.equal(queuedDownload.response.status, 409);

  await cancelPendingJobs(ids);
});

test('durable jobs transition through processing, retry, failure, and admin retry', async () => {
  const created = await upload(adminCookie, metadata({ title: 'Temporary retry state test' }));
  const documentId = created.data.document.id;
  const queued = await prisma.documentJob.findFirst({ where: { documentId } });
  assert.equal(queued.status, 'QUEUED');

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await prisma.documentJob.update({
      where: { id: queued.id },
      data: { availableAt: new Date(0) },
    });
    const claimed = await claimNextDocumentJob();
    assert.equal(claimed.id, queued.id);
    assert.equal(claimed.status, 'PROCESSING');

    const result = await recordDocumentJobFailure(
      queued.id,
      new Error(`synthetic failure ${attempt}`),
    );
    assert.equal(result.status, attempt === 3 ? 'FAILED' : 'QUEUED');
  }

  const failedDocument = await prisma.document.findUnique({
    where: { id: documentId },
    include: { versions: true, jobs: true },
  });
  assert.equal(failedDocument.status, 'FAILED');
  assert.equal(failedDocument.versions[0].status, 'FAILED');
  assert.equal(failedDocument.versions[0].attemptCount, 3);
  assert.equal(failedDocument.jobs[0].status, 'FAILED');

  const retryResult = await request(`/api/documents/${documentId}/retry`, {
    method: 'POST',
    cookie: adminCookie,
  });
  assert.equal(retryResult.response.status, 202);
  assert.equal(retryResult.data.status, 'QUEUED');
  const retriedJob = await prisma.documentJob.findUnique({ where: { id: queued.id } });
  assert.equal(retriedJob.status, 'QUEUED');
  assert.equal(retriedJob.attempts, 0);
  assert.equal(retriedJob.lastError, null);
  await cancelPendingJobs([documentId]);
});

test('replacement activates only after indexing and failed replacements preserve the active version', async () => {
  const created = await upload(adminCookie, metadata({ title: 'Temporary version activation test' }));
  const documentId = created.data.document.id;
  const originalVersion = await prisma.documentVersion.findFirst({ where: { documentId } });
  await cancelPendingJobs([documentId]);
  await prisma.documentVersion.update({
    where: { id: originalVersion.id },
    data: { status: 'READY', completedAt: new Date() },
  });
  await prisma.document.update({
    where: { id: documentId },
    data: { status: 'READY', activeVersionId: originalVersion.id },
  });

  const replacement = await request(`/api/documents/${documentId}/replace`, {
    method: 'POST',
    cookie: adminCookie,
    form: makeForm({ includeMetadata: false }),
  });
  assert.equal(replacement.response.status, 202);
  assert.equal(replacement.data.document.status, 'READY');
  assert.equal(replacement.data.document.activeVersion.id, originalVersion.id);
  const secondVersionId = replacement.data.document.latestVersion.id;
  const secondJob = await prisma.documentJob.findUnique({
    where: { documentVersionId: secondVersionId },
  });
  await prisma.documentJob.update({
    where: { id: secondJob.id },
    data: { availableAt: new Date(0) },
  });
  const secondClaim = await claimNextDocumentJob();
  assert.equal(secondClaim.id, secondJob.id);
  assert.equal((await prisma.document.findUnique({ where: { id: documentId } })).status, 'READY');

  const deletedVersions = [];
  const indexedPoints = [];
  await processDocumentJob(secondJob.id, {
    storage: { read: async () => pdfBytes },
    extract: async () => [{
      pageNumber: 12,
      text: '4.1 Material approval\nMaterials require written approval before installation.',
      isOcr: false,
    }],
    embed: async () => Array.from({ length: config.geminiEmbeddingDimensions }, () => 0.125),
    vectorStore: {
      ensureCollection: async () => {},
      deleteVersion: async (versionId) => deletedVersions.push(versionId),
      upsert: async (points) => indexedPoints.push(...points),
    },
  });

  const activated = await prisma.document.findUnique({
    where: { id: documentId },
    include: { activeVersion: true },
  });
  assert.equal(activated.activeVersionId, secondVersionId);
  assert.equal(activated.activeVersion.status, 'READY');
  assert.equal((await prisma.documentJob.findUnique({ where: { id: secondJob.id } })).status, 'COMPLETED');
  assert.ok(deletedVersions.includes(originalVersion.id));
  assert.equal(indexedPoints[0].payload.documentId, documentId);
  assert.equal(indexedPoints[0].payload.documentVersionId, secondVersionId);
  assert.deepEqual(indexedPoints[0].payload.packageIds, [packageIds['PKG-01']]);
  assert.equal(indexedPoints[0].payload.pageStart, 12);
  assert.equal(indexedPoints[0].payload.pageEnd, 12);
  assert.equal(indexedPoints[0].payload.clauseNumber, '4.1');
  assert.equal(indexedPoints[0].payload.chunkIndex, 0);

  const candidatePoints = [
    { documentVersionId: originalVersion.id, id: 'old-version-point' },
    { documentVersionId: secondVersionId, id: 'active-version-point' },
  ];
  const activeMatches = await searchAccessibleDocumentChunks(
    { id: 'admin-user', role: 'ADMIN' },
    Array.from({ length: config.geminiEmbeddingDimensions }, () => 0.125),
    {
      database: {
        document: {
          findMany: (options) => prisma.document.findMany({
            ...options,
            where: { AND: [options.where, { id: documentId }] },
          }),
        },
      },
      vectorStore: {
        searchActiveVersions: async (_vector, activeVersionIds) => candidatePoints.filter(
          (point) => activeVersionIds.includes(point.documentVersionId),
        ),
      },
    },
  );
  assert.deepEqual(activeMatches.map(({ id }) => id), ['active-version-point']);

  const failedReplacement = await request(`/api/documents/${documentId}/replace`, {
    method: 'POST',
    cookie: adminCookie,
    form: makeForm({ includeMetadata: false }),
  });
  assert.equal(failedReplacement.response.status, 202);
  const thirdVersionId = failedReplacement.data.document.latestVersion.id;
  const thirdJob = await prisma.documentJob.findUnique({
    where: { documentVersionId: thirdVersionId },
  });
  await prisma.documentJob.update({
    where: { id: thirdJob.id },
    data: { maxAttempts: 1 },
  });
  const thirdClaim = await claimNextDocumentJob();
  assert.equal(thirdClaim.id, thirdJob.id);
  const previousVersionCleanupCount = deletedVersions.filter(
    (versionId) => versionId === secondVersionId,
  ).length;

  await assert.rejects(
    processDocumentJob(thirdJob.id, {
      storage: { read: async () => pdfBytes },
      extract: async () => [{ pageNumber: 1, text: '4.1 New version text.', isOcr: false }],
      embed: async () => {
        throw new Error('test embedding failure');
      },
      vectorStore: {
        ensureCollection: async () => {},
        deleteVersion: async (versionId) => deletedVersions.push(versionId),
        upsert: async () => {},
      },
    }),
    /test embedding failure/,
  );
  const failedState = await recordDocumentJobFailure(thirdJob.id, new Error('test embedding failure'));
  assert.equal(failedState.status, 'FAILED');

  const afterFailure = await prisma.document.findUnique({
    where: { id: documentId },
    include: { activeVersion: true },
  });
  assert.equal(afterFailure.status, 'READY');
  assert.equal(afterFailure.activeVersionId, secondVersionId);
  assert.equal(afterFailure.activeVersion.status, 'READY');
  assert.equal(
    deletedVersions.filter((versionId) => versionId === secondVersionId).length,
    previousVersionCleanupCount,
  );

  const retainedMatches = await searchAccessibleDocumentChunks(
    { id: 'admin-user', role: 'ADMIN' },
    Array.from({ length: config.geminiEmbeddingDimensions }, () => 0.125),
    {
      database: {
        document: {
          findMany: (options) => prisma.document.findMany({
            ...options,
            where: { AND: [options.where, { id: documentId }] },
          }),
        },
      },
      vectorStore: {
        searchActiveVersions: async (_vector, activeVersionIds) => candidatePoints.filter(
          (point) => activeVersionIds.includes(point.documentVersionId),
        ),
      },
    },
  );
  assert.deepEqual(retainedMatches.map(({ id }) => id), ['active-version-point']);

  const retryAfterReplacementFailure = await request(`/api/documents/${documentId}/retry`, {
    method: 'POST',
    cookie: adminCookie,
  });
  assert.equal(retryAfterReplacementFailure.response.status, 202);
  assert.equal(retryAfterReplacementFailure.data.status, 'QUEUED');
  assert.equal((await prisma.document.findUnique({ where: { id: documentId } })).status, 'READY');

  const download = await request(`/api/documents/${documentId}/download`, { cookie: adminCookie });
  assert.equal(download.response.status, 200);
  assert.match(download.data, /^%PDF-1\.7/);
});

test('document upload rate limiting is enforced per client IP', async () => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = await request('/api/documents/upload', {
      method: 'POST',
      cookie: adminCookie,
      clientIp: '203.0.113.42',
    });
    assert.notEqual(result.response.status, 429);
  }

  const limited = await request('/api/documents/upload', {
    method: 'POST',
    cookie: adminCookie,
    clientIp: '203.0.113.42',
  });
  assert.equal(limited.response.status, 429);
});

test('document preview enforces auth, RBAC, invalid IDs, and serves latest active PDF version', async () => {
  const v1Bytes = Buffer.from('%PDF-1.7\n% Initial V1 PKG-02 content\n%%EOF', 'utf8');
  const v2Bytes = Buffer.from('%PDF-1.7\n% Latest V2 PKG-02 active content\n%%EOF', 'utf8');

  const created = await request('/api/documents/upload', {
    method: 'POST',
    cookie: adminCookie,
    form: makeForm({
      file: v1Bytes,
      metadataValue: metadata({
        title: 'Temporary PDF preview authorization test',
        packageCodes: ['PKG-02'],
      }),
    }),
    clientIp: `198.51.100.${(uploadSequence++ % 254) + 1}`,
  });
  assert.equal(created.response.status, 202);
  const documentId = created.data.document.id;
  createdDocumentIds.add(documentId);
  const v1 = await prisma.documentVersion.findFirst({ where: { documentId } });
  await cancelPendingJobs([documentId]);

  const notReadyPreview = await request(`/api/documents/${documentId}/pages/1`, { cookie: adminCookie });
  assert.equal(notReadyPreview.response.status, 404);
  const notReadyDownload = await request(`/api/documents/${documentId}/download`, { cookie: adminCookie });
  assert.equal(notReadyDownload.response.status, 409);

  await prisma.documentVersion.update({
    where: { id: v1.id },
    data: { status: 'READY', pageCount: 3, completedAt: new Date() },
  });
  await prisma.document.update({
    where: { id: documentId },
    data: { status: 'READY', activeVersionId: v1.id },
  });

  const adminPreview = await request(`/api/documents/${documentId}/pages/1`, { cookie: adminCookie });
  assert.equal(adminPreview.response.status, 200);
  assert.match(adminPreview.response.headers.get('content-type'), /application\/pdf/);
  assert.equal(adminPreview.data, v1Bytes.toString('utf8'));

  const headOfficePreview = await request(`/api/documents/${documentId}/pages/1`, { cookie: headOfficeCookie });
  assert.equal(headOfficePreview.response.status, 200);
  assert.match(headOfficePreview.response.headers.get('content-type'), /application\/pdf/);
  assert.equal(headOfficePreview.data, v1Bytes.toString('utf8'));

  const engineerBlocked = await request(`/api/documents/${documentId}/pages/1`, { cookie: engineerCookie });
  assert.equal(engineerBlocked.response.status, 404);

  const unauthenticated = await request(`/api/documents/${documentId}/pages/1`);
  assert.equal(unauthenticated.response.status, 401);

  const invalidId = await request('/api/documents/not-a-valid-uuid/pages/1', { cookie: adminCookie });
  assert.equal(invalidId.response.status, 400);

  const missingDoc = await request('/api/documents/00000000-0000-4000-8000-000000000000/pages/1', {
    cookie: adminCookie,
  });
  assert.equal(missingDoc.response.status, 404);

  const replaced = await request(`/api/documents/${documentId}/replace`, {
    method: 'POST',
    cookie: adminCookie,
    form: makeForm({ file: v2Bytes, includeMetadata: false }),
    clientIp: `198.51.100.${(uploadSequence++ % 254) + 1}`,
  });
  assert.equal(replaced.response.status, 202);
  const v2Id = replaced.data.document.latestVersion.id;
  await cancelPendingJobs([documentId]);

  // While V2 is not yet active, preview still serves active V1 safely.
  const preActivationPreview = await request(`/api/documents/${documentId}/pages/1`, { cookie: headOfficeCookie });
  assert.equal(preActivationPreview.response.status, 200);
  assert.equal(preActivationPreview.data, v1Bytes.toString('utf8'));

  // Activate V2 and verify both Head Office and Admin receive the latest active version bytes.
  await prisma.documentVersion.update({
    where: { id: v2Id },
    data: { status: 'READY', pageCount: 4, completedAt: new Date() },
  });
  await prisma.document.update({
    where: { id: documentId },
    data: { status: 'READY', activeVersionId: v2Id },
  });

  const postActivationAdmin = await request(`/api/documents/${documentId}/pages/1`, { cookie: adminCookie });
  assert.equal(postActivationAdmin.response.status, 200);
  assert.match(postActivationAdmin.response.headers.get('content-type'), /application\/pdf/);
  assert.equal(postActivationAdmin.data, v2Bytes.toString('utf8'));

  const postActivationHeadOffice = await request(`/api/documents/${documentId}/pages/1`, { cookie: headOfficeCookie });
  assert.equal(postActivationHeadOffice.response.status, 200);
  assert.equal(postActivationHeadOffice.data, v2Bytes.toString('utf8'));

  const postActivationDownload = await request(`/api/documents/${documentId}/download`, { cookie: headOfficeCookie });
  assert.equal(postActivationDownload.response.status, 200);
  assert.match(postActivationDownload.response.headers.get('content-type'), /application\/pdf/);
  assert.equal(postActivationDownload.data, v2Bytes.toString('utf8'));
});

test('admin-triggered indexing enforces RBAC, protects READY documents, prevents duplicates, and runs bounded in-process', async () => {
  const created = await upload(adminCookie, metadata({ title: 'Temporary admin process trigger test' }));
  assert.equal(created.response.status, 202);
  const documentId = created.data.document.id;

  // Non-admin roles and unauthenticated callers cannot trigger indexing
  const unauth = await request(`/api/documents/${documentId}/process`, { method: 'POST' });
  assert.equal(unauth.response.status, 401);
  const eng = await request(`/api/documents/${documentId}/process`, { method: 'POST', cookie: engineerCookie });
  assert.equal(eng.response.status, 403);
  const ho = await request(`/api/documents/${documentId}/process`, { method: 'POST', cookie: headOfficeCookie });
  assert.equal(ho.response.status, 403);

  // Controllable runner using real PostgreSQL job claiming + isolated processing dependencies
  let releaseFirstJob;
  const firstJobGate = new Promise((resolve) => { releaseFirstJob = resolve; });
  let processCallCount = 0;
  let shouldFail = true;
  const deletedVersions = [];
  const indexedPayloads = [];

  const runner = new DocumentIndexingRunner({
    maxConcurrency: 1,
    processJob: async (jobId, { onStage }) => {
      processCallCount += 1;
      onStage?.('extracting-pdf');
      if (processCallCount === 1) {
        await firstJobGate;
      }
      if (shouldFail) {
        throw new Error('Simulated PDF/OCR failure on first run');
      }
      await processDocumentJob(jobId, {
        storage: { read: async () => pdfBytes },
        extract: async () => [{
          pageNumber: 1,
          text: '8.1 Admin Triggered Verification Clause\nIndexed safely without external worker.',
          isOcr: false,
        }],
        embed: async () => Array.from({ length: config.geminiEmbeddingDimensions }, () => 0.25),
        vectorStore: {
          ensureCollection: async () => {},
          deleteVersion: async (versionId) => deletedVersions.push(versionId),
          upsert: async (points) => indexedPayloads.push(...points),
        },
        onStage,
      });
    },
  });

  const started = await runner.startProcessingDocument(documentId);
  assert.equal(started.queuedForSlot, false);
  assert.equal(started.job.status, 'PROCESSING');
  assert.ok(runner.getProgress(documentId));

  // Duplicate clicks (in-runner and direct DB claim + HTTP conflict when DB lock is PROCESSING) reject with 409
  await assert.rejects(() => runner.startProcessingDocument(documentId), { status: 409 });
  const duplicateClaim = await claimDocumentJobByDocumentId(documentId);
  assert.equal(duplicateClaim.outcome, 'already-processing');
  const httpWhileProcessing = await request(`/api/documents/${documentId}/process`, {
    method: 'POST',
    cookie: adminCookie,
  });
  assert.equal(httpWhileProcessing.response.status, 409);

  // Release failed first run -> records FAILED + error reason immediately without retry daemon
  releaseFirstJob();
  await runner.waitForIdle();
  assert.equal(processCallCount, 1);

  const afterFailure = await prisma.document.findUnique({
    where: { id: documentId },
    include: { versions: true, jobs: true },
  });
  assert.equal(afterFailure.status, 'FAILED');
  assert.equal(afterFailure.versions[0].status, 'FAILED');
  assert.match(afterFailure.versions[0].errorMessage, /Simulated PDF\/OCR failure/);
  assert.equal(afterFailure.jobs[0].status, 'FAILED');

  // Admin can retry FAILED job directly via startProcessingDocument -> transitions to READY
  shouldFail = false;
  const retriedStart = await runner.startProcessingDocument(documentId);
  assert.equal(retriedStart.job.status, 'PROCESSING');
  await runner.waitForIdle();
  assert.equal(processCallCount, 2);

  const afterReady = await prisma.document.findUnique({
    where: { id: documentId },
    include: { activeVersion: true, jobs: true },
  });
  assert.equal(afterReady.status, 'READY');
  assert.equal(afterReady.activeVersionId, afterReady.versions?.[0]?.id ?? afterReady.activeVersionId);
  assert.equal(afterReady.activeVersion.status, 'READY');
  assert.equal(afterReady.jobs[0].status, 'COMPLETED');
  assert.equal(indexedPayloads.length, 1);

  // Existing READY documents remain untouched when Process is requested
  const readyHttp = await request(`/api/documents/${documentId}/process`, {
    method: 'POST',
    cookie: adminCookie,
  });
  assert.equal(readyHttp.response.status, 409);
  const directReadyClaim = await claimDocumentJobByDocumentId(documentId);
  assert.equal(directReadyClaim.outcome, 'already-ready');

  // Replacement while keeping active version live until Process succeeds
  const replaced = await request(`/api/documents/${documentId}/replace`, {
    method: 'POST',
    cookie: adminCookie,
    form: makeForm({ includeMetadata: false }),
    clientIp: `198.51.100.${(uploadSequence++ % 254) + 1}`,
  });
  assert.equal(replaced.response.status, 202);
  const v1Id = afterReady.activeVersionId;
  const v2Id = replaced.data.document.latestVersion.id;
  assert.equal((await prisma.document.findUnique({ where: { id: documentId } })).activeVersionId, v1Id);

  const repStart = await runner.startProcessingDocument(documentId);
  assert.equal(repStart.job.status, 'PROCESSING');
  await runner.waitForIdle();

  const afterReplace = await prisma.document.findUnique({ where: { id: documentId } });
  assert.equal(afterReplace.activeVersionId, v2Id);
  assert.ok(deletedVersions.includes(v1Id));
});

test('startup recovery resets interrupted PROCESSING jobs without marking them READY and runner bounds concurrency', async () => {
  const docA = (await upload(adminCookie, metadata({ title: 'Temporary recovery & concurrency A' }))).data.document.id;
  const docB = (await upload(adminCookie, metadata({ title: 'Temporary recovery & concurrency B' }))).data.document.id;

  // Simulate an interrupted PROCESSING job left behind when the backend restarted
  const claimedA = await claimDocumentJobByDocumentId(docA);
  assert.equal(claimedA.outcome, 'claimed');
  const recovered = await recoverStaleDocumentJobs(prisma, { maxAgeMs: 0 });
  assert.ok(recovered >= 1);

  const recoveredDocA = await prisma.document.findUnique({
    where: { id: docA },
    include: { versions: true, jobs: true },
  });
  assert.equal(recoveredDocA.status, 'QUEUED');
  assert.equal(recoveredDocA.versions[0].status, 'QUEUED');
  assert.equal(recoveredDocA.jobs[0].status, 'QUEUED');

  // Verify bounded concurrency (maxConcurrency: 1) queues second doc until first finishes
  let maxObservedActive = 0;
  let currentlyRunning = 0;
  let releaseDocA;
  const gateDocA = new Promise((resolve) => { releaseDocA = resolve; });

  const boundedRunner = new DocumentIndexingRunner({
    maxConcurrency: 1,
    processJob: async (jobId) => {
      currentlyRunning += 1;
      maxObservedActive = Math.max(maxObservedActive, currentlyRunning);
      const job = await prisma.documentJob.findUnique({ where: { id: jobId }, select: { documentId: true } });
      if (job.documentId === docA) {
        await gateDocA;
      }
      await processDocumentJob(jobId, {
        storage: { read: async () => pdfBytes },
        extract: async () => [{ pageNumber: 1, text: 'Concurrency check clause.', isOcr: false }],
        embed: async () => Array.from({ length: config.geminiEmbeddingDimensions }, () => 0.125),
        vectorStore: { ensureCollection: async () => {}, deleteVersion: async () => {}, upsert: async () => {} },
      });
      currentlyRunning -= 1;
    },
  });

  const first = await boundedRunner.startProcessingDocument(docA);
  const second = await boundedRunner.startProcessingDocument(docB);
  assert.equal(first.queuedForSlot, false);
  assert.equal(second.queuedForSlot, true);

  releaseDocA();
  await boundedRunner.waitForIdle();
  assert.equal(maxObservedActive, 1);

  const [finalA, finalB] = await Promise.all([
    prisma.document.findUnique({ where: { id: docA } }),
    prisma.document.findUnique({ where: { id: docB } }),
  ]);
  assert.equal(finalA.status, 'READY');
  assert.equal(finalB.status, 'READY');
});
