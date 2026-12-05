import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { authApi, setCsrfToken } from "../services/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const resp = await authApi.me();
      setUser(resp.data?.user || null);
      if (resp.data?.csrf_token) {
        setCsrfToken(resp.data.csrf_token);
      }
      return resp.data?.user || null;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email, password) => {
    const resp = await authApi.login({ email, password });
    setUser(resp.data?.user || null);
    if (resp.data?.csrf_token) {
      setCsrfToken(resp.data.csrf_token);
    }
    return resp.data;
  };

  const register = async (name, email, password) => {
    const resp = await authApi.register({ name, email, password });
    return resp.data;
  };

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      setCsrfToken(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
