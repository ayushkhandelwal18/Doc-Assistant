import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.js';
import { roleHomePath } from './roleRoutes.js';

const navigationByRole = {
  ADMIN: [
    { to: '/admin', label: 'Overview', icon: 'grid', end: true },
    { to: '/packages', label: 'Packages', icon: 'layers' },
    { to: '/documents', label: 'Documents', icon: 'doc' },
    { to: '/admin/documents', label: 'Document management', icon: 'folder' },
    { to: '/admin/users', label: 'User management', icon: 'users' },
    { to: '/admin/feedback', label: 'Feedback', icon: 'check' },
    { to: '/chat', label: 'Chat assistant', icon: 'chat' },
  ],
  HEAD_OFFICE: [
    { to: '/head-office', label: 'Overview', icon: 'grid', end: true },
    { to: '/packages', label: 'Packages', icon: 'layers' },
    { to: '/documents', label: 'Documents', icon: 'doc' },
    { to: '/chat', label: 'Chat assistant', icon: 'chat' },
  ],
  ENGINEER: [
    { to: '/engineer', label: 'Overview', icon: 'grid', end: true },
    { to: '/packages', label: 'My packages', icon: 'layers' },
    { to: '/documents', label: 'Documents', icon: 'doc' },
    { to: '/chat', label: 'Chat assistant', icon: 'chat' },
  ],
};

function NavIcon({ name }) {
  switch (name) {
    case 'grid':
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="2.2" width="4.8" height="4.8" rx="1" stroke="currentColor" strokeWidth="1.4" />
          <rect x="2.2" y="9" width="4.8" height="4.8" rx="1" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="9" width="4.8" height="4.8" rx="1" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'layers':
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2.2 2.2 5.4 8 8.6l5.8-3.2L8 2.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="m2.2 8.2 5.8 3.2 5.8-3.2M2.2 10.9 8 14.1l5.8-3.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'folder':
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2 4.2a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.5h5.3A1.2 1.2 0 0 1 14 5.7v6.6a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 12.3V4.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'users':
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="6.2" cy="5.2" r="2.2" stroke="currentColor" strokeWidth="1.4" />
          <path d="M2.2 13.2a4 4 0 0 1 8 0" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M11 4.2a1.8 1.8 0 0 1 0 3.5M11.8 10a3.3 3.3 0 0 1 2.2 3.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'check':
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2" stroke="currentColor" strokeWidth="1.4" />
          <path d="m5.2 8.2 2 2 3.8-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'chat':
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 3.4A1.4 1.4 0 0 1 3.9 2h8.2a1.4 1.4 0 0 1 1.4 1.4v6.4a1.4 1.4 0 0 1-1.4 1.4H6.4L3 13.8v-2.6a1.4 1.4 0 0 1-.5-1.1V3.4Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 2.2h5.2L12.5 5.5v8.3H4V2.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M9 2.2v3.5h3.5M6 8.3h4.2M6 10.8h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
  }
}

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
  const location = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  const isChatRoute = location.pathname === '/chat';

  async function handleLogout() {
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch {
      navigate('/login', {
        replace: true,
        state: {
          notice: 'The server could not confirm sign-out. Try again when the API is available.',
        },
      });
    }
  }

  return (
    <div className={`workspace${navOpen ? ' is-nav-open' : ''}`}>
      {navOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setNavOpen(false)}
        />
      )}
      <aside className={`sidebar${navOpen ? ' is-open' : ''}`}>
        <div className="sidebar-header-row">
          <Link
            className="sidebar-brand"
            to={roleHomePath(user.role)}
            aria-label="InfraDocs home"
            onClick={() => setNavOpen(false)}
          >
            <BrandMark />
            <span>
              <strong>InfraDocs</strong>
              <small>Document intelligence</small>
            </span>
          </Link>
          <button
            type="button"
            className="sidebar-close-button"
            aria-label="Close workspace navigation"
            onClick={() => setNavOpen(false)}
          >
            ×
          </button>
        </div>

        <div className="sidebar-label">WORKSPACE</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navigationByRole[user.role].map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setNavOpen(false)}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              <span className="nav-icon">
                <NavIcon name={item.icon} />
              </span>
              <span>{item.label}</span>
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
          <div className="topbar-left">
            <button
              type="button"
              className="button button-quiet mobile-nav-toggle"
              aria-label="Open workspace navigation"
              aria-expanded={navOpen}
              onClick={() => setNavOpen((open) => !open)}
            >
              ☰ Menu
            </button>
            <div className="topbar-context">
              <span className="topbar-kicker">INFRASTRUCTURE DOCUMENT INTELLIGENCE</span>
              <span className="topbar-role">{roleLabels[user.role]} workspace</span>
            </div>
          </div>
          <div className="topbar-actions">
            {user.isDemoAccount && <span className="demo-badge">Development demo</span>}
            <button className="button button-quiet" type="button" onClick={handleLogout}>
              Sign out
            </button>
          </div>
        </header>
        <main className={`page-content${isChatRoute ? ' page-content-chat' : ''}`}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
