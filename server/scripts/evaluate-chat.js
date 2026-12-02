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
const reportsDirectory = path.resolve(scriptDirectory, '../evaluation/reports');
const outputFlag = process.argv.indexOf('--output');
const liveFlag = process.argv.includes('--live');
const validateOnly = process.argv.includes('--validate-only');
const chatRequestIntervalMilliseconds = 5500;
let lastChatRequestAt = 0;

const outputPath = outputFlag >= 0 && process.argv[outputFlag + 1]
  ? path.resolve(process.argv[outputFlag + 1])
  : defaultResultsPath;

function isAnnotated(testCase) {
  if (testCase.needsHumanAnnotation) return false;
  return typeof testCase.question === 'string'
    && Boolean(testCase.question.trim())
    && typeof testCase.answerable === 'boolean'
    && (testCase.answerable === false
      || ((typeof testCase.expectedDocumentId === 'string' || typeof testCase.expectedDocumentTitle === 'string')
        && Number.isInteger(testCase.expectedPageNumber)));
}

function normalizeForFactCheck(text) {
  return String(text ?? '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\(?:ge|geq)\b/g, '>=')
    .replace(/\\(?:le|leq)\b/g, '<=')
    .replace(/[$\\]/g, '')
    .replace(/(?<=\d),(?=\d{3}\b)/g, '')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

function includesExpectedFacts(answer, expectedFacts) {
  if (!expectedFacts.length) return true;
  const normalized = normalizeForFactCheck(answer);
  return expectedFacts.every((fact) => normalized.includes(normalizeForFactCheck(fact)));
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
    message: error?.message ?? null,
  };
}

function mean(values) {
  const valid = values.filter((value) => typeof value === 'number');
  if (!valid.length) return null;
  return valid.reduce((sum, value) => sum + value, 0) / valid.length;
}

function matchesExpectedDocument(item, expectedDocId, expectedDocTitle, expectedDocNumber) {
  if (expectedDocId && item.documentId === expectedDocId) return true;
  const title = (item.document?.title ?? item.documentTitle)?.toLocaleLowerCase();
  if (expectedDocTitle && title === expectedDocTitle.toLocaleLowerCase()) return true;
  const number = (item.document?.documentNumber ?? item.documentNumber)?.toLocaleLowerCase();
  return Boolean(expectedDocNumber && number && number === expectedDocNumber.toLocaleLowerCase());
}

function chunkMatchesExpectedPage(chunk, pageNumber) {
  return Number.isInteger(pageNumber)
    && chunk.pageStart <= pageNumber
    && chunk.pageEnd >= pageNumber;
}

async function evaluateCase(testCase) {
  if (!isAnnotated(testCase)) {
    return {
      id: testCase.id,
      scenarioType: testCase.scenarioType,
      categories: testCase.categories ?? [],
      question: testCase.question,
      status: 'needs-human-annotation',
    };
  }
  if (!config.geminiApiKey) {
    return {
      id: testCase.id,
      scenarioType: testCase.scenarioType,
      categories: testCase.categories ?? [],
      question: testCase.question,
      status: 'skipped-gemini-unconfigured',
    };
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

  const history = Array.isArray(testCase.conversationHistory) ? testCase.conversationHistory : [];
  const previousUserQuestions = history
    .filter((message) => message.role === 'USER')
    .slice(-3)
    .map((message) => message.content);
  const retrievalQuestion = previousUserQuestions.length
    ? [...previousUserQuestions, testCase.question].join('\n')
    : testCase.question;

  const retrieval = await retrieveAccessibleChunks(retrievalQuestion, user, {
    packageId,
    limit: 8,
    includeEvaluationFixtures: Boolean(testCase.includeEvaluationFixtures),
  });

  const accessibleDocuments = await prisma.document.findMany({
    where: {
      AND: [
        documentAccessWhere(user),
        { isEvaluationFixture: Boolean(testCase.includeEvaluationFixtures) },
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
    select: { id: true, documentNumber: true, activeVersionId: true },
  });
  const allowedVersions = new Set(accessibleDocuments.map((document) => document.activeVersionId));
  const forbiddenIds = new Set(testCase.forbiddenDocumentIds ?? []);
  const forbiddenNumbers = new Set(testCase.forbiddenDocumentNumbers ?? []);
  const accessControlViolation = retrieval.chunks.some((chunk) => (
    !allowedVersions.has(chunk.documentVersionId)
    || forbiddenIds.has(chunk.documentId)
    || (chunk.document?.documentNumber && forbiddenNumbers.has(chunk.document.documentNumber))
  ));

  const retrievedTop5Summary = retrieval.chunks.slice(0, 5).map((chunk) => ({
    documentTitle: chunk.document?.title ?? null,
    documentNumber: chunk.document?.documentNumber ?? null,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    clauseNumber: chunk.clauseNumber,
    score: Number((chunk.score ?? 0).toFixed(4)),
    sources: chunk.sources ?? [],
  }));

  if (accessControlViolation) {
    return {
      id: testCase.id,
      scenarioType: testCase.scenarioType,
      categories: testCase.categories ?? [],
      question: testCase.question,
      answerable: testCase.answerable,
      expectedSource: testCase.expectedDocumentTitle
        ? `${testCase.expectedDocumentTitle}, Page ${testCase.expectedPageNumber}`
        : 'Blocked / None',
      retrievedTop5: retrievedTop5Summary,
      actualAnswer: null,
      citations: [],
      citationResult: 'security-violation',
      pass: false,
      failureReason: 'Unauthorized document chunk leaked into retrieval.',
      status: 'evaluated',
      generationBlocked: true,
      liveGeminiCallAttempted: false,
      metrics: {
        correctDocumentTop5: null,
        correctPageTop5: null,
        citesExpectedPage: null,
        citationAccuracy: null,
        citationCompleteness: null,
        expectedFactCoverage: null,
        answerFaithfulness: null,
        unanswerableHandling: false,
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
      history: Array.isArray(testCase.conversationHistory) ? testCase.conversationHistory : [],
      chunks: citable,
      documents: retrieval.documents ?? [],
      unresolvedAmendment: retrieval.hasUnresolvedAmendment,
      isExactClauseQuery: retrieval.isExactClauseQuery,
      clauseNumber: retrieval.clauseNumber,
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
      categories: testCase.categories ?? [],
      question: testCase.question,
      status: 'error',
      liveGeminiCallAttempted,
      ...safeErrorDetails(error),
    };
  }

  const topFive = retrieval.chunks.slice(0, 5);
  const expectedSources = Array.isArray(testCase.expectedSources) && testCase.expectedSources.length > 0
    ? testCase.expectedSources
    : (testCase.expectedDocumentTitle || testCase.expectedDocumentId) && Number.isInteger(testCase.expectedPageNumber)
      ? [{
        documentId: testCase.expectedDocumentId ?? null,
        documentNumber: testCase.expectedDocumentNumber ?? null,
        documentTitle: testCase.expectedDocumentTitle,
        pageNumber: testCase.expectedPageNumber,
      }]
      : [];

  const primaryExpected = expectedSources[0] ?? null;

  const correctDocumentTop5 = testCase.answerable && primaryExpected
    ? topFive.some((chunk) => matchesExpectedDocument(
      chunk,
      primaryExpected.documentId,
      primaryExpected.documentTitle,
      primaryExpected.documentNumber,
    ))
    : null;

  const correctPageTop5 = testCase.answerable && primaryExpected
    ? topFive.some((chunk) => (
      matchesExpectedDocument(
        chunk,
        primaryExpected.documentId,
        primaryExpected.documentTitle,
        primaryExpected.documentNumber,
      )
      && chunkMatchesExpectedPage(chunk, primaryExpected.pageNumber)
    ))
    : null;

  const retrievedIds = new Set(retrieval.chunks.map((chunk) => chunk.id));
  const chunkById = new Map(retrieval.chunks.map((chunk) => [chunk.id, chunk]));

  const citationMatchesExpectedSource = (citation, expectedSrc) => {
    if (!matchesExpectedDocument(citation, expectedSrc.documentId, expectedSrc.documentTitle, expectedSrc.documentNumber)) {
      return false;
    }
    if (citation.pageNumber === expectedSrc.pageNumber) return true;
    const sourceChunk = chunkById.get(citation.chunkId);
    return Boolean(sourceChunk && chunkMatchesExpectedPage(sourceChunk, expectedSrc.pageNumber));
  };

  const citesExpectedPage = testCase.answerable === false
    ? generated.citations.length === 0
    : primaryExpected
      ? generated.citations.some((citation) => (
        retrievedIds.has(citation.chunkId)
        && citationMatchesExpectedSource(citation, primaryExpected)
      ))
      : null;

  const citationAccuracy = testCase.answerable === false
    ? generated.citations.length === 0
    : generated.citations.length > 0
      && generated.citations.every((citation) => retrievedIds.has(citation.chunkId))
      && citesExpectedPage === true;

  const citationCompleteness = testCase.answerable === false
    ? generated.answer === insufficientEvidenceAnswer && generated.citations.length === 0
    : generated.citations.length > 0
      && generated.answer.split('\n').filter(Boolean).every((line) => /\[[^\]]+, Page \d+\]/.test(line));

  const amendmentStatus = retrieval.chunks.find((chunk) => chunk.amendmentStatus)?.amendmentStatus ?? 'none';
  const expectedEvidence = testCase.expectedEvidence ?? [];
  const expectedFactCoverage = testCase.answerable
    ? includesExpectedFacts(generated.answer, expectedEvidence)
    : null;
  const answerFaithfulness = testCase.answerable === false
    ? generated.answer === insufficientEvidenceAnswer && generated.citations.length === 0
    : Boolean(expectedFactCoverage) && citationAccuracy;

  const unanswerableHandling = testCase.answerable === false
    ? generated.answer === insufficientEvidenceAnswer
      && generated.citations.length === 0
      && !accessControlViolation
    : null;

  const amendmentHandling = testCase.expectedAmendmentStatus
    ? amendmentStatus === testCase.expectedAmendmentStatus
    : null;

  const failureReasons = [];
  if (testCase.answerable) {
    if (!correctPageTop5) failureReasons.push('Expected document/page missing from top-5 retrieved chunks.');
    if (!citesExpectedPage) failureReasons.push('Generated citations did not cite expected document/page.');
    if (!expectedFactCoverage) {
      const missingFacts = expectedEvidence.filter(
        (fact) => !generated.answer.toLocaleLowerCase().includes(fact.toLocaleLowerCase()),
      );
      failureReasons.push(`Missing expected facts: ${missingFacts.join(', ')}`);
    }
    if (testCase.expectedAmendmentStatus && amendmentStatus !== testCase.expectedAmendmentStatus) {
      failureReasons.push(`Amendment status was "${amendmentStatus}", expected "${testCase.expectedAmendmentStatus}".`);
    }
  } else {
    if (generated.answer !== insufficientEvidenceAnswer) {
      failureReasons.push('Did not return insufficient-evidence refusal.');
    }
    if (generated.citations.length > 0) {
      failureReasons.push('Negative/security case returned unexpected citations.');
    }
  }

  const pass = testCase.answerable
    ? Boolean(citesExpectedPage && citationAccuracy && expectedFactCoverage && !accessControlViolation)
    : Boolean(unanswerableHandling && !accessControlViolation);

  const formattedCitations = generated.citations.map((c) => `${c.documentTitle}, Page ${c.pageNumber}`);
  const citationResult = testCase.answerable
    ? (citesExpectedPage ? `VALID (${formattedCitations.join('; ')})` : `MISSING/MISMATCH (${formattedCitations.join('; ') || 'none'})`)
    : (generated.citations.length === 0 ? 'BLOCKED / 0 citations' : `LEAK/UNEXPECTED (${formattedCitations.join('; ')})`);

  return {
    id: testCase.id,
    scenarioType: testCase.scenarioType,
    categories: testCase.categories ?? [],
    question: testCase.question,
    answerable: testCase.answerable,
    accessRole: role,
    packageCode: testCase.packageCode ?? null,
    expectedSource: expectedSources.length
      ? expectedSources.map((s) => `${s.documentTitle}, Page ${s.pageNumber}`).join(' + ')
      : (testCase.forbiddenDocumentNumbers?.length
        ? `Blocked (${testCase.forbiddenDocumentNumbers.join(', ')})`
        : 'None (Unanswerable)'),
    retrievedTop5: retrievedTop5Summary,
    actualAnswer: generated.answer,
    citations: formattedCitations,
    citationResult,
    pass,
    failureReason: failureReasons.length ? failureReasons.join(' ') : null,
    status: 'evaluated',
    liveGeminiCallAttempted,
    metrics: {
      correctDocumentTop5,
      correctPageTop5,
      citesExpectedPage,
      citationAccuracy,
      citationCompleteness,
      expectedFactCoverage,
      answerFaithfulness,
      unanswerableHandling,
      amendmentHandling,
      accessControlViolation,
    },
    retrievalCount: retrieval.chunks.length,
    citationCount: generated.citations.length,
  };
}

function categorySummary(completed, category) {
  const matching = completed.filter((item) => item.categories?.includes(category));
  if (!matching.length) return { passed: 0, evaluated: 0, rate: null };
  const passed = matching.filter((item) => item.pass).length;
  return { passed, evaluated: matching.length, rate: passed / matching.length };
}

function renderReport(results) {
  const metricNames = Object.keys(results.metrics);
  const metricRows = metricNames.map((name) => {
    const value = results.metrics[name];
    const counts = results.metricCounts[name];
    return `| ${name} | ${value === null ? 'Not evaluated' : `${Math.round(value * 100)}% (${counts.passed}/${counts.evaluated})`} |`;
  });

  const catRows = Object.entries(results.categoryBreakdown).map(([cat, stats]) => (
    `| ${cat} | ${stats.rate === null ? 'N/A' : `${Math.round(stats.rate * 100)}%`} | ${stats.passed}/${stats.evaluated} |`
  ));

  const caseRows = results.cases.map((tc) => {
    const retrievedStr = (tc.retrievedTop5 ?? [])
      .slice(0, 3)
      .map((r) => `${r.documentNumber ?? r.documentTitle} p.${r.pageStart}${r.pageEnd !== r.pageStart ? `-${r.pageEnd}` : ''}`)
      .join('<br>');
    const ansPreview = String(tc.actualAnswer ?? tc.message ?? '—').replace(/\|/g, '\\|').replace(/\n+/g, ' ').slice(0, 180);
    return `| ${tc.id} | ${tc.question.replace(/\|/g, '\\|')} | ${String(tc.expectedSource ?? '—').replace(/\|/g, '\\|')} | ${retrievedStr || '—'} | ${ansPreview} | ${String(tc.citationResult ?? tc.status).replace(/\|/g, '\\|')} | ${tc.pass ? 'PASS' : 'FAIL'} | ${tc.failureReason ?? '—'} |`;
  });

  return [
    '# InfraDocs Live 25-Case RAG Evaluation Report',
    '',
    `Generated: ${results.createdAt}`,
    '',
    '## Summary',
    '',
    `- **Total cases:** ${results.totalCases}`,
    `- **Evaluated:** ${results.evaluatedCases}`,
    `- **Passed:** ${results.passedCases}/${results.evaluatedCases}`,
    `- **Failed:** ${results.failedCases}`,
    `- **Answerable cases:** ${results.summaryCounts.answerableCorrect} correct / ${results.summaryCounts.answerableIncorrect} incorrect (${results.summaryCounts.missingCitations} missing citations, ${results.summaryCounts.incorrectCitations} incorrect citations)`,
    `- **Unanswerable cases handled correctly:** ${results.summaryCounts.unanswerableCorrect}/${results.summaryCounts.unanswerableTotal}`,
    `- **Unauthorized retrieval attempts blocked:** ${results.summaryCounts.unauthorizedBlocked}/${results.summaryCounts.unauthorizedTotal} (${results.summaryCounts.accessControlViolations} leakage violation(s))`,
    `- **Live Gemini calls attempted:** ${results.liveGeminiCalls}`,
    '',
    '## Core Metrics',
    '',
    '| Metric | Result (pass / evaluated) |',
    '| --- | ---: |',
    ...metricRows,
    '',
    '## Category Success Rates',
    '',
    '| Category | Success Rate | Passed / Total |',
    '| --- | ---: | ---: |',
    ...catRows,
    '',
    '## Per-Question Results',
    '',
    '| ID | Question | Expected Source / Page | Top Retrieved | Actual Answer (Excerpt) | Citation Result | Status | Failure Reason |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...caseRows,
    '',
  ].join('\n');
}

try {
  const evaluationSet = JSON.parse(await readFile(casesPath, 'utf8'));
  if (validateOnly) {
    console.log(JSON.stringify({ totalCases: evaluationSet.cases.length, annotated: evaluationSet.cases.filter(isAnnotated).length }, null, 2));
    process.exit(0);
  }

  const evaluatedCases = [];
  for (const testCase of evaluationSet.cases) {
    console.error(`[eval] running ${testCase.id} (${testCase.scenarioType})...`);
    try {
      evaluatedCases.push(await evaluateCase(testCase));
    } catch (error) {
      evaluatedCases.push({
        id: testCase.id,
        scenarioType: testCase.scenarioType,
        categories: testCase.categories ?? [],
        question: testCase.question,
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
      .map((item) => item.metrics?.[name])
      .filter((value) => typeof value === 'boolean')
      .map((value) => (value ? 1 : 0));
    return [name, mean(values)];
  }));
  const metricCounts = Object.fromEntries(metricNames.map((name) => {
    const values = completed
      .map((item) => item.metrics?.[name])
      .filter((value) => typeof value === 'boolean');
    return [name, {
      passed: values.filter(Boolean).length,
      evaluated: values.length,
    }];
  }));

  const answerableItems = completed.filter((i) => i.answerable === true);
  const unanswerableItems = completed.filter((i) => i.answerable === false && i.categories?.includes('unanswerable'));
  const unauthorizedItems = completed.filter((i) => i.answerable === false && !i.categories?.includes('unanswerable'));

  const categoryBreakdown = {
    ocr: categorySummary(completed, 'ocr-scanned'),
    table: categorySummary(completed, 'table'),
    amendment: categorySummary(completed, 'circular-amendment'),
    exactClause: categorySummary(completed, 'exact-clause'),
    momAuthorized: categorySummary(completed, 'mom-authorized'),
    securityBlocked: categorySummary(completed, 'negative-security'),
    multiDocument: categorySummary(completed, 'multi-document'),
    effectiveDate: categorySummary(completed, 'effective-date'),
  };

  const results = {
    createdAt: new Date().toISOString(),
    liveFlag,
    annotationStatus: evaluationSet.annotationStatus,
    totalCases: evaluationSet.cases.length,
    evaluatedCases: completed.length,
    passedCases: completed.filter((i) => i.pass).length,
    failedCases: completed.filter((i) => !i.pass).length,
    pendingHumanAnnotation: evaluatedCases.filter((item) => item.status === 'needs-human-annotation').length,
    skippedCases: evaluatedCases.filter((item) => item.status.startsWith('skipped')).length,
    errorCases: evaluatedCases.filter((item) => item.status === 'error').length,
    liveGeminiConfigured: Boolean(config.geminiApiKey),
    liveGeminiCalls: evaluatedCases.filter((item) => item.liveGeminiCallAttempted).length,
    summaryCounts: {
      answerableCorrect: answerableItems.filter((i) => i.pass).length,
      answerableIncorrect: answerableItems.filter((i) => !i.pass).length,
      missingCitations: answerableItems.filter((i) => i.citationCount === 0).length,
      incorrectCitations: answerableItems.filter((i) => i.citationCount > 0 && !i.metrics.citationAccuracy).length,
      unanswerableCorrect: unanswerableItems.filter((i) => i.pass).length,
      unanswerableTotal: unanswerableItems.length,
      unauthorizedBlocked: unauthorizedItems.filter((i) => i.pass && !i.metrics.accessControlViolation).length,
      unauthorizedTotal: unauthorizedItems.length,
      accessControlViolations: completed.filter((i) => i.metrics?.accessControlViolation).length,
    },
    metrics,
    metricCounts,
    categoryBreakdown,
    cases: evaluatedCases,
  };

  const markdown = renderReport(results);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  const reportPath = path.join(path.dirname(outputPath), 'report.md');
  await writeFile(reportPath, markdown, 'utf8');

  // Always write dated report snapshot under server/evaluation/reports/ when live evaluation runs
  const dateTag = results.createdAt.slice(0, 10);
  await mkdir(reportsDirectory, { recursive: true });
  const datedJsonPath = path.join(reportsDirectory, `${dateTag}_evaluation_results.json`);
  const datedMdPath = path.join(reportsDirectory, `${dateTag}_evaluation_report.md`);
  await writeFile(datedJsonPath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  await writeFile(datedMdPath, markdown, 'utf8');

  console.log(JSON.stringify({
    totalCases: results.totalCases,
    evaluatedCases: results.evaluatedCases,
    passedCases: results.passedCases,
    failedCases: results.failedCases,
    errorCases: results.errorCases,
    liveGeminiCalls: results.liveGeminiCalls,
    summaryCounts: results.summaryCounts,
    metrics: results.metrics,
    categoryBreakdown: results.categoryBreakdown,
    resultsPath: outputPath,
    reportPath,
    datedMdPath,
  }, null, 2));
} finally {
  await prisma.$disconnect();
}
