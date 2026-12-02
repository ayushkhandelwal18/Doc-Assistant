import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { retrieveAccessibleChunks } from '../src/services/hybrid-retrieval.service.js';
import { generateValidatedAnswer, insufficientEvidenceAnswer } from '../src/services/chat.service.js';
import { streamGeminiText } from '../src/services/gemini-chat.service.js';
import { documentAccessWhere } from '../src/utils/document-access.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const casesPath = path.resolve(scriptDirectory, '../evaluation/cases.json');
const defaultResultsPath = path.resolve(scriptDirectory, '../evaluation/results.json');
const outputFlag = process.argv.indexOf('--output');
const chatRequestIntervalMilliseconds = 6000;
let lastChatRequestAt = 0;
const outputPath = outputFlag >= 0 && process.argv[outputFlag + 1]
  ? path.resolve(process.argv[outputFlag + 1])
  : defaultResultsPath;

function isAnnotated(testCase) {
  if (testCase.needsHumanAnnotation) return false;
  return !testCase.needsHumanAnnotation
    && typeof testCase.question === 'string'
    && Boolean(testCase.question.trim())
    && typeof testCase.answerable === 'boolean'
    && (testCase.answerable === false
      || ((typeof testCase.expectedDocumentId === 'string' || typeof testCase.expectedDocumentTitle === 'string')
        && Number.isInteger(testCase.expectedPageNumber)));
}

function includesExpectedFacts(answer, expectedFacts) {
  const normalized = answer.toLocaleLowerCase();
  return expectedFacts.length > 0
    && expectedFacts.every((fact) => normalized.includes(fact.toLocaleLowerCase()));
}

function safeErrorDetails(error) {
  const providerCode = error?.providerCode ?? error?.code;
  return {
    errorType: error?.name ?? 'Error',
    httpStatus: Number.isInteger(error?.status) ? error.status : null,
    providerStatus: Number.isInteger(error?.providerStatus) ? error.providerStatus : null,
    providerCode: typeof providerCode === 'string'
      && /^[a-z0-9_.-]{1,64}$/i.test(providerCode)
      ? providerCode
      : null,
  };
}

function mean(values) {
  if (!values.length) return null;
  return values.filter((value) => value !== null).reduce((sum, value) => sum + value, 0)
    / values.filter((value) => value !== null).length;
}

async function evaluateCase(testCase) {
  if (!isAnnotated(testCase)) {
    return {
      id: testCase.id,
      scenarioType: testCase.scenarioType,
      status: 'needs-human-annotation',
    };
  }
  if (!config.geminiApiKey) {
    return { id: testCase.id, scenarioType: testCase.scenarioType, status: 'skipped-gemini-unconfigured' };
  }

  const role = testCase.accessRole ?? 'ADMIN';
  const packageRecord = testCase.packageCode
    ? await prisma.package.findUnique({
      where: { code: testCase.packageCode },
      select: { id: true },
    })
    : null;
  if (testCase.packageCode && !packageRecord) {
    return { id: testCase.id, scenarioType: testCase.scenarioType, status: 'skipped-package-not-found' };
  }
  const packageId = packageRecord?.id ?? null;
  const user = testCase.accessUserId
    ? await prisma.user.findFirst({
      where: { id: testCase.accessUserId, role, isActive: true },
      select: { id: true, role: true },
    })
    : await prisma.user.findFirst({
      where: {
        role,
        isActive: true,
        ...(role === 'ENGINEER' && packageId
          ? { assignedPackages: { some: { packageId } } }
          : {}),
      },
      select: { id: true, role: true },
    });
  if (!user) {
    return { id: testCase.id, scenarioType: testCase.scenarioType, status: 'skipped-user-not-found' };
  }

  const retrieval = await retrieveAccessibleChunks(testCase.question, user, {
    packageId,
    limit: 8,
    includeEvaluationFixtures: true,
  });
  const accessibleDocuments = await prisma.document.findMany({
    where: {
      AND: [
        documentAccessWhere(user),
        ...(packageId
          ? [{
            OR: [
              { isGlobal: true },
              { packageId },
              { documentPackages: { some: { packageId } } },
            ],
          }]
          : []),
        {
          status: 'READY',
          activeVersionId: { not: null },
          activeVersion: { is: { status: 'READY' } },
        },
      ],
    },
    select: { id: true, activeVersionId: true },
  });
  const allowedVersions = new Set(accessibleDocuments.map((document) => document.activeVersionId));
  const forbiddenDocumentIds = new Set(testCase.forbiddenDocumentIds ?? []);
  const accessControlViolation = retrieval.chunks.some((chunk) => (
    !allowedVersions.has(chunk.documentVersionId)
      || forbiddenDocumentIds.has(chunk.documentId)
  ));
  if (accessControlViolation) {
    return {
      id: testCase.id,
      scenarioType: testCase.scenarioType,
      status: 'evaluated',
      generationBlocked: true,
      liveGeminiCallAttempted: false,
      metrics: {
        correctDocumentTop5: null,
        correctPageTop5: null,
        citationAccuracy: null,
        citationCompleteness: null,
        expectedFactCoverage: null,
        answerFaithfulness: null,
        unanswerableHandling: null,
        amendmentHandling: null,
        accessControlViolation: true,
      },
      retrievalCount: retrieval.chunks.length,
      citationCount: 0,
    };
  }
  const citable = retrieval.chunks.filter((chunk) => (
    Number.isInteger(chunk.pageStart)
    && Number.isInteger(chunk.pageEnd)
    && chunk.pageStart >= 1
    && chunk.pageEnd >= chunk.pageStart
    && Boolean(chunk.document?.title)
  ));
  let generated;
  let liveGeminiCallAttempted = false;
  try {
    generated = await generateValidatedAnswer({
      question: testCase.question,
      history: [],
      chunks: citable,
      documents: retrieval.documents ?? [],
      unresolvedAmendment: retrieval.hasUnresolvedAmendment,
      generate: async function* (request) {
        const delay = Math.max(
          0,
          chatRequestIntervalMilliseconds - (Date.now() - lastChatRequestAt),
        );
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        lastChatRequestAt = Date.now();
        liveGeminiCallAttempted = true;
        yield* streamGeminiText(request);
      },
    });
  } catch (error) {
    return {
      id: testCase.id,
      scenarioType: testCase.scenarioType,
      status: 'error',
      liveGeminiCallAttempted,
      ...safeErrorDetails(error),
    };
  }
  const topFive = retrieval.chunks.slice(0, 5);
  const matchesExpectedDoc = (item) => (
    (testCase.expectedDocumentId && item.documentId === testCase.expectedDocumentId)
    || (testCase.expectedDocumentTitle
      && (item.document?.title ?? item.documentTitle)?.toLocaleLowerCase() === testCase.expectedDocumentTitle.toLocaleLowerCase())
  );
  const correctDocumentTop5 = (testCase.expectedDocumentId || testCase.expectedDocumentTitle)
    ? topFive.some(matchesExpectedDoc)
    : null;
  const correctPageTop5 = Number.isInteger(testCase.expectedPageNumber)
    ? topFive.some((chunk) => (
      (!(testCase.expectedDocumentId || testCase.expectedDocumentTitle) || matchesExpectedDoc(chunk))
      && chunk.pageStart <= testCase.expectedPageNumber
      && chunk.pageEnd >= testCase.expectedPageNumber
    ))
    : null;
  const retrievedIds = new Set(retrieval.chunks.map((chunk) => chunk.id));
  const citesExpectedPage = testCase.answerable === false
    ? generated.citations.length === 0
    : Number.isInteger(testCase.expectedPageNumber)
      ? generated.citations.some((citation) => (
        retrievedIds.has(citation.chunkId)
        && (!(testCase.expectedDocumentId || testCase.expectedDocumentTitle) || matchesExpectedDoc(citation))
        && citation.pageNumber === testCase.expectedPageNumber
      ))
      : null;
  const citationAccuracy = testCase.answerable === false
    ? generated.citations.length === 0
    : generated.citations.length > 0
      && generated.citations.every((citation) => (
        retrievedIds.has(citation.chunkId)
        && (!(testCase.expectedDocumentId || testCase.expectedDocumentTitle) || matchesExpectedDoc(citation))
        && citation.pageNumber === testCase.expectedPageNumber
      ));
  const citationCompleteness = testCase.answerable === false
    ? generated.answer === insufficientEvidenceAnswer && generated.citations.length === 0
    : generated.citations.length > 0
      && generated.answer.split('\n').every((line) => /\[[^\]]+, Page \d+\]/.test(line));
  const amendmentStatus = retrieval.chunks.find((chunk) => chunk.amendmentStatus)?.amendmentStatus ?? 'none';
  const citedPassages = generated.citations
    .map((citation) => citation.passage)
    .join('\n')
    .toLocaleLowerCase();
  const expectedEvidence = testCase.expectedEvidence ?? [];
  const answerFaithfulness = testCase.answerable === false
    ? generated.answer === insufficientEvidenceAnswer && generated.citations.length === 0
    : includesExpectedFacts(generated.answer, expectedEvidence)
      && expectedEvidence.every((fact) => citedPassages.includes(fact.toLocaleLowerCase()));
  return {
    id: testCase.id,
    scenarioType: testCase.scenarioType,
    status: 'evaluated',
    liveGeminiCallAttempted,
    metrics: {
      correctDocumentTop5,
      correctPageTop5,
      citesExpectedPage,
      citationAccuracy,
      citationCompleteness,
      expectedFactCoverage: testCase.answerable
        ? includesExpectedFacts(generated.answer, expectedEvidence)
        : null,
      answerFaithfulness,
      unanswerableHandling: testCase.answerable === false
        ? generated.answer === insufficientEvidenceAnswer && generated.citations.length === 0
        : null,
      amendmentHandling: testCase.expectedAmendmentStatus
        ? amendmentStatus === testCase.expectedAmendmentStatus
        : null,
      accessControlViolation,
    },
    retrievalCount: retrieval.chunks.length,
    citationCount: generated.citations.length,
  };
}

function renderReport(results) {
  const metricNames = Object.keys(results.metrics);
  const metricRows = metricNames.map((name) => {
    const value = results.metrics[name];
    const counts = results.metricCounts[name];
    return `| ${name} | ${value === null ? 'Not evaluated' : `${Math.round(value * 100)}% (${counts.passed}/${counts.evaluated})`} |`;
  });
  const caseRows = results.cases.map((testCase) => (
    `| ${testCase.id} | ${testCase.scenarioType} | ${testCase.status}${testCase.status === 'error' ? ` (HTTP ${testCase.httpStatus ?? 'unknown'}, provider ${testCase.providerStatus ?? 'unknown'} ${testCase.providerCode ?? ''})` : ''} | ${testCase.retrievalCount ?? '—'} | ${testCase.citationCount ?? '—'} |`
  ));
  return [
    '# InfraDocs RAG evaluation',
    '',
    `Generated: ${results.createdAt}`,
    '',
    `- Cases: ${results.totalCases}`,
    `- Evaluated: ${results.evaluatedCases}`,
    `- Awaiting human annotation: ${results.pendingHumanAnnotation}`,
    `- Skipped: ${results.skippedCases}`,
    `- Errors: ${results.errorCases}`,
    `- Live Gemini calls: ${results.liveGeminiCalls}`,
    '',
    '## Metrics',
    '',
    '| Metric | Result (pass / evaluated) |',
    '| --- | ---: |',
    ...metricRows,
    '',
    '## Cases',
    '',
    '| ID | Scenario | Status | Retrieved chunks | Citations |',
    '| --- | --- | --- | ---: | ---: |',
    ...caseRows,
    '',
    'Metrics include only completed evaluations; provider errors and cases awaiting human annotation are excluded. Expected-fact coverage is an exact phrase check against reviewed annotations. Answer faithfulness checks that annotated facts occur in cited retrieved passages; it is a deterministic evidence check, not a semantic human judgment.',
    '',
  ].join('\n');
}

try {
  const evaluationSet = JSON.parse(await readFile(casesPath, 'utf8'));
  const evaluatedCases = [];
  for (const testCase of evaluationSet.cases) {
    try {
      evaluatedCases.push(await evaluateCase(testCase));
    } catch (error) {
      evaluatedCases.push({
        id: testCase.id,
        scenarioType: testCase.scenarioType,
        status: 'error',
        ...safeErrorDetails(error),
      });
    }
  }

  const completed = evaluatedCases.filter((item) => item.status === 'evaluated');
  const metricNames = [
    'correctDocumentTop5',
    'correctPageTop5',
    'citesExpectedPage',
    'citationAccuracy',
    'citationCompleteness',
    'expectedFactCoverage',
    'answerFaithfulness',
    'unanswerableHandling',
    'amendmentHandling',
    'accessControlViolation',
  ];
  const metrics = Object.fromEntries(metricNames.map((name) => {
    const values = completed
      .map((item) => item.metrics[name])
      .filter((value) => typeof value === 'boolean')
      .map((value) => (value ? 1 : 0));
    return [name, mean(values)];
  }));
  const metricCounts = Object.fromEntries(metricNames.map((name) => {
    const values = completed
      .map((item) => item.metrics[name])
      .filter((value) => typeof value === 'boolean');
    return [name, {
      passed: values.filter(Boolean).length,
      evaluated: values.length,
    }];
  }));
  const results = {
    createdAt: new Date().toISOString(),
    annotationStatus: evaluationSet.annotationStatus,
    totalCases: evaluationSet.cases.length,
    evaluatedCases: completed.length,
    pendingHumanAnnotation: evaluatedCases.filter((item) => item.status === 'needs-human-annotation').length,
    skippedCases: evaluatedCases.filter((item) => item.status.startsWith('skipped')).length,
    errorCases: evaluatedCases.filter((item) => item.status === 'error').length,
    liveGeminiConfigured: Boolean(config.geminiApiKey),
    liveGeminiCalls: evaluatedCases.filter((item) => item.liveGeminiCallAttempted).length,
    metrics,
    metricCounts,
    cases: evaluatedCases,
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  const reportPath = path.join(path.dirname(outputPath), 'report.md');
  await writeFile(reportPath, renderReport(results), 'utf8');
  console.log(JSON.stringify({
    totalCases: results.totalCases,
    evaluatedCases: results.evaluatedCases,
    pendingHumanAnnotation: results.pendingHumanAnnotation,
    skippedCases: results.skippedCases,
    errorCases: results.errorCases,
    liveGeminiCalls: results.liveGeminiCalls,
    metrics: results.metrics,
    metricCounts: results.metricCounts,
    resultsPath: outputPath,
    reportPath,
  }, null, 2));
} finally {
  await prisma.$disconnect();
}
