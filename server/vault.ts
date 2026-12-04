import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');

const DETERMINISTIC_VAULT_FALLBACK =
  'clipfy-creator-os-deterministic-vault-key-v1::contentrewards';
const DETERMINISTIC_SESSION_FALLBACK =
  'clipfy-creator-os-deterministic-session-key-v1::contentrewards';

function deriveDeterministicKey(envVar: string, fallbackSecret: string): Buffer {
  const fromEnv = process.env[envVar];
  const material =
    fromEnv && fromEnv.trim().length >= 8 ? fromEnv.trim() : fallbackSecret;
  return crypto.createHash('sha256').update(material, 'utf8').digest();
}

function readLegacyFileKey(filename: string): Buffer | null {
  try {
    const filePath = path.join(DATA_DIR, filename);
    if (fs.existsSync(filePath)) {
      const hex = fs.readFileSync(filePath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch {
    // Ignore legacy key read errors
  }
  return null;
}

const VAULT_KEY = deriveDeterministicKey(
  'CLIPFY_VAULT_SECRET',
  DETERMINISTIC_VAULT_FALLBACK
);
const LEGACY_VAULT_KEY = readLegacyFileKey('.vault-key');

const SESSION_KEY = deriveDeterministicKey(
  'CLIPFY_SESSION_SECRET',
  DETERMINISTIC_SESSION_FALLBACK
);
const LEGACY_SESSION_KEY = readLegacyFileKey('.session-key');

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptWithKey(payload: string, key: Buffer): string | null {
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const ciphertext = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function decryptSecret(payload: string | undefined): string | null {
  if (!payload) return null;
  const primary = decryptWithKey(payload, VAULT_KEY);
  if (primary !== null) return primary;
  if (LEGACY_VAULT_KEY) {
    return decryptWithKey(payload, LEGACY_VAULT_KEY);
  }
  return null;
}

export function maskSecret(value: string): string {
  const clean = value.trim();
  if (clean.length <= 8) return '****';
  const prefix = clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}****${suffix}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface SessionPayload {
  userId: string;
  email: string;
  is_admin: boolean;
  exp: number;
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>, ttlDays = 7): string {
  const full: SessionPayload = {
    ...payload,
    exp: Date.now() + ttlDays * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_KEY).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyWithSessionKey(token: string, key: Buffer): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.userId || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string): SessionPayload | null {
  const primary = verifyWithSessionKey(token, SESSION_KEY);
  if (primary) return primary;
  if (LEGACY_SESSION_KEY) {
    return verifyWithSessionKey(token, LEGACY_SESSION_KEY);
  }
  return null;
}
