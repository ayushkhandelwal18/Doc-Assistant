import { Link } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.js';
import { useApiResource } from '../hooks/useApiResource.js';

const dashboardCopy = {
  ADMIN: {
    eyebrow: 'ADMINISTRATOR OVERVIEW',
    title: 'Your project workspace, at a glance.',
    description: 'Manage package access, index project PDFs, and review evaluation quality across teams.',
  },
  HEAD_OFFICE: {
    eyebrow: 'HEAD OFFICE OVERVIEW',
    title: 'A clear view across every package.',
    description: 'Review all project packages, preview documents, and query grounded engineering answers.',
  },
  ENGINEER: {
    eyebrow: 'ENGINEER OVERVIEW',
    title: 'Your assigned work, in one place.',
    description: 'Open your assigned packages, preview specifications, and ask citation-backed questions.',
  },
};

function ShieldIcon() {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" fill="none" aria-hidden="true">
      <path d="M10 2.5 3.8 5.2v4.6c0 4 2.7 6.8 6.2 7.8 3.5-1 6.2-3.8 6.2-7.8V5.2L10 2.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="m7.5 10 1.8 1.8 3.4-3.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MetricCard({ label, value, note, accent = false }) {
  return (
    <article className={`metric-card${accent ? ' metric-card-accent' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { data: packageData, loading: packagesLoading } = useApiResource('/packages');
  const { data: documentData, loading: documentsLoading } = useApiResource('/documents');
  const copy = dashboardCopy[user.role];
  const packageCount = packagesLoading ? '—' : packageData?.packages?.length ?? 0;
  const documentCount = documentsLoading ? '—' : documentData?.documents?.length ?? 0;

  return (
    <div className="page-stack">
      <section className="welcome-panel">
        <div>
          <p className="eyebrow eyebrow-teal">{copy.eyebrow}</p>
          <h1>{copy.title}</h1>
          <p>{copy.description}</p>
        </div>
        <div className="welcome-actions">
          <Link className="button button-primary" to="/chat">
            Open chat assistant <span aria-hidden="true">→</span>
          </Link>
          <Link className="button button-quiet" to="/documents">
            Browse documents
          </Link>
        </div>
      </section>

      <section className="metric-grid" aria-label="Workspace summary">
        <MetricCard
          label="Accessible packages"
          value={packageCount}
          note={user.role === 'ENGINEER' ? 'Assigned to your account' : 'Across the workspace'}
          accent
        />
        <MetricCard
          label="Available documents"
          value={documentCount}
          note="Visible under your access policy"
        />
        <MetricCard
          label="Your role"
          value={user.role === 'HEAD_OFFICE' ? 'Head Office' : user.role}
          note="Verified by the InfraDocs API"
        />
      </section>

      <section className="section-heading">
        <div>
          <p className="eyebrow">QUICK NAVIGATION</p>
          <h2>Workspace shortcuts</h2>
        </div>
      </section>

      <section className="quick-actions-grid" aria-label="Quick shortcuts">
        <Link className="quick-action-card" to="/chat">
          <div>
            <strong>Ask Chat Assistant</strong>
            <small>Cited answers with PDF page highlights</small>
          </div>
          <span aria-hidden="true">→</span>
        </Link>
        <Link className="quick-action-card" to="/documents">
          <div>
            <strong>Project Library</strong>
            <small>Click any document to open its PDF viewer</small>
          </div>
          <span aria-hidden="true">→</span>
        </Link>
        <Link className="quick-action-card" to="/packages">
          <div>
            <strong>{user.role === 'ENGINEER' ? 'My Packages' : 'Packages'}</strong>
            <small>Review package boundaries and assignments</small>
          </div>
          <span aria-hidden="true">→</span>
        </Link>
        {user.role === 'ADMIN' && (
          <Link className="quick-action-card" to="/admin/documents">
            <div>
              <strong>Document Management</strong>
              <small>Upload, replace, and trigger indexing</small>
            </div>
            <span aria-hidden="true">→</span>
          </Link>
        )}
      </section>

      <section className="access-panel">
        <span className="access-icon" aria-hidden="true"><ShieldIcon /></span>
        <div>
          <h3>{user.role === 'ENGINEER' ? 'Package-scoped access' : 'Organization-wide access'}</h3>
          <p>
            {user.role === 'ENGINEER'
              ? 'Document, retrieval, and chat queries are filtered on the server to match your assigned packages.'
              : 'Your role can view packages and documents across the organization.'}
          </p>
        </div>
        {user.isDemoAccount && <span className="demo-badge">Development demo account</span>}
      </section>
    </div>
  );
}
