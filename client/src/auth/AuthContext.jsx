import { useEffect, useMemo, useState } from 'react';
import { AuthContext } from './AuthContext.js';
import { apiRequest } from '../lib/api.js';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    apiRequest('/auth/me')
      .then(({ user: currentUser }) => {
        if (active) setUser(currentUser);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setReady(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const value = useMemo(() => ({
    user,
    ready,
    async login(email, password) {
      const result = await apiRequest('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setUser(result.user);
      return result.user;
    },
    async logout() {
      try {
        await apiRequest('/auth/logout', { method: 'POST' });
      } finally {
        setUser(null);
      }
    },
  }), [user, ready]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
