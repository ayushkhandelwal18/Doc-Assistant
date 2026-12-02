import { useApiResource } from '../hooks/useApiResource.js';

export default function DocumentsPage() {
  const { data, loading, error } = useApiResource('/documents');
  const documents = data?.documents ?? [];

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">PROJECT LIBRARY</p>
          <h1>Documents</h1>
          <p>Only documents allowed by your role and package assignments are shown.</p>
        </div>
        <span className="count-chip">{documents.length} {documents.length === 1 ? 'document' : 'documents'}</span>
      </section>

      <section className="data-panel">
        {loading && <p className="state-message">Loading documents…</p>}
        {!loading && error && <p className="state-message state-error" role="alert">{error}</p>}
        {!loading && !error && documents.length === 0 && (
          <div className="empty-state">
            <span className="empty-state-icon" aria-hidden="true">▤</span>
            <h2>No documents yet</h2>
            <p>Documents will appear here when an administrator adds them to a project package.</p>
          </div>
        )}
        {!loading && !error && documents.length > 0 && (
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
                {documents.map((document) => (
                  <tr key={document.id}>
                    <td>
                      <div className="document-title-cell">
                        <strong>{document.title}</strong>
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
    </div>
  );
}
