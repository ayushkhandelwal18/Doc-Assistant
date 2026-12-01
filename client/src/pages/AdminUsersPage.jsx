import { useState } from 'react';
import { useApiResource } from '../hooks/useApiResource.js';
import { apiRequest } from '../lib/api.js';

const initialForm = { email: '', fullName: '', password: '', packageCodes: [] };

export default function AdminUsersPage() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [form, setForm] = useState(initialForm);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const { data, loading, error: loadError } = useApiResource('/admin/users', refreshKey);
  const { data: packageData } = useApiResource('/packages');
  const users = data?.users ?? [];
  const packages = packageData?.packages ?? [];

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      await apiRequest('/admin/users', { method: 'POST', body: form });
      setForm(initialForm);
      setNotice('Engineer account created.');
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  function updatePackageSelection(event) {
    const packageCodes = Array.from(event.target.selectedOptions, (option) => option.value);
    setForm({ ...form, packageCodes });
  }

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">ACCESS CONTROL</p>
          <h1>User management</h1>
          <p>Review accounts and create package-scoped engineer access.</p>
        </div>
        <span className="admin-badge">ADMIN ONLY</span>
      </section>

      <form className="inline-create-form" onSubmit={handleSubmit}>
        <div className="form-section-title">
          <div>
            <span className="eyebrow">NEW ACCOUNT</span>
            <h2>Create an engineer</h2>
          </div>
          <span className="role-lock">Role is fixed to ENGINEER</span>
        </div>
        <div className="form-grid form-grid-two">
          <label>
            Full name
            <input
              value={form.fullName}
              onChange={(event) => setForm({ ...form, fullName: event.target.value })}
              autoComplete="name"
              required
            />
          </label>
          <label>
            Email address
            <input
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
              type="email"
              autoComplete="email"
              required
            />
          </label>
          <label>
            Temporary password
            <input
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              type="password"
              autoComplete="new-password"
              minLength="8"
              required
            />
          </label>
          <label>
            Assign packages
            <select multiple value={form.packageCodes} onChange={updatePackageSelection}>
              {packages.map((packageRecord) => (
                <option key={packageRecord.id} value={packageRecord.code}>
                  {packageRecord.code} — {packageRecord.name}
                </option>
              ))}
            </select>
            <small className="field-hint">Use Ctrl to select more than one package.</small>
          </label>
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        {notice && <p className="inline-success" role="status">{notice}</p>}
        <button className="button button-primary" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create engineer account'}
        </button>
      </form>

      <section className="data-panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">DIRECTORY</span>
            <h2>Workspace accounts</h2>
          </div>
          <span className="count-chip">{users.length} accounts</span>
        </div>
        {loading && <p className="state-message">Loading accounts…</p>}
        {!loading && loadError && <p className="state-message state-error" role="alert">{loadError}</p>}
        {!loading && !loadError && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Package access</th>
                  <th>Account</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td><strong>{user.fullName}</strong></td>
                    <td>{user.email}</td>
                    <td><span className="role-tag">{user.role.replaceAll('_', ' ')}</span></td>
                    <td>
                      {user.assignedPackages.length
                        ? user.assignedPackages.map(({ package: packageRecord }) => packageRecord.code).join(', ')
                        : 'Global role access'}
                    </td>
                    <td>
                      <span className={user.isDemoAccount ? 'demo-badge' : 'status-tag status-ready'}>
                        {user.isDemoAccount ? 'Demo account' : 'Active'}
                      </span>
                    </td>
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
