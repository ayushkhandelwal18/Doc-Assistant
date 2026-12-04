import { useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { apiRequest } from '../lib/api.js';

function PackageIcon() {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" fill="none" aria-hidden="true">
      <path d="M9 2.4 2.8 5.8 9 9.2l6.2-3.4L9 2.4Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="m2.8 9.2 6.2 3.4 6.2-3.4M2.8 12.2 9 15.6l6.2-3.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function PackagesPage() {
  const { user } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  const [form, setForm] = useState({ code: '', name: '', description: '' });
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editForm, setEditForm] = useState({ name: '', description: '' });
  const [editError, setEditError] = useState('');
  const { data, loading, error: loadError } = useApiResource('/packages', refreshKey);
  const packages = data?.packages ?? [];

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setNotice('');
    setError('');

    try {
      await apiRequest('/packages', { method: 'POST', body: form });
      setForm({ code: '', name: '', description: '' });
      setNotice('Package created.');
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  function startEditing(packageRecord) {
    setEditingId(packageRecord.id);
    setEditForm({
      name: packageRecord.name,
      description: packageRecord.description ?? '',
    });
    setEditError('');
  }

  async function handleUpdate(event, packageId) {
    event.preventDefault();
    setEditError('');

    try {
      await apiRequest(`/packages/${packageId}`, {
        method: 'PATCH',
        body: editForm,
      });
      setEditingId('');
      setNotice('Package details updated.');
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setEditError(requestError.message);
    }
  }

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">PROJECT STRUCTURE</p>
          <h1>{user.role === 'ENGINEER' ? 'My packages' : 'Packages'}</h1>
          <p>Browse the packages available to your account.</p>
        </div>
        <span className="count-chip">{packages.length} {packages.length === 1 ? 'package' : 'packages'}</span>
      </section>

      {user.role === 'ADMIN' && (
        <form className="inline-create-form" onSubmit={handleSubmit}>
          <div className="form-section-title">
            <div>
              <span className="eyebrow">ADMIN ACTION</span>
              <h2>Create a package</h2>
            </div>
            <span className="admin-badge">ADMIN ONLY</span>
          </div>
          <div className="form-grid form-grid-three">
            <label>
              Package code
              <input
                value={form.code}
                onChange={(event) => setForm({ ...form, code: event.target.value })}
                placeholder="PKG-04"
                required
              />
            </label>
            <label>
              Package name
              <input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="North access road"
                required
              />
            </label>
            <label>
              Description
              <input
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                placeholder="Optional"
              />
            </label>
          </div>
          {error && <p className="inline-error" role="alert">{error}</p>}
          {notice && <p className="inline-success" role="status">{notice}</p>}
          <button className="button button-primary" disabled={submitting}>
            {submitting ? 'Creating…' : 'Create package'}
          </button>
        </form>
      )}

      <section className="data-panel">
        {loading && <p className="state-message">Loading packages…</p>}
        {!loading && loadError && <p className="state-message state-error" role="alert">{loadError}</p>}
        {!loading && !loadError && packages.length === 0 && (
          <p className="state-message">No packages are available for this account yet.</p>
        )}
        {!loading && !loadError && packages.length > 0 && (
          <div className="package-grid">
            {packages.map((packageRecord) => (
              <article className="package-card" key={packageRecord.id}>
                <div className="package-card-top">
                  <span className="package-symbol" aria-hidden="true"><PackageIcon /></span>
                  <span className="package-code">{packageRecord.code}</span>
                </div>
                {editingId === packageRecord.id ? (
                  <form className="package-edit-form" onSubmit={(event) => handleUpdate(event, packageRecord.id)}>
                    <label>
                      Package name
                      <input
                        value={editForm.name}
                        onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                        required
                      />
                    </label>
                    <label>
                      Description
                      <input
                        value={editForm.description}
                        onChange={(event) => setEditForm({ ...editForm, description: event.target.value })}
                      />
                    </label>
                    {editError && <p className="inline-error" role="alert">{editError}</p>}
                    <div className="package-edit-actions">
                      <button className="button button-primary" type="submit">Save changes</button>
                      <button className="button button-quiet" type="button" onClick={() => setEditingId('')}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <h2>{packageRecord.name}</h2>
                    <p>{packageRecord.description || 'No description provided.'}</p>
                    {user.role === 'ADMIN' ? (
                      <button
                        className="package-link package-edit-button"
                        type="button"
                        onClick={() => startEditing(packageRecord)}
                      >
                        Edit package details <span aria-hidden="true">↗</span>
                      </button>
                    ) : (
                      <span className="package-link">Package workspace <span aria-hidden="true">→</span></span>
                    )}
                  </>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
