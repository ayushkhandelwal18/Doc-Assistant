import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { API_BASE_URL, apiRequest } from '../lib/api.js';
import { useApiResource } from '../hooks/useApiResource.js';
import {
  applyStatusPollUpdate,
  computeDocumentStats,
  hasPendingDocumentState,
  removeDocumentFromList,
  upsertDocumentInList,
} from './admin-documents-data.js';
const documentTypes = [
  'CONTRACT',
  'TECHNICAL_SPECIFICATION',
  'QUALITY_MANUAL',
  'CIRCULAR',
  'MOM',
  'OTHER',
];

const stageLabels = {
  starting: 'Starting indexing…',
  'waiting-for-slot': 'Queued for available indexing slot…',
  'extracting-pdf': 'Extracting PDF text & OCR…',
  'embedding-indexing': 'Generating embeddings & indexing…',
  activating: 'Activating indexed version…',
};

const blankForm = {
  title: '',
  type: 'OTHER',
  documentNumber: '',
  issueDate: '',
  effectiveDate: '',
  packageCodes: [],
  allPackages: false,
  isEvaluationFixture: false,
  description: '',
  amendsDocumentId: '',
  targetClauseNumber: '',
  amendmentDescription: '',
};

function packageNames(document) {
  if (document.isGlobal) return 'All Packages';
  return document.packages?.length
    ? document.packages.map(({ code }) => code).join(', ')
    : 'No package assigned';
}

function dateInputValue(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : '';
}

function documentFormValue(document) {
  return {
    title: document.title,
    type: document.type,
    documentNumber: document.documentNumber ?? '',
    issueDate: dateInputValue(document.issueDate),
    effectiveDate: dateInputValue(document.effectiveDate),
    packageCodes: document.packages?.map(({ code }) => code) ?? [],
    allPackages: document.isGlobal,
    isEvaluationFixture: Boolean(document.isEvaluationFixture),
    description: document.description ?? '',
    amendsDocumentId: document.amendsDocumentId ?? '',
    targetClauseNumber: document.targetClauseNumber ?? '',
    amendmentDescription: document.amendmentDescription ?? '',
  };
}

function makeMetadata(form) {
  return {
    ...form,
    documentNumber: form.documentNumber || null,
    description: form.description || null,
    issueDate: form.issueDate || null,
    effectiveDate: form.effectiveDate || null,
    isEvaluationFixture: Boolean(form.isEvaluationFixture),
    amendsDocumentId: form.type === 'CIRCULAR' ? form.amendsDocumentId || null : null,
    targetClauseNumber: form.type === 'CIRCULAR' ? form.targetClauseNumber || null : null,
    amendmentDescription: form.type === 'CIRCULAR' ? form.amendmentDescription || null : null,
  };
}

function ScopeFields({ form, packages, onChange }) {
  return (
    <>
      <label className="document-global-toggle">
        <input
          type="checkbox"
          checked={form.allPackages}
          onChange={(event) => onChange({
            ...form,
            allPackages: event.target.checked,
            packageCodes: event.target.checked ? [] : form.packageCodes,
          })}
        />
        All Packages
      </label>
      <label>
        {form.type === 'MOM' ? 'MOM package restrictions' : 'Package access'}
        <select
          multiple
          value={form.packageCodes}
          disabled={form.allPackages}
          onChange={(event) => onChange({
            ...form,
            packageCodes: Array.from(event.target.selectedOptions, (option) => option.value),
          })}
        >
          {packages.map((packageRecord) => (
            <option key={packageRecord.id} value={packageRecord.code}>
              {packageRecord.code} — {packageRecord.name}
            </option>
          ))}
        </select>
        <small className="field-hint">
          {form.allPackages
            ? 'This document is explicitly visible to every signed-in role.'
            : 'Use Ctrl to select multiple packages. Engineers only see assigned packages.'}
        </small>
      </label>
      <label className="document-global-toggle">
        <input
          type="checkbox"
          checked={Boolean(form.isEvaluationFixture)}
          onChange={(event) => onChange({
            ...form,
            isEvaluationFixture: event.target.checked,
          })}
        />
        Evaluation-only fixture (exclude from normal chat retrieval)
      </label>
    </>
  );
}

function MetadataFields({ form, onChange, packages, documents, fileRequired = false }) {
  function update(field, value) {
    onChange({ ...form, [field]: value });
  }

  return (
    <>
      {fileRequired && (
        <label>
          PDF file
          <input name="file" type="file" accept=".pdf,application/pdf" required />
        </label>
      )}
      <div className="form-grid form-grid-two">
        <label>
          Document title
          <input
            value={form.title}
            maxLength="200"
            onChange={(event) => update('title', event.target.value)}
            required
          />
        </label>
        <label>
          Document type
          <select value={form.type} onChange={(event) => update('type', event.target.value)} required>
            {documentTypes.map((type) => (
              <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>
            ))}
          </select>
        </label>
        <label>
          Document number / reference
          <input
            value={form.documentNumber}
            maxLength="128"
            onChange={(event) => update('documentNumber', event.target.value)}
          />
        </label>
        <label>
          Issue date
          <input type="date" value={form.issueDate} onChange={(event) => update('issueDate', event.target.value)} />
        </label>
        <label>
          Effective date
          <input
            type="date"
            value={form.effectiveDate}
            onChange={(event) => update('effectiveDate', event.target.value)}
          />
        </label>
        <ScopeFields form={form} packages={packages} onChange={onChange} />
        <label className="document-form-wide">
          Description
          <textarea
            value={form.description}
            maxLength="5000"
            rows="3"
            onChange={(event) => update('description', event.target.value)}
          />
        </label>
        {form.type === 'CIRCULAR' && (
          <>
            <label>
              Document being amended
              <select
                value={form.amendsDocumentId}
                onChange={(event) => update('amendsDocumentId', event.target.value)}
                required
              >
                <option value="">Select an existing document</option>
                {documents.filter((document) => document.type !== 'CIRCULAR').map((document) => (
                  <option key={document.id} value={document.id}>
                    {document.documentNumber ? `${document.documentNumber} — ` : ''}{document.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Target clause number
              <input
                value={form.targetClauseNumber}
                maxLength="100"
                onChange={(event) => update('targetClauseNumber', event.target.value)}
                required
              />
            </label>
            <label className="document-form-wide">
              Amendment description
              <textarea
                value={form.amendmentDescription}
                maxLength="5000"
                rows="3"
                onChange={(event) => update('amendmentDescription', event.target.value)}
                required
              />
            </label>
          </>
        )}
      </div>
    </>
  );
}

export default function AdminDocumentsPage() {
  const [form, setForm] = useState(blankForm);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [documents, setDocuments] = useState([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [pollWarning, setPollWarning] = useState('');
  const [startingDocumentIds, setStartingDocumentIds] = useState(() => new Set());
  const [editingDocument, setEditingDocument] = useState(null);
  const [editForm, setEditForm] = useState(blankForm);
  const [savingEdit, setSavingEdit] = useState(false);
  const [details, setDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const mutationEpochRef = useRef(0);
  const documentsRef = useRef([]);
  const { data: packageData, loading: packagesLoading, error: packagesError } = useApiResource('/packages');
  const packages = packageData?.packages ?? [];
  const stats = useMemo(() => computeDocumentStats(documents), [documents]);
  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    return documents.filter((document) => {
      const effectiveStatus = document.latestVersion?.status ?? document.status;
      if (statusFilter !== 'ALL' && document.status !== statusFilter && effectiveStatus !== statusFilter) {
        return false;
      }
      if (!query) return true;
      const haystack = `${document.title} ${document.documentNumber ?? ''} ${document.type} ${packageNames(document)}`.toLocaleLowerCase();
      return haystack.includes(query);
    });
  }, [documents, searchQuery, statusFilter]);
  const pendingIdsKey = useMemo(
    () => documents.filter(hasPendingDocumentState).map((document) => document.id).join(','),
    [documents],
  );

  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);

  useEffect(() => {
    const controller = new AbortController();
    const epochAtStart = mutationEpochRef.current;

    apiRequest('/documents', { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted || mutationEpochRef.current !== epochAtStart) return;
        setDocuments(result?.documents ?? []);
        setLoadError('');
        setInitialLoading(false);
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return;
        setLoadError(requestError.message);
        setInitialLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!pendingIdsKey) return undefined;
    const pendingIds = pendingIdsKey.split(',').filter(Boolean);
    if (!pendingIds.length) return undefined;

    const controller = new AbortController();
    let timerId = null;
    let cancelled = false;

    async function pollPendingStatuses() {
      if (cancelled || controller.signal.aborted) return;
      const epochAtStart = mutationEpochRef.current;
      let hadError = false;

      try {
        for (const documentId of pendingIds) {
          if (cancelled || controller.signal.aborted || mutationEpochRef.current !== epochAtStart) {
            return;
          }

          try {
            const statusPayload = await apiRequest(`/documents/${documentId}/status`, {
              signal: controller.signal,
            });
            if (cancelled || controller.signal.aborted || mutationEpochRef.current !== epochAtStart) {
              return;
            }

            const existingDoc = documentsRef.current.find((entry) => entry.id === documentId);
            const activeVersionChanged = Boolean(
              statusPayload?.activeVersionId
              && statusPayload.activeVersionId !== existingDoc?.activeVersionId,
            );
            const missingActiveVersionObject = Boolean(
              statusPayload?.status === 'READY'
              && statusPayload?.activeVersionId
              && !existingDoc?.activeVersion,
            );

            let fullDocument = null;
            if (activeVersionChanged || missingActiveVersionObject) {
              try {
                const detailResult = await apiRequest(`/documents/${documentId}`, {
                  signal: controller.signal,
                });
                fullDocument = detailResult?.document ?? null;
              } catch {
                // Keep status update even if full detail refresh fails transiently
              }
            }

            if (cancelled || controller.signal.aborted || mutationEpochRef.current !== epochAtStart) {
              return;
            }
            setDocuments((previous) => (
              applyStatusPollUpdate(previous, documentId, statusPayload, fullDocument)
            ));
          } catch (requestError) {
            if (controller.signal.aborted || requestError?.name === 'AbortError') return;
            hadError = true;
          }
        }
        if (!cancelled && !controller.signal.aborted) {
          setPollWarning(
            hadError ? 'Unable to refresh live indexing status. Retrying in the background.' : '',
          );
        }
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          timerId = window.setTimeout(pollPendingStatuses, 2500);
        }
      }
    }

    timerId = window.setTimeout(pollPendingStatuses, 2500);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
    };
  }, [pendingIdsKey]);

  async function handleUpload(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const file = formElement.elements.namedItem('file')?.files?.[0];
    if (!file) {
      setUploadError('Choose a PDF file before uploading.');
      return;
    }

    setUploading(true);
    setUploadError('');
    setNotice('');
    const upload = new FormData();
    upload.set('file', file);
    upload.set('metadata', JSON.stringify(makeMetadata(form)));

    try {
      const result = await apiRequest('/documents/upload', { method: 'POST', body: upload });
      mutationEpochRef.current += 1;
      if (result?.document) {
        setDocuments((previous) => upsertDocumentInList(previous, result.document, { prepend: true }));
      }
      setForm(blankForm);
      formElement.reset();
      setPollWarning('');
      setNotice('PDF uploaded with QUEUED status. Click "Process / Start Indexing" to extract and index it.');
    } catch (requestError) {
      setUploadError(requestError.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleProcess(document) {
    if (startingDocumentIds.has(document.id)) return;
    setActionError('');
    setNotice('');
    setStartingDocumentIds((previous) => {
      const next = new Set(previous);
      next.add(document.id);
      return next;
    });

    try {
      const result = await apiRequest(`/documents/${document.id}/process`, { method: 'POST' });
      mutationEpochRef.current += 1;
      if (result?.document) {
        setDocuments((previous) => upsertDocumentInList(previous, result.document));
      }
      setPollWarning('');
      setNotice(
        result?.queuedForSlot
          ? `“${document.title}” is waiting for the next available indexing slot.`
          : `Indexing started for “${document.title}”.`,
      );
    } catch (requestError) {
      setActionError(requestError.message);
    } finally {
      setStartingDocumentIds((previous) => {
        const next = new Set(previous);
        next.delete(document.id);
        return next;
      });
    }
  }

  async function handleReplace(document, file) {
    if (!file) return;
    setActionError('');
    setNotice('');
    const replacement = new FormData();
    replacement.set('file', file);
    try {
      const result = await apiRequest(`/documents/${document.id}/replace`, {
        method: 'POST',
        body: replacement,
      });
      mutationEpochRef.current += 1;
      if (result?.document) {
        setDocuments((previous) => upsertDocumentInList(previous, result.document));
      }
      setPollWarning('');
      setNotice(
        `Replacement uploaded for “${document.title}”. Click "Process / Start Indexing" to index it; the active version remains live until indexing succeeds.`,
      );
    } catch (requestError) {
      setActionError(requestError.message);
    }
  }

  async function handleDelete(document) {
    if (!window.confirm(`Remove “${document.title}” from the document library?`)) return;
    setActionError('');
    setNotice('');
    try {
      await apiRequest(`/documents/${document.id}`, { method: 'DELETE' });
      mutationEpochRef.current += 1;
      setDocuments((previous) => removeDocumentFromList(previous, document.id));
      setNotice(`“${document.title}” was removed from active access.`);
      if (details?.document.id === document.id) setDetails(null);
    } catch (requestError) {
      setActionError(requestError.message);
    }
  }

  async function showDetails(document) {
    setDetailsLoading(true);
    setDetailsError('');
    setDetails(null);
    try {
      const [documentResult, versionResult] = await Promise.all([
        apiRequest(`/documents/${document.id}`),
        apiRequest(`/documents/${document.id}/versions`),
      ]);
      setDetails({ document: documentResult.document, versions: versionResult.versions });
    } catch (requestError) {
      setDetailsError(requestError.message);
    } finally {
      setDetailsLoading(false);
    }
  }

  function startEditing(document) {
    setEditingDocument(document);
    setEditForm(documentFormValue(document));
    setActionError('');
    setNotice('');
  }

  async function saveEdit(event) {
    event.preventDefault();
    setSavingEdit(true);
    setActionError('');
    setNotice('');
    try {
      const result = await apiRequest(`/documents/${editingDocument.id}`, {
        method: 'PATCH',
        body: makeMetadata(editForm),
      });
      mutationEpochRef.current += 1;
      if (result?.document) {
        setDocuments((previous) => upsertDocumentInList(previous, result.document));
      }
      setEditingDocument(null);
      setNotice('Document details updated.');
    } catch (requestError) {
      setActionError(requestError.message);
    } finally {
      setSavingEdit(false);
    }
  }

  function renderMetadataForm(currentForm, onChange, required) {
    return (
      <MetadataFields
        form={currentForm}
        onChange={onChange}
        packages={packages}
        documents={documents}
        fileRequired={required}
      />
    );
  }

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">ADMIN DOCUMENT CONTROL</p>
          <h1>Document management</h1>
          <p>Upload, version, and monitor project PDFs. New versions only become active after indexing succeeds.</p>
        </div>
        <span className="admin-badge">ADMIN ONLY</span>
      </section>

      <section className="document-stat-grid" aria-label="Document processing summary">
        <article><span>Total documents</span><strong>{initialLoading ? '—' : stats.total}</strong></article>
        <article><span>Ready</span><strong>{initialLoading ? '—' : stats.ready}</strong></article>
        <article><span>Processing</span><strong>{initialLoading ? '—' : stats.processing}</strong></article>
        <article><span>Failed</span><strong>{initialLoading ? '—' : stats.failed}</strong></article>
      </section>

      <form className="inline-create-form document-upload-form" onSubmit={handleUpload}>
        <div className="form-section-title">
          <div>
            <span className="eyebrow">NEW DOCUMENT</span>
            <h2>Upload a PDF</h2>
          </div>
          <span className="admin-badge">PRIVATE STORAGE</span>
        </div>
        {packagesLoading && <p className="state-message">Loading packages…</p>}
        {packagesError && <p className="inline-error" role="alert">{packagesError}</p>}
        {!packagesLoading && !packagesError && renderMetadataForm(form, setForm, true)}
        {uploadError && <p className="inline-error" role="alert">{uploadError}</p>}
        {notice && <p className="inline-success" role="status">{notice}</p>}
        <button className="button button-primary" disabled={uploading || packagesLoading || Boolean(packagesError)}>
          {uploading ? 'Uploading…' : 'Upload and queue processing'}
        </button>
      </form>

      {actionError && <p className="inline-error" role="alert">{actionError}</p>}
      {pollWarning && <p className="inline-error" role="status">{pollWarning}</p>}

      <section className="data-panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">DOCUMENT LIBRARY</span>
            <h2>Project documents</h2>
          </div>
          <div className="panel-heading-controls">
            {documents.length > 0 && (
              <>
                <input
                  type="search"
                  className="filter-input"
                  placeholder="Search title, reference, or package…"
                  aria-label="Filter admin documents"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
                <select
                  className="filter-select"
                  aria-label="Filter admin documents by status"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  <option value="ALL">All statuses</option>
                  <option value="READY">Ready</option>
                  <option value="QUEUED">Queued</option>
                  <option value="PROCESSING">Processing</option>
                  <option value="FAILED">Failed</option>
                </select>
              </>
            )}
            <span className="count-chip">{stats.total} documents</span>
          </div>
        </div>
        {initialLoading && <p className="state-message">Loading documents…</p>}
        {!initialLoading && loadError && documents.length === 0 && (
          <p className="state-message state-error" role="alert">{loadError}</p>
        )}
        {!initialLoading && !loadError && documents.length === 0 && (
          <div className="empty-state">
            <span className="empty-state-icon" aria-hidden="true">▤</span>
            <h2>No documents uploaded</h2>
            <p>Upload a project PDF above. Its extraction and indexing status will appear here.</p>
          </div>
        )}
        {!initialLoading && documents.length > 0 && filteredDocuments.length === 0 && (
          <div className="empty-state">
            <h2>No matching documents</h2>
            <p>Adjust your search term or status filter to view documents.</p>
          </div>
        )}
        {!initialLoading && filteredDocuments.length > 0 && (
          <div className="table-scroll">
            <table className="document-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Type</th>
                  <th>Package</th>
                  <th>Effective date</th>
                  <th>Status</th>
                  <th>Version</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDocuments.map((document) => {
                  const latestStatus = document.latestVersion?.status ?? document.status;
                  const hasInactivePendingVersion = Boolean(
                    document.status === 'READY'
                    && document.latestVersion
                    && document.latestVersion.id !== document.activeVersion?.id
                    && ['QUEUED', 'PROCESSING', 'FAILED'].includes(document.latestVersion.status),
                  );
                  const isProcessingNow = latestStatus === 'PROCESSING' || startingDocumentIds.has(document.id);
                  const canStartProcess = ['QUEUED', 'FAILED'].includes(latestStatus)
                    && document.latestVersion?.id !== document.activeVersion?.id;
                  const stageText = document.processingStage
                    ? (stageLabels[document.processingStage] ?? 'Indexing in progress…')
                    : (isProcessingNow ? 'Indexing in progress…' : null);

                  return (
                  <Fragment key={document.id}>
                    <tr>
                      <td>
                        <div className="document-title-cell">
                          <strong>{document.title}</strong>
                          {document.isEvaluationFixture && (
                            <span className="status-tag status-evaluation">Evaluation fixture</span>
                          )}
                          {!document.isEvaluationFixture && document.isDummyContent && (
                            <span
                              className="status-tag status-dummy"
                              title="Title or description uses dummy/test naming. Mark as Evaluation-only fixture to isolate from normal chat."
                            >
                              Test / Dummy label
                            </span>
                          )}
                        </div>
                        {document.documentNumber && <small>{document.documentNumber}</small>}
                      </td>
                      <td>{document.type.replaceAll('_', ' ')}</td>
                      <td>{packageNames(document)}</td>
                      <td>{document.effectiveDate ? dateInputValue(document.effectiveDate) : '—'}</td>
                      <td>
                        <div className="document-status-stack">
                          <span className={`status-tag status-${document.status.toLowerCase()}`}>
                            {document.status}
                          </span>
                          {hasInactivePendingVersion && (
                            <span className={`status-tag status-${latestStatus.toLowerCase()}`}>
                              v{document.latestVersion.version}: {latestStatus}
                            </span>
                          )}
                          {stageText && (
                            <span className="document-progress-note" role="status">
                              <span className="loading-mark loading-mark-inline" aria-hidden="true" />
                              {stageText}
                            </span>
                          )}
                        </div>
                        {document.latestVersion?.errorMessage && (
                          <small className="document-error-detail">{document.latestVersion.errorMessage}</small>
                        )}
                      </td>
                      <td>{document.activeVersion ? `v${document.activeVersion.version}` : '—'}</td>
                      <td>
                        <div className="document-actions">
                          {(canStartProcess || isProcessingNow) && (
                            <button
                              className="button button-primary"
                              type="button"
                              disabled={isProcessingNow}
                              onClick={() => handleProcess(document)}
                            >
                              {isProcessingNow ? 'Processing…' : 'Process / Start Indexing'}
                            </button>
                          )}
                          <button className="button button-quiet" type="button" onClick={() => showDetails(document)}>
                            Details
                          </button>
                          <button className="button button-quiet" type="button" onClick={() => startEditing(document)}>
                            Edit
                          </button>
                          <label className="button button-quiet document-file-label" htmlFor={`replace-${document.id}`}>
                            Replace PDF
                          </label>
                          <input
                            id={`replace-${document.id}`}
                            className="document-file-input"
                            type="file"
                            accept=".pdf,application/pdf"
                            aria-label={`Replace PDF for ${document.title}`}
                            onChange={(event) => {
                              const replacementFile = event.target.files?.[0];
                              handleReplace(document, replacementFile);
                              event.target.value = '';
                            }}
                          />
                          {document.activeVersion && (
                            <a
                              className="button button-quiet"
                              href={`${API_BASE_URL}/documents/${document.id}/download`}
                            >
                              Download
                            </a>
                          )}
                          <button
                            className="button button-danger"
                            type="button"
                            onClick={() => handleDelete(document)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                    {editingDocument?.id === document.id && (
                      <tr>
                        <td colSpan="7">
                          <form className="document-edit-form" onSubmit={saveEdit}>
                            <div className="form-section-title">
                              <div>
                                <span className="eyebrow">EDIT METADATA</span>
                                <h2>{document.title}</h2>
                              </div>
                              <button
                                className="button button-quiet"
                                type="button"
                                onClick={() => setEditingDocument(null)}
                              >
                                Cancel
                              </button>
                            </div>
                            {renderMetadataForm(editForm, setEditForm, false)}
                            <button className="button button-primary" disabled={savingEdit}>
                              {savingEdit ? 'Saving…' : 'Save document details'}
                            </button>
                          </form>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {detailsLoading && <p className="state-message">Loading document details…</p>}
      {detailsError && <p className="state-message state-error" role="alert">{detailsError}</p>}
      {details && (
        <section className="data-panel document-details-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">DOCUMENT DETAILS</span>
              <h2>{details.document.title}</h2>
            </div>
            <button className="button button-quiet" type="button" onClick={() => setDetails(null)}>Close</button>
          </div>
          <dl className="document-detail-grid">
            <div><dt>Reference</dt><dd>{details.document.documentNumber || '—'}</dd></div>
            <div><dt>Type</dt><dd>{details.document.type.replaceAll('_', ' ')}</dd></div>
            <div><dt>Package</dt><dd>{packageNames(details.document)}</dd></div>
            <div><dt>Issue date</dt><dd>{details.document.issueDate ? dateInputValue(details.document.issueDate) : '—'}</dd></div>
            <div><dt>Effective date</dt><dd>{details.document.effectiveDate ? dateInputValue(details.document.effectiveDate) : '—'}</dd></div>
            <div><dt>Description</dt><dd>{details.document.description || '—'}</dd></div>
            {details.document.type === 'CIRCULAR' && (
              <>
                <div><dt>Amends</dt><dd>{details.document.amendsDocument?.title || 'Restricted or unavailable target'}</dd></div>
                <div><dt>Target clause</dt><dd>{details.document.targetClauseNumber || '—'}</dd></div>
                <div><dt>Amendment</dt><dd>{details.document.amendmentDescription || '—'}</dd></div>
              </>
            )}
          </dl>
          <div className="document-version-list">
            <h3>Version history</h3>
            {details.versions.map((version) => (
              <div className="document-version-item" key={version.id}>
                <strong>Version {version.version}</strong>
                <span className={`status-tag status-${version.status.toLowerCase()}`}>
                  {version.isActive ? 'ACTIVE · ' : ''}{version.status}
                </span>
                <span>{version.attemptCount} processing attempt{version.attemptCount === 1 ? '' : 's'}</span>
                {version.errorMessage && <p className="document-error-detail">{version.errorMessage}</p>}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
