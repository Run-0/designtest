import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createApp } from '../server.mjs';
import { loadRuntimeConfig } from '../env-config.mjs';

const VALID_BODY = '这是多租户服务端隔离集成测试的正文，用于验证不同注册用户间的数据、密钥、护栏与会话完全隔离，绝不代表实际运行数据。'.repeat(2);

function makeSecrets() {
  return {
    CREDS_MASTER_KEY: randomBytes(32).toString('hex'),
    JWT_SECRET: randomBytes(32).toString('hex'),
    EMAIL_OTP_SECRET: randomBytes(32).toString('hex'),
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('multi_tenant HTTP 全流程：COOKIE_SECURE=auto、防抢注、JWT 撤销、BYOK HKDF 隔离、SSRF 拦截与并发不互相锁定', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-multi-auth-test-'));
  const dbFile = join(dir, 'workbench.db');

  // 先预置一条本地历史资料（模拟老用户的单机数据迁上云）
  const preApp = createApp({ dbFile });
  await new Promise((resolve, reject) => { preApp.once('error', reject); preApp.listen(0, '127.0.0.1', resolve); });
  const preBase = `http://127.0.0.1:${preApp.address().port}`;
  const seeded = await fetch(`${preBase}/api/sources`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '站长本地旧资料', content: '站长本地专有积分解法：令 u = x^2 凑微分。' }),
  });
  assert.equal(seeded.status, 200);
  await new Promise(resolve => { preApp.close(resolve); preApp.closeAllConnections(); });

  const sentMails = [];
  const u1Started = deferred();
  const u1Gate = deferred();
  let u1Turn = 0;

  const secrets = makeSecrets();
  const multiConfig = loadRuntimeConfig({
    AUTH_MODE: 'multi_tenant',
    BIND_HOST: '0.0.0.0', // 模拟公网非 loopback 监听，验证 ADMIN_EMAIL 防抢注锁定与 LAN Cookie 行为
    TRUST_PROXY: '1',
    COOKIE_SECURE: 'auto',
    ADMIN_EMAIL: 'owner@example.com',
    MAIL_MODE: 'console',
    ...secrets,
  });

  const captchaTargets = new Map();
  const app = createApp({
    dbFile,
    config: multiConfig,
    onDevMail: entry => sentMails.push(entry),
    onCaptchaCreated: info => captchaTargets.set(info.challengeId, info.targetX),
    async fetchImpl(url, init) {
      const target = new URL(url);
      if (target.pathname.endsWith('/user/balance')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', granted_balance: '10.00', topped_up_balance: '0.00' }] }),
        };
      }
      if (target.pathname.endsWith('/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'deepseek-flash' }, { id: 'gpt-4o-mini' }] }),
        };
      }
      if (target.pathname.endsWith('/chat/completions')) {
        const authHeader = init?.headers?.Authorization || '';
        if (authHeader.includes('sk-owner-secret')) {
          u1Turn += 1;
          if (u1Turn === 1) {
            u1Started.resolve();
            await u1Gate.promise;
          }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  fitScore: 9,
                  verdict: 'fit',
                  reasons: ['测试契合理由'],
                  missingSources: [],
                  recommendedTitle: authHeader.includes('sk-owner-secret') ? '站长灵感标题' : '陌生人灵感标题',
                  recommendedAngle: '角度说明',
                }),
              },
            }],
            usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
          }),
        };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    },
  });

  t.after(async () => {
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
    await rm(dir, { recursive: true, force: true });
  });

  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const req = async (path, { method = 'GET', body, token = '', cookie = '', headers = {} } = {}) => {
    const reqHeaders = { Accept: 'application/json', ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;
    if (cookie) reqHeaders.Cookie = cookie;
    if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.getSetCookie?.()[0] || res.headers.get('set-cookie') || '';
    const text = await res.text();
    let jsonBody = null;
    try { jsonBody = JSON.parse(text); } catch { /* HTML or empty */ }
    return { status: res.status, text, json: jsonBody, setCookie };
  };

  async function solveCaptcha() {
    const ch = await req('/api/auth/captcha');
    assert.equal(ch.status, 200);
    assert.equal('targetX' in ch.json, false);
    const targetX = captchaTargets.get(ch.json.challengeId);
    assert.ok(Number.isFinite(targetX));
    const trail = Array.from({ length: 11 }, (_, i) => [Number(((targetX * i) / 10).toFixed(1)), 300 + (i % 3), i * 32]);
    const ver = await req('/api/auth/captcha/verify', {
      method: 'POST',
      body: { challengeId: ch.json.challengeId, offsetX: targetX, durationMs: 320, trail },
    });
    assert.equal(ver.status, 200);
    assert.ok(ver.json.captchaToken);
    return ver.json.captchaToken;
  }

  // 1. 未认证不能访问业务接口与旧独立页，health 不泄露模型连接详情，dev-captcha 默认关闭返回 404
  const health = await req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.authMode, 'multi_tenant');
  assert.equal('modelConnected' in health.json, false);
  assert.equal((await req('/api/state')).status, 401);
  assert.equal((await req('/connect.html')).status, 404);
  assert.equal((await req('/api/auth/dev-captcha?id=any')).status, 404);

  // 未通过人机验证直接调发码接口必须拦截 400
  assert.equal((await req('/api/auth/send-code', { method: 'POST', body: { email: 'user2@example.com', purpose: 'register' } })).status, 400);

  // 2. 陌生人抢先用 HTTP (模拟局域网测试，无 X-Forwarded-Proto: https) 注册，必须省略 Secure 且不能抢到 id=1！
  const capUser2 = await solveCaptcha();
  assert.equal((await req('/api/auth/send-code', { method: 'POST', body: { email: 'user2@example.com', purpose: 'register', captchaToken: capUser2 } })).status, 200);
  // 同一张人机令牌严禁重放
  assert.equal((await req('/api/auth/send-code', { method: 'POST', body: { email: 'user2@example.com', purpose: 'register', captchaToken: capUser2 } })).status, 400);
  // 拿新令牌也仍受同邮箱 60 秒冷却校验
  const capUser2Again = await solveCaptcha();
  assert.equal((await req('/api/auth/send-code', { method: 'POST', body: { email: 'user2@example.com', purpose: 'register', captchaToken: capUser2Again } })).status, 429);

  const user2Code = sentMails.find(m => m.to === 'user2@example.com').code;
  const reg2 = await req('/api/auth/register', {
    method: 'POST',
    body: { email: 'user2@example.com', code: user2Code, password: 'UserTwoPass99!', displayName: '二号创作者' },
  });
  assert.equal(reg2.status, 200);
  assert.equal(reg2.json.user.id, 2);
  assert.equal(reg2.json.user.role, 'user');
  assert.equal(reg2.json.claimedLegacy, false);
  assert.ok(reg2.setCookie.includes('HttpOnly') && reg2.setCookie.includes('SameSite=Lax'));
  assert.equal(/;\s*Secure\b/i.test(reg2.setCookie), false, '纯 HTTP 请求时 COOKIE_SECURE=auto 必须省略 Secure');
  const cookie2 = reg2.setCookie.split(';')[0];

  const state2 = await req('/api/state', { token: reg2.json.accessToken });
  assert.equal(state2.status, 200);
  assert.equal(state2.json.sources.some(s => s.title === '站长本地旧资料'), false, '二号用户绝不能看到站长旧资料');

  // 3. 站长通过 HTTPS 代理（X-Forwarded-Proto: https）注册 ADMIN_EMAIL，必须附带 Secure 并认领 id=1 旧资料！
  const capOwner = await solveCaptcha();
  assert.equal((await req('/api/auth/send-code', { method: 'POST', body: { email: 'owner@example.com', purpose: 'register', captchaToken: capOwner } })).status, 200);
  const ownerCode = sentMails.find(m => m.to === 'owner@example.com').code;
  const reg1 = await req('/api/auth/register', {
    method: 'POST',
    headers: { 'X-Forwarded-Proto': 'https' },
    body: { email: 'owner@example.com', code: ownerCode, password: 'OwnerPass123!', displayName: '站长账号' },
  });
  assert.equal(reg1.status, 200);
  assert.equal(reg1.json.user.id, 1);
  assert.equal(reg1.json.user.role, 'admin');
  assert.equal(reg1.json.claimedLegacy, true);
  assert.ok(/;\s*Secure\b/i.test(reg1.setCookie), '可信反代 HTTPS 下 COOKIE_SECURE=auto 必须附加 Secure');

  const state1 = await req('/api/state', { token: reg1.json.accessToken });
  assert.equal(state1.json.sources.some(s => s.title === '站长本地旧资料'), true);

  // 4. SSRF 与 Ollama 隐藏检查：公网多租户模式拦截 http://、127.0.0.1、169.254.169.254
  const ssrf1 = await req('/api/connection/provider', {
    method: 'POST',
    token: reg1.json.accessToken,
    body: { name: '恶意内网', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'sk-custom-key-123456', custom: true },
  });
  assert.equal(ssrf1.status, 400);
  assert.match(ssrf1.json.error, /https:\/\//);

  const ssrf2 = await req('/api/connection/provider', {
    method: 'POST',
    token: reg1.json.accessToken,
    body: { name: '恶意元数据', baseUrl: 'https://169.254.169.254/latest', apiKey: 'sk-custom-key-123456', custom: true },
  });
  assert.equal(ssrf2.status, 400);
  assert.match(ssrf2.json.error, /禁止访问本机或内网/);

  // 5. 站长与二号各自保存自己的 API Key（BYOK HKDF + GCM 托管），且不泄漏给对方
  const save1 = await req('/api/connection/provider', {
    method: 'POST',
    token: reg1.json.accessToken,
    body: { id: 'DeepSeek', baseUrl: 'https://api.deepseek.com', apiKey: 'sk-owner-secret-key-000001' },
  });
  assert.equal(save1.status, 200);
  assert.equal(save1.json.providers.some(p => p.id === 'Ollama'), false, '公网多租户模式应隐藏本机 Ollama 预设');
  assert.equal(JSON.stringify(save1.json).includes('sk-owner-secret'), false);

  const save2 = await req('/api/connection/provider', {
    method: 'POST',
    token: reg2.json.accessToken,
    body: { id: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-usertwo-secret-key-0002' },
  });
  assert.equal(save2.status, 200);

  const status1Check = await req('/api/connection/status', { token: reg1.json.accessToken });
  const status2Check = await req('/api/connection/status', { token: reg2.json.accessToken });
  assert.equal(status1Check.json.provider, 'DeepSeek');
  assert.equal(status2Check.json.provider, 'OpenAI');

  // 6. 并发隔离：站长正在异步调用模型且卡在门闩上时，二号用户必须能够正常完成模型调用（不被锁成 409）！
  const ownerIdeaPromise = req('/api/plan/evaluate-idea', {
    method: 'POST',
    token: reg1.json.accessToken,
    body: { idea: '站长测试想法并发不会卡死二号用户' },
  });
  await u1Started.promise;

  // 站长自己并发第二发会得到 409
  const ownerConflict = await req('/api/plan/evaluate-idea', {
    method: 'POST',
    token: reg1.json.accessToken,
    body: { idea: '同一账号并发应当阻塞' },
  });
  assert.equal(ownerConflict.status, 409);

  // 但二号用户不受站长影响，直接成功返回
  const user2Idea = await req('/api/plan/evaluate-idea', {
    method: 'POST',
    token: reg2.json.accessToken,
    body: { idea: '二号用户的想法正常执行不受他人锁定影响' },
  });
  assert.equal(user2Idea.status, 200);
  assert.equal(user2Idea.json.recommendedTitle, '陌生人灵感标题');

  u1Gate.resolve();
  const ownerDone = await ownerIdeaPromise;
  assert.equal(ownerDone.status, 200);
  assert.equal(ownerDone.json.recommendedTitle, '站长灵感标题');

  // 7. Refresh 轮换 + 修改密码使旧 Access JWT 立即失效 + 登出清 Cookie 属性匹配
  const ref2 = await req('/api/auth/refresh', { method: 'POST', cookie: cookie2 });
  assert.equal(ref2.status, 200);
  const oldAccess2 = reg2.json.accessToken;
  const changePw2 = await req('/api/auth/change-password', {
    method: 'POST',
    token: ref2.json.accessToken,
    body: { currentPassword: 'UserTwoPass99!', newPassword: 'UserTwoNewPass77!' },
  });
  assert.equal(changePw2.status, 200);
  // 旧 Access JWT 纵然仍在 15 分钟有效期内，因为 token_version 已递增，立刻被拦截 401！
  assert.equal((await req('/api/state', { token: oldAccess2 })).status, 401);
  // 改密后返回的新 Access JWT 立即可用
  assert.equal((await req('/api/state', { token: changePw2.json.accessToken })).status, 200);

  // 用新密码登录并登出（验证 Set-Cookie 清空属性一致性）
  const logout2 = await req('/api/auth/logout', {
    method: 'POST',
    headers: { 'X-Forwarded-Proto': 'https' },
    cookie: changePw2.setCookie.split(';')[0],
  });
  assert.equal(logout2.status, 200);
  assert.ok(logout2.setCookie.includes('Max-Age=0') && /;\s*Secure\b/i.test(logout2.setCookie));

  // 二号用户写入自己数据不出现在一号用户导出中
  const plan2 = await req('/api/plan', {
    method: 'POST',
    token: changePw2.json.accessToken,
    body: { items: [{ title: '二号专属选题', angle: VALID_BODY, reason: '隔离校验', estimatedMinutes: 30, sourceIds: [] }] },
  });
  assert.equal(plan2.status, 200);
  const export1 = await req('/api/export', { token: reg1.json.accessToken });
  assert.equal(export1.json.items.some(i => i.title === '二号专属选题'), false);

  // 8. 邮箱验证码免密快捷登录（未注册拦截 404 -> 已注册发码 -> 错码拒绝 -> 正码登录签发 Cookie -> 同码重放拦截）
  const capUnknown = await solveCaptcha();
  const unknownLoginCode = await req('/api/auth/send-code', {
    method: 'POST',
    body: { email: 'ghost@163.com', purpose: 'login', captchaToken: capUnknown },
  });
  assert.equal(unknownLoginCode.status, 404);

  const capLogin2 = await solveCaptcha();
  const sendLoginCode = await req('/api/auth/send-code', {
    method: 'POST',
    body: { email: 'user2@example.com', purpose: 'login', captchaToken: capLogin2 },
  });
  assert.equal(sendLoginCode.status, 200);
  const loginOtp = sentMails.filter(m => m.to === 'user2@example.com' && m.purpose === 'login').at(-1)?.code;
  assert.match(loginOtp, /^\d{6}$/);

  const wrongOtpRes = await req('/api/auth/login-code', {
    method: 'POST',
    body: { email: 'user2@example.com', code: loginOtp === '000000' ? '111111' : '000000' },
  });
  assert.equal(wrongOtpRes.status, 400);

  const okOtpLogin = await req('/api/auth/login-code', {
    method: 'POST',
    body: { email: 'user2@example.com', code: loginOtp },
  });
  assert.equal(okOtpLogin.status, 200);
  assert.ok(okOtpLogin.json.accessToken);
  assert.ok(okOtpLogin.setCookie?.includes('sw_refresh='));
  assert.equal((await req('/api/state', { token: okOtpLogin.json.accessToken })).status, 200);

  // 单次消费防重放
  const replayOtpLogin = await req('/api/auth/login-code', {
    method: 'POST',
    body: { email: 'user2@example.com', code: loginOtp },
  });
  assert.equal(replayOtpLogin.status, 400);
});
