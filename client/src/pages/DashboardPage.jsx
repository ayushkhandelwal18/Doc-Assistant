import { useAuth } from '../auth/useAuth.js';
import { useApiResource } from '../hooks/useApiResource.js';

const dashboardCopy = {
  ADMIN: {
    eyebrow: 'ADMINISTRATOR OVERVIEW',
    title: 'Your project workspace, at a glance.',
    description: 'Manage access and keep the project library organized across teams.',
  },
  HEAD_OFFICE: {
    eyebrow: 'HEAD OFFICE OVERVIEW',
    title: 'A clear view across every package.',
    description: 'Review project packages and the documents available across the organization.',
  },
  ENGINEER: {
    eyebrow: 'ENGINEER OVERVIEW',
    title: 'Your assigned work, in one place.',
    description: 'Open your assigned packages and review the project documents you can access.',
  },
};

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
        <div className="welcome-seal" aria-hidden="true">
          <span>IF</span>
          <small>DOCS</small>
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
          <p className="eyebrow">WORKSPACE ACCESS</p>
          <h2>Built around your role</h2>
        </div>
      </section>

      <section className="access-panel">
        <span className="access-icon" aria-hidden="true">↗</span>
        <div>
          <h3>{user.role === 'ENGINEER' ? 'Package-scoped access' : 'Organization-wide access'}</h3>
          <p>
            {user.role === 'ENGINEER'
              ? 'Document and package results are filtered on the server to match your assignments.'
              : 'Your role can view packages and documents across the organization.'}
          </p>
        </div>
        {user.isDemoAccount && <span className="demo-badge">Development demo account</span>}
      </section>
    </div>
  );
}
