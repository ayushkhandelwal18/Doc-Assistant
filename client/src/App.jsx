import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext.jsx';
import { useAuth } from './auth/useAuth.js';
import AppShell from './components/AppShell.jsx';
import { RequireAuth, RequireRole } from './components/ProtectedRoute.jsx';
import { roleHomePath } from './components/roleRoutes.js';
import DashboardPage from './pages/DashboardPage.jsx';
import DocumentsPage from './pages/DocumentsPage.jsx';
import FeedbackPage from './pages/FeedbackPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import PackagesPage from './pages/PackagesPage.jsx';
import AdminUsersPage from './pages/AdminUsersPage.jsx';
import AdminDocumentsPage from './pages/AdminDocumentsPage.jsx';
import ChatPage from './pages/ChatPage.jsx';
import './App.css';

function LoginRoute() {
  const { user, ready } = useAuth();

  if (ready && user) {
    return <Navigate to={roleHomePath(user.role)} replace />;
  }

  return <LoginPage />;
}

function DashboardRedirect() {
  const { user } = useAuth();
  return <Navigate to={roleHomePath(user.role)} replace />;
}

function RoleDashboard({ role }) {
  return (
    <RequireRole roles={[role]}>
      <DashboardPage />
    </RequireRole>
  );
}

function ApplicationRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginRoute />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<DashboardRedirect />} />
          <Route path="admin" element={<RoleDashboard role="ADMIN" />} />
          <Route path="head-office" element={<RoleDashboard role="HEAD_OFFICE" />} />
          <Route path="engineer" element={<RoleDashboard role="ENGINEER" />} />
          <Route path="packages" element={<PackagesPage />} />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="chat" element={<ChatPage />} />
          <Route
            path="admin/users"
            element={(
              <RequireRole roles={['ADMIN']}>
                <AdminUsersPage />
              </RequireRole>
            )}
          />
          <Route
            path="admin/documents"
            element={(
              <RequireRole roles={['ADMIN']}>
                <AdminDocumentsPage />
              </RequireRole>
            )}
          />
          <Route
            path="admin/feedback"
            element={(
              <RequireRole roles={['ADMIN']}>
                <FeedbackPage />
              </RequireRole>
            )}
          />
          <Route path="*" element={<DashboardRedirect />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ApplicationRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
