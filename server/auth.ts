import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb, getWorkspaceById } from './db.js';
import type { UserAccount, Workspace } from './types.js';

const SESSION_COOKIE_NAME = 'sf_session';
const OAUTH_STATE_COOKIE = 'sf_oauth_state';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || 'signalfill-dev-session-secret-change-in-prod';
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function signToken(raw: string): string {
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(raw).digest('base64url');
  return `${raw}.${sig}`;
}

function verifySignedToken(signed: string | undefined): string | null {
  if (!signed) return null;
  const idx = signed.lastIndexOf('.');
  if (idx <= 0) return null;
  const raw = signed.slice(0, idx);
  const expected = signToken(raw);
  const a = Buffer.from(signed);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? raw : null;
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function setCookie(
  res: Response,
  name: string,
  value: string,
  options: { maxAgeSeconds?: number; httpOnly?: boolean } = {}
): void {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'SameSite=Lax',
    options.httpOnly !== false ? 'HttpOnly' : '',
    process.env.NODE_ENV === 'production' ? 'Secure' : '',
    options.maxAgeSeconds !== undefined ? `Max-Age=${options.maxAgeSeconds}` : ''
  ].filter(Boolean);
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response): void {
  setCookie(res, SESSION_COOKIE_NAME, '', { maxAgeSeconds: 0 });
}

export function createSession(userId: string, workspaceId: string, res: Response): string {
  const sessionId = `sess_${crypto.randomBytes(18).toString('hex')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  getDb()
    .prepare(
      `INSERT INTO sessions (id, user_id, workspace_id, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(sessionId, userId, workspaceId, expiresAt, now.toISOString());

  setCookie(res, SESSION_COOKIE_NAME, signToken(sessionId), {
    maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000)
  });

  return sessionId;
}

export function deleteSessionFromReq(req: Request, res: Response): void {
  const cookies = parseCookies(req);
  const sessionId = verifySignedToken(cookies[SESSION_COOKIE_NAME]);
  if (sessionId) {
    getDb().prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
  }
  clearSessionCookie(res);
}

function mapUserRow(row: Record<string, unknown>): UserAccount {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    avatarUrl: (row.avatar_url as string | null) ?? null,
    authProvider: String(row.auth_provider) as UserAccount['authProvider'],
    defaultWorkspaceId: String(row.default_workspace_id),
    createdAt: String(row.created_at)
  };
}

export function findUserByEmail(email: string): (UserAccount & { passwordHash: string | null }) | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
    .get(email.trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    ...mapUserRow(row),
    passwordHash: (row.password_hash as string | null) ?? null
  };
}

export function findUserById(id: string): UserAccount | null {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapUserRow(row) : null;
}

export function createUserRecord(input: {
  email: string;
  name: string;
  passwordHash: string | null;
  authProvider: 'email' | 'google';
  googleId?: string | null;
  avatarUrl?: string | null;
  defaultWorkspaceId: string;
}): UserAccount {
  const id = `usr_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO users (
        id, email, name, password_hash, auth_provider, google_id, avatar_url,
        default_workspace_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.email.trim().toLowerCase(),
      input.name.trim(),
      input.passwordHash,
      input.authProvider,
      input.googleId ?? null,
      input.avatarUrl ?? null,
      input.defaultWorkspaceId,
      now
    );

  return findUserById(id)!;
}

export function upsertGoogleUser(input: {
  googleId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  createWorkspaceFn: () => Workspace;
}): { user: UserAccount; workspace: Workspace; isNew: boolean } {
  const database = getDb();
  const byGoogle = database
    .prepare('SELECT * FROM users WHERE google_id = ?')
    .get(input.googleId) as Record<string, unknown> | undefined;

  if (byGoogle) {
    const user = mapUserRow(byGoogle);
    database
      .prepare('UPDATE users SET name = ?, avatar_url = ? WHERE id = ?')
      .run(input.name, input.avatarUrl, user.id);
    const ws = getWorkspaceById(user.defaultWorkspaceId) ?? input.createWorkspaceFn();
    return { user: findUserById(user.id)!, workspace: ws, isNew: false };
  }

  const existingEmail = findUserByEmail(input.email);
  if (existingEmail) {
    database
      .prepare('UPDATE users SET google_id = ?, avatar_url = ? WHERE id = ?')
      .run(input.googleId, input.avatarUrl, existingEmail.id);
    const ws = getWorkspaceById(existingEmail.defaultWorkspaceId) ?? input.createWorkspaceFn();
    return { user: findUserById(existingEmail.id)!, workspace: ws, isNew: false };
  }

  const ws = input.createWorkspaceFn();
  const user = createUserRecord({
    email: input.email,
    name: input.name,
    passwordHash: null,
    authProvider: 'google',
    googleId: input.googleId,
    avatarUrl: input.avatarUrl,
    defaultWorkspaceId: ws.id
  });
  return { user, workspace: ws, isNew: true };
}

export interface AuthContext {
  user: UserAccount;
  workspaceId: string;
  sessionId: string;
}

export function getAuthContext(req: Request): AuthContext | null {
  const cookies = parseCookies(req);
  const sessionId = verifySignedToken(cookies[SESSION_COOKIE_NAME]);
  if (!sessionId) return null;

  const row = getDb()
    .prepare('SELECT * FROM sessions WHERE id = ?')
    .get(sessionId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const expiresAt = Date.parse(String(row.expires_at));
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) {
    getDb().prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    return null;
  }

  const user = findUserById(String(row.user_id));
  if (!user) return null;

  return {
    user,
    workspaceId: String(row.workspace_id),
    sessionId
  };
}

export function attachAuthMiddleware(req: Request, _res: Response, next: NextFunction): void {
  (req as Request & { auth?: AuthContext | null }).auth = getAuthContext(req);
  next();
}

export function getAppBaseUrl(req: Request): string {
  if (process.env.APP_URL) {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:5173';
  return `${proto}://${host}`;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function buildGoogleAuthUrl(req: Request, res: Response): string {
  const state = crypto.randomBytes(16).toString('hex');
  setCookie(res, OAUTH_STATE_COOKIE, signToken(state), { maxAgeSeconds: 600 });

  const redirectUri = `${getAppBaseUrl(req)}/api/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'select_account',
    state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function verifyGoogleStateCookie(req: Request, stateParam: string | undefined): boolean {
  if (!stateParam) return false;
  const cookies = parseCookies(req);
  const stored = verifySignedToken(cookies[OAUTH_STATE_COOKIE]);
  return Boolean(stored && stored === stateParam);
}

export async function exchangeGoogleCode(
  req: Request,
  code: string
): Promise<{ id: string; email: string; name: string; picture: string | null }> {
  const redirectUri = `${getAppBaseUrl(req)}/api/auth/google/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    })
  });

  if (!tokenRes.ok) {
    const text = await tokenRes.text();
    throw new Error(`Google token exchange failed (${tokenRes.status}): ${text.slice(0, 180)}`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw new Error('Google token response missing access_token');
  }

  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { authorization: `Bearer ${tokenData.access_token}` }
  });
  if (!userRes.ok) {
    throw new Error(`Google userinfo fetch failed (${userRes.status})`);
  }

  const profile = (await userRes.json()) as {
    id: string;
    email: string;
    name?: string;
    picture?: string;
  };
  return {
    id: profile.id,
    email: profile.email,
    name: profile.name || profile.email.split('@')[0],
    picture: profile.picture ?? null
  };
}
