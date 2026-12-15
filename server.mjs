import http from 'node:http';
import { readFileSync, existsSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mutate, report, calculateTimeBudget, InputError } from './domain.mjs';
import {
  createAiClient,
  describeAiAvailability,
  beijingDayKey,
  DEFAULT_DAILY_LIMIT_CNY,
  buildPresetProvidersList,
} from './ai-client.mjs';
import { generateAiDraft, refineAiDraft, generateAiPlan, evaluateInspiration, verifyDraftAgainstSources, diagnosePerformanceWithAi, generateVideoStoryboard } from './ai-workflow.mjs';
import { VOICE_PRESETS, synthesizeSpeech, buildLocalStoryboard } from './video-tts.mjs';
import { extractDocumentSource } from './document-importer.mjs';
import { extractMetricsFromInput, matchImportedMetricRows } from './metrics-importer.mjs';
import { createJsonStore, validStoredState } from './store.mjs';
import { createSqliteStore } from './sqlite-store.mjs';
import { loadRuntimeConfig } from './env-config.mjs';
import { createMailer } from './mailer.mjs';
import { createAuthService } from './auth.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 192 * 1024;
const PUBLIC_FILES = new Map([
  ['/ai-connection.js', ['ai-connection.js', 'text/javascript; charset=utf-8']],
  ['/connect.html', ['connect.html', 'text/html; charset=utf-8']],
  ['/connect.js', ['connect.js', 'text/javascript; charset=utf-8']],
]);
const ASSET_MIME_TYPES = {
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  wasm: 'application/wasm',
  woff2: 'font/woff2',
  woff: 'font/woff',
};

function isLoopbackHostName(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

function resolveStore({ store = null, dataFile = null, dbFile = null, env = {} } = {}) {
  if (store) return store;
  if (dbFile) {
    return createSqliteStore({ dbFile, migrateFromJson: dataFile });
  }
  if (dataFile) {
    return createJsonStore({ dataFile });
  }
  const defaultJson = join(ROOT, 'data', 'workspace.json');
  if (env?.STORAGE_MODE === 'json' || process.env.STORAGE_MODE === 'json') {
    return createJsonStore({ dataFile: defaultJson });
  }
  return createSqliteStore({
    dbFile: join(ROOT, 'data', 'workbench.db'),
    migrateFromJson: defaultJson,
    legacyBudgetFile: join(ROOT, '.local', 'ai-budget.json'),
  });
}

function json(res, status, value, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  res.end(JSON.stringify(value));
}

function wantsSse(req, url) {
  return String(req.headers.accept || '').toLowerCase().includes('text/event-stream')
    || url.searchParams.get('stream') === '1';
}

function beginSse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  let closed = false;
  res.on('close', () => { closed = true; });
  return {
    send(event, data) {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      if (closed || res.writableEnded) return;
      closed = true;
      res.end();
    },
  };
}

async function bodyOf(req, maxBytes = MAX_BODY) {
  const mediaType = (req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    throw new InputError('写入请求须使用 application/json。', 415);
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new InputError('提交内容过大，请精简参考资料。', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw new InputError('请求不是有效的 JSON。'); }
}

function validateHostAndOrigin(req, serverPort, config) {
  const host = String(req.headers.host ?? '').toLowerCase();
  if (!host || /[\s\0\\/@]/.test(host)) {
    throw new InputError('请求 Host 头无效。', 403);
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    throw new InputError('不允许跨站请求。', 403);
  }

  const loopbackBind = isLoopbackHostName(config.bindHost);
  if (config.authMode === 'local' && loopbackBind && !config.allowedOrigins.length) {
    if (![`127.0.0.1:${serverPort}`, `localhost:${serverPort}`].includes(host)) {
      throw new InputError('仅接受本机地址访问。', 403);
    }
    if (req.headers.origin && ![`http://127.0.0.1:${serverPort}`, `http://localhost:${serverPort}`].includes(req.headers.origin.toLowerCase())) {
      throw new InputError('不允许其他网站访问本地工作台接口。', 403);
    }
    return 'http';
  }

  const forwardedProto = config.trustProxy
    ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
    : '';
  const proto = req.socket?.encrypted || forwardedProto === 'https' ? 'https' : 'http';

  const allowedOrigins = new Set(config.allowedOrigins);
  if (loopbackBind) {
    allowedOrigins.add(`http://127.0.0.1:${serverPort}`);
    allowedOrigins.add(`http://localhost:${serverPort}`);
  }
  const allowedHosts = new Set([...allowedOrigins].map(o => new URL(o).host.toLowerCase()));

  if (allowedOrigins.size > 0) {
    if (!allowedHosts.has(host)) {
      throw new InputError('仅接受已授权域名访问。', 403);
    }
    if (req.headers.origin && !allowedOrigins.has(String(req.headers.origin).toLowerCase())) {
      throw new InputError('不允许未授权来源访问工作台接口。', 403);
    }
  } else if (req.headers.origin) {
    const expectedSameOrigin = `${proto}://${host}`;
    if (String(req.headers.origin).toLowerCase() !== expectedSameOrigin) {
      throw new InputError('不允许跨站来源访问工作台接口。', 403);
    }
  }
  return proto;
}

export function createApp({
  store = null,
  dataFile = null,
  dbFile = null,
  aiDirectory = null,
  aiClient = null,
  config = null,
  env = null,
  mailer = null,
  onDevMail = null,
  onCaptchaCreated = null,
  fetchImpl = null,
  ttsSynthesizer = synthesizeSpeech,
} = {}) {
  const runtimeConfig = config ?? loadRuntimeConfig(env ?? {}, { rootDir: ROOT, loadDotEnv: false });
  const activeStore = resolveStore({ store, dataFile, dbFile, env: env ?? {} });

  if (runtimeConfig.authMode === 'multi_tenant' && (activeStore.kind !== 'sqlite' || !activeStore.authStore || !activeStore.providerStore)) {
    throw new InputError('多租户模式必须使用 SQLite v2 事务存储。', 500);
  }

  // 启动即刻校验库格式与完整性；不将可变状态缓存为跨请求共享的单例变量。
  activeStore.load(1);

  const isMultiTenant = runtimeConfig.authMode === 'multi_tenant';
  const ai = aiClient ?? (
    isMultiTenant
      ? createAiClient({
          directory: aiDirectory,
          usageStore: activeStore.usageStore,
          providerStore: activeStore.providerStore,
          masterKeyBytes: runtimeConfig.credsMasterKey,
          multiTenant: true,
          allowLocalHttp: false,
          allowToppedUp: true,
          ...(fetchImpl ? { fetchImpl } : {}),
        })
      : (aiDirectory
          ? createAiClient({
              directory: aiDirectory,
              usageStore: activeStore.usageStore ?? null,
              multiTenant: false,
              allowLocalHttp: true,
              allowToppedUp: true,
              ...(fetchImpl ? { fetchImpl } : {}),
            })
          : null)
  );

  const devInbox = [];
  const activeMailer = mailer ?? createMailer({
    mailMode: runtimeConfig.mailMode,
    smtp: runtimeConfig.smtp,
    onDevMail: entry => {
      if (onDevMail) {
        onDevMail(entry);
        return;
      }
      if (runtimeConfig.allowDevMailPeek) {
        devInbox.unshift(entry);
        if (devInbox.length > 50) devInbox.length = 50;
      } else {
        console.log(`[MAIL_MODE=console] 验证码已生成（邮箱：${entry.to}，验证码：${entry.code}）`);
      }
    },
  });

  const authService = isMultiTenant && activeStore.authStore
    ? createAuthService({
        authStore: activeStore.authStore,
        mailer: activeMailer,
        config: runtimeConfig,
        onCaptchaCreated,
      })
    : {
        authenticateRequest: () => ({ userId: 1, role: 'admin', email: 'local@workbench.invalid', displayName: '本地用户', authMode: 'local' }),
      };

  const activeServerTasks = new Map();

  async function runTrackedAiTask(userId, meta, fn) {
    activeServerTasks.set(userId, { ...meta, startedAt: new Date().toISOString() });
    try {
      return await fn();
    } finally {
      activeServerTasks.delete(userId);
    }
  }

  const connectionStatus = (userId = 1) => {
    const scopedAi = ai?.forUser ? ai.forUser(userId) : ai;
    const dayKey = beijingDayKey(Date.now());
    let usageSummary = null;
    if (activeStore.usageStore) {
      try {
        usageSummary = activeStore.usageStore.getAiUsageSummary(dayKey, userId);
      } catch {
        usageSummary = null;
      }
    } else {
      usageSummary = {
        mode: 'daily_guard',
        dayKey,
        dailyLimitCny: DEFAULT_DAILY_LIMIT_CNY,
        lastDailyLimitCny: DEFAULT_DAILY_LIMIT_CNY,
        todaySpentCny: 0,
        todayRemainingCny: DEFAULT_DAILY_LIMIT_CNY,
        todayAttempts: 0,
        todayTokens: 0,
        totalSpentCny: 0,
        totalAttempts: 0,
        totalTokens: 0,
        unlimited: false,
      };
    }
    const result = scopedAi?.status() ?? {
      configured: false,
      provider: 'DeepSeek',
      providerId: 'DeepSeek',
      providerName: 'DeepSeek',
      model: 'deepseek-flash',
      baseUrl: 'https://api.deepseek.com',
      lastVerifiedAt: null,
      providers: buildPresetProvidersList({ excludeLocalOnly: isMultiTenant }),
      usageSummary,
      availability: describeAiAvailability({ configured: false, usageSummary }),
    };
    const runningTask = activeServerTasks.get(userId);
    if (runningTask && (result.availability.canGenerateDraft || result.availability.code === 'request_locked')) {
      const lockInfo = {
        kind: 'active',
        task: runningTask.task,
        page: runningTask.page,
        taskLabel: runningTask.taskLabel,
        startedAt: runningTask.startedAt,
        canClear: false,
      };
      result.availability = describeAiAvailability({
        configured: result.configured,
        usageSummary: result.usageSummary ?? usageSummary,
        locked: true,
        lockInfo,
      });
    }
    return result;
  };

  // 免费 TTS 轻量防刷（每用户每 5 分钟最多 45 次单幕合成，正常多幕批量合成完全宽裕）
  const ttsRateBuckets = new Map();
  function checkTtsRateLimit(key) {
    const nowMs = Date.now();
    const windowMs = 5 * 60 * 1000;
    const prev = (ttsRateBuckets.get(key) || []).filter(t => nowMs - t < windowMs);
    if (prev.length >= 45) {
      throw new InputError('短时间内合成语音次数较多，请稍等片刻再试。', 429);
    }
    prev.push(nowMs);
    ttsRateBuckets.set(key, prev);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//')) {
        throw new InputError('请求路径无效。', 400);
      }
      const port = server.address()?.port;
      const proto = validateHostAndOrigin(req, port, runtimeConfig);
      const url = new URL(req.url, `${proto}://${req.headers.host}`);

      if (req.method === 'GET' && url.pathname === '/api/health') {
        if (!isMultiTenant) {
          return json(res, 200, {
            ok: true,
            mode: 'template',
            modelConnected: connectionStatus(1).configured,
            platformConnected: false,
          });
        }
        return json(res, 200, {
          ok: true,
          authMode: 'multi_tenant',
          mailMode: runtimeConfig.mailMode,
          mode: 'template',
          platformConnected: false,
        });
      }

      // ---- 认证公开接口（仅在 multi_tenant 模式下真实启用） ----
      if (url.pathname.startsWith('/api/auth/')) {
        if (!isMultiTenant) {
          if (req.method === 'GET' && url.pathname === '/api/auth/me') {
            return json(res, 200, {
              authMode: 'local',
              user: { id: 1, email: 'local@workbench.invalid', displayName: '本地用户', role: 'admin' },
            });
          }
          throw new InputError('当前处于本地免登录模式（AUTH_MODE=local），无需调用登录认证接口。', 404);
        }

        if (req.method === 'GET' && url.pathname === '/api/auth/dev-inbox') {
          if (!runtimeConfig.allowDevMailPeek) throw new InputError('未开启开发测试邮箱查看功能。', 404);
          const emailFilter = String(url.searchParams.get('email') || '').trim().toLowerCase();
          const list = emailFilter ? devInbox.filter(m => m.to === emailFilter) : devInbox;
          return json(res, 200, { messages: list });
        }
        if (req.method === 'GET' && url.pathname === '/api/auth/dev-captcha') {
          if (!runtimeConfig.allowDevMailPeek) throw new InputError('未开启开发测试辅助接口。', 404);
          const cid = String(url.searchParams.get('id') || '').trim();
          const target = authService.peekCaptchaTarget(cid);
          if (!target) throw new InputError('未找到拼图题目。', 404);
          return json(res, 200, target);
        }
        if (req.method === 'GET' && url.pathname === '/api/auth/captcha') {
          return json(res, 200, authService.createCaptchaChallenge(req));
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/captcha/verify') {
          const input = await bodyOf(req);
          return json(res, 200, authService.verifyCaptchaChallenge(req, input));
        }
        if (req.method === 'GET' && url.pathname === '/api/auth/me') {
          const ctx = authService.authenticateRequest(req);
          return json(res, 200, {
            authMode: 'multi_tenant',
            user: { id: ctx.userId, email: ctx.email, displayName: ctx.displayName, role: ctx.role },
          });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/send-code') {
          const input = await bodyOf(req);
          return json(res, 200, await authService.sendCode(req, input));
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/register') {
          const input = await bodyOf(req);
          const result = await authService.register(req, input);
          return json(res, 200, {
            accessToken: result.accessToken,
            expiresIn: result.expiresIn,
            user: result.user,
            claimedLegacy: result.claimedLegacy,
          }, { 'Set-Cookie': result.cookieHeader });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/login') {
          const input = await bodyOf(req);
          const result = await authService.login(req, input);
          return json(res, 200, {
            accessToken: result.accessToken,
            expiresIn: result.expiresIn,
            user: result.user,
          }, { 'Set-Cookie': result.cookieHeader });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/login-code') {
          const input = await bodyOf(req);
          const result = await authService.loginWithCode(req, input);
          return json(res, 200, {
            accessToken: result.accessToken,
            expiresIn: result.expiresIn,
            user: result.user,
          }, { 'Set-Cookie': result.cookieHeader });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/refresh') {
          if (req.headers['content-type']) await bodyOf(req);
          const result = authService.refresh(req);
          return json(res, 200, {
            accessToken: result.accessToken,
            expiresIn: result.expiresIn,
            user: result.user,
          }, { 'Set-Cookie': result.cookieHeader });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
          const input = req.headers['content-type'] ? await bodyOf(req) : {};
          const result = authService.logout(req, input);
          return json(res, 200, { ok: result.ok }, { 'Set-Cookie': result.cookieHeader });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/reset-password') {
          const input = await bodyOf(req);
          const result = await authService.resetPassword(req, input);
          return json(res, 200, { ok: result.ok, message: result.message }, { 'Set-Cookie': result.cookieHeader });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/change-password') {
          const ctx = authService.authenticateRequest(req);
          const input = await bodyOf(req);
          const result = await authService.changePassword(req, ctx, input);
          return json(res, 200, {
            accessToken: result.accessToken,
            expiresIn: result.expiresIn,
            user: result.user,
          }, { 'Set-Cookie': result.cookieHeader });
        }
        throw new InputError('没有这个认证接口。', 404);
      }

      // ---- 以下所有业务 /api/* 路由强制经过鉴权上下文，绝不信任客户端传 userId ----
      if (url.pathname.startsWith('/api/')) {
        const ctx = authService.authenticateRequest(req);
        const userId = ctx.userId;
        const scopedAi = ai?.forUser ? ai.forUser(userId) : ai;

        if (req.method === 'GET' && url.pathname === '/api/state') {
          return json(res, 200, activeStore.load(userId));
        }
        if (req.method === 'GET' && url.pathname === '/api/report') {
          return json(res, 200, report(activeStore.load(userId)));
        }
        if (req.method === 'GET' && url.pathname === '/api/connection/status') {
          return json(res, 200, connectionStatus(userId));
        }
        if (req.method === 'GET' && url.pathname === '/api/connection/balance') {
          if (!scopedAi?.probeBalance) {
            return json(res, 200, { supported: false, checked: false, message: '当前服务未开启远端账户余额查询。' });
          }
          try {
            return json(res, 200, await scopedAi.probeBalance());
          } catch (error) {
            const message = error instanceof InputError ? error.message : '远端账户余额查询失败，请检查网络连接。';
            return json(res, 200, { supported: true, checked: false, message });
          }
        }
        if (req.method === 'GET' && url.pathname === '/api/connection/logs') {
          const rawLimit = url.searchParams.get('limit');
          const parsedLimit = rawLimit === null ? 50 : Number(rawLimit);
          if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
            throw new InputError('运行记录数量须为 1 到 100 的整数。');
          }
          const rawStatus = url.searchParams.get('status') || 'all';
          if (!['all', 'success', 'failed', 'pending'].includes(rawStatus)) {
            throw new InputError('运行记录筛选状态无效。');
          }
          if (scopedAi?.listUsageLogs) {
            return json(res, 200, scopedAi.listUsageLogs({ limit: parsedLimit, status: rawStatus }));
          }
          const dayKey = beijingDayKey(Date.now());
          const summary = activeStore.usageStore ? activeStore.usageStore.getAiUsageSummary(dayKey, userId) : connectionStatus(userId).usageSummary;
          const logs = activeStore.usageStore?.listAiUsageLogs
            ? activeStore.usageStore.listAiUsageLogs({ userId, limit: parsedLimit, status: rawStatus })
            : [];
          return json(res, 200, { summary, logs });
        }
        if (req.method === 'GET' && url.pathname === '/api/export') {
          return json(res, 200, activeStore.load(userId), {
            'Content-Disposition': `attachment; filename="solo-workspace-${new Date().toISOString().slice(0, 10)}.json"`,
          });
        }
        if (req.method === 'POST' && url.pathname === '/api/import-backup') {
          const input = await bodyOf(req, 12 * 1024 * 1024);
          if (!validStoredState(input, activeStore.limits)) {
            throw new InputError('备份文件格式无效、缺少必填字段或超出存储上限，未覆盖当前工作区。');
          }
          let backupCreated = false;
          try {
            if (typeof activeStore.createBackupSnapshot === 'function') {
              backupCreated = Boolean(activeStore.createBackupSnapshot('import_backup'));
            } else if (activeStore.location && existsSync(activeStore.location)) {
              copyFileSync(activeStore.location, `${activeStore.location}.bak_before_import_backup.${Date.now()}`);
              backupCreated = true;
            }
          } catch {
            throw new InputError('导入前自动创建原库安全备份失败，为保护现有数据已中止恢复。', 500);
          }
          const restored = structuredClone(input);
          restored.events = [
            {
              id: randomUUID(),
              type: 'restore-backup',
              message: `已从本地备份文件恢复工作区数据（共 ${restored.sources.length} 份资料、${restored.items.length} 条内容${backupCreated ? '，恢复前已自动备份原库' : ''}）。`,
              createdAt: new Date().toISOString(),
            },
            ...(Array.isArray(restored.events) ? restored.events : []),
          ].slice(0, activeStore.limits.maxEvents);
          activeStore.save(restored, userId);
          return json(res, 200, activeStore.load(userId));
        }
        if (req.method === 'POST' && url.pathname === '/api/connection/key') {
          if (!scopedAi) throw new InputError('隔离测试服务不允许保存真实凭据。');
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('凭据请求格式错误。');
          return json(res, 200, await scopedAi.installKey(input, { overwrite: true }));
        }
        if (req.method === 'POST' && url.pathname === '/api/connection/provider') {
          if (!scopedAi?.saveProvider) throw new InputError('当前服务未启用多渠道配置。');
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['id', 'name', 'baseUrl', 'apiKey', 'custom', 'noKeyNeeded', 'syncModels', 'activate', 'selectedModels', 'models'].includes(k))) {
            throw new InputError('供应商渠道配置参数无效。');
          }
          return json(res, 200, await scopedAi.saveProvider(input));
        }
        if (req.method === 'POST' && url.pathname === '/api/connection/provider/delete') {
          if (!scopedAi?.clearProviderOrDelete) throw new InputError('当前服务未启用多渠道管理。');
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['id', 'action'].includes(k))
            || typeof input.id !== 'string'
            || (input.action !== undefined && !['clearKey', 'delete', 'restore'].includes(input.action))) {
            throw new InputError('渠道删除或清密参数无效。');
          }
          return json(res, 200, scopedAi.clearProviderOrDelete(input));
        }
        if (req.method === 'POST' && url.pathname === '/api/connection/provider/sync') {
          if (!scopedAi?.syncProviderModels) throw new InputError('当前服务未启用模型列表同步。');
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'providerId')) {
            throw new InputError('同步模型参数无效。');
          }
          return json(res, 200, await scopedAi.syncProviderModels(input.providerId));
        }
        if (req.method === 'POST' && url.pathname === '/api/connection/active-model') {
          if (!scopedAi?.setActiveModel) throw new InputError('当前服务未启用多模型切换。');
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['providerId', 'model'].includes(k))) {
            throw new InputError('切换模型参数无效。');
          }
          return json(res, 200, scopedAi.setActiveModel(input));
        }
        if (req.method === 'POST' && url.pathname === '/api/connection/guard') {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'dailyLimitCny')) {
            throw new InputError('每日用量上限参数无效。');
          }
          const limit = input.dailyLimitCny;
          if (limit !== null && (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 0 || limit > 1000)) {
            throw new InputError('每日防刷上限须为空或 0 到 1000 之间的有效数字。');
          }
          if (scopedAi?.updateGuard) return json(res, 200, scopedAi.updateGuard({ dailyLimitCny: limit }));
          if (activeStore.usageStore) {
            activeStore.usageStore.setAiDailyLimit(limit, userId);
            return json(res, 200, connectionStatus(userId));
          }
          throw new InputError('当前存储模式未开启每日用量护栏配置。');
        }
        if (req.method === 'POST' && url.pathname === '/api/connection/unlock') {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length > 0) {
            throw new InputError('解锁参数无效。');
          }
          if (activeServerTasks.has(userId)) {
            throw new InputError('后台仍有 AI 任务正在运行，请稍候完成，不能强制解除保护锁。', 409);
          }
          if (scopedAi?.clearStaleLock) return json(res, 200, scopedAi.clearStaleLock());
          return json(res, 200, connectionStatus(userId));
        }
        if (req.method === 'POST' && url.pathname === '/api/plan/evaluate-idea') {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('请求格式错误。');
          if (!scopedAi) throw new InputError('隔离测试服务未配置模型客户端。');
          const availability = connectionStatus(userId).availability;
          if (!availability.canGenerateDraft) throw new InputError(availability.message, availability.code === 'request_locked' ? 409 : 400);
          const stateSnapshot = activeStore.load(userId);
          return await runTrackedAiTask(userId, { task: 'evaluate', page: 'idea', taskLabel: '评估新想法' }, async () => {
            const result = await evaluateInspiration(scopedAi, stateSnapshot, { idea: input.idea });
            return json(res, 200, result);
          });
        }
        if (req.method === 'POST' && url.pathname === '/api/sources/import-file') {
          const input = await bodyOf(req, 3 * 1024 * 1024);
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('文件导入请求格式错误。');
          return json(res, 200, extractDocumentSource({ fileName: input.fileName, base64: input.base64 }));
        }
        if (req.method === 'POST' && url.pathname === '/api/report/import-preview') {
          const input = await bodyOf(req, 3 * 1024 * 1024);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['fileName', 'base64', 'rawText'].includes(k))) {
            throw new InputError('数据表格解析请求格式无效。');
          }
          const extracted = extractMetricsFromInput({
            fileName: input.fileName,
            base64: input.base64,
            rawText: input.rawText,
          });
          const stateSnapshot = activeStore.load(userId);
          const matched = matchImportedMetricRows(extracted.rows, stateSnapshot.items);
          return json(res, 200, {
            sourceKind: extracted.sourceKind,
            importedRowCount: extracted.rows.length,
            matchedCount: matched.matchedCount,
            unmatchedCount: matched.unmatchedCount,
            rows: matched.rows,
          });
        }
        if (req.method === 'POST' && url.pathname === '/api/report/import-apply') {
          const input = await bodyOf(req, 512 * 1024);
          const currentState = activeStore.load(userId);
          const updated = mutate(currentState, 'POST', '/api/report/import-apply', input, activeStore.limits);
          activeStore.save(updated, userId);
          return json(res, 200, updated);
        }
        if (req.method === 'POST' && url.pathname === '/api/report/ai-diagnose') {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['question', 'trendHint', 'focus'].includes(k))) {
            throw new InputError('AI 诊断请求参数无效。');
          }
          const stateSnapshot = activeStore.load(userId);
          if (report(stateSnapshot).measuredCount < 1) {
            throw new InputError('请先在「数据复盘」导入至少 1 条已发布数据，再发起 AI 诊断（本次未调用模型也未扣费）。');
          }
          if (!scopedAi) throw new InputError('隔离测试服务未配置模型客户端。');
          const availability = connectionStatus(userId).availability;
          if (!availability.canGenerateDraft) {
            throw new InputError(availability.message, availability.code === 'request_locked' ? 409 : 400);
          }
          return await runTrackedAiTask(userId, { task: 'diagnose', page: 'diagnose', taskLabel: 'AI 诊断' }, async () => {
            const diagnosis = await diagnosePerformanceWithAi(scopedAi, stateSnapshot, {
              question: input.question ?? '',
              trendHint: input.trendHint ?? '',
              focus: input.focus ?? '',
            });
            const latestState = activeStore.load(userId);
            const updated = mutate(latestState, 'POST', '/api/report/diagnoses', diagnosis, activeStore.limits);
            activeStore.save(updated, userId);
            return json(res, 200, {
              ...diagnosis,
              savedRecord: updated.diagnoses[0],
              state: updated,
            });
          });
        }
        if (req.method === 'POST' && url.pathname === '/api/plan/ai-suggest') {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['count', 'focus', 'allowWeakEvidence', 'unusedOnly'].includes(k))) {
            throw new InputError('选题规划请求参数无效。');
          }
          const count = input.count === undefined ? 3 : input.count;
          if (!Number.isSafeInteger(count) || count < 1 || count > 5) {
            throw new InputError('生成数量须为 1 到 5 之间的整数。');
          }
          const focus = input.focus === undefined ? '' : input.focus;
          if (typeof focus !== 'string' || focus.trim().length > 200 || focus.includes('\0')) {
            throw new InputError('选题范围陈述须为不超过 200 字的有效文本。');
          }
          if (input.allowWeakEvidence !== undefined && typeof input.allowWeakEvidence !== 'boolean') {
            throw new InputError('allowWeakEvidence 必须是布尔值。');
          }
          if (input.unusedOnly !== undefined && typeof input.unusedOnly !== 'boolean') {
            throw new InputError('unusedOnly 必须是布尔值。');
          }
          const allowWeakEvidence = Boolean(input.allowWeakEvidence);
          const unusedOnly = Boolean(input.unusedOnly);
          if (!scopedAi) throw new InputError('隔离测试服务未配置模型客户端。');
          const availability = connectionStatus(userId).availability;
          if (!availability.canGenerateDraft) throw new InputError(availability.message, availability.code === 'request_locked' ? 409 : 400);
          const stateSnapshot = activeStore.load(userId);
          const budget = calculateTimeBudget(stateSnapshot);
          return await runTrackedAiTask(userId, { task: 'plan', page: 'planning', taskLabel: '生成选题建议' }, async () => {
            const result = await generateAiPlan(scopedAi, stateSnapshot, { remainingMinutes: budget.remainingMinutes, count, focus, allowWeakEvidence, unusedOnly });
            return json(res, 200, {
              candidates: result.candidates,
              totalMinutes: result.totalMinutes,
              remainingMinutes: result.remainingMinutes,
              reason: result.reason,
              overlapReport: result.overlapReport ?? { sourceOverlaps: [], coveredAvoided: [], hasDuplicateCandidates: false },
              budget,
            });
          });
        }
        const aiMatch = url.pathname.match(/^\/api\/items\/([^/]+)\/ai-draft$/);
        if (req.method === 'POST' && aiMatch) {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'allowWeakEvidence')) {
            throw new InputError('AI 起草请求参数无效。');
          }
          if (input.allowWeakEvidence !== undefined && typeof input.allowWeakEvidence !== 'boolean') {
            throw new InputError('allowWeakEvidence 必须是布尔值。');
          }
          const allowWeakEvidence = Boolean(input.allowWeakEvidence);
          if (!scopedAi) throw new InputError('隔离测试服务未配置模型客户端。');
          const availability = connectionStatus(userId).availability;
          if (!availability.canGenerateDraft) throw new InputError(availability.message, availability.code === 'request_locked' ? 409 : 400);
          const beforeState = activeStore.load(userId);
          const item = beforeState.items.find(entry => entry.id === aiMatch[1]);
          if (!item) throw new InputError('内容不存在。', 404);
          const originalRevision = item.revision;
          const originalSources = JSON.stringify(beforeState.sources);
          const originalProfile = JSON.stringify(beforeState.profile);
          const streamResponse = wantsSse(req, url);
          return await runTrackedAiTask(userId, { task: 'draft', page: 'studio', taskLabel: 'AI 资料起草' }, async () => {
            const sse = streamResponse ? beginSse(res) : null;
            let lastTitle = '';
            let lastBody = '';
            try {
              const result = await generateAiDraft(scopedAi, structuredClone(beforeState), structuredClone(item), sse ? {
                allowWeakEvidence,
                onStatus: message => sse.send('status', { message }),
                onStream: partial => {
                  const nextTitle = typeof partial.title === 'string' ? partial.title : lastTitle;
                  const nextBody = typeof partial.body === 'string' ? partial.body : lastBody;
                  if (nextTitle !== lastTitle || nextBody !== lastBody) {
                    lastTitle = nextTitle;
                    lastBody = nextBody;
                    sse.send('delta', { title: nextTitle, body: nextBody });
                  }
                },
              } : { allowWeakEvidence });
              const latestState = activeStore.load(userId);
              const current = latestState.items.find(entry => entry.id === item.id);
              if (!current || current.revision !== originalRevision || current.status === 'published' || JSON.stringify(latestState.sources) !== originalSources || JSON.stringify(latestState.profile) !== originalProfile) {
                throw new InputError('生成期间内容或资料已变化，为保护你的修改，未覆盖原稿；本次模型请求已发生。', 409);
              }
              const updated = mutate(latestState, 'PATCH', `/api/items/${item.id}`, {
                title: result.title,
                body: result.body,
                versionSource: 'ai-draft',
                versionNote: 'AI 重新起草前自动保留',
              }, activeStore.limits);
              const generated = updated.items.find(entry => entry.id === item.id);
              generated.sourceIds = result.sourceIds;
              generated.ai = result.ai;
              const aiStatus = connectionStatus(userId);
              updated.events.unshift({ id: randomUUID(), type: 'ai-draft', message: `「${result.title}」已通过「${aiStatus.providerName || aiStatus.provider} · ${aiStatus.model}」与本机资料读取工具起草，尚待人工核实，未发布。`, createdAt: new Date().toISOString() });
              updated.events = updated.events.slice(0, activeStore.limits.maxEvents);
              activeStore.save(updated, userId);
              if (sse) {
                sse.send('done', updated);
                sse.end();
                return;
              }
              return json(res, 200, updated);
            } catch (error) {
              if (sse) {
                const payload = error instanceof InputError
                  ? { error: error.message, status: error.status, ...(error.code ? { code: error.code } : {}), ...(error.details ? { details: error.details } : {}) }
                  : { error: 'AI 起草没有完成，已保留原稿。', status: 500 };
                sse.send('error', payload);
                sse.end();
                return;
              }
              throw error;
            }
          });
        }
        const refineMatch = url.pathname.match(/^\/api\/items\/([^/]+)\/ai-refine$/);
        if (req.method === 'POST' && refineMatch) {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['instruction', 'expectedRevision', 'selection'].includes(k))) {
            throw new InputError('AI 微调请求参数无效。');
          }
          if (!scopedAi) throw new InputError('隔离测试服务未配置模型客户端。');
          const availability = connectionStatus(userId).availability;
          if (!availability.canGenerateDraft) throw new InputError(availability.message, availability.code === 'request_locked' ? 409 : 400);
          const beforeState = activeStore.load(userId);
          const item = beforeState.items.find(entry => entry.id === refineMatch[1]);
          if (!item) throw new InputError('内容不存在。', 404);
          if (item.status === 'published') throw new InputError('已发布内容不可微调，请保留发布时版本。');
          if (!String(item.body || '').trim()) throw new InputError('当前正文为空，请先写一点内容或 AI 起草后再微调。');
          if (input.expectedRevision !== undefined) {
            if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new InputError('版本号无效。');
            if (input.expectedRevision !== item.revision) {
              throw new InputError(`这条内容已在其他页面被修改（当前第 ${item.revision} 版），请先刷新再发起微调。`, 409);
            }
          }
          const originalRevision = item.revision;
          const originalSources = JSON.stringify(beforeState.sources);
          const originalProfile = JSON.stringify(beforeState.profile);
          const streamResponse = wantsSse(req, url);
          return await runTrackedAiTask(userId, { task: 'refine', page: 'studio', taskLabel: 'AI 局部微调' }, async () => {
            const sse = streamResponse ? beginSse(res) : null;
            let lastTitle = '';
            let lastBody = '';
            try {
              if (sse) sse.send('status', { message: '正在按你的要求局部微调…' });
              const result = await refineAiDraft(scopedAi, structuredClone(beforeState), structuredClone(item), {
                instruction: input.instruction,
                selection: input.selection ?? null,
                ...(sse ? {
                  onStream: partial => {
                    const nextTitle = typeof partial.title === 'string' ? partial.title : lastTitle;
                    const nextBody = typeof partial.body === 'string' ? partial.body : lastBody;
                    if (nextTitle !== lastTitle || nextBody !== lastBody) {
                      lastTitle = nextTitle;
                      lastBody = nextBody;
                      sse.send('delta', { title: nextTitle, body: nextBody });
                    }
                  },
                } : {}),
              });
              const latestState = activeStore.load(userId);
              const current = latestState.items.find(entry => entry.id === item.id);
              if (!current || current.revision !== originalRevision || current.status === 'published' || JSON.stringify(latestState.sources) !== originalSources || JSON.stringify(latestState.profile) !== originalProfile) {
                throw new InputError('微调期间内容或资料已变化，为保护你的修改，未覆盖原稿；本次模型请求已发生。', 409);
              }
              const cleanInst = String(input.instruction || '').trim().slice(0, 36);
              const updated = mutate(latestState, 'PATCH', `/api/items/${item.id}`, {
                title: result.title,
                body: result.body,
                versionSource: 'ai-refine',
                versionNote: `微调前（指令：${cleanInst}）`,
              }, activeStore.limits);
              const aiStatus = connectionStatus(userId);
              updated.events.unshift({
                id: randomUUID(),
                type: 'ai-refine',
                message: `「${result.title}」已按指令完成 AI 局部微调（${aiStatus.providerName || aiStatus.provider} · ${aiStatus.model}）：${result.changeSummary}`,
                createdAt: new Date().toISOString(),
              });
              updated.events = updated.events.slice(0, activeStore.limits.maxEvents);
              activeStore.save(updated, userId);
              const savedItem = updated.items.find(entry => entry.id === item.id);
              const undoVersionId = savedItem?.versions?.[0]?.id || '';
              const payload = {
                state: updated,
                changeSummary: result.changeSummary,
                mode: result.mode || 'full',
                undoVersionId,
              };
              if (sse) {
                sse.send('done', payload);
                sse.end();
                return;
              }
              return json(res, 200, payload);
            } catch (error) {
              if (sse) {
                const payload = error instanceof InputError
                  ? { error: error.message, status: error.status, ...(error.code ? { code: error.code } : {}) }
                  : { error: 'AI 微调没有完成，已保留原稿。', status: 500 };
                sse.send('error', payload);
                sse.end();
                return;
              }
              throw error;
            }
          });
        }
        if (req.method === 'GET' && url.pathname === '/api/tts/voices') {
          return json(res, 200, { voices: VOICE_PRESETS });
        }
        if (req.method === 'POST' && url.pathname === '/api/tts/synthesize') {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['text', 'voice', 'rate'].includes(k))) {
            throw new InputError('语音合成参数无效。');
          }
          checkTtsRateLimit(`u:${userId}`);
          const synthesized = await ttsSynthesizer({
            text: input.text,
            voice: input.voice || VOICE_PRESETS[0].id,
            rate: input.rate ?? 0,
          });
          return json(res, 200, synthesized);
        }
        const storyboardMatch = url.pathname.match(/^\/api\/items\/([^/]+)\/video-storyboard$/);
        if (req.method === 'POST' && storyboardMatch) {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(k => !['mode', 'aspectRatio'].includes(k))) {
            throw new InputError('视频分镜请求参数无效。');
          }
          const mode = input.mode === 'ai' ? 'ai' : 'local';
          const aspectRatio = input.aspectRatio === '16:9' ? '16:9' : '9:16';
          const state = activeStore.load(userId);
          const item = state.items.find(entry => entry.id === storyboardMatch[1]);
          if (!item) throw new InputError('内容不存在。', 404);
          if (!String(item.body || '').trim()) {
            throw new InputError('当前正文为空，请先写一点正文或 AI 起草后再生成视频分镜。');
          }
          if (mode === 'local') {
            return json(res, 200, {
              mode: 'local',
              aspectRatio,
              scenes: buildLocalStoryboard({ title: item.title, body: item.body }),
            });
          }
          if (!scopedAi) throw new InputError('隔离测试服务未配置模型客户端。');
          const availability = connectionStatus(userId).availability;
          if (!availability.canGenerateDraft) {
            throw new InputError(availability.message, availability.code === 'request_locked' ? 409 : 400);
          }
          return await runTrackedAiTask(userId, { task: 'storyboard', page: 'studio', taskLabel: '视频分镜脚本' }, async () => {
            const result = await generateVideoStoryboard(scopedAi, structuredClone(state), structuredClone(item), { aspectRatio });
            return json(res, 200, {
              mode: 'ai',
              aspectRatio,
              scenes: result.scenes,
              provider: result.provider,
              model: result.model,
            });
          });
        }
        const reviewMatch = url.pathname.match(/^\/api\/items\/([^/]+)\/review$/);
        if (req.method === 'POST' && reviewMatch) {
          const input = await bodyOf(req);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'aiVerify')) {
            throw new InputError('检查请求参数无效。');
          }
          if (input.aiVerify !== undefined && typeof input.aiVerify !== 'boolean') {
            throw new InputError('aiVerify 参数必须是布尔值。');
          }
          const aiVerify = input.aiVerify === true;
          const currentState = activeStore.load(userId);
          if (!aiVerify) {
            const updated = mutate(currentState, 'POST', `/api/items/${reviewMatch[1]}/review`, {}, activeStore.limits);
            activeStore.save(updated, userId);
            return json(res, 200, updated);
          }

          if (!scopedAi) throw new InputError('隔离测试服务未配置模型客户端。');
          const availability = connectionStatus(userId).availability;
          if (!availability.canGenerateDraft) {
            throw new InputError(availability.message, availability.code === 'request_locked' ? 409 : 400);
          }
          const item = currentState.items.find(entry => entry.id === reviewMatch[1]);
          if (!item) throw new InputError('内容不存在。', 404);
          if (item.status === 'published') throw new InputError('已发布内容不可重新审核。');

          const localFirst = mutate(currentState, 'POST', `/api/items/${item.id}/review`, {}, activeStore.limits);
          const localReviewed = localFirst.items.find(entry => entry.id === item.id);
          if (localReviewed.review.checks.some(c => c.level === 'blocker')) {
            localReviewed.review.checks.push({ level: 'warning', message: '由于存在待修复的本地阻断项，本次未发起 AI 对照核查（未产生费用）。' });
            activeStore.save(localFirst, userId);
            return json(res, 200, localFirst);
          }

          const originalRevision = item.revision;
          const originalSources = JSON.stringify(currentState.sources);
          const originalProfile = JSON.stringify(currentState.profile);
          return await runTrackedAiTask(userId, { task: 'verify', page: 'studio', taskLabel: 'AI 对照核查' }, async () => {
            const verifyResult = await verifyDraftAgainstSources(scopedAi, structuredClone(currentState), structuredClone(item));
            const latestState = activeStore.load(userId);
            const current = latestState.items.find(entry => entry.id === item.id);
            if (!current || current.revision !== originalRevision || current.status === 'published' || JSON.stringify(latestState.sources) !== originalSources || JSON.stringify(latestState.profile) !== originalProfile) {
              throw new InputError('核查期间内容或资料已变化，为保护你的修改，未写入核查结果；本次模型请求已发生。', 409);
            }
            const updated = mutate(latestState, 'POST', `/api/items/${item.id}/review`, {}, activeStore.limits);
            const reviewed = updated.items.find(entry => entry.id === item.id);
            if (verifyResult.skipped) {
              reviewed.review.checks.push({ level: 'warning', message: verifyResult.reason });
            } else {
              reviewed.review.checks = reviewed.review.checks.filter(c => !c.message.includes('未调用 AI 核查'));
              reviewed.review.checks.push({
                level: verifyResult.verdict === 'pass' ? 'pass' : 'warning',
                message: `[AI 对照核查·结论] ${verifyResult.summary}`,
              });
              for (const f of verifyResult.findings) {
                reviewed.review.checks.push({ level: f.level, message: `[AI 对照核查] ${f.message}` });
              }
              reviewed.review.checks.push({
                level: 'warning',
                message: '已完成本地规则检查 + AI 对照资料核查（1 次模型请求）；AI 意见仅供参考，仍须由人工最终核实确认。',
              });
              updated.events.unshift({
                id: randomUUID(),
                type: 'review',
                message: `「${item.title}」已完成本地规则 + AI 资料对照核查（结论：${verifyResult.verdict === 'pass' ? '未见明显偏离' : '发现待核实疑点'}）。`,
                createdAt: new Date().toISOString(),
              });
              updated.events = updated.events.slice(0, activeStore.limits.maxEvents);
            }
            activeStore.save(updated, userId);
            return json(res, 200, updated);
          });
        }
        if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
          const input = await bodyOf(req);
          const currentState = activeStore.load(userId);
          const updated = mutate(currentState, req.method, url.pathname, input, activeStore.limits);
          activeStore.save(updated, userId);
          return json(res, 200, updated);
        }
        throw new InputError('没有这个接口。', 404);
      }

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const distHtml = join(ROOT, 'dist', 'index.html');
        if (existsSync(distHtml)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(readFileSync(distHtml));
        }
        throw new InputError('前端页面尚未构建，请先运行 npm run build。', 503);
      }
      const assetMatch = url.pathname.match(/^\/assets\/([a-zA-Z0-9._-]+\.(?:m?js|css|svg|png|wasm|woff2?))$/);
      if (req.method === 'GET' && assetMatch && !assetMatch[1].includes('..')) {
        const assetsDir = join(ROOT, 'dist', 'assets');
        const target = resolve(assetsDir, assetMatch[1]);
        if (!target.startsWith(assetsDir + sep)) throw new InputError('未找到页面或接口。', 404);
        let content;
        try { content = readFileSync(target); }
        catch (error) { if (error.code === 'ENOENT') throw new InputError('页面资源文件尚未准备好。', 404); throw error; }
        const ext = assetMatch[1].split('.').pop();
        res.writeHead(200, { 'Content-Type': ASSET_MIME_TYPES[ext] || 'application/octet-stream' });
        return res.end(content);
      }
      if (req.method === 'GET' && PUBLIC_FILES.has(url.pathname)) {
        if (isMultiTenant && (url.pathname === '/connect.html' || url.pathname === '/connect.js')) {
          throw new InputError('多租户模式下请登录后在工作台设置中配置模型渠道。', 404);
        }
        const [name, type] = PUBLIC_FILES.get(url.pathname);
        let content;
        try { content = readFileSync(join(ROOT, 'public', name)); }
        catch (error) { if (error.code === 'ENOENT') throw new InputError('页面文件尚未准备好。', 503); throw error; }
        res.writeHead(200, { 'Content-Type': type });
        return res.end(content);
      }
      if (req.method === 'GET' && url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      throw new InputError('未找到页面或接口。', 404);
    } catch (error) {
      if (error instanceof InputError) {
        const extraHeaders = error.clearCookieHeader ? { 'Set-Cookie': error.clearCookieHeader } : {};
        return json(res, error.status, {
          error: error.message,
          ...(typeof error.code === 'string' ? { code: error.code } : {}),
          ...(error.gap && typeof error.gap === 'object' ? { gap: error.gap } : {}),
          ...(error.details && typeof error.details === 'object' ? { details: error.details } : {}),
        }, extraHeaders);
      }
      console.error('本地服务错误：', error.message);
      return json(res, 500, { error: '本地保存或读取失败，未确认成功。请检查磁盘空间与文件权限后重试。' });
    }
  });

  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.storageLocation = activeStore.location;
  server.storageKind = activeStore.kind;
  server.authMode = runtimeConfig.authMode;
  server.on('close', () => {
    try { activeMailer?.close?.(); } catch { /* 清理关闭 */ }
    try { activeStore.close?.(); } catch { /* 清理关闭 */ }
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error('PORT 必须是 1024 到 65535 的整数。');
    process.exitCode = 1;
  } else {
    try {
      const cliEnv = loadRuntimeConfig(process.env, { rootDir: ROOT, loadDotEnv: true });
      const app = createApp({
        aiDirectory: join(ROOT, '.local'),
        config: cliEnv,
      });
      app.on('error', error => {
        console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用。如果工作台已启动，请直接打开 http://127.0.0.1:${port}` : error.message);
        process.exitCode = 1;
      });
      app.listen(port, cliEnv.bindHost, () => {
        const displayHost = isLoopbackHostName(cliEnv.bindHost) ? '127.0.0.1' : cliEnv.bindHost;
        const url = `http://${displayHost}:${port}`;
        console.log(`一人效率实验室：${url}\n模式：${cliEnv.authMode === 'multi_tenant' ? '多租户登录鉴权模式' : '本地人工审核工作台（AUTH_MODE=local）'}；AI 连接状态请看页面。不连接发布平台账号。\n数据保存在：${app.storageLocation}（${app.storageKind === 'sqlite' ? 'SQLite WAL' : 'JSON'}）\n关闭此窗口或按 Ctrl+C 停止服务。`);
        if (process.argv.includes('--open') && process.platform === 'win32') {
          execFile('cmd.exe', ['/c', 'start', '', url], error => {
            if (error) console.log(`浏览器未自动打开，请手动访问：${url}`);
          });
        }
      });
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
