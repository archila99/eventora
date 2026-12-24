import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ApiError, auth, type User } from "./api";

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  /** Rejects if the server could not end the session, in which case the user is still signed in. */
  logout: () => Promise<void>;
  /** Asks the server who is signed in, after something other than `login` changed it. */
  sessionStarted: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

// Tabs share one session cookie, so a change in one tab must reach the others. The value says
// only that something changed; `storage` events fire in every tab except the one that wrote it.
const CHANGE_KEY = "auth-changed";
const announceChange = () => localStorage.setItem(CHANGE_KEY, String(Date.now()));

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  // A reply to an older question must not overwrite a newer answer.
  const version = useRef(0);

  const setCurrent = useCallback((next: User | null) => {
    version.current++;
    setUser(next);
  }, []);

  const refresh = useCallback(async () => {
    const asked = ++version.current;
    try {
      const current = await auth.me();
      if (asked === version.current) setUser(current);
    } catch (err) {
      // Only the server saying "not signed in" signs the user out, never an outage.
      if (asked === version.current && err instanceof ApiError && err.status === 401) setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Left in the browser by versions before server-side sessions.
    localStorage.removeItem("token");
    void refresh();
    const onStorage = (e: StorageEvent) => { if (e.key === CHANGE_KEY) void refresh(); };
    // Another tab may have signed in since, so ask again instead of assuming.
    const onUnauthorized = () => { void refresh(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("auth-unauthorized", onUnauthorized);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("auth-unauthorized", onUnauthorized);
    };
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    setCurrent((await auth.login(email, password)).user);
    announceChange();
  }, [setCurrent]);

  const logout = useCallback(async () => {
    await auth.logout();
    setCurrent(null);
    announceChange();
  }, [setCurrent]);

  const sessionStarted = useCallback(async () => {
    await refresh();
    announceChange();
  }, [refresh]);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, sessionStarted }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
