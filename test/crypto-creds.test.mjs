import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  normalizeEmail,
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  hashOtpCode,
  verifyOtpCode,
  encryptSecret,
  decryptSecret,
  signJwt,
  verifyJwt,
} from '../crypto-creds.mjs';
import { loadRuntimeConfig, parseHighEntropySecret } from '../env-config.mjs';

test('env-config：校验高熵主密钥强度、COOKIE_SECURE、禁止 json 多租户及允许来源校验', () => {
  const local = loadRuntimeConfig({});
  assert.equal(local.authMode, 'local');
  assert.equal(local.cookieSecureMode, 'auto');

  const keyHex = randomBytes(32).toString('hex');
  const jwtHex = randomBytes(32).toString('hex');
  const otpHex = randomBytes(32).toString('hex');

  assert.throws(() => parseHighEntropySecret('123456', 'CREDS_MASTER_KEY'), /长度不足/);
  assert.throws(() => parseHighEntropySecret('a'.repeat(64), 'CREDS_MASTER_KEY'), /随机性不足/);

  assert.throws(() => loadRuntimeConfig({
    AUTH_MODE: 'multi_tenant',
    CREDS_MASTER_KEY: 'weak-password-not-enough-bytes',
    JWT_SECRET: jwtHex,
    EMAIL_OTP_SECRET: otpHex,
  }), /长度不足/);

  assert.throws(() => loadRuntimeConfig({
    AUTH_MODE: 'multi_tenant',
    STORAGE_MODE: 'json',
    CREDS_MASTER_KEY: keyHex,
    JWT_SECRET: jwtHex,
    EMAIL_OTP_SECRET: otpHex,
  }), /SQLite/);

  assert.throws(() => loadRuntimeConfig({
    AUTH_MODE: 'multi_tenant',
    ALLOWED_ORIGINS: '*',
    CREDS_MASTER_KEY: keyHex,
    JWT_SECRET: jwtHex,
    EMAIL_OTP_SECRET: otpHex,
  }), /通配符/);

  const multi = loadRuntimeConfig({
    AUTH_MODE: 'multi_tenant',
    BIND_HOST: '0.0.0.0',
    ALLOWED_ORIGINS: 'https://example.com/path,https://sub.example.com',
    TRUST_PROXY: '1',
    COOKIE_SECURE: 'auto',
    CREDS_MASTER_KEY: keyHex,
    JWT_SECRET: jwtHex,
    EMAIL_OTP_SECRET: otpHex,
    ADMIN_EMAIL: ' Owner@Example.COM ',
  });
  assert.equal(multi.authMode, 'multi_tenant');
  assert.deepEqual(multi.allowedOrigins, ['https://example.com', 'https://sub.example.com']);
  assert.equal(multi.trustProxy, true);
  assert.equal(multi.adminEmail, 'owner@example.com');
  assert.equal(multi.credsMasterKey.length, 32);
});

test('密码哈希、邮箱规范化与 OTP 验证码恒定时间校验', async () => {
  assert.equal(normalizeEmail(' TestUser+tag@Example.COM '), 'testuser+tag@example.com');
  assert.throws(() => normalizeEmail('bad-email'), /邮箱格式无效/);
  assert.throws(() => validatePasswordStrength('1234567'), /至少需要 8 个字符/);

  const hash = await hashPassword('CorrectHorseBattery99');
  assert.match(hash, /^scrypt\$16384\$8\$1\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.equal(await verifyPassword('CorrectHorseBattery99', hash), true);
  assert.equal(await verifyPassword('WrongPassword', hash), false);
  assert.equal(await verifyPassword('anything', 'not-scrypt'), false);

  const secret = randomBytes(32);
  const otpHash = hashOtpCode(secret, 'User@Example.COM', 'register', '482910');
  assert.equal(verifyOtpCode(secret, 'user@example.com', 'register', '482910', otpHash), true);
  assert.equal(verifyOtpCode(secret, 'user@example.com', 'reset_password', '482910', otpHash), false);
  assert.equal(verifyOtpCode(secret, 'other@example.com', 'register', '482910', otpHash), false);
});

test('HKDF + AES-256-GCM 密钥信封：正常加解密与篡改/跨账号替换拦截', () => {
  const masterKey = randomBytes(32);
  const wrongKey = randomBytes(32);
  const cipher = encryptSecret('sk-test-secret-api-key-9876543210', masterKey, { userId: 1, providerId: 'DeepSeek' });
  assert.ok(!cipher.includes('sk-test'));
  assert.equal(
    decryptSecret(cipher, masterKey, { userId: 1, providerId: 'DeepSeek' }),
    'sk-test-secret-api-key-9876543210',
  );

  // AAD 阻止跨用户或跨渠道重放
  assert.throws(() => decryptSecret(cipher, masterKey, { userId: 2, providerId: 'DeepSeek' }), /解密失败/);
  assert.throws(() => decryptSecret(cipher, masterKey, { userId: 1, providerId: 'OpenAI' }), /解密失败/);
  assert.throws(() => decryptSecret(cipher, wrongKey, { userId: 1, providerId: 'DeepSeek' }), /解密失败/);

  // 篡改密文或 authTag
  const parts = cipher.split(':');
  parts[4] = Buffer.from('tampered-ciphertext').toString('base64');
  assert.throws(() => decryptSecret(parts.join(':'), masterKey, { userId: 1, providerId: 'DeepSeek' }), /解密失败/);
});

test('JWT：签发、验签、过期与篡改/alg:none 拒绝', () => {
  const secret = randomBytes(32);
  const now = 1_700_000_000_000;
  const token = signJwt({ sub: 7, role: 'user', ver: 2 }, secret, 900, now);

  const decoded = verifyJwt(token, secret, now + 100_000);
  assert.equal(decoded.sub, 7);
  assert.equal(decoded.ver, 2);

  // 过期拦截
  assert.equal(verifyJwt(token, secret, now + 901_000), null);
  // 错误密钥拦截
  assert.equal(verifyJwt(token, randomBytes(32), now + 1000), null);
  // alg=none 伪造拦截
  const [, payloadB64] = token.split('.');
  const fakeHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  assert.equal(verifyJwt(`${fakeHeader}.${payloadB64}.`, secret, now + 1000), null);
});
