export type Role = "platform_admin" | "org_admin" | "analyst";

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  organizationId: string;
  mustChangePassword?: boolean;
};

const TOKEN_KEY = "dfir_portal_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const token = getToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token && path !== "/api/auth/login") {
    // The session ended (token expired, user removed, or password changed): sign in again.
    clearToken();
    if (window.location.pathname !== "/login") {
      window.location.assign("/login?expired=1");
    }
  }
  if (!res.ok) {
    throw new ApiError(res.status, data.error ?? "Request failed");
  }
  return data as T;
}
