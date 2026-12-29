import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, clearToken, getToken, setToken, type AuthUser } from "../lib/api";

export type LoginResult =
  | { mfaRequired: false }
  | { mfaRequired: true; challengeId: string; sentTo: string; channel: "email" | "sms" };

type AuthState = {
  user: AuthUser | null;
  organizationName: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyOtp: (challengeId: string, code: string) => Promise<void>;
  resendOtp: (challengeId: string) => Promise<string>;
  logout: () => void;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organizationName, setOrganizationName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setOrganizationName(null);
      setLoading(false);
      return;
    }
    try {
      const data = await api<{ user: AuthUser; organization: { name: string | null } }>(
        "/api/auth/me",
      );
      setUser(data.user);
      setOrganizationName(data.organization.name);
    } catch {
      clearToken();
      setUser(null);
      setOrganizationName(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    const data = await api<
      | { token: string; user: AuthUser }
      | { mfaRequired: true; challengeId: string; sentTo: string; channel: "email" | "sms" }
    >("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if ("mfaRequired" in data) return data;
    setToken(data.token);
    setUser(data.user);
    await refresh();
    return { mfaRequired: false };
  }, [refresh]);

  const verifyOtp = useCallback(async (challengeId: string, code: string) => {
    const data = await api<{ token: string; user: AuthUser }>("/api/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    });
    setToken(data.token);
    setUser(data.user);
    await refresh();
  }, [refresh]);

  const resendOtp = useCallback(async (challengeId: string) => {
    const data = await api<{ sentTo: string }>("/api/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify({ challengeId }),
    });
    return data.sentTo;
  }, []);

  const logout = useCallback(() => {
    clearToken();
    setUser(null);
    setOrganizationName(null);
  }, []);

  const value = useMemo(
    () => ({ user, organizationName, loading, login, verifyOtp, resendOtp, logout, refresh }),
    [user, organizationName, loading, login, verifyOtp, resendOtp, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
