import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.js';
import { roleHomePath } from './roleRoutes.js';

const navigationByRole = {
  ADMIN: [
    { to: '/admin', label: 'Overview', end: true },
    { to: '/packages', label: 'Packages' },
    { to: '/documents', label: 'Documents' },
    { to: '/admin/users', label: 'User management' },
    { to: '/admin/feedback', label: 'Feedback' },
  ],
  HEAD_OFFICE: [
    { to: '/head-office', label: 'Overview', end: true },
    { to: '/packages', label: 'Packages' },
    { to: '/documents', label: 'Documents' },
  ],
  ENGINEER: [
    { to: '/engineer', label: 'Overview', end: true },
    { to: '/packages', label: 'My packages' },
    { to: '/documents', label: 'Documents' },
  ],
};

const roleLabels = {
  ADMIN: 'Administrator',
  HEAD_OFFICE: 'Head Office',
  ENGINEER: 'Project Engineer',
};

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none">
        <path d="M7 5.5h11l7 7V26H7V5.5Z" />
        <path d="M18 5.5v7h7M11 17h10M11 21h7" />
      </svg>
    </span>
  );
}

export default function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    try {
      await logout();
    } finally {
      navigate('/login', { replace: true });
    }
  }

  return (
    <div className="workspace">
      <aside className="sidebar">
        <Link className="sidebar-brand" to={roleHomePath(user.role)} aria-label="InfraDocs home">
          <BrandMark />
          <span>
            <strong>InfraDocs</strong>
            <small>Document intelligence</small>
          </span>
        </Link>

        <div className="sidebar-label">WORKSPACE</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navigationByRole[user.role].map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              <span className="nav-indicator" aria-hidden="true" />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="workspace-note">
            <span className="status-dot" />
            <span>Development workspace</span>
          </div>
          <div className="sidebar-user">
            <span className="avatar">{user.fullName.slice(0, 1).toUpperCase()}</span>
            <span className="sidebar-user-copy">
              <strong>{user.fullName}</strong>
              <small>{roleLabels[user.role]}</small>
            </span>
          </div>
        </div>
      </aside>

      <div className="workspace-main">
        <header className="topbar">
          <div className="topbar-context">
            <span className="topbar-kicker">INFRASTRUCTURE DOCUMENT INTELLIGENCE</span>
            <span className="topbar-role">{roleLabels[user.role]} workspace</span>
          </div>
          <div className="topbar-actions">
            {user.isDemoAccount && <span className="demo-badge">Development demo</span>}
            <button className="button button-quiet" type="button" onClick={handleLogout}>
              Sign out
            </button>
          </div>
        </header>
        <main className="page-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
