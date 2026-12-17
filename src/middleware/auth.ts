import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty authentication token' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token, true);
    next();
    return;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    console.error('Error verifying Firebase ID token:', code || 'verification_failed');
    if (code === 'auth/id-token-revoked') {
      res.status(401).json({ error: 'Unauthorized: Session token has been revoked. Please sign in again.' });
      return;
    }
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
    return;
  }
};

export function isAdminPrincipal(
  decoded: DecodedIdToken | undefined,
  dbRole?: string | null,
): boolean {
  if (!decoded) return false;
  if (dbRole === 'admin') return true;
  if ((decoded as Record<string, unknown>).admin === true) return true;

  const adminUids = (process.env.ADMIN_UIDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (adminUids.includes(decoded.uid)) return true;

  const email = (decoded.email || '').trim().toLowerCase();
  const adminEmails = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (email && decoded.email_verified && adminEmails.includes(email)) {
    return true;
  }
  return false;
}

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized: Authentication required.' });
    return;
  }

  try {
    const { getOrCreateUser } = await import('../db/queries.ts');
    const user = await getOrCreateUser(
      req.user.uid,
      req.user.email ?? '',
      null,
      Boolean(req.user.email_verified),
    );
    if (!isAdminPrincipal(req.user, user.role)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required.' });
      return;
    }
    next();
  } catch (error) {
    console.error('Error checking administrator role:', error);
    res.status(500).json({ error: 'Failed to verify administrator permissions.' });
  }
};

