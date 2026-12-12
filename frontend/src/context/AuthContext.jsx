import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { authService } from "../services/authService";
import {
  DEFAULT_STORAGE_QUOTA,
  STORAGE_UPDATED_EVENT,
  dashboardService,
} from "../services/dashboardService";
import {
  NOTIFICATIONS_UPDATED_EVENT,
  notificationService,
} from "../services/notificationService";
import { SESSION_EXPIRED_EVENT } from "../services/apiClient";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [storageQuota, setStorageQuota] = useState(DEFAULT_STORAGE_QUOTA);

  const refreshStorage = useCallback(async () => {
    try {
      const data = await dashboardService.getStorage();
      if (data && typeof data.used_bytes === "number") {
        setStorageQuota(data);
      }
    } catch {
      // Ignore transient storage refresh errors
    }
  }, []);

  const refreshUnreadCount = useCallback(async () => {
    try {
      const res = await notificationService.list(1);
      if (typeof res?.unreadCount === "number") {
        setUnreadNotifications(res.unreadCount);
      }
    } catch {
      // Ignore transient notification count failures
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await authService.me();
      const nextUser = data?.user || null;
      setUser(nextUser);
      if (nextUser) {
        if (nextUser.role !== "super_admin") {
          refreshUnreadCount();
          refreshStorage();
        }
      } else {
        setUnreadNotifications(0);
        setStorageQuota(DEFAULT_STORAGE_QUOTA);
      }
      return nextUser;
    } catch {
      setUser(null);
      setUnreadNotifications(0);
      setStorageQuota(DEFAULT_STORAGE_QUOTA);
      return null;
    } finally {
      setLoading(false);
    }
  }, [refreshUnreadCount, refreshStorage]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    const onNotifUpdated = (ev) => {
      if (typeof ev?.detail?.unreadCount === "number") {
        setUnreadNotifications(ev.detail.unreadCount);
      }
    };
    const onSessionExpired = () => {
      setUser(null);
      setUnreadNotifications(0);
      setStorageQuota(DEFAULT_STORAGE_QUOTA);
    };
    const onStorageUpdated = () => {
      refreshStorage();
    };
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, onNotifUpdated);
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    window.addEventListener(STORAGE_UPDATED_EVENT, onStorageUpdated);
    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, onNotifUpdated);
      window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
      window.removeEventListener(STORAGE_UPDATED_EVENT, onStorageUpdated);
    };
  }, [refreshStorage]);

  const login = async (email, password) => {
    const data = await authService.login({ email, password });
    const nextUser = data?.user || null;
    setUser(nextUser);
    if (nextUser) {
      refreshUnreadCount();
      refreshStorage();
    }
    return data;
  };

  const register = async (name, email, password) => {
    return authService.register({ name, email, password });
  };

  const updateUser = useCallback((nextUser) => {
    setUser((prev) => (nextUser ? { ...(prev || {}), ...nextUser } : null));
    if (!nextUser) {
      setUnreadNotifications(0);
    }
  }, []);

  const logout = async () => {
    try {
      await authService.logout();
    } finally {
      setUser(null);
      setUnreadNotifications(0);
      setStorageQuota(DEFAULT_STORAGE_QUOTA);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        unreadNotifications,
        refreshUnreadCount,
        storageQuota,
        refreshStorage,
        login,
        register,
        logout,
        refreshUser,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
