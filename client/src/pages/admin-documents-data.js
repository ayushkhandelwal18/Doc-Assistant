export function hasPendingDocumentState(document) {
  if (!document) return false;
  return (
    ['QUEUED', 'PROCESSING'].includes(document.status)
    || ['QUEUED', 'PROCESSING'].includes(document.latestVersion?.status)
  );
}

export function computeDocumentStats(documents = []) {
  return {
    total: documents.length,
    ready: documents.filter((document) => (
      document.status === 'READY'
      && document.activeVersion?.status === 'READY'
    )).length,
    processing: documents.filter((document) => (
      ['QUEUED', 'PROCESSING'].includes(document.latestVersion?.status)
    )).length,
    failed: documents.filter((document) => (
      document.latestVersion?.status === 'FAILED'
    )).length,
  };
}

export function upsertDocumentInList(documents, updatedDocument, { prepend = false } = {}) {
  if (!updatedDocument?.id) return documents;
  const index = documents.findIndex((entry) => entry.id === updatedDocument.id);
  if (index === -1) {
    return prepend ? [updatedDocument, ...documents] : [...documents, updatedDocument];
  }
  const next = documents.slice();
  next[index] = updatedDocument;
  return next;
}

export function removeDocumentFromList(documents, documentId) {
  return documents.filter((entry) => entry.id !== documentId);
}

export function applyStatusPollUpdate(documents, documentId, statusPayload, fullDocument = null) {
  if (fullDocument?.id === documentId) {
    return upsertDocumentInList(documents, fullDocument);
  }
  if (!statusPayload) return documents;

  let changed = false;
  const next = documents.map((document) => {
    if (document.id !== documentId) return document;

    const nextLatest = statusPayload.latestVersion ?? document.latestVersion;
    const nextStage = statusPayload.processingStage ?? null;
    const nextActiveId = statusPayload.activeVersionId ?? document.activeVersionId;

    const sameStatus = document.status === statusPayload.status
      && document.activeVersionId === nextActiveId
      && (document.processingStage ?? null) === nextStage
      && document.latestVersion?.id === nextLatest?.id
      && document.latestVersion?.status === nextLatest?.status
      && document.latestVersion?.version === nextLatest?.version
      && document.latestVersion?.errorMessage === nextLatest?.errorMessage
      && document.latestVersion?.attemptCount === nextLatest?.attemptCount;

    if (sameStatus) return document;

    changed = true;
    return {
      ...document,
      status: statusPayload.status,
      activeVersionId: nextActiveId,
      processingStage: nextStage,
      latestVersion: nextLatest,
    };
  });

  return changed ? next : documents;
}
