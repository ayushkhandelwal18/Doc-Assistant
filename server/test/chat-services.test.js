import assert from 'node:assert/strict';
import { test } from 'node:test';
import { streamGeminiText } from '../src/services/gemini-chat.service.js';
import {
  createChatService,
  generateValidatedAnswer,
  insufficientEvidenceAnswer,
  resolveCitationPageNumber,
  validateAnswerLine,
} from '../src/services/chat.service.js';
import {
  clauseFromQuestion,
  hasClauseBoundary,
  retrieveAccessibleChunks,
} from '../src/services/hybrid-retrieval.service.js';
import { isDummyOrTestDocument } from '../src/utils/document-access.js';

const activeVersionId = 'c0d0a194-0c5d-4c12-8f76-9207b813c114';
const documentId = 'b70f33f8-cb29-4b13-b795-03e731a9f488';
const originalChunkId = '7ce75b5e-2b42-4bc4-93bf-3c46b43566ae';

function makeDocument({
  id = documentId,
  activeVersionId: versionId = activeVersionId,
  type = 'TECHNICAL_SPECIFICATION',
  amendsDocumentId = null,
  targetClauseNumber = null,
  effectiveDate = null,
} = {}) {
  return {
    id,
    title: `Document ${id.slice(0, 4)}`,
    type,
    documentNumber: null,
    description: null,
    packageId: '23b647ee-9758-4d82-baca-e6a1e95c2c14',
    isGlobal: false,
    issueDate: null,
    effectiveDate,
    amendsDocumentId,
    targetClauseNumber,
    amendmentDescription: null,
    activeVersionId: versionId,
    documentPackages: [],
  };
}

function makeChunk(overrides = {}) {
  return {
    id: originalChunkId,
    documentId,
    documentVersionId: activeVersionId,
    chunkIndex: 0,
    pageStart: 4,
    pageEnd: 4,
    clauseNumber: '4.2',
    heading: '4.2 Approval',
    content: 'Approval is required before work starts.',
    ...overrides,
  };
}

test('hybrid retrieval restricts Qdrant and database chunks to current authorized versions', async () => {
  const allowedDocument = makeDocument();
  const allowedChunk = makeChunk();
  let searchedVersions;
  let documentQuery;
  let keywordQuery;
  const chunks = await retrieveAccessibleChunks('What does clause 4.2 say?', {
    id: 'engineer-id',
    role: 'ADMIN',
  }, {
    embed: async () => [0.1, 0.2],
    vectorStore: {
      searchActiveVersions: async (_vector, versionIds) => {
        searchedVersions = versionIds;
        return [
          { score: 0.9, payload: { documentVersionId: activeVersionId, chunkIndex: 0 } },
          { score: 1, payload: { documentVersionId: 'unauthorized-version', chunkIndex: 0 } },
        ];
      },
    },
    database: {
      user: { findFirst: async () => ({ id: 'engineer-id', role: 'ENGINEER' }) },
      package: { findFirst: async () => null },
      document: {
        findMany: async (options) => {
          documentQuery = options;
          return [allowedDocument];
        },
      },
      $queryRaw: async (query) => {
        keywordQuery = query;
        return [];
      },
      documentChunk: {
        findMany: async (options) => (
          options.where.OR
            ? [allowedChunk]
            : [allowedChunk]
        ),
      },
    },
  });

  assert.deepEqual(searchedVersions, [activeVersionId]);
  assert.match(keywordQuery.sql, /::uuid/);
  assert.equal(documentQuery.where.AND[0].OR[0].isGlobal, true);
  assert.deepEqual(documentQuery.where.AND[1], {
    status: 'READY',
    activeVersionId: { not: null },
    activeVersion: { is: { status: 'READY' } },
  });
  assert.deepEqual(chunks.chunks.map((chunk) => chunk.id), [originalChunkId]);
});

test('empty authorized document scope returns no evidence without embedding or Qdrant calls', async () => {
  let embeddingCalls = 0;
  let vectorSearchCalls = 0;
  const result = await retrieveAccessibleChunks('What does clause 4.2 say?', {
    id: 'engineer-id',
    role: 'ENGINEER',
  }, {
    embed: async () => {
      embeddingCalls += 1;
      throw new Error('Embedding should not run without active documents.');
    },
    vectorStore: {
      searchActiveVersions: async () => {
        vectorSearchCalls += 1;
        throw new Error('Qdrant should not run without active documents.');
      },
    },
    database: {
      user: { findFirst: async () => ({ id: 'engineer-id', role: 'ENGINEER' }) },
      package: { findFirst: async () => null },
      document: { findMany: async () => [] },
    },
  });

  assert.deepEqual(result.chunks, []);
  assert.equal(result.hasUnresolvedAmendment, false);
  assert.equal(embeddingCalls, 0);
  assert.equal(vectorSearchCalls, 0);
});

test('hybrid retrieval prioritizes the latest effective circular for an exact clause', async () => {
  const circularId = '0b64eade-3f21-4a07-9b99-e83ff584f1bf';
  const circularVersionId = '345dc2d8-c1ab-4836-b1e3-1920f6249879';
  const circularChunkId = '96aab9e6-0d67-4c12-8e27-53d1e990dd27';
  const olderCircularId = '9dbd2dc5-9f38-47f4-9a7a-f17016e79645';
  const olderCircularVersionId = '20fec46b-c705-4db4-b92c-d33e18a02fe1';
  const original = makeDocument();
  const olderCircular = makeDocument({
    id: olderCircularId,
    activeVersionId: olderCircularVersionId,
    type: 'CIRCULAR',
    amendsDocumentId: documentId,
    targetClauseNumber: '4.2',
    effectiveDate: new Date('2024-01-01T00:00:00.000Z'),
  });
  const latestCircular = makeDocument({
    id: circularId,
    activeVersionId: circularVersionId,
    type: 'CIRCULAR',
    amendsDocumentId: documentId,
    targetClauseNumber: '4.2',
    effectiveDate: new Date('2025-01-01T00:00:00.000Z'),
  });
  const allDocuments = [original, olderCircular, latestCircular];
  const circularChunk = makeChunk({
    id: circularChunkId,
    documentId: circularId,
    documentVersionId: circularVersionId,
    content: 'The approval process is amended to require written confirmation.',
  });

  const retrieval = await retrieveAccessibleChunks('What does Clause 4.2 require?', {
    id: 'admin-id',
    role: 'ADMIN',
  }, {
    embed: async () => [0.5],
    vectorStore: { searchActiveVersions: async () => [] },
    database: {
      user: { findFirst: async () => ({ id: 'admin-id', role: 'ADMIN' }) },
      package: { findFirst: async () => null },
      document: { findMany: async () => allDocuments },
      $queryRaw: async () => [],
      documentChunk: {
        findMany: async ({ where }) => {
          const versions = where.documentVersionId?.in;
          if (typeof where.documentVersionId === 'string') return [makeChunk()];
          if (where.clauseNumber) return [makeChunk()];
          if (versions?.length === 1 && versions.includes(circularVersionId)) return [circularChunk];
          if (versions?.length === 1 && versions.includes(olderCircularVersionId)) return [];
          if (where.OR) return [makeChunk(), circularChunk];
          return [];
        },
      },
    },
  });

  assert.equal(retrieval.clauseNumber, '4.2');
  assert.equal(retrieval.chunks.find((chunk) => chunk.id === originalChunkId).amendmentStatus, 'applied');
  assert.ok(retrieval.chunks.some((chunk) => chunk.id === circularChunkId));
  assert.equal(retrieval.chunks.some((chunk) => chunk.documentId === olderCircularId), false);
  assert.equal(retrieval.hasUnresolvedAmendment, false);
});

test('citation validation rejects missing and unknown source markers', () => {
  const chunk = makeChunk({ document: { title: 'Bridge Contract' } });
  const byId = new Map([[originalChunkId, chunk]]);

  assert.equal(validateAnswerLine('Unsupported statement.', byId), null);
  assert.equal(validateAnswerLine(
    'Invented reference [[cite:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa]]',
    byId,
  ), null);
  assert.equal(validateAnswerLine(
    'Two claims. Second claim. [[cite:7ce75b5e-2b42-4bc4-93bf-3c46b43566ae]]',
    byId,
  ), null);
});

test('grounded streaming sends only lines with valid page-level citations', async () => {
  const chunk = makeChunk({
    document: { title: 'Bridge Contract' },
  });
  const emitted = [];
  const result = await generateValidatedAnswer({
    question: 'What is required?',
    history: [],
    chunks: [chunk],
    unresolvedAmendment: false,
    onDelta: async (text) => emitted.push(text),
    generate: async function* () {
      yield 'An unsupported claim.\n';
      yield `Written approval is required. [[cite:${originalChunkId}]]\n`;
    },
  });

  assert.equal(result.answer, 'Written approval is required. [Bridge Contract, Page 4]');
  assert.deepEqual(emitted, ['Written approval is required. [Bridge Contract, Page 4]\n']);
  assert.deepEqual(result.citations, [{
    documentId,
    documentVersionId: activeVersionId,
    pageNumber: 4,
    packageIds: [],
    chunkId: originalChunkId,
    passage: 'Approval is required before work starts.',
    documentTitle: 'Bridge Contract',
  }]);
});

test('Gemini chat uses the backend API key header and parses streamed text', async () => {
  const chunks = [];
  let requestUrl = '';
  let requestOptions;
  const responsePayload = {
    candidates: [{ content: { parts: [{ text: 'Evidence-backed ' }, { text: 'answer.\n' }] } }],
  };
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(responsePayload)}\n\n`));
      controller.close();
    },
  });
  for await (const text of streamGeminiText({
    systemInstruction: 'Use only supplied evidence.',
    contents: [{ role: 'user', parts: [{ text: 'What is required?' }] }],
    apiKey: 'test-secret',
    model: 'test-model',
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return new Response(body, { status: 200 });
    },
  })) chunks.push(text);

  assert.deepEqual(chunks, ['Evidence-backed ', 'answer.\n']);
  assert.match(requestUrl, /models\/test-model:streamGenerateContent\?alt=sse$/);
  assert.equal(requestOptions.headers['x-goog-api-key'], 'test-secret');
  assert.equal(requestUrl.includes('test-secret'), false);
  const requestBody = JSON.parse(requestOptions.body);
  assert.deepEqual(requestBody.systemInstruction, {
    parts: [{ text: 'Use only supplied evidence.' }],
  });
  assert.deepEqual(requestBody.contents, [
    { role: 'user', parts: [{ text: 'What is required?' }] },
  ]);
});

test('Gemini HTTP errors retain safe provider diagnostics without exposing response text', async () => {
  await assert.rejects(
    async () => {
      for await (const text of streamGeminiText({
        systemInstruction: 'Use only supplied evidence.',
        contents: [{ role: 'user', parts: [{ text: 'What is required?' }] }],
        apiKey: 'not-logged',
        fetchImpl: async () => new Response(JSON.stringify({
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: 'Provider response detail must not be sent to the client.',
          },
        }), { status: 400 }),
      })) {
        assert.fail(`Unexpected generated text: ${text}`);
      }
    },
    (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.provider, 'gemini');
      assert.equal(error.providerStatus, 400);
      assert.equal(error.providerCode, 'INVALID_ARGUMENT');
      assert.equal(error.message, 'Gemini could not complete the answer.');
      assert.equal(error.message.includes('Provider response detail'), false);
      return true;
    },
  );
});

test('conversation follow-ups retrieve fresh evidence and retry idempotently', async () => {
  const conversation = {
    id: 'conversation-id',
    userId: 'owner-id',
    packageId: 'package-id',
    title: 'New conversation',
  };
  const messages = [];
  const usersByRequest = new Map();
  const answersByReply = new Map();
  const retrievalQuestions = [];
  const modelInputs = [];
  const streamed = [];
  function applyMessageSelect(message, select) {
    if (!message) return null;
    return Object.fromEntries(
      Object.keys(select).map((field) => [field, message[field]]),
    );
  }
  const source = {
    ...makeChunk(),
    document: {
      ...makeDocument(),
      title: 'Bridge Contract',
    },
  };
  const database = {
    conversation: {
      findFirst: async ({ where }) => (
        where.id === conversation.id && where.userId === conversation.userId
          ? conversation
          : null
      ),
      updateMany: async ({ data }) => {
        Object.assign(conversation, data);
        return { count: 1 };
      },
    },
    message: {
      findUnique: async ({ where, select }) => applyMessageSelect(
        usersByRequest.get(
          `${where.conversationId_clientRequestId.conversationId}:${where.conversationId_clientRequestId.clientRequestId}`,
        ),
        select,
      ),
      findFirst: async ({ where, select }) => applyMessageSelect(
        answersByReply.get(where.inReplyToId),
        select,
      ),
      findMany: async ({ where, take }) => messages
        .filter((message) => message.conversationId === where.conversationId
          && message.id !== where.id.not
          && where.role.in.includes(message.role))
        .slice(-take)
        .reverse(),
      create: async ({ data, select }) => {
        const message = {
          ...data,
          id: `${data.role}-${messages.length + 1}`,
          createdAt: new Date(),
        };
        messages.push(message);
        if (data.role === 'USER') {
          usersByRequest.set(`${data.conversationId}:${data.clientRequestId}`, message);
        }
        if (data.inReplyToId) answersByReply.set(data.inReplyToId, message);
        return applyMessageSelect(message, select);
      },
    },
  };
  const service = createChatService({
    database,
    retrieve: async (question, _user, options) => {
      retrievalQuestions.push({ question, packageId: options.packageId });
      return { chunks: [source], hasUnresolvedAmendment: false };
    },
    generate: async function* (input) {
      modelInputs.push(input);
      yield `The clause requires written approval. [[cite:${originalChunkId}]]\n`;
    },
  });

  const first = await service.sendMessage(
    { id: 'owner-id', role: 'ENGINEER' },
    conversation.id,
    {
      question: 'What does Clause 4.2 specify?',
      clientRequestId: '17ac35ce-18df-48ef-bc2e-15244900215e',
    },
    { onDelta: async (text) => streamed.push(text) },
  );
  const secondRequest = {
    question: 'Has this clause been amended?',
    clientRequestId: 'c82ea683-38b9-4c36-a60e-36968033d13f',
  };
  const second = await service.sendMessage(
    { id: 'owner-id', role: 'ENGINEER' },
    conversation.id,
    secondRequest,
  );
  const retry = await service.sendMessage(
    { id: 'owner-id', role: 'ENGINEER' },
    conversation.id,
    secondRequest,
  );

  assert.equal(first.assistantMessage.content, 'The clause requires written approval. [Bridge Contract, Page 4]');
  assert.equal(first.userMessage.role, 'USER');
  assert.equal(first.assistantMessage.role, 'ASSISTANT');
  assert.equal(second.assistantMessage.id, retry.assistantMessage.id);
  assert.equal(retry.assistantMessage.role, 'ASSISTANT');
  assert.equal(messages.filter((message) => message.role === 'USER').length, 2);
  assert.equal(messages.filter((message) => message.role === 'ASSISTANT').length, 2);
  assert.equal(retrievalQuestions[1].question, 'What does Clause 4.2 specify?\nHas this clause been amended?');
  assert.equal(retrievalQuestions[1].packageId, 'package-id');
  assert.deepEqual(modelInputs[1].contents.map((message) => message.role), ['user', 'model', 'user']);
  assert.equal(streamed.length, 1);
  assert.equal(conversation.title, 'What does Clause 4.2 specify?');

  await assert.rejects(
    service.getConversation(conversation.id, 'different-user-id'),
    (error) => error.status === 404,
  );
});

test('conversation title is updated before generation can fail', async () => {
  const conversation = {
    id: 'conversation-id',
    userId: 'owner-id',
    packageId: null,
    title: 'New conversation',
  };
  const messages = [];
  const database = {
    conversation: {
      findFirst: async () => conversation,
      updateMany: async ({ data }) => {
        Object.assign(conversation, data);
        return { count: 1 };
      },
    },
    message: {
      findUnique: async () => null,
      findFirst: async () => null,
      findMany: async () => [],
      create: async ({ data, select }) => {
        const message = {
          ...data,
          id: `message-${messages.length + 1}`,
          createdAt: new Date(),
        };
        messages.push(message);
        return Object.fromEntries(Object.keys(select).map((field) => [field, message[field]]));
      },
    },
  };
  const service = createChatService({
    database,
    retrieve: async () => {
      throw new Error('synthetic retrieval failure');
    },
  });

  await assert.rejects(
    service.sendMessage(
      { id: 'owner-id', role: 'ENGINEER' },
      conversation.id,
      {
        question: '  What is the approved site access process?  ',
        clientRequestId: 'b264efca-7d86-4eb6-84d5-a78df714c6d5',
      },
    ),
    /synthetic retrieval failure/,
  );
  assert.equal(conversation.title, 'What is the approved site access process?');
  assert.equal(messages[0].content, '  What is the approved site access process?  ');
});

test('unanswerable questions return the required response without a Gemini generation call', async () => {
  const messages = [];
  let generationCalls = 0;
  const database = {
    conversation: {
      findFirst: async () => ({
        id: 'conversation-id',
        userId: 'user-id',
        packageId: null,
        title: 'New conversation',
      }),
      updateMany: async () => ({ count: 1 }),
    },
    message: {
      findUnique: async () => null,
      findFirst: async () => null,
      findMany: async () => [],
      create: async ({ data }) => {
        const message = { ...data, id: `message-${messages.length + 1}`, createdAt: new Date() };
        messages.push(message);
        return message;
      },
    },
  };
  const service = createChatService({
    database,
    retrieve: async () => ({ chunks: [], hasUnresolvedAmendment: false }),
    generate: async function* () {
      generationCalls += 1;
      yield 'Should not be called.';
    },
  });
  const streamed = [];
  const result = await service.sendMessage(
    { id: 'user-id', role: 'ENGINEER' },
    'conversation-id',
    {
      question: 'What is the site access code?',
      clientRequestId: 'a7e4193b-08b2-43cf-914b-61718ac7da09',
    },
    { onDelta: async (text) => streamed.push(text) },
  );

  assert.equal(result.assistantMessage.content, insufficientEvidenceAnswer);
  assert.equal(result.assistantMessage.citations.length, 0);
  assert.equal(generationCalls, 0);
  assert.deepEqual(streamed, [insufficientEvidenceAnswer]);
});

test('multi-page retrieved chunks produce grounded answers and citations instead of being dropped', async () => {
  const multiPageChunk = {
    ...makeChunk({ pageStart: 7, pageEnd: 9, clauseNumber: '5.1' }),
    content: 'Top management shall demonstrate leadership and commitment.',
    document: { ...makeDocument(), title: 'ISO 27001' },
  };
  const messages = [];
  const database = {
    conversation: {
      findFirst: async () => ({
        id: 'conv-multi',
        userId: 'user-id',
        packageId: null,
        title: 'New conversation',
      }),
      updateMany: async () => ({ count: 1 }),
    },
    message: {
      findUnique: async () => null,
      findFirst: async () => null,
      findMany: async () => [],
      create: async ({ data, select }) => {
        const msg = { ...data, id: `msg-${messages.length + 1}`, createdAt: new Date() };
        messages.push(msg);
        return Object.fromEntries(Object.keys(select).map((k) => [k, msg[k]]));
      },
    },
  };
  const service = createChatService({
    database,
    retrieve: async () => ({ chunks: [multiPageChunk], documents: [multiPageChunk.document], hasUnresolvedAmendment: false }),
    generate: async function* () {
      yield `1. Top management must demonstrate leadership and commitment. [[cite:${originalChunkId}]].\n`;
    },
  });

  const result = await service.sendMessage(
    { id: 'user-id', role: 'ENGINEER' },
    'conv-multi',
    {
      question: 'What is Leadership and commitment?',
      clientRequestId: '18f6ef18-0a99-44cb-8ea0-1f856dc92a22',
    },
  );

  assert.equal(
    result.assistantMessage.content,
    '1. Top management must demonstrate leadership and commitment. [ISO 27001, Page 7]',
  );
  assert.equal(result.assistantMessage.citations.length, 1);
  assert.equal(result.assistantMessage.citations[0].pageNumber, 7);
  assert.equal(result.relatedPassages[0].pageStart, 7);
  assert.equal(result.relatedPassages[0].pageEnd, 9);
});

test('citation validation accepts comma-separated source IDs and clean punctuation', () => {
  const secondChunkId = '99999999-9999-4999-8999-999999999999';
  const chunkA = makeChunk({ id: originalChunkId, pageStart: 2, pageEnd: 3, document: { title: 'Spec A' } });
  const chunkB = makeChunk({ id: secondChunkId, pageStart: 5, pageEnd: 5, document: { title: 'Spec B' } });
  const byId = new Map([[originalChunkId, chunkA], [secondChunkId, chunkB]]);

  const parsed = validateAnswerLine(
    `The standard covers risk and controls [[cite:${originalChunkId}, ${secondChunkId}]].`,
    byId,
  );
  assert.ok(parsed);
  assert.equal(parsed.text, 'The standard covers risk and controls. [Spec A, Page 2] [Spec B, Page 5]');
  assert.equal(parsed.citations.length, 2);

  assert.equal(
    validateAnswerLine(`Bad ID [[cite:${originalChunkId}, aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa]]`, byId),
    null,
  );
});

test('hybrid retrieval isolates evaluation fixtures unless explicitly included and scopes keyword query to current turn', async () => {
  let normalWhere;
  const keywordQueries = [];
  await retrieveAccessibleChunks('Earlier unrelated question\nWhat is leadership and commitment', {
    id: 'engineer-id',
    role: 'ENGINEER',
  }, {
    embed: async () => [0.1, 0.2],
    vectorStore: { searchActiveVersions: async () => [] },
    database: {
      user: { findFirst: async () => ({ id: 'engineer-id', role: 'ENGINEER' }) },
      package: { findFirst: async () => null },
      document: {
        findMany: async ({ where }) => {
          normalWhere = where;
          return [makeDocument()];
        },
      },
      $queryRaw: async (query) => {
        keywordQueries.push(query.values);
        return [];
      },
      documentChunk: { findMany: async () => [] },
    },
  });

  assert.ok(normalWhere.AND.some((clause) => clause.isEvaluationFixture === false));
  assert.ok(keywordQueries[0].includes('What is leadership and commitment'));
  assert.equal(keywordQueries[0].includes('Earlier unrelated question'), false);
  assert.ok(keywordQueries[1].includes('leadership | commitment'));

  let evalWhere;
  await retrieveAccessibleChunks('Check fixture', {
    id: 'admin-id',
    role: 'ADMIN',
  }, {
    includeEvaluationFixtures: true,
    embed: async () => [0.1, 0.2],
    vectorStore: { searchActiveVersions: async () => [] },
    database: {
      user: { findFirst: async () => ({ id: 'admin-id', role: 'ADMIN' }) },
      package: { findFirst: async () => null },
      document: {
        findMany: async ({ where }) => {
          evalWhere = where;
          return [];
        },
      },
    },
  });
  assert.equal(evalWhere.AND.some((clause) => clause.isEvaluationFixture === false), false);
  assert.equal(isDummyOrTestDocument({ title: 'dummy dataset', isEvaluationFixture: false }), true);
  assert.equal(isDummyOrTestDocument({ title: 'Bridge Specification', isEvaluationFixture: true }), true);
  assert.equal(isDummyOrTestDocument({ title: 'Bridge Specification', isEvaluationFixture: false }), false);
});

test('Variant A exact clause lookup finds mid-chunk clauses, overrides vector rank, and validates verbatim quotes', async () => {
  const clauseChunkId = '11111111-1111-4111-8111-111111111111';
  const vectorDistractorId = '22222222-2222-4222-8222-222222222222';
  const contractDoc = makeDocument({ title: 'Conditions of Contract' });
  const clauseChunk = makeChunk({
    id: clauseChunkId,
    chunkIndex: 3,
    pageStart: 4,
    pageEnd: 4,
    clauseNumber: '13.4', // simulates a later clause sharing the same chunk
    content: [
      '13.3 Variation Procedure',
      'If the Engineer requests a proposal prior to instructing a Variation, the Contractor shall respond within 14 days. The Contractor shall not delay execution of unaffected works.',
      '13.4 Provisional Sums',
    ].join('\n'),
  });
  const distractorChunk = makeChunk({
    id: vectorDistractorId,
    chunkIndex: 0,
    pageStart: 1,
    pageEnd: 1,
    clauseNumber: '1.1',
    content: 'General definitions and interpretation.',
  });

  const retrieval = await retrieveAccessibleChunks('What does Clause 13.3 say?', {
    id: 'engineer-id',
    role: 'ENGINEER',
  }, {
    embed: async () => [0.1, 0.2],
    vectorStore: {
      searchActiveVersions: async () => [
        { score: 0.99, payload: { documentVersionId: activeVersionId, chunkIndex: 0 } },
      ],
    },
    database: {
      user: { findFirst: async () => ({ id: 'engineer-id', role: 'ENGINEER' }) },
      package: { findFirst: async () => null },
      document: { findMany: async () => [contractDoc] },
      $queryRaw: async () => [],
      documentChunk: {
        findMany: async ({ where }) => {
          if (where.clauseNumber) return []; // primary clauseNumber column doesn't match '13.3'
          if (where.OR && where.documentVersionId) return [clauseChunk]; // fallback content match
          if (where.OR) return [distractorChunk, clauseChunk];
          return [];
        },
      },
    },
  });

  assert.equal(retrieval.clauseNumber, '13.3');
  assert.equal(retrieval.isExactClauseQuery, true);
  assert.equal(retrieval.chunks[0].id, clauseChunkId);
  assert.ok(retrieval.chunks[0].sources.includes('exact-clause'));

  // Multi-sentence verbatim quote from Clause 13.3 validates cleanly, while non-verbatim multi-sentence still fails
  const byId = new Map([[clauseChunkId, { ...clauseChunk, document: { title: 'Conditions of Contract' } }]]);
  const verbatim = validateAnswerLine(
    `If the Engineer requests a proposal prior to instructing a Variation, the Contractor shall respond within 14 days. The Contractor shall not delay execution of unaffected works. [[cite:${clauseChunkId}]]`,
    byId,
  );
  assert.ok(verbatim);
  assert.match(verbatim.text, /Conditions of Contract, Page 4/);
  assert.equal(
    validateAnswerLine(`Invented sentence one. Invented sentence two. [[cite:${clauseChunkId}]]`, byId),
    null,
  );
});

test('circular amendment rules exclude future-dated circulars and supersede older circulars', async () => {
  const originalDoc = makeDocument({ title: 'Conditions of Contract' });
  const oldCircularId = '33333333-3333-4333-8333-333333333333';
  const oldVersionId = '33333333-3333-4333-8333-333333333334';
  const latestCircularId = '44444444-4444-4444-8444-444444444444';
  const latestVersionId = '44444444-4444-4444-8444-444444444445';
  const futureCircularId = '55555555-5555-4555-8555-555555555555';
  const futureVersionId = '55555555-5555-4555-8555-555555555556';

  const oldCircular = makeDocument({
    id: oldCircularId,
    activeVersionId: oldVersionId,
    type: 'CIRCULAR',
    amendsDocumentId: documentId,
    targetClauseNumber: '7.4',
    effectiveDate: new Date('2025-02-01T00:00:00.000Z'),
  });
  const latestCircular = makeDocument({
    id: latestCircularId,
    activeVersionId: latestVersionId,
    type: 'CIRCULAR',
    amendsDocumentId: documentId,
    targetClauseNumber: '7.4',
    effectiveDate: new Date('2025-04-10T00:00:00.000Z'),
  });
  const futureCircular = makeDocument({
    id: futureCircularId,
    activeVersionId: futureVersionId,
    type: 'CIRCULAR',
    amendsDocumentId: documentId,
    targetClauseNumber: '7.4',
    effectiveDate: new Date('2099-01-01T00:00:00.000Z'),
  });

  const contractChunk = makeChunk({
    id: originalChunkId,
    clauseNumber: '7.5', // Clause 7.4 is mid-chunk!
    content: '7.4 Time for Completion: 31 March.\n7.5 Delay Damages.',
  });
  const oldChunk = makeChunk({
    id: '66666666-6666-4666-8666-666666666666',
    documentId: oldCircularId,
    documentVersionId: oldVersionId,
    clauseNumber: '7.4',
    content: 'Circular 01 amends Clause 7.4 to 15 April.',
  });
  const latestChunk = makeChunk({
    id: '77777777-7777-4777-8777-777777777777',
    documentId: latestCircularId,
    documentVersionId: latestVersionId,
    clauseNumber: '7.4',
    content: 'Circular 02 amends Clause 7.4 to 30 April.',
  });
  const futureChunk = makeChunk({
    id: '88888888-8888-4888-8888-888888888888',
    documentId: futureCircularId,
    documentVersionId: futureVersionId,
    clauseNumber: '7.4',
    content: 'Circular 03 future proposal 30 June.',
  });

  const retrieval = await retrieveAccessibleChunks('Has a circular changed the completion date?', {
    id: 'engineer-id',
    role: 'ENGINEER',
  }, {
    embed: async () => [0.5],
    vectorStore: {
      searchActiveVersions: async () => [
        { score: 0.9, payload: { documentVersionId: oldVersionId, chunkIndex: 0 } },
        { score: 0.85, payload: { documentVersionId: futureVersionId, chunkIndex: 0 } },
        { score: 0.8, payload: { documentVersionId: activeVersionId, chunkIndex: 0 } },
      ],
    },
    database: {
      user: { findFirst: async () => ({ id: 'engineer-id', role: 'ENGINEER' }) },
      package: { findFirst: async () => null },
      document: { findMany: async () => [originalDoc, oldCircular, latestCircular, futureCircular] },
      $queryRaw: async () => [],
      documentChunk: {
        findMany: async ({ where }) => {
          if (where.documentVersionId?.in?.includes(latestVersionId)) return [latestChunk];
          if (where.OR) return [oldChunk, futureChunk, contractChunk];
          return [];
        },
      },
    },
  });

  const returnedOld = retrieval.chunks.find((c) => c.documentId === oldCircularId);
  const returnedFuture = retrieval.chunks.find((c) => c.documentId === futureCircularId);
  const returnedLatest = retrieval.chunks.find((c) => c.documentId === latestCircularId);

  assert.equal(returnedOld?.amendmentStatus, 'superseded');
  assert.equal(returnedFuture?.amendmentStatus, 'not-yet-effective');
  assert.ok(returnedLatest, 'Latest effective circular must be attached');
});

test('Variant A clause matching handles nested numbers without colliding with similarly numbered clauses', () => {
  assert.equal(clauseFromQuestion('What does Clause 4.12.3 say?'), '4.12.3');
  assert.equal(clauseFromQuestion('Quote Section 13.3'), '13.3');
  assert.equal(clauseFromQuestion('Read Clause 505'), '505');

  assert.equal(hasClauseBoundary('Clause 4.1. Scope of bridge approaches.', '4.1'), true);
  assert.equal(hasClauseBoundary('Clause 4.1.2 Embankment slope tolerance.', '4.1'), false);
  assert.equal(hasClauseBoundary('Clause 4.12.3 Unforeseeable physical conditions.', '4.1'), false);
  assert.equal(hasClauseBoundary('Clause 14.1 General safety.', '4.1'), false);
  assert.equal(hasClauseBoundary('4.12.3 Unforeseeable physical conditions.', '4.12.3'), true);
});

test('multi-page chunks resolve citations to the exact printed page when page footers are present', () => {
  const multiPageChunk = makeChunk({
    pageStart: 1,
    pageEnd: 4,
    content: [
      '1.1 Definitions',
      'General project definitions apply.',
      'NH-48 Road Modernization Project  | Page 1',
      '4.12.3 Subsurface Verification',
      'Contractor shall notify within 14 days.',
      'NH-48 Road Modernization Project  | Page 2',
      '7.4 Time for Completion',
      'Works complete by 31 March 2026.',
      'NH-48 Road Modernization Project  | Page 3',
      '13.3 Variation Procedure',
      'Contractor shall respond in writing within 14 days with a detailed rate analysis.',
      'NH-48 Road Modernization Project  | Page 4',
    ].join('\n'),
  });

  assert.equal(
    resolveCitationPageNumber(multiPageChunk, 'Contractor shall respond in writing within 14 days with a detailed rate analysis.'),
    4,
  );
  assert.equal(
    resolveCitationPageNumber(multiPageChunk, 'Works complete by 31 March 2026.'),
    3,
  );
  assert.equal(
    resolveCitationPageNumber(makeChunk({ pageStart: 5, pageEnd: 8, content: 'Plain text without footers.' }), 'Plain text'),
    5,
  );
});

test('Variant A exact clause ranks #1 even when 25+ semantic/keyword chunks have higher map order', async () => {
  const fillerChunks = Array.from({ length: 26 }, (_, i) => makeChunk({
    id: `00000000-0000-4000-8000-${String(i + 10).padStart(12, '0')}`,
    chunkIndex: i + 1,
    content: `Unrelated general filler text paragraph ${i}.`,
  }));
  const targetChunk = makeChunk({
    id: '99999999-9999-4999-8999-999999999999',
    chunkIndex: 0,
    pageStart: 3,
    pageEnd: 3,
    clauseNumber: '600.7',
    content: 'Clause 1704 Structural Concrete Grades\nUse Grade M40 concrete with min 360 kg cement.',
  });
  const allChunks = new Map([targetChunk, ...fillerChunks].map((c) => [`${c.documentVersionId}:${c.chunkIndex}`, c]));

  const retrieval = await retrieveAccessibleChunks('What does Clause 1704 say?', {
    id: 'engineer-id',
    role: 'ENGINEER',
  }, {
    embed: async () => [0.5],
    vectorStore: {
      searchActiveVersions: async () => fillerChunks.slice(0, 24).map((c, idx) => ({
        score: 0.9 - idx * 0.01,
        payload: { documentVersionId: c.documentVersionId, chunkIndex: c.chunkIndex },
      })),
    },
    database: {
      user: { findFirst: async () => ({ id: 'engineer-id', role: 'ENGINEER' }) },
      package: { findFirst: async () => null },
      document: { findMany: async () => [makeDocument()] },
      $queryRaw: async () => fillerChunks.slice(12, 26),
      documentChunk: {
        findMany: async ({ where }) => {
          if (where.OR?.[0]?.documentVersionId) {
            return where.OR.map((p) => allChunks.get(`${p.documentVersionId}:${p.chunkIndex}`)).filter(Boolean);
          }
          if (where.OR?.some((cond) => cond.content?.contains?.includes('Clause 1704'))) {
            return [targetChunk];
          }
          return [];
        },
      },
    },
  });

  assert.equal(retrieval.chunks[0]?.id, targetChunk.id);
  assert.ok(retrieval.chunks[0]?.sources.includes('exact-clause'));
});

test('citation validation accepts single sentences containing engineering abbreviations like Ch. and Km.', () => {
  const chunk = makeChunk({
    pageStart: 1,
    pageEnd: 1,
    document: { title: 'MOM #101', isGlobal: true },
    content: 'Box culvert BC-04 at Ch. 12+400 cleared for M35 concrete; utility poles at Ch. 14+100 assigned to state discom.',
  });
  const chunksById = new Map([[originalChunkId, chunk]]);
  const validated = validateAnswerLine(
    `* At Ch. 12+400, Box culvert BC-04 was cleared for M35 concrete while Ch. 14+100 poles went to state discom. [[cite:${originalChunkId}]]`,
    chunksById,
  );
  assert.ok(validated);
  assert.equal(validated.citations.length, 1);
});
