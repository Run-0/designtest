import { randomInt, randomUUID } from 'node:crypto';
import { InputError } from './domain.mjs';
import {
  normalizeEmail,
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  hashOtpCode,
  verifyOtpCode,
  hashOpaqueToken,
  generateOpaqueToken,
  signJwt,
  verifyJwt,
} from './crypto-creds.mjs';
import { createRateLimiter } from './rate-limit.mjs';
import { createSliderCaptchaService } from './captcha.mjs';

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_SECONDS = 14 * 24 * 60 * 60;
const OTP_TTL_MS = 10 * 60 * 1000;
const REFRESH_COOKIE_NAME = 'sw_refresh';
const DUMMY_PASSWORD_HASH = 'scrypt$16384$8$1$000102030405060708090a0b0c0d0e0f$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

export function shouldUseSecureCookie(req, config) {
  if (config?.cookieSecureMode === 'true') return true;
  if (config?.cookieSecureMode === 'false') return false;
  if (req?.socket?.encrypted === true) return true;
  if (config?.trustProxy) {
    const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (forwardedProto === 'https') return true;
  }
  return false;
}

export function buildRefreshCookieHeader(value, maxAgeSeconds, req, config) {
  const securePart = shouldUseSecureCookie(req, config) ? '; Secure' : '';
  return `${REFRESH_COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=${maxAgeSeconds}${securePart}`;
}

export function parseCookieHeader(cookieHeader, name) {
  if (typeof cookieHeader !== 'string' || !cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

function getClientIp(req, config) {
  if (config?.trustProxy) {
    const forwarded = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req?.socket?.remoteAddress || '127.0.0.1';
}

function isLoopbackAddress(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function assertAllowedKeys(input, allowed, errorMessage) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !allowed.includes(k))) {
    throw new InputError(errorMessage);
  }
}

function otpErrorToMessage(otpError) {
  const reason = otpError?.reason;
  if (reason === 'too_many_attempts') return new InputError('该验证码已连续输错 5 次，已作废，请重新获取验证码。', 400);
  if (reason === 'expired') return new InputError('验证码已过期，请重新发送。', 400);
  return new InputError('验证码不正确或已失效，请核对后重试。', 400);
}

function publicUserView(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
  };
}

export function createAuthService({
  authStore,
  mailer,
  config,
  clock = () => Date.now(),
  captchaService = null,
  onCaptchaCreated = null,
}) {
  const limiter = createRateLimiter({ now: clock });
  const captcha = captchaService ?? createSliderCaptchaService({
    secret: config.emailOtpSecret,
    clock,
    limiter,
    onChallengeCreated: onCaptchaCreated,
  });

  function createCaptchaChallenge(req) {
    const ip = getClientIp(req, config);
    return captcha.createChallenge(ip);
  }

  function verifyCaptchaChallenge(req, input) {
    const ip = getClientIp(req, config);
    return captcha.verifyChallenge(ip, input);
  }

  function peekCaptchaTarget(challengeId) {
    return captcha.peekChallengeTarget(challengeId);
  }

  function issueSession(user, req) {
    const nowMs = clock();
    const nowIso = new Date(nowMs).toISOString();
    const accessToken = signJwt({
      sub: user.id,
      role: user.role,
      ver: user.tokenVersion,
    }, config.jwtSecret, ACCESS_TTL_SECONDS, nowMs);

    const refreshToken = generateOpaqueToken(32);
    const refreshId = randomUUID();
    const expiresAt = new Date(nowMs + REFRESH_TTL_SECONDS * 1000).toISOString();
    const userAgent = String(req?.headers?.['user-agent'] || '').slice(0, 200);
    authStore.insertRefreshToken({
      id: refreshId,
      userId: user.id,
      tokenHash: hashOpaqueToken(refreshToken),
      userAgent,
      expiresAt,
      createdAt: nowIso,
    });

    return {
      accessToken,
      expiresIn: ACCESS_TTL_SECONDS,
      user: publicUserView(user),
      cookieHeader: buildRefreshCookieHeader(refreshToken, REFRESH_TTL_SECONDS, req, config),
    };
  }

  function authenticateRequest(req) {
    if (config.authMode === 'local') {
      return { userId: 1, role: 'admin', email: 'local@workbench.invalid', displayName: '本地用户', authMode: 'local' };
    }
    const authHeader = String(req?.headers?.authorization || '');
    if (!authHeader.startsWith('Bearer ')) {
      throw new InputError('请先登录后再访问工作台。', 401);
    }
    const token = authHeader.slice(7).trim();
    const payload = verifyJwt(token, config.jwtSecret, clock());
    if (!payload || !Number.isSafeInteger(payload.sub) || payload.sub <= 0) {
      throw new InputError('登录状态已过期或无效，请重新登录。', 401);
    }
    const user = authStore.findUserById(payload.sub);
    if (!user || user.status !== 'active' || user.tokenVersion !== payload.ver) {
      throw new InputError('当前会话已失效（可能密码已修改或账号已在其他设备退出），请重新登录。', 401);
    }
    return {
      userId: user.id,
      role: user.role,
      email: user.email,
      displayName: user.displayName,
      authMode: 'multi_tenant',
    };
  }

  async function sendCode(req, input) {
    assertAllowedKeys(input, ['email', 'purpose', 'captchaToken'], '发送验证码请求参数无效。');
    const email = normalizeEmail(input.email);
    const purpose = ['register', 'reset_password', 'login'].includes(input.purpose) ? input.purpose : '';
    if (!purpose) throw new InputError('验证码用途须为 register、login 或 reset_password。');

    const ip = getClientIp(req, config);
    captcha.consumeToken(ip, input.captchaToken);
    limiter.consumeWindow('otp-email-cooldown', `${purpose}:${email}`, {
      limit: 1,
      windowMs: 60_000,
      message: '发送过于频繁，请稍后再获取验证码',
    });
    limiter.consumeWindow('otp-ip-hourly', ip, {
      limit: 12,
      windowMs: 60 * 60_000,
      message: '当前网络发送验证码次数已达上限',
    });

    if (purpose === 'register') {
      const existing = authStore.findUserByEmail(email);
      if (existing && existing.status !== 'legacy_unclaimed') {
        throw new InputError('该邮箱已注册，请直接登录或使用找回密码。', 409);
      }
    }

    if (purpose === 'login') {
      const user = authStore.findUserByEmail(email);
      if (!user || user.status !== 'active') {
        throw new InputError('该邮箱尚未注册，请先切换到「邮箱注册」完成账号注册。', 404);
      }
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const nowMs = clock();
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + OTP_TTL_MS).toISOString();
    const codeHash = hashOtpCode(config.emailOtpSecret, email, purpose, code);

    if (purpose === 'reset_password') {
      const user = authStore.findUserByEmail(email);
      if (!user || user.status !== 'active') {
        // 对找回密码避免暴露哪些邮箱存在；未注册邮箱直接返回中性提示，也不浪费发信配额。
        return { ok: true, message: '如果该邮箱已在本站注册，验证码已发往你的邮箱（10 分钟内有效）。' };
      }
    }

    await mailer.sendVerificationCode({ to: email, purpose, code, expiresMinutes: 10 });
    authStore.saveEmailCode({ email, purpose, codeHash, expiresAt, requestIp: ip, createdAt });
    return { ok: true, message: '验证码已发送，请查收邮箱（10 分钟内有效）。' };
  }

  async function register(req, input) {
    assertAllowedKeys(input, ['email', 'code', 'password', 'displayName'], '注册请求参数无效。');
    const email = normalizeEmail(input.email);
    const code = typeof input.code === 'string' ? input.code.trim() : '';
    if (!/^\d{6}$/.test(code)) throw new InputError('请输入 6 位数字验证码。');
    const password = validatePasswordStrength(input.password, '密码');
    const rawName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
    if (rawName.includes('\0') || rawName.length > 40) throw new InputError('昵称最多 40 个字符。');
    const displayName = rawName || email.split('@')[0].slice(0, 40);

    const ip = getClientIp(req, config);
    limiter.consumeWindow('otp-verify-ip', ip, {
      limit: 25,
      windowMs: 60_000,
      message: '当前操作过于频繁',
    });

    const passwordHash = await hashPassword(password);
    const nowIso = new Date(clock()).toISOString();
    const allowLocalClaim = isLoopbackAddress(config.bindHost) && isLoopbackAddress(req?.socket?.remoteAddress || '');

    const result = authStore.registerUserWithOtpTx({
      email,
      displayName,
      passwordHash,
      adminEmail: config.adminEmail,
      allowLocalClaim,
      nowIso,
      verifyOtpFn: expectedHex => verifyOtpCode(config.emailOtpSecret, email, 'register', code, expectedHex),
    });
    if (!result.ok) throw otpErrorToMessage(result.otpError);

    const session = issueSession(result.user, req);
    return {
      ...session,
      claimedLegacy: Boolean(result.claimedLegacy),
    };
  }

  async function login(req, input) {
    assertAllowedKeys(input, ['email', 'password'], '登录请求参数无效。');
    const email = normalizeEmail(input.email);
    const password = typeof input.password === 'string' ? input.password : '';
    if (!password) throw new InputError('请输入密码。');

    const ip = getClientIp(req, config);
    limiter.consumeWindow('login-ip', ip, {
      limit: 25,
      windowMs: 60_000,
      message: '登录尝试过于频繁',
    });
    limiter.assertNotLocked('login-fail-email', email, '连续输错密码次数过多，请稍后再试');

    const user = authStore.findUserByEmail(email);
    const targetHash = user && user.status === 'active' && user.passwordHash ? user.passwordHash : DUMMY_PASSWORD_HASH;
    const valid = await verifyPassword(password, targetHash);

    if (!user || user.status !== 'active' || !valid) {
      limiter.recordFailure('login-fail-email', email, { maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 });
      throw new InputError('邮箱或密码错误。', 401);
    }

    limiter.clearFailures('login-fail-email', email);
    authStore.touchUserLogin(user.id, new Date(clock()).toISOString());
    return issueSession(user, req);
  }

  async function loginWithCode(req, input) {
    assertAllowedKeys(input, ['email', 'code'], '验证码登录请求参数无效。');
    const email = normalizeEmail(input.email);
    const code = typeof input.code === 'string' ? input.code.trim() : '';
    if (!/^\d{6}$/.test(code)) throw new InputError('请输入 6 位数字验证码。');

    const ip = getClientIp(req, config);
    limiter.consumeWindow('otp-verify-ip', ip, {
      limit: 25,
      windowMs: 60_000,
      message: '当前操作过于频繁',
    });
    limiter.assertNotLocked('login-fail-email', email, '连续登录失败次数过多，请稍后再试');

    const nowIso = new Date(clock()).toISOString();
    const result = authStore.loginUserWithOtpTx({
      email,
      nowIso,
      verifyOtpFn: expectedHex => verifyOtpCode(config.emailOtpSecret, email, 'login', code, expectedHex),
    });
    if (!result.ok) {
      if (result.otpError) throw otpErrorToMessage(result.otpError);
      throw new InputError('该邮箱尚未注册，请先切换到「邮箱注册」完成账号注册。', 404);
    }

    limiter.clearFailures('login-fail-email', email);
    return issueSession(result.user, req);
  }

  function refresh(req) {
    const rawCookie = parseCookieHeader(req?.headers?.cookie, REFRESH_COOKIE_NAME);
    if (!rawCookie) {
      throw new InputError('未检测到有效登录凭证，请重新登录。', 401);
    }
    const nowMs = clock();
    const nowIso = new Date(nowMs).toISOString();
    const nextRefresh = generateOpaqueToken(32);
    const nextId = randomUUID();
    const nextExpiresAt = new Date(nowMs + REFRESH_TTL_SECONDS * 1000).toISOString();
    const userAgent = String(req?.headers?.['user-agent'] || '').slice(0, 200);

    const rotated = authStore.rotateRefreshTokenTx({
      currentTokenHash: hashOpaqueToken(rawCookie),
      nextId,
      nextTokenHash: hashOpaqueToken(nextRefresh),
      userAgent,
      nextExpiresAt,
      nowIso,
    });
    if (!rotated.ok) {
      const clearHeader = buildRefreshCookieHeader('', 0, req, config);
      const err = new InputError(
        rotated.reason === 'reused'
          ? '检测到异常刷新行为，为保护账号安全已强制退出所有设备，请重新登录。'
          : '登录状态已过期，请重新登录。',
        401,
      );
      err.clearCookieHeader = clearHeader;
      throw err;
    }

    const accessToken = signJwt({
      sub: rotated.user.id,
      role: rotated.user.role,
      ver: rotated.user.tokenVersion,
    }, config.jwtSecret, ACCESS_TTL_SECONDS, nowMs);

    return {
      accessToken,
      expiresIn: ACCESS_TTL_SECONDS,
      user: publicUserView(rotated.user),
      cookieHeader: buildRefreshCookieHeader(nextRefresh, REFRESH_TTL_SECONDS, req, config),
    };
  }

  function logout(req, input = {}) {
    assertAllowedKeys(input ?? {}, ['allDevices'], '退出登录参数无效。');
    const rawCookie = parseCookieHeader(req?.headers?.cookie, REFRESH_COOKIE_NAME);
    const tokenHash = rawCookie ? hashOpaqueToken(rawCookie) : '';
    let userId = null;
    if (input?.allDevices === true) {
      const ctx = authenticateRequest(req);
      userId = ctx.userId;
    }
    authStore.revokeRefreshToken(tokenHash, new Date(clock()).toISOString(), {
      userId,
      allDevices: input?.allDevices === true,
    });
    return {
      ok: true,
      cookieHeader: buildRefreshCookieHeader('', 0, req, config),
    };
  }

  async function resetPassword(req, input) {
    assertAllowedKeys(input, ['email', 'code', 'newPassword'], '重置密码请求参数无效。');
    const email = normalizeEmail(input.email);
    const code = typeof input.code === 'string' ? input.code.trim() : '';
    if (!/^\d{6}$/.test(code)) throw new InputError('请输入 6 位数字验证码。');
    const newPassword = validatePasswordStrength(input.newPassword, '新密码');

    const ip = getClientIp(req, config);
    limiter.consumeWindow('otp-verify-ip', ip, {
      limit: 25,
      windowMs: 60_000,
      message: '当前操作过于频繁',
    });

    const newPasswordHash = await hashPassword(newPassword);
    const nowIso = new Date(clock()).toISOString();
    const res = authStore.resetPasswordWithOtpTx({
      email,
      newPasswordHash,
      nowIso,
      verifyOtpFn: expectedHex => verifyOtpCode(config.emailOtpSecret, email, 'reset_password', code, expectedHex),
    });
    if (!res.ok) {
      if (res.otpError) throw otpErrorToMessage(res.otpError);
      throw new InputError('验证码不正确或账号不可用。', 400);
    }
    limiter.clearFailures('login-fail-email', email);
    return {
      ok: true,
      message: '密码已重置，所有旧设备登录状态已失效，请使用新密码登录。',
      cookieHeader: buildRefreshCookieHeader('', 0, req, config),
    };
  }

  async function changePassword(req, ctx, input) {
    assertAllowedKeys(input, ['currentPassword', 'newPassword'], '修改密码请求参数无效。');
    const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';
    if (!currentPassword) throw new InputError('请填写当前密码。');
    const newPassword = validatePasswordStrength(input.newPassword, '新密码');
    if (currentPassword === newPassword) throw new InputError('新密码不能与当前密码相同。');

    const failKey = String(ctx.userId);
    limiter.assertNotLocked('change-pw', failKey, '连续验证原密码失败次数过多，请稍后再试');

    const user = authStore.findUserById(ctx.userId);
    if (!user || user.status !== 'active' || !(await verifyPassword(currentPassword, user.passwordHash))) {
      limiter.recordFailure('change-pw', failKey, { maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 });
      throw new InputError('当前密码不正确。', 401);
    }

    limiter.clearFailures('change-pw', failKey);
    const nextHash = await hashPassword(newPassword);
    const updatedUser = authStore.updateUserPassword(ctx.userId, nextHash, new Date(clock()).toISOString());
    // 修改密码已立即吊销所有旧设备会话并递增 token_version，同时为当前操作终端续签全新会话避免误退登录页。
    return issueSession(updatedUser, req);
  }

  return {
    authenticateRequest,
    createCaptchaChallenge,
    verifyCaptchaChallenge,
    peekCaptchaTarget,
    sendCode,
    register,
    login,
    loginWithCode,
    refresh,
    logout,
    resetPassword,
    changePassword,
  };
}
