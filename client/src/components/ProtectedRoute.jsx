import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.js';
import { roleHomePath } from './roleRoutes.js';

function LoadingSession() {
  return (
    <main className="session-loading" aria-live="polite">
      <span className="loading-mark" aria-hidden="true" />
      <p>Loading your secure workspace…</p>
    </main>
  );
}

export function RequireAuth() {
  const { user, ready } = useAuth();
  const location = useLocation();

  if (!ready) return <LoadingSession />;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;

  return <Outlet />;
}

export function RequireRole({ roles, children }) {
  const { user } = useAuth();

  if (!roles.includes(user.role)) {
    return <Navigate to={roleHomePath(user.role)} replace />;
  }

  return children;
}
