import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

export type Role = "platform_admin" | "org_admin" | "analyst";

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  organizationId: string;
  /** Set when an admin created the login with a temporary password the user must replace. */
  mustChangePassword?: boolean;
  /** Seconds since epoch when the token was issued (set when read from a token). */
  issuedAt?: number;
};

export function isPlatformAdmin(role: Role): boolean {
  return role === "platform_admin";
}

/** Org admins read their company's cases and dashboard; they never upload or request access. */
export function isOrgAdmin(role: Role): boolean {
  return role === "org_admin";
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      organizationId: user.organizationId,
      mustChangePassword: user.mustChangePassword ? true : undefined,
    },
    config.jwtSecret,
    { expiresIn: "8h" },
  );
}

export function verifyToken(token: string): AuthUser {
  const payload = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
  if (!payload.sub || !payload.email || !payload.role || !payload.organizationId) {
    throw new Error("Invalid token payload");
  }
  return {
    id: String(payload.sub),
    email: String(payload.email),
    displayName: String(payload.displayName ?? ""),
    role: payload.role as Role,
    organizationId: String(payload.organizationId),
    mustChangePassword: payload.mustChangePassword === true,
    issuedAt: typeof payload.iat === "number" ? payload.iat : 0,
  };
}
