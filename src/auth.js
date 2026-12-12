import crypto from 'node:crypto';
import { saveSettings } from './config.js';

export const SESSION_COOKIE = 'cm_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const MIN_PASSWORD_LENGTH = 8;

const SCRYPT_KEY_LENGTH = 64;

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return {
    salt,
    passwordHash: crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString('hex'),
  };
}

export function verifyPassword(password, record) {
  if (!record || typeof record.salt !== 'string' || typeof record.passwordHash !== 'string') return false;
  let expected;
  try {
    expected = Buffer.from(record.passwordHash, 'hex');
  } catch {
    return false;
  }
  if (!expected.length) return false;
  const actual = crypto.scryptSync(password, record.salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function parseCookies(header = '') {
  const cookies = {};
  for (const item of String(header).split(';')) {
    const eq = item.indexOf('=');
    if (eq <= 0) continue;
    const key = item.slice(0, eq).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(item.slice(eq + 1).trim());
    } catch {
      cookies[key] = item.slice(eq + 1).trim();
    }
  }
  return cookies;
}

function isSecureRequest(req) {
  if (req.socket && req.socket.encrypted) return true;
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return forwarded === 'https';
}

export function sessionCookie(token, req, { clear = false } = {}) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token || '')}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${clear ? 0 : SESSION_TTL_SECONDS}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

export class AuthManager {
  constructor(config) {
    this.config = config;
    this.sessions = new Map();

    if (config.authRecord) {
      this.record = { ...config.authRecord };
    } else {
      this.record = {
        username: config.adminUsername,
        ...hashPassword(config.initialAdminPassword),
        mustChangePassword: true,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  get mustChangePassword() {
    return this.record.mustChangePassword !== false;
  }

  authenticate(username, password) {
    const user = String(username || '').trim();
    if (!user || user !== this.record.username) return false;
    return verifyPassword(String(password ?? ''), this.record);
  }

  createSession() {
    this._cleanup();
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const session = {
      token,
      username: this.record.username,
      mustChangePassword: this.mustChangePassword,
      createdAt: now,
      expiresAt: now + SESSION_TTL_SECONDS * 1000,
    };
    this.sessions.set(token, session);
    return { ...session };
  }

  getSession(req) {
    const token = this.tokenFromRequest(req);
    if (!token) return null;
    this._cleanup();
    const session = this.sessions.get(token);
    if (!session) return null;
    return { ...session };
  }

  tokenFromRequest(req) {
    return parseCookies(req.headers.cookie || '')[SESSION_COOKIE] || '';
  }

  revokeSession(req) {
    const token = this.tokenFromRequest(req);
    if (token) this.sessions.delete(token);
  }

  revokeAllSessions() {
    this.sessions.clear();
  }

  changePassword(currentPassword, newPassword) {
    if (!verifyPassword(String(currentPassword ?? ''), this.record)) {
      return { ok: false, error: '当前密码不正确' };
    }
    if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
      return { ok: false, error: `新密码至少需要 ${MIN_PASSWORD_LENGTH} 个字符` };
    }
    if (newPassword.length > 128) {
      return { ok: false, error: '新密码不能超过 128 个字符' };
    }
    if (newPassword === String(currentPassword ?? '')) {
      return { ok: false, error: '新密码不能与当前密码相同' };
    }

    const nextRecord = {
      username: this.record.username,
      ...hashPassword(newPassword),
      mustChangePassword: false,
      updatedAt: new Date().toISOString(),
    };
    const nextSettings = { ...(this.config.settings || {}), auth: nextRecord };
    delete nextSettings.authToken;
    try {
      saveSettings(this.config.dataDir, nextSettings);
    } catch (err) {
      return { ok: false, error: `密码保存失败: ${err.message}` };
    }

    this.record = nextRecord;
    this.config.settings = nextSettings;
    this.config.authRecord = nextRecord;
    this.config.authSource = 'settings';
    this.config.mustChangePassword = false;
    return { ok: true };
  }

  _cleanup() {
    const now = Date.now();
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(token);
    }
  }
}
