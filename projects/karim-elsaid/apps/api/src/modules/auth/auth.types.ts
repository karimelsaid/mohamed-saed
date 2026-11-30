import { UserRole } from '../../generated/prisma/enums.js';

export interface JwtPayload {
  /** User id. */
  sub: string;
  email: string;
  role: UserRole;
  /** Refresh session id, used to revoke access tokens with their session. */
  sid: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  sessionId: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface IssuedTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: PublicUser;
}

export interface RequestContext {
  ipAddress?: string;
  userAgent?: string;
}
