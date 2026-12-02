import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyStatusPollUpdate,
  computeDocumentStats,
  hasPendingDocumentState,
  removeDocumentFromList,
  upsertDocumentInList,
} from '../src/pages/admin-documents-data.js';

function makeDoc(id, status = 'READY', latestStatus = status, version = 1) {
  return {
    id,
    title: `Doc ${id}`,
    status,
    activeVersionId: status === 'READY' ? `${id}-v1` : null,
    activeVersion: status === 'READY' ? { id: `${id}-v1`, version: 1, status: 'READY' } : null,
    latestVersion: {
      id: `${id}-v${version}`,
      version,
      status: latestStatus,
      errorMessage: null,
      attemptCount: 1,
    },
    processingStage: null,
  };
}

test('status poll updates only the target pending row while preserving all other rows and total count', () => {
  const existing = Array.from({ length: 25 }, (_, i) => makeDoc(`doc-${i + 1}`));
  const newQueued = makeDoc('doc-26', 'QUEUED', 'QUEUED', 1);
  const list = [newQueued, ...existing];

  const unchangedRef = list[1];
  const updated = applyStatusPollUpdate(list, 'doc-26', {
    status: 'PROCESSING',
    activeVersionId: null,
    processingStage: 'extracting-pdf',
    latestVersion: {
      id: 'doc-26-v1',
      version: 1,
      status: 'PROCESSING',
      errorMessage: null,
      attemptCount: 1,
    },
  });

  assert.equal(updated.length, 26);
  assert.equal(updated[0].status, 'PROCESSING');
  assert.equal(updated[0].processingStage, 'extracting-pdf');
  assert.equal(updated[1], unchangedRef);
  assert.deepEqual(computeDocumentStats(updated), {
    total: 26,
    ready: 25,
    processing: 1,
    failed: 0,
  });
});

test('status poll transitions FAILED with error reason and handles active replacement swap cleanly', () => {
  const doc = makeDoc('doc-1', 'READY', 'PROCESSING', 2);
  const failed = applyStatusPollUpdate([doc], 'doc-1', {
    status: 'READY',
    activeVersionId: 'doc-1-v1',
    processingStage: null,
    latestVersion: {
      id: 'doc-1-v2',
      version: 2,
      status: 'FAILED',
      errorMessage: 'OCR timeout',
      attemptCount: 1,
    },
  });

  assert.equal(failed[0].status, 'READY');
  assert.equal(failed[0].latestVersion.status, 'FAILED');
  assert.equal(failed[0].latestVersion.errorMessage, 'OCR timeout');
  assert.equal(hasPendingDocumentState(failed[0]), false);

  const replacedDoc = {
    ...makeDoc('doc-1', 'READY', 'READY', 2),
    activeVersionId: 'doc-1-v2',
    activeVersion: { id: 'doc-1-v2', version: 2, status: 'READY' },
  };
  const swapped = applyStatusPollUpdate(failed, 'doc-1', null, replacedDoc);
  assert.equal(swapped[0].activeVersion.version, 2);
  assert.equal(upsertDocumentInList(swapped, makeDoc('doc-2'), { prepend: true }).length, 2);
  assert.equal(removeDocumentFromList(swapped, 'doc-1').length, 0);
});
