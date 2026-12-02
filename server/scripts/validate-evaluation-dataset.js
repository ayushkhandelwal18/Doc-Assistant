import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/config/prisma.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const casesPath = path.resolve(scriptDirectory, '../evaluation/cases.json');

const placeholderPattern = /\b(placeholder|todo|tbd|dummy|lorem ipsum)\b/i;

async function main() {
  const raw = JSON.parse(await readFile(casesPath, 'utf8'));
  const errors = [];

  if (raw.schemaVersion !== 1) errors.push('schemaVersion must equal 1.');
  if (!Array.isArray(raw.cases)) {
    throw new Error('cases must be an array.');
  }
  if (raw.cases.length !== 25) {
    errors.push(`Expected exactly 25 evaluation cases, found ${raw.cases.length}.`);
  }

  const readyDocs = await prisma.document.findMany({
    where: { deletedAt: null, isEvaluationFixture: false, status: 'READY', activeVersionId: { not: null } },
    select: {
      id: true,
      title: true,
      documentNumber: true,
      type: true,
      activeVersion: { select: { pageCount: true, ocrPages: true } },
    },
  });
  const docByNumber = new Map(readyDocs.filter((d) => d.documentNumber).map((d) => [d.documentNumber, d]));
  const docByTitle = new Map(readyDocs.map((d) => [d.title.toLocaleLowerCase(), d]));

  const seenIds = new Set();
  const categoryCounts = new Map();

  for (const item of raw.cases) {
    const id = item?.id ?? '(missing id)';
    if (!/^eval-\d{3}$/.test(id)) errors.push(`${id}: invalid ID format.`);
    if (seenIds.has(id)) errors.push(`${id}: duplicate case ID.`);
    seenIds.add(id);

    if (item.needsHumanAnnotation !== false) {
      errors.push(`${id}: needsHumanAnnotation must be false.`);
    }
    if (typeof item.question !== 'string' || item.question.trim().length < 5) {
      errors.push(`${id}: missing or empty question.`);
    } else if (placeholderPattern.test(item.question)) {
      errors.push(`${id}: question still contains placeholder text.`);
    }
    if (typeof item.expectedAnswer !== 'string' || item.expectedAnswer.trim().length < 10) {
      errors.push(`${id}: missing or empty expectedAnswer.`);
    } else if (placeholderPattern.test(item.expectedAnswer)) {
      errors.push(`${id}: expectedAnswer contains placeholder text.`);
    }
    if (!Array.isArray(item.categories) || item.categories.length === 0) {
      errors.push(`${id}: categories array is required.`);
    } else {
      for (const cat of item.categories) {
        categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
      }
    }

    if (item.answerable) {
      const doc = (item.expectedDocumentNumber && docByNumber.get(item.expectedDocumentNumber))
        || (item.expectedDocumentTitle && docByTitle.get(item.expectedDocumentTitle.toLocaleLowerCase()));
      if (!doc) {
        errors.push(`${id}: expected document not found in READY sample corpus (${item.expectedDocumentNumber ?? item.expectedDocumentTitle}).`);
      } else {
        if (!Number.isInteger(item.expectedPageNumber) || item.expectedPageNumber < 1 || item.expectedPageNumber > doc.activeVersion.pageCount) {
          errors.push(`${id}: expectedPageNumber ${item.expectedPageNumber} out of range 1..${doc.activeVersion.pageCount} for ${doc.title}.`);
        }
        if (item.categories?.includes('ocr-scanned') && !doc.activeVersion.ocrPages.includes(item.expectedPageNumber)) {
          errors.push(`${id}: OCR case page ${item.expectedPageNumber} is not listed in ocrPages ${JSON.stringify(doc.activeVersion.ocrPages)}.`);
        }
      }

      if (Array.isArray(item.expectedSources)) {
        if (item.requiresMultipleDocuments && item.expectedSources.length < 2) {
          errors.push(`${id}: requiresMultipleDocuments=true must list at least 2 expectedSources.`);
        }
        for (const src of item.expectedSources) {
          const srcDoc = (src.documentNumber && docByNumber.get(src.documentNumber))
            || (src.documentTitle && docByTitle.get(src.documentTitle.toLocaleLowerCase()));
          if (!srcDoc) {
            errors.push(`${id}: source document not found (${src.documentNumber ?? src.documentTitle}).`);
          } else if (!Number.isInteger(src.pageNumber) || src.pageNumber < 1 || src.pageNumber > srcDoc.activeVersion.pageCount) {
            errors.push(`${id}: source pageNumber ${src.pageNumber} invalid for ${srcDoc.title}.`);
          }
        }
      }
    } else if (Array.isArray(item.forbiddenDocumentNumbers)) {
      for (const docNum of item.forbiddenDocumentNumbers) {
        if (!docByNumber.has(docNum)) {
          errors.push(`${id}: forbiddenDocumentNumber ${docNum} not found in corpus.`);
        }
      }
    }
  }

  const requiredMinimums = {
    'exact-clause': 3,
    table: 3,
    'circular-amendment': 4,
    'ocr-scanned': 2,
    'multi-document': 2,
    'effective-date': 2,
    'negative-security': 2,
  };
  for (const [cat, minCount] of Object.entries(requiredMinimums)) {
    const count = categoryCounts.get(cat) ?? 0;
    if (count < minCount) {
      errors.push(`Category "${cat}" has ${count} cases, requires at least ${minCount}.`);
    }
  }
  const techOrContractCount = raw.cases.filter((c) => (
    c.categories?.includes('technical-specification') || c.categories?.includes('contract-conditions')
  )).length;
  if (techOrContractCount < 4) {
    errors.push(`Technical specification + contract conditions count is ${techOrContractCount}, requires at least 4.`);
  }
  const momCount = raw.cases.filter((c) => (
    c.categories?.includes('mom-authorized') || c.categories?.includes('mom-restricted-security')
  )).length;
  if (momCount < 3) {
    errors.push(`MOM-related case count is ${momCount}, requires at least 3.`);
  }

  const summary = {
    valid: errors.length === 0,
    totalCases: raw.cases.length,
    answerableCases: raw.cases.filter((c) => c.answerable).length,
    negativeAndSecurityCases: raw.cases.filter((c) => !c.answerable).length,
    distinctExpectedDocuments: [...new Set(raw.cases.flatMap((c) => (c.expectedSources ?? []).map((s) => s.documentNumber ?? s.documentTitle)))].length,
    categoryCounts: Object.fromEntries([...categoryCounts.entries()].sort()),
    techOrContractCount,
    momCount,
    errors,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (errors.length > 0) process.exitCode = 1;
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
