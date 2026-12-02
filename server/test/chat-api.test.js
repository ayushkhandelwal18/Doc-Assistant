import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { documentStorage } from '../src/services/document-storage.service.js';
import { seedDemoAccounts } from '../prisma/seed.js';

let server;
let baseUrl;
let engineerOneCookie;
let engineerTwoCookie;
let adminCookie;
let packageIds;
let conversationId;
let documentId;
let documentVersionId;
let storageKey;
let assistantMessageId;

async function request(path, { method = 'GET', cookie, body, clientIp } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (clientIp) headers['X-Forwarded-For'] = clientIp;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    response,
    data: text && response.headers.get('content-type')?.includes('application/json')
      ? JSON.parse(text)
      : text,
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

before(async () => {
  app.set('trust proxy', 1);
  await seedDemoAccounts();
  const packages = await prisma.package.findMany({
    where: { code: { in: ['PKG-01', 'PKG-02'] } },
    select: { id: true, code: true },
  });
  packageIds = Object.fromEntries(packages.map((record) => [record.code, record.id]));
  server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  engineerOneCookie = await signIn('engineer1@gmail.com', 'engineer1');
  engineerTwoCookie = await signIn('engineer2@gmail.com', 'engineer2');
  adminCookie = await signIn('admin@gmail.com', 'admin123');
});

after(async () => {
  if (conversationId) {
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
  }
  if (documentId) {
    await prisma.document.updateMany({
      where: { id: documentId },
      data: { activeVersionId: null },
    });
    await prisma.document.deleteMany({ where: { id: documentId } });
  }
  if (storageKey) await documentStorage.remove(storageKey);
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
  await prisma.$disconnect();
});

test('conversation ownership, package validation, feedback, and protected citations', async () => {
  const created = await request('/api/chat/conversations', {
    method: 'POST',
    cookie: engineerOneCookie,
    body: { title: 'Phase 4 ownership test', packageId: packageIds['PKG-01'] },
  });
  assert.equal(created.response.status, 201);
  conversationId = created.data.conversation.id;

  const outsiderRead = await request(`/api/chat/conversations/${conversationId}`, {
    cookie: engineerTwoCookie,
  });
  assert.equal(outsiderRead.response.status, 404);
  const outsiderRename = await request(`/api/chat/conversations/${conversationId}`, {
    method: 'PATCH',
    cookie: engineerTwoCookie,
    body: { title: 'Unauthorized rename' },
  });
  assert.equal(outsiderRename.response.status, 404);
  const outsiderDelete = await request(`/api/chat/conversations/${conversationId}`, {
    method: 'DELETE',
    cookie: engineerTwoCookie,
  });
  assert.equal(outsiderDelete.response.status, 404);
  const outsiderConversations = await request('/api/chat/conversations', {
    cookie: engineerTwoCookie,
  });
  assert.equal(
    outsiderConversations.data.conversations.some(({ id }) => id === conversationId),
    false,
  );
  const wrongPackage = await request('/api/chat/conversations', {
    method: 'POST',
    cookie: engineerTwoCookie,
    body: { packageId: packageIds['PKG-01'] },
  });
  assert.equal(wrongPackage.response.status, 404);

  const user = await prisma.user.findUnique({
    where: { email: 'engineer1@gmail.com' },
    select: { id: true },
  });
  const clientRequestId = 'c06d5fc2-1c0c-48ef-8b5a-8d562c3d6c6d';
  const streamedUserMessage = await prisma.message.create({
    data: {
      conversationId,
      authorId: user.id,
      role: 'USER',
      content: 'Previously saved question',
      clientRequestId,
    },
    select: { id: true },
  });
  await prisma.message.create({
    data: {
      conversationId,
      role: 'ASSISTANT',
      content: 'Previously saved answer. [Bridge Contract, Page 4]',
      citations: [],
      inReplyToId: streamedUserMessage.id,
    },
  });
  const replayedStream = await request(`/api/chat/conversations/${conversationId}/stream`, {
    method: 'POST',
    cookie: engineerOneCookie,
    body: { question: 'Previously saved question', clientRequestId },
  });
  assert.equal(replayedStream.response.status, 200);
  const completedEvent = replayedStream.data
    .split(/\r?\n\r?\n/)
    .find((event) => event.startsWith('event: completed'));
  assert.ok(completedEvent);
  const completedPayload = JSON.parse(completedEvent.split(/\r?\n/).find((line) => (
    line.startsWith('data:')
  )).slice(5));
  assert.equal(completedPayload.userMessage.role, 'USER');
  assert.equal(completedPayload.assistantMessage.role, 'ASSISTANT');

  const answer = await prisma.message.create({
    data: {
      conversationId,
      role: 'ASSISTANT',
      content: 'Approval is required before work starts.',
    },
    select: { id: true },
  });
  assistantMessageId = answer.id;

  const feedback = await request('/api/feedback', {
    method: 'POST',
    cookie: engineerOneCookie,
    body: { messageId: assistantMessageId, rating: -1, comment: 'Needs more detail.' },
  });
  assert.equal(feedback.response.status, 200);
  assert.equal(feedback.data.feedback.rating, -1);
  await request('/api/feedback', {
    method: 'POST',
    cookie: engineerOneCookie,
    body: { messageId: assistantMessageId, rating: 1, comment: 'Updated rating.' },
  });
  assert.equal(await prisma.feedback.count({
    where: { userId: user.id, messageId: assistantMessageId },
  }), 1);
  const adminFeedback = await request('/api/admin/feedback', { cookie: adminCookie });
  const reviewed = adminFeedback.data.feedback.find((item) => item.message?.id === assistantMessageId);
  assert.equal(reviewed.conversation.id, conversationId);
  assert.equal(reviewed.message.content, 'Approval is required before work starts.');
  const engineerFeedbackReview = await request('/api/admin/feedback', {
    cookie: engineerOneCookie,
  });
  assert.equal(engineerFeedbackReview.response.status, 403);
  const adminEvaluation = await request('/api/admin/evaluations', { cookie: adminCookie });
  assert.equal(adminEvaluation.response.status, 200);
  assert.equal(adminEvaluation.data.evaluation.totalCases, 25);
  const engineerEvaluation = await request('/api/admin/evaluations', {
    cookie: engineerOneCookie,
  });
  assert.equal(engineerEvaluation.response.status, 403);

  storageKey = await documentStorage.save(Buffer.from('%PDF-1.7\nPhase 4 citation test\n%%EOF', 'utf8'));
  const document = await prisma.document.create({
    data: {
      title: 'Temporary Phase 4 citation document',
      type: 'TECHNICAL_SPECIFICATION',
      status: 'READY',
      packageId: packageIds['PKG-01'],
    },
    select: { id: true },
  });

  documentId = document.id;
  const version = await prisma.documentVersion.create({
    data: {
      documentId,
      version: 1,
      status: 'READY',
      storageKey,
      fileName: 'phase4-citation.pdf',
      contentType: 'application/pdf',
      sizeBytes: BigInt(40),
      pageCount: 2,
    },
    select: { id: true },
  });
  documentVersionId = version.id;
  await prisma.document.update({
    where: { id: documentId },
    data: { activeVersionId: documentVersionId },
  });
  const chunk = await prisma.documentChunk.create({
    data: {
      documentId,
      documentVersionId,
      documentType: 'TECHNICAL_SPECIFICATION',
      documentTitle: 'Temporary Phase 4 citation document',
      packageIds: [packageIds['PKG-01']],
      chunkIndex: 0,
      pageStart: 2,
      pageEnd: 2,
      clauseNumber: '4.2',
      content: 'Written approval is required before installation.',
    },
    select: { id: true },
  });

  const ownPdf = await request(`/api/documents/${documentId}/pages/2`, {
    cookie: engineerOneCookie,
  });
  assert.equal(ownPdf.response.status, 200);
  assert.match(ownPdf.response.headers.get('content-type'), /application\/pdf/);
  assert.match(ownPdf.response.headers.get('content-disposition'), /inline/);
  assert.equal(ownPdf.response.headers.get('cache-control'), 'private, no-store');
  assert.equal(ownPdf.response.headers.get('x-frame-options'), null);
  assert.match(ownPdf.response.headers.get('content-security-policy'), /frame-ancestors/);
  const restrictedPdf = await request(`/api/documents/${documentId}/pages/2`, {
    cookie: engineerTwoCookie,
  });
  assert.equal(restrictedPdf.response.status, 404);
  const citation = await request(`/api/documents/${documentId}/citations/${chunk.id}`, {
    cookie: engineerOneCookie,
  });
  assert.equal(citation.response.status, 200);
  assert.equal(citation.data.citation.pageNumber, 2);
  assert.equal(citation.data.citation.content, 'Written approval is required before installation.');
  const restrictedCitation = await request(`/api/documents/${documentId}/citations/${chunk.id}`, {
    cookie: engineerTwoCookie,
  });
  assert.equal(restrictedCitation.response.status, 404);
});

test('both chat answer endpoints enforce per-client generation limits', async () => {
  const conversationIdForMissingRecord = '00000000-0000-4000-8000-000000000001';
  const endpoints = [
    { path: `/api/chat/conversations/${conversationIdForMissingRecord}/messages`, ip: '203.0.113.11' },
    { path: `/api/chat/conversations/${conversationIdForMissingRecord}/stream`, ip: '203.0.113.12' },
  ];

  for (const endpoint of endpoints) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const result = await request(endpoint.path, {
        method: 'POST',
        cookie: engineerOneCookie,
        clientIp: endpoint.ip,
        body: {
          question: 'This conversation does not exist.',
          clientRequestId: '4a9ad8e7-5f30-4eab-a58a-b6c65c3984ba',
        },
      });
      assert.notEqual(result.response.status, 429);
    }

    const limited = await request(endpoint.path, {
      method: 'POST',
      cookie: engineerOneCookie,
      clientIp: endpoint.ip,
      body: {
        question: 'This conversation does not exist.',
        clientRequestId: '4a9ad8e7-5f30-4eab-a58a-b6c65c3984ba',
      },
    });
    assert.equal(limited.response.status, 429);
  }
});

test('conversation owner can rename and delete their conversation', async () => {
  const created = await request('/api/chat/conversations', {
    method: 'POST',
    cookie: engineerOneCookie,
    body: { title: 'Original title' },
  });
  assert.equal(created.response.status, 201);
  const ownedId = created.data.conversation.id;

  const renamed = await request(`/api/chat/conversations/${ownedId}`, {
    method: 'PATCH',
    cookie: engineerOneCookie,
    body: { title: 'Updated leadership inquiry' },
  });
  assert.equal(renamed.response.status, 200);
  assert.equal(renamed.data.conversation.title, 'Updated leadership inquiry');

  const fetched = await request(`/api/chat/conversations/${ownedId}`, {
    cookie: engineerOneCookie,
  });
  assert.equal(fetched.response.status, 200);
  assert.equal(fetched.data.conversation.title, 'Updated leadership inquiry');

  const deleted = await request(`/api/chat/conversations/${ownedId}`, {
    method: 'DELETE',
    cookie: engineerOneCookie,
  });
  assert.equal(deleted.response.status, 204);

  const afterDelete = await request(`/api/chat/conversations/${ownedId}`, {
    cookie: engineerOneCookie,
  });
  assert.equal(afterDelete.response.status, 404);
});

test('evaluation fixture flag excludes documents from normal retrieval and exposes dummy status', async () => {
  const fixtureDoc = await prisma.document.create({
    data: {
      title: 'Evaluation-only fixture doc',
      type: 'OTHER',
      status: 'READY',
      packageId: packageIds['PKG-01'],
      isEvaluationFixture: true,
    },
    select: { id: true },
  });
  try {
    const version = await prisma.documentVersion.create({
      data: {
        documentId: fixtureDoc.id,
        version: 1,
        status: 'READY',
        fileName: 'fixture.pdf',
      },
      select: { id: true },
    });
    await prisma.document.update({
      where: { id: fixtureDoc.id },
      data: { activeVersionId: version.id },
    });
    await prisma.documentChunk.create({
      data: {
        documentId: fixtureDoc.id,
        documentVersionId: version.id,
        documentType: 'OTHER',
        documentTitle: 'Evaluation-only fixture doc',
        packageIds: [packageIds['PKG-01']],
        chunkIndex: 0,
        pageStart: 1,
        pageEnd: 1,
        content: 'UniqueEvaluationFixtureToken999 exists only in fixture.',
      },
    });

    const listRes = await request('/api/documents', { cookie: adminCookie });
    assert.equal(listRes.response.status, 200);
    const listed = listRes.data.documents.find((doc) => doc.id === fixtureDoc.id);
    assert.equal(listed.isEvaluationFixture, true);
    assert.equal(listed.isDummyContent, true);

    const { retrieveAccessibleChunks } = await import('../src/services/hybrid-retrieval.service.js');
    const eng1 = await prisma.user.findUnique({
      where: { email: 'engineer1@gmail.com' },
      select: { id: true, role: true },
    });
    const normalRetrieval = await retrieveAccessibleChunks('UniqueEvaluationFixtureToken999', eng1, {
      embed: async () => Array.from({ length: 768 }, () => 0),
      vectorStore: { searchActiveVersions: async () => [] },
    });
    assert.equal(
      normalRetrieval.chunks.some((chunk) => chunk.documentId === fixtureDoc.id),
      false,
    );
  } finally {
    await prisma.document.updateMany({
      where: { id: fixtureDoc.id },
      data: { activeVersionId: null },
    });
    await prisma.document.deleteMany({ where: { id: fixtureDoc.id } });
  }
});
