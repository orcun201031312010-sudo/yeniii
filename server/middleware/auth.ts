import type { NextFunction, Request, Response } from 'express';
import type { User } from '../../shared/types';
import { getDbSnapshot } from '../db';
import { verifySessionToken } from '../vault';

export interface AuthedRequest extends Request {
  user?: User;
}

export function resolveUserRole(
  user: Pick<User, 'is_admin' | 'isModerator' | 'role'> | undefined | null
): 'admin' | 'moderator' | 'creator' {
  if (!user) return 'creator';
  if (user.is_admin === true || user.role === 'admin') return 'admin';
  if (user.isModerator === true || user.role === 'moderator') return 'moderator';
  return 'creator';
}

export function isVerifiedAdminUser(user: User | undefined | null): boolean {
  if (!user || user.suspended) return false;
  if (user.role !== undefined && user.role !== 'admin') {
    return false;
  }
  return user.is_admin === true || user.role === 'admin';
}

function getFreshVerifiedUser(req: AuthedRequest): {
  authenticated: boolean;
  user?: User;
  suspended?: boolean;
} {
  if (!req.user?.id) {
    return { authenticated: false };
  }
  const db = getDbSnapshot();
  const liveUser = db.users.find((u) => u.id === req.user!.id) || req.user;
  if (!liveUser || !liveUser.id) {
    return { authenticated: false };
  }
  if (liveUser.suspended) {
    return { authenticated: true, user: liveUser, suspended: true };
  }
  return { authenticated: true, user: liveUser, suspended: false };
}

export async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!bearer) {
      res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
      return;
    }

    const sessionPayload = verifySessionToken(bearer);
    if (sessionPayload?.userId) {
      const db = getDbSnapshot();
      const user = db.users.find((u) => u.id === sessionPayload.userId);
      if (!user || !user.id) {
        res.status(401).json({ error: 'Session user not found.' });
        return;
      }
      if (user.suspended) {
        res.status(403).json({ error: 'Account suspended by workspace administrator.' });
        return;
      }
      req.user = user;
      next();
      return;
    }

    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Authentication verification failed.',
    });
  }
}

export function optionalAuth(
  req: AuthedRequest,
  _res: Response,
  next: NextFunction
): void {
  try {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (bearer) {
      const sessionPayload = verifySessionToken(bearer);
      if (sessionPayload?.userId) {
        const db = getDbSnapshot();
        const user = db.users.find((u) => u.id === sessionPayload.userId);
        if (user && !user.suspended) {
          req.user = user;
        }
      }
    }
  } catch {
    // Continue unauthenticated
  }
  next();
}

export function requireAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const check = getFreshVerifiedUser(req);
  if (!check.authenticated || !check.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (check.suspended || !isVerifiedAdminUser(check.user)) {
    res.status(403).json({ error: 'Admin privileges required' });
    return;
  }
  req.user = check.user;
  next();
}

export function requireModeratorOrAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const check = getFreshVerifiedUser(req);
  if (!check.authenticated || !check.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const role = resolveUserRole(check.user);
  if (check.suspended || (role !== 'admin' && role !== 'moderator')) {
    res.status(403).json({ error: 'Admin privileges required' });
    return;
  }
  req.user = check.user;
  next();
}
