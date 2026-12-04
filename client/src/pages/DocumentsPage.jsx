import { useMemo, useState } from 'react';
import PdfCitationModal from '../components/PdfCitationModal.jsx';
import { useApiResource } from '../hooks/useApiResource.js';

function DocumentPdfIcon() {
  return (
    <svg
      className="document-row-icon"
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5.5 2.75h6.1l3.65 3.65v10.85a1 1 0 0 1-1 1h-8.75a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M11.5 2.9v3.6h3.6M7.25 10.5h5.5M7.25 13.5h4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function DocumentsPage() {
  const { data, loading, error } = useApiResource('/documents');
  const [activeDocument, setActiveDocument] = useState(null);
  const [viewerError, setViewerError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const documents = useMemo(() => data?.documents ?? [], [data]);
  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    return documents.filter((document) => {
      if (statusFilter !== 'ALL' && document.status !== statusFilter) return false;
      if (!query) return true;
      const pkgText = document.isGlobal
        ? 'all packages'
        : (document.packages?.map(({ code }) => code).join(' ') || document.package?.code || '');
      const haystack = `${document.title} ${document.documentNumber ?? ''} ${document.type} ${pkgText}`.toLocaleLowerCase();
      return haystack.includes(query);
    });
  }, [documents, searchQuery, statusFilter]);

  function handleOpenDocument(document) {
    if (document.status !== 'READY') {
      setActiveDocument({
        documentTitle: document.title,
        pageNumber: 1,
        isDummyContent: Boolean(document.isDummyContent),
        isEvaluationFixture: Boolean(document.isEvaluationFixture),
      });
      setViewerError(
        `Unable to open "${document.title}" while document status is ${document.status}.`,
      );
      return;
    }

    setViewerError('');
    setActiveDocument({
      documentId: document.id,
      documentTitle: document.title,
      pageNumber: 1,
      pageStart: 1,
      pageEnd: 1,
      isDummyContent: Boolean(document.isDummyContent),
      isEvaluationFixture: Boolean(document.isEvaluationFixture),
    });
  }

  function handleCloseViewer() {
    setActiveDocument(null);
    setViewerError('');
  }

  function handleRowClick(event, document) {
    if (event.target.closest('button, a, input, select, textarea, [role="button"]')) {
      return;
    }
    handleOpenDocument(document);
  }

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">PROJECT LIBRARY</p>
          <h1>Documents</h1>
          <p>Only documents allowed by your role and package assignments are shown. Click any document to preview its PDF.</p>
        </div>
        <span className="count-chip">{documents.length} {documents.length === 1 ? 'document' : 'documents'}</span>
      </section>

      <section className="data-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">AVAILABLE FILES</p>
            <h2>Document library</h2>
          </div>
          {documents.length > 0 && (
            <div className="panel-heading-controls">
              <input
                type="search"
                className="filter-input"
                placeholder="Search title, reference, or package…"
                aria-label="Filter documents"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              <select
                className="filter-select"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="ALL">All statuses</option>
                <option value="READY">Ready</option>
                <option value="QUEUED">Queued</option>
                <option value="PROCESSING">Processing</option>
                <option value="FAILED">Failed</option>
              </select>
            </div>
          )}
        </div>
        {loading && <p className="state-message">Loading documents…</p>}
        {!loading && error && <p className="state-message state-error" role="alert">{error}</p>}
        {!loading && !error && documents.length === 0 && (
          <div className="empty-state">
            <span className="empty-state-icon" aria-hidden="true">▤</span>
            <h2>No documents yet</h2>
            <p>Documents will appear here when an administrator adds them to a project package.</p>
          </div>
        )}
        {!loading && !error && documents.length > 0 && filteredDocuments.length === 0 && (
          <div className="empty-state">
            <h2>No matching documents</h2>
            <p>Try clearing your search or status filter.</p>
          </div>
        )}
        {!loading && !error && filteredDocuments.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Package</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {filteredDocuments.map((document) => (
                  <tr
                    key={document.id}
                    className="document-row-clickable"
                    onClick={(event) => handleRowClick(event, document)}
                  >
                    <td>
                      <div className="document-title-cell">
                        <button
                          type="button"
                          className="document-name-button"
                          aria-label={`Open PDF for ${document.title}`}
                          onClick={() => handleOpenDocument(document)}
                        >
                          <DocumentPdfIcon />
                          <span className="document-name-text">{document.title}</span>
                        </button>
                        {document.isEvaluationFixture && (
                          <span className="status-tag status-evaluation">Evaluation fixture</span>
                        )}
                        {!document.isEvaluationFixture && document.isDummyContent && (
                          <span className="status-tag status-dummy">Test / Dummy</span>
                        )}
                      </div>
                    </td>
                    <td>{document.isGlobal ? 'All Packages' : document.packages?.map(({ code }) => code).join(', ') || document.package?.code || '—'}</td>
                    <td>{document.type.replaceAll('_', ' ')}</td>
                    <td><span className={`status-tag status-${document.status.toLowerCase()}`}>{document.status}</span></td>
                    <td>{new Date(document.updatedAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PdfCitationModal
        citation={activeDocument}
        viewerError={viewerError}
        onClose={handleCloseViewer}
      />
    </div>
  );
}
