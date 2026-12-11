import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  api,
  clearSession,
  getSession,
  saveSession,
  type Session,
  type SpaceId,
} from './api';

type AuthContextValue = {
  session: Session | null;
  login: (space: SpaceId, password: string) => Promise<void>;
  setSession: (session: Session) => void;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(() => getSession());

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      async login(space, password) {
        const next = await api<Session>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ space, password }),
        });
        saveSession(next);
        setSessionState(next);
      },
      setSession(next) {
        saveSession(next);
        setSessionState(next);
      },
      logout() {
        clearSession();
        setSessionState(null);
      },
    }),
    [session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth doit être utilisé dans AuthProvider.');
  return value;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const location = useLocation();
  if (!session) return <Navigate to={`/login${location.search}`} replace />;
  return <>{children}</>;
}
