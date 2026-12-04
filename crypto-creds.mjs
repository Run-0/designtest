import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { InputError } from './domain.mjs';

const scryptAsync = promisify(scrypt);
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

const HKDF_INFO = Buffer.from('solo-workbench:byok:v1', 'utf8');
const EMAIL_RE = /^[^\s@<>()[\],;:\\"]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalizeEmail(rawEmail) {
  if (typeof rawEmail !== 'string') throw new InputError('请输入有效的邮箱地址。');
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || normalized.includes('\0') || !EMAIL_RE.test(normalized)) {
    throw new InputError('邮箱格式无效，请检查后重试。');
  }
  return normalized;
}

export function validatePasswordStrength(rawPassword, label = '密码') {
  if (typeof rawPassword !== 'string' || rawPassword.includes('\0')) {
    throw new InputError(`${label}格式无效。`);
  }
  if (!rawPassword.trim() || rawPassword.length < 8) {
    throw new InputError(`${label}长度至少需要 8 个字符。`);
  }
  if (rawPassword.length > 128) {
    throw new InputError(`${label}最多不能超过 128 个字符。`);
  }
  return rawPassword;
}

export async function hashPassword(rawPassword) {
  const password = validatePasswordStrength(rawPassword);
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${Buffer.from(derived).toString('hex')}`;
}

export async function verifyPassword(rawPassword, storedHash) {
  if (typeof rawPassword !== 'string' || typeof storedHash !== 'string' || !rawPassword || rawPassword.includes('\0')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p) || N < 1024 || r < 1 || p < 1) {
    return false;
  }
  if (!/^[0-9a-f]+$/i.test(parts[4]) || !/^[0-9a-f]+$/i.test(parts[5])) return false;
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (salt.length < 8 || expected.length < 16) return false;
  try {
    const derived = Buffer.from(await scryptAsync(rawPassword, salt, expected.length, { N, r, p }));
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashOtpCode(secret, email, purpose, code) {
  const cleanEmail = normalizeEmail(email);
  const cleanPurpose = String(purpose || '').trim();
  const cleanCode = String(code || '').trim();
  return createHmac('sha256', secret)
    .update(`${cleanPurpose}\0${cleanEmail}\0${cleanCode}`)
    .digest('hex');
}

export function verifyOtpCode(secret, email, purpose, code, expectedHex) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim()) || typeof expectedHex !== 'string' || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
    return false;
  }
  const actual = Buffer.from(hashOtpCode(secret, email, purpose, code), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hashOpaqueToken(token) {
  return createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

export function generateOpaqueToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

function buildProviderAad(userId, providerId) {
  const uid = Number(userId);
  const pid = typeof providerId === 'string' ? providerId.trim() : '';
  if (!Number.isSafeInteger(uid) || uid <= 0 || !pid) {
    throw new InputError('加密上下文缺少有效的用户或渠道标识。');
  }
  return Buffer.from(`${uid}:${pid}`, 'utf8');
}

function deriveRecordKey(masterKeyBytes, salt) {
  if (!Buffer.isBuffer(masterKeyBytes) || masterKeyBytes.length < 32) {
    throw new InputError('主密钥无效或长度不足 32 字节，已中止加解密。', 500);
  }
  // 使用 RFC 5869 HKDF-SHA256 从高熵主密钥毫秒级派生每行独立 AES-256 密钥。
  return Buffer.from(hkdfSync('sha256', masterKeyBytes, salt, HKDF_INFO, 32));
}

export function encryptSecret(plaintext, masterKeyBytes, { userId, providerId }) {
  if (typeof plaintext !== 'string' || !plaintext) {
    throw new InputError('待加密的 API 密钥不能为空。');
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveRecordKey(masterKeyBytes, salt);
  const aad = buildProviderAad(userId, providerId);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${salt.toString('base64')}:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptSecret(envelope, masterKeyBytes, { userId, providerId }) {
  if (typeof envelope !== 'string' || !envelope.startsWith('v1:')) {
    throw new InputError('已保存的模型密钥格式不受支持。');
  }
  const parts = envelope.split(':');
  if (parts.length !== 5) throw new InputError('已保存的模型密钥格式损坏。');
  const salt = Buffer.from(parts[1], 'base64');
  const iv = Buffer.from(parts[2], 'base64');
  const tag = Buffer.from(parts[3], 'base64');
  const ciphertext = Buffer.from(parts[4], 'base64');
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new InputError('已保存的模型密钥数据已损坏。');
  }
  const key = deriveRecordKey(masterKeyBytes, salt);
  const aad = buildProviderAad(userId, providerId);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new InputError('模型密钥解密失败，可能主密钥已更换、密文损坏或账号归属不匹配。');
  }
}

export function signJwt(payload, secret, ttlSeconds, nowMs = Date.now()) {
  if (!secret || (typeof secret !== 'string' && !Buffer.isBuffer(secret))) {
    throw new InputError('缺少 JWT 签名密钥。', 500);
  }
  const iat = Math.floor(nowMs / 1000);
  const fullPayload = { ...payload, iat, exp: iat + ttlSeconds };
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8').toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = createHmac('sha256', secret).update(signingInput, 'utf8').digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export function verifyJwt(token, secret, nowMs = Date.now()) {
  if (typeof token !== 'string' || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some(p => !p || !/^[A-Za-z0-9_-]+$/.test(p))) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = createHmac('sha256', secret).update(signingInput, 'utf8').digest();
  let actualSig;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!header || header.alg !== 'HS256' || header.typ !== 'JWT') return null;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(payload.exp) || nowSec >= payload.exp) return null;
  if (payload.nbf !== undefined && (!Number.isFinite(payload.nbf) || nowSec < payload.nbf)) return null;
  return payload;
}
