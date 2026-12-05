import type { NextFunction, Request, Response } from 'express';
import type { User } from '../../shared/types';
import { getDbSnapshot } from '../db';
import { verifySessionToken } from '../vault';

export interface AuthedRequest extends Request {
  user?: User;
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
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.user.is_admin) {
    res.status(403).json({ error: 'Admin privileges required for this action.' });
    return;
  }
  next();
}

export function requireModeratorOrAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.user.is_admin && !req.user.isModerator) {
    res.status(403).json({ error: 'Moderator or Admin privileges required.' });
    return;
  }
  next();
}
