import { useApiResource } from '../hooks/useApiResource.js';

export default function FeedbackPage() {
  const { data, loading, error } = useApiResource('/admin/feedback');
  const feedback = data?.feedback ?? [];

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">QUALITY &amp; REVIEW</p>
          <h1>Feedback</h1>
          <p>Administrator-only view of feedback submitted in the workspace.</p>
        </div>
        <span className="admin-badge">ADMIN ONLY</span>
      </section>
      <section className="data-panel">
        {loading && <p className="state-message">Loading feedback…</p>}
        {!loading && error && <p className="state-message state-error" role="alert">{error}</p>}
        {!loading && !error && feedback.length === 0 && (
          <div className="empty-state">
            <span className="empty-state-icon" aria-hidden="true">✳</span>
            <h2>No feedback yet</h2>
            <p>Submitted feedback will appear here for administrators.</p>
          </div>
        )}
        {!loading && !error && feedback.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>Comment</th><th>Rating</th><th>Submitted by</th><th>Document</th><th>Date</th></tr>
              </thead>
              <tbody>
                {feedback.map((item) => (
                  <tr key={item.id}>
                    <td>{item.comment || '—'}</td>
                    <td>{item.rating ?? '—'}</td>
                    <td>{item.user.fullName}</td>
                    <td>{item.document?.title || 'Workspace feedback'}</td>
                    <td>{new Date(item.createdAt).toLocaleDateString()}</td>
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
