import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InputError } from './domain.mjs';

export function parseDotEnv(content) {
  const result = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function mergeDotEnv(baseEnv = process.env, { rootDir = null, envFile = null } = {}) {
  const targetFile = envFile ?? (rootDir ? join(rootDir, '.env') : null);
  if (!targetFile || !existsSync(targetFile)) return { ...baseEnv };
  const fileVars = parseDotEnv(readFileSync(targetFile, 'utf8'));
  return { ...fileVars, ...baseEnv };
}

export function parseHighEntropySecret(rawValue, label = '密钥', minBytes = 32) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    throw new InputError(`缺少必需的 ${label}，请先在环境变量或 .env 中配置。`, 500);
  }
  const value = rawValue.trim();
  let bytes;
  if (/^[0-9a-fA-F]+$/.test(value) && value.length >= minBytes * 2 && value.length % 2 === 0) {
    bytes = Buffer.from(value, 'hex');
  } else if (value.startsWith('base64:')) {
    const b64 = value.slice(7);
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw new InputError(`${label} base64 格式无效。`, 500);
    bytes = Buffer.from(b64, 'base64');
  } else if (/^[A-Za-z0-9+/]{43,}={0,2}$/.test(value) && value.length % 4 === 0) {
    const decoded = Buffer.from(value, 'base64');
    bytes = decoded.length >= minBytes ? decoded : Buffer.from(value, 'utf8');
  } else {
    bytes = Buffer.from(value, 'utf8');
  }

  if (bytes.length < minBytes) {
    throw new InputError(`${label} 长度不足（至少需要 ${minBytes} 字节高熵随机密钥，请勿使用简单口令）。`, 500);
  }
  // 拒绝明显重复字节构成的伪造占位串，例如全 '0'、全 'a' 或低字节多样性短周期串。
  if (new Set(bytes).size < 8) {
    throw new InputError(`${label} 随机性不足，请使用 crypto.randomBytes(${minBytes}).toString('hex') 重新生成。`, 500);
  }
  return bytes;
}

function parseOriginsList(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const origins = [];
  for (const part of raw.split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    if (entry === '*') throw new InputError('ALLOWED_ORIGINS 不允许使用通配符 *。', 500);
    let parsed;
    try {
      parsed = new URL(entry);
    } catch {
      throw new InputError(`ALLOWED_ORIGINS 包含无效地址：${entry}`, 500);
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new InputError(`ALLOWED_ORIGINS 仅支持干净的 http(s) 来源：${entry}`, 500);
    }
    origins.push(parsed.origin.toLowerCase());
  }
  return [...new Set(origins)];
}

export function loadRuntimeConfig(rawEnv = process.env, { rootDir = null, loadDotEnv = false } = {}) {
  const env = loadDotEnv ? mergeDotEnv(rawEnv, { rootDir }) : { ...rawEnv };
  const authMode = (env.AUTH_MODE || 'local').trim();
  if (!['local', 'multi_tenant'].includes(authMode)) {
    throw new InputError(`AUTH_MODE 仅支持 local 或 multi_tenant，当前为：${authMode}`, 500);
  }

  if (authMode === 'multi_tenant' && env.STORAGE_MODE === 'json') {
    throw new InputError('多租户模式必须使用 SQLite 事务存储，不能与 STORAGE_MODE=json 同时使用。', 500);
  }

  const bindHost = (env.BIND_HOST || '127.0.0.1').trim();
  const cookieSecureMode = (env.COOKIE_SECURE || 'auto').trim().toLowerCase();
  if (!['auto', 'true', 'false'].includes(cookieSecureMode)) {
    throw new InputError('COOKIE_SECURE 仅支持 auto、true 或 false。', 500);
  }

  const mailMode = (env.MAIL_MODE || 'console').trim().toLowerCase();
  if (!['console', 'smtp'].includes(mailMode)) {
    throw new InputError('MAIL_MODE 仅支持 console 或 smtp。', 500);
  }

  const trustProxy = env.TRUST_PROXY === '1' || String(env.TRUST_PROXY).toLowerCase() === 'true';
  const allowedOrigins = parseOriginsList(env.ALLOWED_ORIGINS || '');
  const adminEmail = typeof env.ADMIN_EMAIL === 'string' && env.ADMIN_EMAIL.trim()
    ? env.ADMIN_EMAIL.trim().toLowerCase()
    : '';

  let credsMasterKey = null;
  let jwtSecret = null;
  let emailOtpSecret = null;

  if (env.CREDS_MASTER_KEY) {
    credsMasterKey = parseHighEntropySecret(env.CREDS_MASTER_KEY, 'CREDS_MASTER_KEY', 32);
  }
  if (env.JWT_SECRET) {
    jwtSecret = parseHighEntropySecret(env.JWT_SECRET, 'JWT_SECRET', 32);
  }
  if (env.EMAIL_OTP_SECRET) {
    emailOtpSecret = parseHighEntropySecret(env.EMAIL_OTP_SECRET, 'EMAIL_OTP_SECRET', 32);
  }

  if (authMode === 'multi_tenant') {
    if (!credsMasterKey) throw new InputError('multi_tenant 模式必须配置高熵 CREDS_MASTER_KEY（至少 32 字节）。', 500);
    if (!jwtSecret) throw new InputError('multi_tenant 模式必须配置高熵 JWT_SECRET（至少 32 字节）。', 500);
    if (!emailOtpSecret) throw new InputError('multi_tenant 模式必须配置高熵 EMAIL_OTP_SECRET（至少 32 字节）。', 500);
  }

  const smtpPort = Number(env.SMTP_PORT || 465);
  const smtp = {
    host: (env.SMTP_HOST || 'smtp.qq.com').trim(),
    port: Number.isInteger(smtpPort) && smtpPort > 0 && smtpPort <= 65535 ? smtpPort : 465,
    secure: env.SMTP_SECURE === undefined ? smtpPort === 465 : !(env.SMTP_SECURE === '0' || String(env.SMTP_SECURE).toLowerCase() === 'false'),
    user: (env.SMTP_USER || '').trim(),
    pass: typeof env.SMTP_PASS === 'string' ? env.SMTP_PASS : '',
    fromName: (env.MAIL_FROM_NAME || '内容运营工作台').trim() || '内容运营工作台',
  };

  if (mailMode === 'smtp' && (!smtp.host || !smtp.user || !smtp.pass)) {
    throw new InputError('已开启 MAIL_MODE=smtp，请完整填写 SMTP_HOST、SMTP_USER 与邮箱授权码 SMTP_PASS。', 500);
  }

  return {
    authMode,
    bindHost,
    trustProxy,
    cookieSecureMode,
    allowedOrigins,
    adminEmail,
    credsMasterKey,
    jwtSecret,
    emailOtpSecret,
    mailMode,
    smtp,
    isProduction: env.NODE_ENV === 'production',
    allowDevMailPeek: env.NODE_ENV !== 'production' && mailMode === 'console' && env.ALLOW_DEV_MAIL_PEEK === '1',
  };
}
