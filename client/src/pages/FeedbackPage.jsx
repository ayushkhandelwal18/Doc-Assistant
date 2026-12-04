import { useApiResource } from '../hooks/useApiResource.js';

export default function FeedbackPage() {
  const { data, loading, error } = useApiResource('/admin/feedback');
  const { data: evaluationData, loading: evaluationLoading, error: evaluationError } = useApiResource('/admin/evaluations');
  const feedback = data?.feedback ?? [];
  const evaluation = evaluationData?.evaluation;
  const metrics = evaluation?.metrics ?? {};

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
                <tr><th>Feedback</th><th>Rating</th><th>Submitted by</th><th>Conversation / document</th><th>Answer</th><th>Date</th></tr>
              </thead>
              <tbody>
                {feedback.map((item) => (
                  <tr key={item.id}>
                    <td>{item.comment || '—'}</td>
                    <td>{item.rating ?? '—'}</td>
                    <td>{item.user.fullName}</td>
                    <td>{item.conversation?.title || item.document?.title || 'Workspace feedback'}</td>
                    <td>{item.message?.content || '—'}</td>
                    <td>{new Date(item.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="data-panel evaluation-report">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">GROUNDED RAG QUALITY</p>
            <h2>Evaluation report</h2>
          </div>
          {evaluation && (
            <span className="count-chip">
              {evaluation.evaluatedCases}/{evaluation.totalCases} evaluated
            </span>
          )}
        </div>
        {evaluationLoading && <p className="state-message">Loading evaluation results…</p>}
        {!evaluationLoading && evaluationError && (
          <p className="state-message state-error" role="alert">{evaluationError}</p>
        )}
        {!evaluationLoading && !evaluationError && evaluation && (
          <>
            <p className="state-message">
              {evaluation.pendingHumanAnnotation} cases need document-grounded human annotation.
              {evaluation.liveGeminiConfigured
                ? ' A Gemini key is configured; this report records only evaluations actually run.'
                : ' Gemini is not configured; no live generation was attempted.'}
            </p>
            <div className="eval-summary-bar" aria-label="Evaluation metric highlights">
              {Object.entries(metrics).map(([name, value]) => {
                const percent = value === null ? null : Math.round(value * 100);
                return (
                  <div className="eval-metric-tile" key={name}>
                    <span>{name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}</span>
                    <strong>{percent === null ? 'N/A' : `${percent}%`}</strong>
                    <div className="eval-progress-track" aria-hidden="true">
                      <div className="eval-progress-fill" style={{ width: `${percent ?? 0}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>Metric</th><th>Score</th></tr>
                </thead>
                <tbody>
                  {Object.entries(metrics).map(([name, value]) => (
                    <tr key={name}>
                      <td>{name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}</td>
                      <td>{value === null ? 'Not evaluated' : `${Math.round(value * 100)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
