import { useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { apiRequest } from '../lib/api.js';

export default function PackagesPage() {
  const { user } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  const [form, setForm] = useState({ code: '', name: '', description: '' });
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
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
                  <span className="package-symbol" aria-hidden="true">⌂</span>
                  <span className="package-code">{packageRecord.code}</span>
                </div>
                <h2>{packageRecord.name}</h2>
                <p>{packageRecord.description || 'No description provided.'}</p>
                <span className="package-link">Package workspace <span aria-hidden="true">→</span></span>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
