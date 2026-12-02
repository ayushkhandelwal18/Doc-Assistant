import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { createEmbedding } from './gemini-embeddings.service.js';
import { qdrantService } from './qdrant.service.js';
import { documentAccessWhere } from '../utils/document-access.js';
import { logChatDiagnostics } from '../utils/chat-diagnostics.js';
import { HttpError } from '../utils/http-error.js';

const clausePattern = /\b(?:clause|section|sub-?clause)\s+(\d+(?:\.\d+){0,5}[a-z]?)\b|\b(\d+(?:\.\d+){1,5}[a-z]?)\b/i;
const exactClauseQuestionPattern = /\b(what\s+does\s+(?:clause|section|sub-?clause)|quote\s+(?:clause|section|sub-?clause)|exact\s+(?:wording|text)\s+of\s+(?:clause|section)|read\s+(?:clause|section))\b/i;
const overviewPattern = /\b(what\s+(information|documents?|files?|topics?|sections?|data|content)\s+(is|are)\s+(available|uploaded|covered|included|present|in\s+the\s+(uploaded\s+)?documents?)|summarize\s+(the\s+)?(uploaded\s+)?documents?|list\s+(the\s+)?(available\s+|uploaded\s+)?documents?|overview\s+of\s+(the\s+)?documents?)\b/i;
const stopWords = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
  'from', 'by', 'as', 'into', 'about', 'what', 'which', 'who', 'whom', 'where', 'when',
  'why', 'how', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will', 'shall', 'may', 'might',
  'must', 'that', 'this', 'these', 'those', 'it', 'its', 'they', 'their', 'there', 'here',
  'document', 'documents', 'uploaded', 'file', 'files', 'say', 'says', 'tell', 'give',
  'explain', 'describe', 'available', 'information', 'please', 'me', 'us', 'any', 'all',
]);
const maximumLimit = 20;

function currentQuestionText(question) {
  const lines = String(question ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.at(-1) ?? '';
}

function buildOrTsQuery(question) {
  const tokens = [...new Set(
    (question.toLocaleLowerCase().match(/[a-z0-9]{2,}/g) ?? [])
      .filter((token) => !stopWords.has(token)),
  )].slice(0, 12);
  return tokens.join(' | ');
}

function clauseFromQuestion(question) {
  const match = question.match(clausePattern);
  return (match?.[1] ?? match?.[2])?.toLocaleLowerCase() ?? null;
}

function rankRows(results, rows, weight = 1) {
  rows.forEach((row, index) => {
    const key = `${row.documentVersionId}:${row.chunkIndex}`;
    const current = results.get(key) ?? { row, score: 0, sources: new Set() };
    current.score += weight / (60 + index + 1);
    current.sources.add(weight > 1 ? 'exact-clause' : 'keyword');
    results.set(key, current);
  });
}

function rankVectorPoints(results, points) {
  points.forEach((point, index) => {
    const payload = point.payload ?? {};
    if (typeof payload.documentVersionId !== 'string'
      || !Number.isInteger(payload.chunkIndex)
      || !Number.isFinite(point.score)) return;
    const key = `${payload.documentVersionId}:${payload.chunkIndex}`;
    const current = results.get(key) ?? { row: null, score: 0, sources: new Set() };
    current.score += 1 / (60 + index + 1);
    current.sources.add('semantic');
    results.set(key, current);
  });
}

async function findKeywordRows(database, versionIds, question, limit) {
  const activeQuery = currentQuestionText(question) || question.trim();
  if (!activeQuery) return [];
  const typedVersionIds = versionIds.map((id) => Prisma.sql`${id}::uuid`);
  const strictRows = await database.$queryRaw(Prisma.sql`
    SELECT "id", "documentId", "documentVersionId", "chunkIndex", "pageStart",
      "pageEnd", "clauseNumber", "heading", "content"
    FROM "DocumentChunk"
    WHERE "documentVersionId" IN (${Prisma.join(typedVersionIds)})
      AND to_tsvector('english', coalesce("heading", '') || ' ' || "content") @@ plainto_tsquery('english', ${activeQuery})
    ORDER BY ts_rank(to_tsvector('english', coalesce("heading", '') || ' ' || "content"), plainto_tsquery('english', ${activeQuery})) DESC
    LIMIT ${limit}
  `);
  if (strictRows.length > 0) return strictRows;

  const orTerms = buildOrTsQuery(activeQuery);
  if (!orTerms) return [];
  return database.$queryRaw(Prisma.sql`
    SELECT "id", "documentId", "documentVersionId", "chunkIndex", "pageStart",
      "pageEnd", "clauseNumber", "heading", "content"
    FROM "DocumentChunk"
    WHERE "documentVersionId" IN (${Prisma.join(typedVersionIds)})
      AND to_tsvector('english', coalesce("heading", '') || ' ' || "content") @@ to_tsquery('english', ${orTerms})
    ORDER BY ts_rank(to_tsvector('english', coalesce("heading", '') || ' ' || "content"), to_tsquery('english', ${orTerms})) DESC
    LIMIT ${limit}
  `);
}

async function validatePackageScope(database, actor, packageId) {
  if (!packageId) return;
  const where = actor.role === 'ENGINEER'
    ? { id: packageId, users: { some: { userId: actor.id } } }
    : { id: packageId };
  const record = await database.package.findFirst({ where, select: { id: true } });
  if (!record) throw new HttpError(404, 'Package not found.');
}

function documentScopeWhere(packageId) {
  if (!packageId) return null;
  return {
    OR: [
      { isGlobal: true },
      { packageId },
      { documentPackages: { some: { packageId } } },
    ],
  };
}

async function resolveAccessibleDocuments(database, user, packageId, { includeEvaluationFixtures = false } = {}) {
  const actor = await database.user.findFirst({
    where: { id: user.id, isActive: true },
    select: { id: true, role: true },
  });
  if (!actor) throw new HttpError(401, 'Authentication required.');
  await validatePackageScope(database, actor, packageId);

  const constraints = [
    documentAccessWhere(actor),
    {
      status: 'READY',
      activeVersionId: { not: null },
      activeVersion: { is: { status: 'READY' } },
    },
  ];
  if (!includeEvaluationFixtures) {
    constraints.push({ isEvaluationFixture: false });
  }
  const scope = documentScopeWhere(packageId);
  if (scope) constraints.push(scope);

  const documents = await database.document.findMany({
    where: { AND: constraints },
    select: {
      id: true,
      title: true,
      type: true,
      documentNumber: true,
      description: true,
      packageId: true,
      isGlobal: true,
      issueDate: true,
      effectiveDate: true,
      amendsDocumentId: true,
      targetClauseNumber: true,
      amendmentDescription: true,
      isEvaluationFixture: true,
      activeVersionId: true,
      documentPackages: { select: { packageId: true } },
    },
  });
  return { actor, documents };
}

async function findAmendmentChunks(database, documents, original, clauseNumber) {
  const amendments = documents
    .filter((document) => document.type === 'CIRCULAR'
      && document.amendsDocumentId === original.id
      && document.targetClauseNumber?.toLocaleLowerCase() === clauseNumber);
  if (!amendments.length) return { status: 'none', chunks: [] };

  const now = new Date();
  const effective = amendments.filter((document) => (
    document.effectiveDate && document.effectiveDate <= now
  ));
  const undated = amendments.filter((document) => !document.effectiveDate);
  const ordered = effective.toSorted((left, right) => (
    right.effectiveDate.getTime() - left.effectiveDate.getTime()
  ));
  const latestDate = ordered[0]?.effectiveDate?.getTime();
  const tied = latestDate !== undefined
    && ordered.filter((document) => document.effectiveDate.getTime() === latestDate).length > 1;
  const ambiguous = undated.length > 0 || tied;
  const selected = ambiguous ? [...effective, ...undated] : ordered.slice(0, 1);
  if (!selected.length) return { status: 'future', chunks: [] };

  const chunks = await database.documentChunk.findMany({
    where: {
      documentVersionId: { in: selected.map((document) => document.activeVersionId) },
      OR: [
        { clauseNumber: { equals: clauseNumber, mode: 'insensitive' } },
        { content: { contains: clauseNumber, mode: 'insensitive' } },
        { content: { contains: `Clause ${clauseNumber}`, mode: 'insensitive' } },
      ],
    },
    orderBy: [{ documentVersionId: 'asc' }, { chunkIndex: 'asc' }],
    take: 12,
  });
  if (!chunks.length) return { status: 'missing-text', chunks: [] };

  const documentsByVersion = new Map(selected.map((document) => [document.activeVersionId, document]));
  return {
    status: ambiguous ? 'ambiguous' : 'applied',
    chunks: chunks.map((chunk) => ({
      ...chunk,
      document: documentsByVersion.get(chunk.documentVersionId),
      sources: ['amendment'],
    })),
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasClauseBoundary(text, clauseNumber) {
  if (!text || !clauseNumber) return false;
  const pattern = new RegExp(
    `(?:^|[\\s(\\[])(?:clause\\s+|section\\s+|sub-?clause\\s+)?${escapeRegExp(clauseNumber)}(?=\\.(?!\\d)|[):\\s,\\]]|$)`,
    'i',
  );
  return pattern.test(text);
}

async function findExactClauseRows(database, versionIds, clauseNumber, limit) {
  if (!clauseNumber) return [];
  const select = {
    id: true,
    documentId: true,
    documentVersionId: true,
    chunkIndex: true,
    pageStart: true,
    pageEnd: true,
    clauseNumber: true,
    heading: true,
    content: true,
  };
  const primary = await database.documentChunk.findMany({
    where: {
      documentVersionId: { in: versionIds },
      clauseNumber: { equals: clauseNumber, mode: 'insensitive' },
    },
    orderBy: { chunkIndex: 'asc' },
    take: limit,
    select,
  });

  const candidates = await database.documentChunk.findMany({
    where: {
      documentVersionId: { in: versionIds },
      OR: [
        { content: { contains: `Clause ${clauseNumber}`, mode: 'insensitive' } },
        { content: { contains: `Section ${clauseNumber}`, mode: 'insensitive' } },
        { content: { contains: `\n${clauseNumber} `, mode: 'insensitive' } },
        { content: { startsWith: `${clauseNumber} `, mode: 'insensitive' } },
      ],
    },
    orderBy: { chunkIndex: 'asc' },
    take: limit * 3,
    select,
  });

  const combined = new Map();
  for (const row of candidates) {
    if (hasClauseBoundary(row.content, clauseNumber)) {
      combined.set(row.id, row);
    }
  }
  for (const row of primary) {
    if (!combined.has(row.id)) {
      combined.set(row.id, row);
    }
  }
  return [...combined.values()].slice(0, limit);
}

async function addAmendmentContext(database, results, documents) {
  const documentsById = new Map(documents.map((document) => [document.id, document]));
  const additions = [];
  const now = new Date();
  const seenPairs = new Set();

  for (const result of results) {
    const doc = documentsById.get(result.documentId);
    if (!doc) continue;

    if (doc.type === 'CIRCULAR') {
      if (doc.effectiveDate && doc.effectiveDate > now) {
        result.amendmentStatus = 'not-yet-effective';
        continue;
      }
      if (!doc.amendsDocumentId || !doc.targetClauseNumber) continue;
      const original = documentsById.get(doc.amendsDocumentId);
      if (!original) continue;
      const targetClause = doc.targetClauseNumber.toLocaleLowerCase();
      const resolution = await findAmendmentChunks(database, documents, original, targetClause);
      if (resolution.status === 'applied') {
        const winningIds = new Set(resolution.chunks.map((chunk) => chunk.documentId));
        if (!winningIds.has(doc.id)) {
          result.amendmentStatus = 'superseded';
          additions.push(...resolution.chunks);
        } else {
          result.amendmentStatus = 'applied';
        }
      } else if (resolution.status === 'ambiguous') {
        result.amendmentStatus = 'ambiguous';
        additions.push(...resolution.chunks);
      }
      continue;
    }

    const candidateClauses = new Set();
    if (result.clauseNumber) candidateClauses.add(result.clauseNumber.toLocaleLowerCase());
    for (const circular of documents) {
      if (
        circular.type === 'CIRCULAR'
        && circular.amendsDocumentId === doc.id
        && circular.targetClauseNumber
        && hasClauseBoundary(result.content, circular.targetClauseNumber)
      ) {
        candidateClauses.add(circular.targetClauseNumber.toLocaleLowerCase());
      }
    }

    for (const clauseNumber of candidateClauses) {
      const pairKey = `${doc.id}:${clauseNumber}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const resolution = await findAmendmentChunks(database, documents, doc, clauseNumber);
      if (resolution.status === 'none' || resolution.status === 'future') continue;

      result.amendmentStatus = resolution.status;
      result.amendedClause = clauseNumber;
      result.amendmentDescription = resolution.chunks
        .map((chunk) => chunk.document?.amendmentDescription)
        .filter(Boolean);
      additions.push(...resolution.chunks);
    }
  }
  return additions;
}

async function findOriginalClauseChunks(database, documents, clauseNumber) {
  const documentsById = new Map(documents.map((document) => [document.id, document]));
  const circulars = documents.filter((document) => document.type === 'CIRCULAR'
    && document.targetClauseNumber?.toLocaleLowerCase() === clauseNumber);
  const originalIds = [...new Set(circulars.map((document) => document.amendsDocumentId).filter(Boolean))];
  const originals = [];
  let unresolved = false;

  for (const originalId of originalIds) {
    const original = documentsById.get(originalId);
    if (!original) {
      unresolved = true;
      continue;
    }

    const chunks = await database.documentChunk.findMany({
      where: {
        documentVersionId: original.activeVersionId,
        OR: [
          { clauseNumber: { equals: clauseNumber, mode: 'insensitive' } },
          { content: { contains: `Clause ${clauseNumber}`, mode: 'insensitive' } },
          { content: { contains: `Section ${clauseNumber}`, mode: 'insensitive' } },
        ],
      },
      orderBy: { chunkIndex: 'asc' },
      take: 4,
      select: {
        id: true,
        documentId: true,
        documentVersionId: true,
        chunkIndex: true,
        pageStart: true,
        pageEnd: true,
        clauseNumber: true,
        heading: true,
        content: true,
      },
    });
    if (!chunks.length) {
      unresolved = true;
      continue;
    }
    originals.push(...chunks.map((chunk) => ({
      ...chunk,
      document: original,
      score: 0,
      sources: ['amendment-original'],
    })));
  }
  return { chunks: originals, unresolved };
}

export async function retrieveAccessibleChunks(question, user, {
  database = prisma,
  vectorStore = qdrantService,
  embed = createEmbedding,
  limit = 8,
  packageId = null,
  includeEvaluationFixtures = false,
  onStage,
} = {}) {
  if (typeof question !== 'string' || !question.trim() || question.length > 4000) {
    throw new HttpError(400, 'Question must contain between 1 and 4000 characters.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > maximumLimit) {
    throw new HttpError(400, `Retrieval limit must be between 1 and ${maximumLimit}.`);
  }

  onStage?.('document-access-validation');
  const { actor, documents } = await resolveAccessibleDocuments(database, user, packageId, {
    includeEvaluationFixtures,
  });
  const documentByVersion = new Map(
    documents.map((document) => [document.activeVersionId, document]),
  );
  const versionIds = [...documentByVersion.keys()];
  const activeQuestion = currentQuestionText(question) || question;
  const clauseNumber = clauseFromQuestion(activeQuestion) ?? clauseFromQuestion(question);
  const isExactClauseQuery = Boolean(clauseNumber && exactClauseQuestionPattern.test(activeQuestion));
  if (!versionIds.length) {
    logChatDiagnostics('chat.retrieval.empty_scope', {
      actorRole: actor.role,
      packageFilter: packageId ?? 'ALL',
      accessibleDocumentCount: 0,
    });
    return {
      chunks: [],
      documents: [],
      clauseNumber,
      isExactClauseQuery,
      actorRole: actor.role,
      hasUnresolvedAmendment: false,
    };
  }

  onStage?.('query-embedding');
  const queryVector = await embed(question, { title: 'Infrastructure document question' });
  onStage?.('authorized-retrieval-search');
  const [semanticPoints, keywordRows, exactClauseRows] = await Promise.all([
    vectorStore.searchActiveVersions(queryVector, versionIds, Math.min(limit * 3, 60)),
    findKeywordRows(database, versionIds, question, Math.min(limit * 3, 60)),
    findExactClauseRows(database, versionIds, clauseNumber, Math.min(limit * 3, 60)),
  ]);

  const ranked = new Map();
  rankVectorPoints(ranked, semanticPoints.filter((point) => (
    documentByVersion.has(point.payload?.documentVersionId)
  )));
  rankRows(ranked, keywordRows.filter((row) => documentByVersion.has(row.documentVersionId)));
  rankRows(ranked, exactClauseRows, 10);

  const keys = [...ranked.entries()]
    .sort(([, left], [, right]) => right.score - left.score)
    .slice(0, Math.min(limit * 3, 60))
    .map(([key]) => key);
  const pairs = keys.map((key) => {
    const [documentVersionId, chunkIndex] = key.split(':');
    return { documentVersionId, chunkIndex: Number(chunkIndex) };
  }).filter((pair) => Number.isInteger(pair.chunkIndex));
  const databaseChunks = pairs.length
    ? await database.documentChunk.findMany({
      where: { OR: pairs },
      select: {
        id: true,
        documentId: true,
        documentVersionId: true,
        chunkIndex: true,
        pageStart: true,
        pageEnd: true,
        clauseNumber: true,
        heading: true,
        content: true,
      },
    })
    : [];
  const databaseChunkByKey = new Map(databaseChunks.map((chunk) => [
    `${chunk.documentVersionId}:${chunk.chunkIndex}`,
    chunk,
  ]));

  const results = keys
    .map((key) => {
      const rankedChunk = ranked.get(key);
      const chunk = databaseChunkByKey.get(key);
      const document = chunk && documentByVersion.get(chunk.documentVersionId);
      if (!chunk || !document || chunk.documentId !== document.id) return null;
      return {
        ...chunk,
        document,
        score: rankedChunk.score,
        sources: [...rankedChunk.sources],
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit);

  if (overviewPattern.test(activeQuestion) && versionIds.length > 0) {
    const overviewChunks = await database.documentChunk.findMany({
      where: {
        documentVersionId: { in: versionIds },
        chunkIndex: { lte: 3 },
      },
      orderBy: [{ chunkIndex: 'asc' }],
      take: Math.min(limit, versionIds.length * 3),
      select: {
        id: true,
        documentId: true,
        documentVersionId: true,
        chunkIndex: true,
        pageStart: true,
        pageEnd: true,
        clauseNumber: true,
        heading: true,
        content: true,
      },
    });
    const currentIds = new Set(results.map((result) => result.id));
    for (const chunk of overviewChunks) {
      const document = documentByVersion.get(chunk.documentVersionId);
      if (!document || currentIds.has(chunk.id)) continue;
      currentIds.add(chunk.id);
      results.push({
        ...chunk,
        document,
        score: 0.01,
        sources: ['overview'],
      });
    }
  }

  const originalClauseContext = clauseNumber
    ? await findOriginalClauseChunks(database, documents, clauseNumber)
    : { chunks: [], unresolved: false };
  const existingResultIds = new Set(results.map((result) => result.id));
  for (const chunk of originalClauseContext.chunks) {
    if (!existingResultIds.has(chunk.id)) {
      existingResultIds.add(chunk.id);
      results.unshift(chunk);
    }
  }

  const amendmentChunks = await addAmendmentContext(database, results, documents);
  const seen = new Set(results.map((result) => result.id));
  for (const chunk of amendmentChunks) {
    if (!chunk.document || seen.has(chunk.id)) continue;
    seen.add(chunk.id);
    results.push({
      id: chunk.id,
      documentId: chunk.document.id,
      documentVersionId: chunk.documentVersionId,
      chunkIndex: chunk.chunkIndex,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      clauseNumber: chunk.clauseNumber,
      heading: chunk.heading,
      content: chunk.content,
      document: chunk.document,
      score: 0,
      sources: chunk.sources,
    });
  }

  logChatDiagnostics('chat.retrieval.completed', {
    actorRole: actor.role,
    packageFilter: packageId ?? 'ALL',
    accessibleDocumentIds: documents.map((document) => document.id),
    accessibleVersionIds: versionIds,
    clauseNumber,
    semanticCount: semanticPoints.length,
    keywordCount: keywordRows.length,
    exactClauseCount: exactClauseRows.length,
    returnedChunks: results.map((chunk) => ({
      chunkId: chunk.id,
      documentId: chunk.documentId,
      documentVersionId: chunk.documentVersionId,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      score: Number((chunk.score ?? 0).toFixed(4)),
      sources: chunk.sources,
    })),
  });

  return {
    chunks: results,
    documents,
    clauseNumber,
    isExactClauseQuery,
    actorRole: actor.role,
    hasUnresolvedAmendment: originalClauseContext.unresolved || results.some((result) => (
      result.amendmentStatus === 'ambiguous'
      || result.amendmentStatus === 'missing-text'
    )),
  };
}

export { clauseFromQuestion, hasClauseBoundary };
