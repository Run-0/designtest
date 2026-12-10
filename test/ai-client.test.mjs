import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAiClient, estimateUsageCny, beijingDayKey } from '../ai-client.mjs';

// 全部响应仅作离线软件测试，不是真实 AI 验证；不使用现存凭据或本机保护服务。
const NOW = Date.parse('2026-10-29T00:30:00+08:00');
const KEY = 'sk-test-software-only-000000000000';
const CIPHER = 'simulated-protection-not-real-encryption';
const MODEL = 'deepseek-flash';
const MESSAGES = [{ role: 'user', content: '仅作软件测试' }];
const TOOL = { type: 'function', function: { name: 'read_materials' } };
const balance = (fields = {}, available = true) => ({
  is_available: available,
  balance_infos: [{ currency: 'CNY', granted_balance: '1.00', topped_up_balance: '0.00', ...fields }],
});
const result = (usage = { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 }) => ({
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '仅作软件测试的模拟输出' } }],
  usage,
});
const response = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(value) });

function fixture(t, clientOverrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'ai-client-software-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const keyFile = join(directory, 'deepseek-key.dpapi.json');
  const usageFile = join(directory, 'ai-usage.json');
  const f = {
    directory,
    keyFile,
    usageFile,
    requests: [],
    protected: [],
    unprotected: [],
    now: NOW,
    balance: balance(),
    models: { data: [{ id: MODEL }] },
    completion: () => response(result()),
    balanceStatus: 200,
  };
  f.options = {
    directory,
    clock: () => f.now,
    protect: value => { f.protected.push(value); assert.equal(value, KEY); return CIPHER; },
    unprotect: value => { f.unprotected.push(value); assert.equal(value, CIPHER); return KEY; },
    fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://api.deepseek.com');
      assert.equal(parsed.username + parsed.password + parsed.search + parsed.hash, '');
      assert.equal(options.headers.Authorization, `Bearer ${KEY}`);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      f.requests.push({ url, options });
      if (parsed.pathname === '/user/balance') return response(f.balance, f.balanceStatus);
      if (parsed.pathname === '/models') return response(f.models);
      assert.equal(parsed.pathname, '/chat/completions');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['Content-Type'], 'application/json');
      return f.completion(JSON.parse(options.body));
    },
    ...clientOverrides,
  };
  f.client = createAiClient(f.options);
  f.install = () => f.client.installKey(KEY);
  f.ledger = () => JSON.parse(readFileSync(usageFile, 'utf8'));
  f.posts = () => f.requests.filter(request => request.options.method === 'POST');
  return f;
}

function noSecret(value) {
  const serialized = JSON.stringify(value);
  assert.ok(!serialized.includes(KEY));
  assert.ok(!serialized.includes(CIPHER));
  assert.ok(!serialized.includes('encryptedKey'));
}

test('状态不泄露凭据；模拟保护保存、重启解保护且禁止覆盖', async t => {
  const f = fixture(t);
  assert.equal(f.client.status().configured, false);
  noSecret(f.client.status());
  const installed = await f.client.installKey(` ${KEY} `);
  noSecret(installed);
  assert.equal(installed.configured, true);
  assert.equal(installed.lastVerifiedAt, new Date(NOW).toISOString());
  assert.deepEqual(installed.verifiedBalance, { grantedCny: 1, toppedUpCny: 0 });
  assert.deepEqual(f.protected, [KEY]);
  const saved = readFileSync(f.keyFile, 'utf8');
  assert.ok(!saved.includes(KEY));
  assert.equal(JSON.parse(saved).encryptedKey, CIPHER);
  const restarted = createAiClient(f.options);
  noSecret(restarted.status());
  assert.deepEqual(f.unprotected, []);
  await restarted.chat(MESSAGES);
  assert.deepEqual(f.unprotected, [CIPHER]);
  await assert.rejects(restarted.installKey(KEY), /已有专用凭据/);
  assert.equal(readFileSync(f.keyFile, 'utf8'), saved);
  assert.deepEqual(readdirSync(f.directory).sort(), ['ai-usage.json', 'deepseek-key.dpapi.json']);
});

test('非法密钥、无法核对的余额和缺失型号均不保存凭据', async t => {
  const f = fixture(t);
  for (const key of ['', 'sk-test-short', null, 42, `sk-${'a'.repeat(241)}`]) {
    await assert.rejects(f.client.installKey(key), /完整.*密钥/);
  }
  assert.equal(f.requests.length, 0);
  const cases = [
    { balance: {} },
    { balance: balance({ currency: 'USD' }) },
    { balance: balance({ granted_balance: 'NaN' }) },
    { balance: balance({ topped_up_balance: undefined }) },
    { balance: balance({ granted_balance: '0.009', topped_up_balance: '0.00' }) },
    { balance: balance({}, false) },
    { models: { data: [{ id: 'unapproved-model' }] } },
    { models: { data: null } },
    { balanceStatus: 401 },
  ];
  for (const invalid of cases) {
    Object.assign(f, { balance: balance(), models: { data: [{ id: MODEL }] }, balanceStatus: 200 }, invalid);
    await assert.rejects(f.install(), /余额|型号|密钥验证失败/);
    assert.equal(f.client.status().configured, false);
    assert.equal(existsSync(f.keyFile), false);
    assert.equal(f.ledger().logs.length, 0);
  }
  assert.deepEqual(f.protected, []);
  assert.equal(f.posts().length, 0);
});

test('真实 Token 用量结算：成功按 Token 计入今日花费，网络/HTTP/截断/格式异常记录失败且不虚扣日限额', async t => {
  const f = fixture(t);
  await f.install();
  const failures = [
    () => { throw new Error('simulated offline failure'); },
    () => response({}, 503),
    () => response({ ...result(), choices: [{ finish_reason: 'length', message: { content: '{}' } }] }),
    () => ({ ok: true, json: async () => { throw new SyntaxError('simulated malformed JSON'); } }),
    () => response({ ...result(), usage: undefined }),
    () => response({ ...result(), usage: { prompt_tokens: -1, completion_tokens: 2 } }),
  ];
  for (const [index, failure] of failures.entries()) {
    f.completion = () => {
      const pending = f.ledger();
      assert.equal(pending.logs.at(-1).status, 'pending');
      assert.equal(pending.logs.at(-1).dayKey, beijingDayKey(NOW));
      return failure();
    };
    await assert.rejects(f.client.chat(MESSAGES), /超时|未成功|截断|用量/);
    assert.equal(f.posts().length, index + 1);
    assert.equal(f.client.status().usageSummary.todaySpentCny, 0, '失败请求不得虚扣今日限额');
    assert.equal(f.client.status().usageSummary.todayAttempts, index + 1);
  }

  f.completion = () => response(result({ prompt_tokens: 1000, prompt_cache_hit_tokens: 500, completion_tokens: 500, total_tokens: 1500 }));
  const ok = await f.client.chat(MESSAGES);
  const expectedCost = estimateUsageCny('DeepSeek', MODEL, { prompt_tokens: 1000, prompt_cache_hit_tokens: 500, completion_tokens: 500 });
  assert.equal(ok.usage.estimatedCny, expectedCost);
  assert.equal(f.client.status().usageSummary.todaySpentCny, expectedCost);
  assert.equal(f.ledger().logs.at(-1).status, 'success');
});

test('长期实用护栏：支持修改每日防刷上限、北京零点自动清零以及关闭日上限模式', async t => {
  const f = fixture(t);
  await f.install();
  f.client.updateGuard({ dailyLimitCny: 0.5 });
  // 单次返回 200,000 prompt_tokens + 20,000 completion_tokens => (0.4 + 0.16) = ¥0.56，触发当天后续拦截
  f.completion = () => response(result({ prompt_tokens: 200000, completion_tokens: 20000, total_tokens: 220000 }));
  await f.client.chat(MESSAGES);
  assert.equal(f.client.status().availability.code, 'daily_limit_reached');
  const beforeReject = f.requests.length;
  await assert.rejects(f.client.chat(MESSAGES), /每日防刷上限/);
  assert.equal(f.requests.length, beforeReject, '超过今日上限必须在发网前阻断');

  // 跨过北京时间 00:00 自动重置当日可用额度，且历史累计保留
  f.now = Date.parse('2026-10-30T00:00:01+08:00');
  assert.equal(f.client.status().availability.code, 'ready');
  assert.equal(f.client.status().usageSummary.todaySpentCny, 0);
  assert.equal(f.client.status().usageSummary.totalSpentCny, 0.56);

  // 关闭每日限额（null）后即使再次超 0.5 也保持放行，但仍保留审计日志
  await f.client.chat(MESSAGES);
  assert.equal(f.client.status().availability.code, 'daily_limit_reached');
  f.client.updateGuard({ dailyLimitCny: null });
  assert.equal(f.client.status().usageSummary.unlimited, true);
  assert.equal(f.client.status().availability.code, 'ready');
  await f.client.chat(MESSAGES);
  assert.equal(f.client.status().usageSummary.totalAttempts, 3);
});

test('拒绝越界模型、输出、思考、流式及工具；按 UTF-8 字节限制请求', async t => {
  const f = fixture(t);
  await f.install();
  const before = f.requests.length;
  for (const options of [
    { model: 'other-model' }, { max_tokens: 1601 }, { max_tokens: 0 },
    { stream: true }, { thinking: { type: 'enabled' } },
    { n: 2 }, { reasoning_effort: 'max' }, { max_completion_tokens: 99999 },
    { tools: [] }, { tools: {} }, { tools: [TOOL, TOOL] },
    { tools: [{ type: 'web_search' }] },
    { tools: [{ type: 'function', function: { name: 'read_file' } }] },
  ]) await assert.rejects(f.client.chat(MESSAGES, options), /参数范围|未授权工具/);
  await assert.rejects(f.client.chat([{ role: 'user', content: '汉'.repeat(4000) }]), /资料过长/);
  assert.equal(f.requests.length, before);

  const empty = [{ role: 'user', content: '' }];
  const overhead = Buffer.byteLength(JSON.stringify({ model: MODEL, messages: empty, stream: false, thinking: { type: 'disabled' }, max_tokens: 1600 }));
  const boundary = [{ role: 'user', content: 'x'.repeat(12000 - overhead) }];
  await assert.rejects(f.client.chat([{ role: 'user', content: `${boundary[0].content}x` }]), /资料过长/);
  await f.client.chat(boundary);
  assert.equal(Buffer.byteLength(f.posts()[0].options.body), 12000);
  await f.client.chat(MESSAGES, { tools: [TOOL] });
  assert.deepEqual(JSON.parse(f.posts()[1].options.body).tools, [TOOL]);
});

test('余额检查：默认允许个人充值余额，账户停用、格式损坏或低于 ¥0.01 仍拦截', async t => {
  const f = fixture(t);
  await f.install();
  f.balance = balance({ granted_balance: '0.00', topped_up_balance: '5.00' });
  await f.client.chat(MESSAGES);
  assert.equal(f.posts().length, 1);

  for (const value of [balance({}, false), balance({ granted_balance: '0.005', topped_up_balance: '0.00' }), {}]) {
    f.balance = value;
    await assert.rejects(f.client.chat(MESSAGES), /余额/);
  }
  assert.equal(f.posts().length, 1);

  // 显式关闭 allowToppedUp 时仍严格拦截充值余额
  const giftOnly = fixture(t, { allowToppedUp: false });
  await giftOnly.install();
  giftOnly.balance = balance({ topped_up_balance: '0.01' });
  await assert.rejects(giftOnly.client.chat(MESSAGES), /仅允许使用赠送余额/);
});

test('Authorization 仅交给 api.deepseek.com，所有请求禁止重定向', async t => {
  const f = fixture(t);
  await f.install();
  await f.client.chat(MESSAGES);
  assert.deepEqual(f.requests.map(({ url }) => url), [
    'https://api.deepseek.com/user/balance',
    'https://api.deepseek.com/models',
    'https://api.deepseek.com/user/balance',
    'https://api.deepseek.com/chat/completions',
  ]);
  f.balanceStatus = 302;
  await assert.rejects(f.client.chat(MESSAGES), /HTTP 302/);
  assert.equal(f.posts().length, 1);
  assert.equal(f.requests.at(-1).options.redirect, 'error');
});

test('坏用量日志拒绝加载且不覆盖或自动清零；并发互斥保护并返回 409', async t => {
  const f = fixture(t);
  await f.install();
  const valid = { schemaVersion: 1, dailyLimitCny: 5, logs: [] };
  for (const bad of ['{', 'null', JSON.stringify({ ...valid, dailyLimitCny: 0.1 }), JSON.stringify({ ...valid, logs: {} })]) {
    writeFileSync(f.usageFile, bad);
    assert.throws(() => createAiClient(f.options), /用量/);
    assert.equal(readFileSync(f.usageFile, 'utf8'), bad);
  }

  const f2 = fixture(t);
  await f2.install();
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  f2.completion = async () => { entered(); await gate; return response(result()); };
  const first = f2.client.chat(MESSAGES);
  await started;
  try {
    await assert.rejects(f2.client.chat(MESSAGES), error => error.status === 409);
    assert.equal(f2.posts().length, 1);
  } finally {
    release();
    await first;
  }
  f2.completion = () => response(result());
  await f2.client.chat(MESSAGES);
  assert.equal(f2.client.status().usageSummary.todayAttempts, 2);
});

test('安全回归：余额 null、空串或布尔值不应当作已核验金额', async t => {
  const accepted = [];
  for (const fields of [{ topped_up_balance: null }, { topped_up_balance: '' }, { granted_balance: true }]) {
    const f = fixture(t);
    f.balance = balance(fields);
    const [outcome] = await Promise.allSettled([f.install()]);
    if (outcome.status === 'fulfilled') accepted.push(fields);
  }
  assert.deepEqual(accepted, []);
});

test('只读账户余额探测：解析可用总余额且不改动本地用量日志', async t => {
  const f = fixture(t);
  await f.install();
  f.balance = {
    is_available: true,
    balance_infos: [{ currency: 'CNY', total_balance: '0.97', granted_balance: '0.00', topped_up_balance: '0.97' }],
  };
  const before = f.client.status().usageSummary;
  const probed = await f.client.probeBalance();
  assert.equal(probed.checked, true);
  assert.equal(probed.available, true);
  assert.equal(probed.totalCny, 0.97);
  assert.equal(probed.grantedCny, 0);
  assert.equal(probed.toppedUpCny, 0.97);
  assert.deepEqual(f.client.status().usageSummary, before);
});

test('多供应商渠道管理：独立 DPAPI 存档互不覆盖、改 URL 免重填 Key、Ollama 及 reasoner 兼容', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-multi-provider-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const requests = [];
  const clientOpts = {
    directory: dir,
    clock: () => NOW,
    protect: v => `ENC:${v}`,
    unprotect: v => v.replace(/^ENC:/, ''),
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, headers: options.headers || {}, body: options.body ? JSON.parse(options.body) : null });
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/user/balance')) return response(balance());
      if (parsed.pathname.endsWith('/models')) {
        if (parsed.hostname.includes('siliconflow')) return response({ data: [{ id: 'Qwen/Qwen2.5-72B-Instruct' }, { id: 'deepseek-ai/DeepSeek-V3' }] });
        if (parsed.hostname === '127.0.0.1') return response({ data: [{ id: 'qwen2.5:14b' }] });
        return response({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] });
      }
      if (parsed.pathname.endsWith('/chat/completions')) return response(result());
      return response({}, 404);
    },
  };

  const client = createAiClient(clientOpts);
  await client.saveProvider({ id: 'DeepSeek', baseUrl: 'https://api.deepseek.com', apiKey: KEY });
  const afterSf = await client.saveProvider({
    id: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1/',
    apiKey: 'sf-secret-key-987654',
  });
  assert.equal(afterSf.providers.find(p => p.id === 'DeepSeek').hasKey, true, '保存第二个渠道不得覆盖 DeepSeek');
  assert.equal(afterSf.providers.find(p => p.id === 'SiliconFlow').hasKey, true);
  assert.equal(JSON.stringify(afterSf).includes('sf-secret-key-987654'), false);
  assert.equal(JSON.stringify(afterSf).includes('ENC:'), false);

  // 免重填 Key 更新 URL + 同步模型
  const updatedSf = await client.saveProvider({ id: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1/chat/completions' });
  assert.equal(updatedSf.providers.find(p => p.id === 'SiliconFlow').baseUrl, 'https://api.siliconflow.cn/v1');

  // 非 localhost 的纯 http 远程地址必须拒绝
  await assert.rejects(
    client.saveProvider({ id: 'Custom', custom: true, name: '不安全站点', baseUrl: 'http://evil.example.com/v1', apiKey: 'abc-123456' }),
    /https/,
  );

  // 本地 Ollama 免密钥支持，且无空 Bearer 头
  await client.saveProvider({ id: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' });
  client.setActiveModel({ providerId: 'Ollama', model: 'qwen2.5:14b' });
  await client.chat(MESSAGES);
  const ollamaChatReq = requests.at(-1);
  assert.equal(ollamaChatReq.url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(ollamaChatReq.headers.Authorization, undefined);

  // 切换到未在 /models 中的自定义型号或 DeepSeek reasoner，重启后仍持久化生效，且 reasoner 不强制关闭 thinking
  client.setActiveModel({ providerId: 'DeepSeek', model: 'deepseek-reasoner' });
  const reloaded = createAiClient(clientOpts);
  assert.equal(reloaded.status().providerId, 'DeepSeek');
  assert.equal(reloaded.status().model, 'deepseek-reasoner');
  assert.ok(reloaded.status().providers.find(p => p.id === 'DeepSeek').models.includes('deepseek-reasoner'));
  await reloaded.chat(MESSAGES);
  const reasonerReq = requests.at(-1);
  assert.equal(reasonerReq.body.model, 'deepseek-reasoner');
  assert.equal(reasonerReq.body.thinking, undefined);

  // 新建自定义渠道后删除；清除内置渠道密钥后回退到其余可用渠道
  const customSaved = await reloaded.saveProvider({ custom: true, name: '中转站', baseUrl: 'https://relay.example.com/v1', syncModels: false });
  assert.equal(customSaved.providers.find(p => p.id === customSaved.savedProviderId).hasKey, false);
  const afterDel = reloaded.clearProviderOrDelete({ id: customSaved.savedProviderId, action: 'delete' });
  assert.equal(afterDel.providers.some(p => p.id === customSaved.savedProviderId), false);
  const afterClearDs = reloaded.clearProviderOrDelete({ id: 'DeepSeek', action: 'clearKey' });
  assert.equal(afterClearDs.providers.find(p => p.id === 'DeepSeek').hasKey, false);
  assert.equal(afterClearDs.configured, true, '清除 DeepSeek 后应保留其他已就绪渠道');
});

test('内置小米 MiMo 渠道、工作区可见模型勾选与每日上限记忆跨重启持久化', async t => {
  const requests = [];
  let mimoCatalog = ['mimo-v2.5-asr', 'mimo-v2.5-tts', 'mimo-v2.6-flash', 'mimo-v2.6-pro'];
  const directory = mkdtempSync(join(tmpdir(), 'ai-mimo-models-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const clientOpts = {
    directory,
    clock: () => NOW,
    protect: v => `ENC:${v}`,
    unprotect: v => v.replace(/^ENC:/, ''),
    fetchImpl: async url => {
      requests.push(url);
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/models')) {
        return response({ data: mimoCatalog.map(id => ({ id })) });
      }
      return response({}, 404);
    },
  };

  const client = createAiClient(clientOpts);
  const presetMimo = client.status().providers.find(p => p.id === 'MiMo');
  assert.equal(presetMimo?.name, '小米 MiMo');
  assert.equal(presetMimo?.baseUrl, 'https://api.xiaomimimo.com/v1');

  // 保存 MiMo 并筛选只显示文本对话模型
  const synced = await client.saveProvider({
    id: 'MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    apiKey: 'sk-mimo-test-secret-0001',
    activate: true,
    selectedModels: ['mimo-v2.6-flash', 'mimo-v2.6-pro'],
  });
  const mimoAfter = synced.providers.find(p => p.id === 'MiMo');
  assert.deepEqual(mimoAfter.models, mimoCatalog);
  assert.deepEqual(mimoAfter.selectedModels, ['mimo-v2.6-flash', 'mimo-v2.6-pro']);
  assert.deepEqual(mimoAfter.visibleModels, ['mimo-v2.6-flash', 'mimo-v2.6-pro']);
  assert.equal(synced.model, 'mimo-v2.6-flash');

  // 后续重新拉取 /models（即使远端又加了新语音模型），用户已勾选的模型仍保留
  mimoCatalog = ['mimo-v2.5-asr', 'mimo-v2.5-tts', 'mimo-v2.6-flash', 'mimo-v2.6-pro', 'mimo-v2.6-tts-new'];
  const resynced = await client.syncProviderModels('MiMo');
  assert.deepEqual(resynced.providers.find(p => p.id === 'MiMo').selectedModels, ['mimo-v2.6-flash', 'mimo-v2.6-pro']);

  // 每日上限 28 -> 不限制(null) -> 重启后仍记得 lastDailyLimitCny = 28
  client.updateGuard({ dailyLimitCny: 28 });
  const guardUnlimited = client.updateGuard({ dailyLimitCny: null });
  assert.equal(guardUnlimited.usageSummary.dailyLimitCny, null);
  assert.equal(guardUnlimited.usageSummary.lastDailyLimitCny, 28);

  const reloaded = createAiClient(clientOpts);
  const reloadedMimo = reloaded.status().providers.find(p => p.id === 'MiMo');
  assert.deepEqual(reloadedMimo.visibleModels, ['mimo-v2.6-flash', 'mimo-v2.6-pro']);
  assert.equal(reloaded.status().usageSummary.dailyLimitCny, null);
  assert.equal(reloaded.status().usageSummary.lastDailyLimitCny, 28);

  // 未显式传 selectedModels 时，同步返回的 asr/tts 等非对话模型应自动默认不勾选
  const autoFiltered = await reloaded.saveProvider({
    custom: true,
    name: 'MIMO自动过滤验证',
    baseUrl: 'https://relay.example.com/v1',
    apiKey: 'sk-relay-test-0001',
  });
  const relayEntry = autoFiltered.providers.find(p => p.id === autoFiltered.savedProviderId);
  assert.deepEqual(relayEntry.visibleModels, ['mimo-v2.6-flash', 'mimo-v2.6-pro']);
});

test('小米 MiMo 非推理型号默认传 thinking:disabled 防止 1600 额度截断，并区分残留锁安全解锁', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-mimo-think-lock-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const lockFile = join(directory, 'ai-request.lock');
  const bodies = [];
  const client = createAiClient({
    directory,
    clock: () => NOW,
    protect: v => `ENC:${v}`,
    unprotect: v => v.replace(/^ENC:/, ''),
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/chat/completions')) {
        bodies.push(JSON.parse(options.body));
        return response(result());
      }
      return response({}, 404);
    },
  });

  await client.saveProvider({
    id: 'MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    apiKey: 'sk-mimo-disable-think-0001',
    activate: true,
    syncModels: false,
    models: ['mimo-v2.6-flash'],
  });

  writeFileSync(lockFile, JSON.stringify({ pid: 999999, startedAt: '2026-12-08T00:00:00Z' }));
  const staleStatus = client.status();
  assert.equal(staleStatus.availability.code, 'request_locked');
  assert.equal(staleStatus.availability.lockInfo?.kind, 'stale');
  assert.equal(staleStatus.availability.lockInfo?.canClear, true);

  const cleared = client.clearStaleLock();
  assert.equal(cleared.availability.canGenerateDraft, true);
  assert.equal(existsSync(lockFile), false);

  await client.chat(MESSAGES);
  const lastBody = bodies.at(-1);
  assert.equal(lastBody.model, 'mimo-v2.6-flash');
  assert.deepEqual(lastBody.thinking, { type: 'disabled' });
});

test('流式 SSE：chat({ onDelta }) 逐块回调文本并正确计入用量，缺失 SSE usage 时保守估算不失败', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-stream-sse-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bodies = [];
  let mode = 'with_usage';

  const makeSseResponse = chunks => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        for (const text of chunks) controller.enqueue(encoder.encode(text));
        controller.close();
      },
    });
    return {
      ok: true,
      status: 200,
      headers: { get: name => (name.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
      body: stream,
    };
  };

  const client = createAiClient({
    directory,
    clock: () => NOW,
    protect: v => `ENC:${v}`,
    unprotect: v => v.replace(/^ENC:/, ''),
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/chat/completions')) {
        bodies.push(JSON.parse(options.body));
        const lines = [
          'data: {"choices":[{"delta":{"content":"{\\"status\\":\\"refined\\","}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"\\"title\\":\\"流式标题\\"}"}}]}\n\n',
          mode === 'with_usage'
            ? 'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":40,"completion_tokens":20,"total_tokens":60}}\n\n'
            : 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ];
        return makeSseResponse(lines);
      }
      return response({}, 404);
    },
  });

  await client.saveProvider({
    id: 'MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    apiKey: 'sk-mimo-stream-test-0001',
    activate: true,
    syncModels: false,
    models: ['mimo-v2.6-flash'],
  });

  const deltas = [];
  const res1 = await client.chat(MESSAGES, {
    taskLabel: 'AI 局部微调',
    onDelta: piece => deltas.push(piece),
  });
  assert.equal(bodies[0].stream, true);
  assert.deepEqual(bodies[0].stream_options, { include_usage: true });
  assert.equal(deltas.length, 2);
  assert.equal(res1.message.content, '{"status":"refined","title":"流式标题"}');
  assert.equal(res1.usage.totalTokens, 60);

  mode = 'no_usage';
  const res2 = await client.chat(MESSAGES, {
    taskLabel: 'AI 资料起草',
    onDelta: () => {},
  });
  assert.ok(res2.usage.promptTokens > 0 && res2.usage.completionTokens > 0);
  const logs = client.listUsageLogs({ limit: 5 }).logs;
  assert.equal(logs.length, 2);
  assert.equal(logs[0].taskLabel, 'AI 资料起草');
});

test('错误原因透传：HTTP 429 透传服务商错误码与原因并脱敏密钥，写入运行记录', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-429-detail-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const client = createAiClient({
    directory,
    clock: () => NOW,
    protect: v => `ENC:${v}`,
    unprotect: v => v.replace(/^ENC:/, ''),
    fetchImpl: async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/chat/completions')) {
        return {
          ok: false,
          status: 429,
          text: async () => JSON.stringify({
            error: {
              code: '1113',
              message: '余额不足或无可用资源包,请充值。Bearer secret-token-abc123',
            },
          }),
        };
      }
      return response({}, 404);
    },
  });

  await client.saveProvider({
    id: 'Zhipu',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiKey: 'zhipu-test-key-00000001',
    activate: true,
    syncModels: false,
    models: ['glm-4-flash'],
  });

  await assert.rejects(
    () => client.chat([
      { role: 'system', content: '你是内容助手' },
      { role: 'user', content: '请生成一条选题建议' },
    ], { taskLabel: 'AI 生成选题' }),
    err => {
      assert.match(err.message, /HTTP 429/);
      assert.match(err.message, /\[1113\]/);
      assert.match(err.message, /余额不足/);
      assert.equal(err.message.includes('secret-token-abc123'), false, '报错透传必须脱敏 Bearer 凭据');
      return true;
    },
  );
  const logs = client.listUsageLogs({ limit: 5 }).logs;
  assert.equal(logs[0].status, 'failed');
  assert.match(logs[0].errorMessage, /\[1113\]/);
});

test('模型列表维护：删除渠道中的单个模型后同步更新可见列表并自动切换当前激活模型', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-delete-model-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const client = createAiClient({
    directory,
    clock: () => NOW,
    protect: v => `ENC:${v}`,
    unprotect: v => v.replace(/^ENC:/, ''),
    fetchImpl: async () => response({}, 404),
  });

  await client.saveProvider({
    id: 'MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    apiKey: 'sk-mimo-delete-test-0001',
    activate: true,
    syncModels: false,
    models: ['mimo-v2.6-flash', 'mimo-typo-bad', 'mimo-v2.6-pro'],
    selectedModels: ['mimo-v2.6-flash', 'mimo-typo-bad'],
  });
  await client.setActiveModel({ providerId: 'MiMo', model: 'mimo-typo-bad' });
  assert.equal(client.status().model, 'mimo-typo-bad');

  // 删除当前激活的错拼模型 mimo-typo-bad
  await client.saveProvider({
    id: 'MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    syncModels: false,
    models: ['mimo-v2.6-flash', 'mimo-v2.6-pro'],
    selectedModels: ['mimo-v2.6-flash'],
  });

  const st = client.status();
  const mimo = st.providers.find(p => p.id === 'MiMo');
  assert.deepEqual(mimo.models, ['mimo-v2.6-flash', 'mimo-v2.6-pro']);
  assert.deepEqual(mimo.visibleModels, ['mimo-v2.6-flash']);
  assert.equal(st.model, 'mimo-v2.6-flash', '删除当前激活模型后应自动切到剩余可见模型');
});

test('内置供应商支持彻底删除（同步清空 API Key 且持久化），重新添加后须重填密钥', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-delete-preset-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const opts = {
    directory,
    clock: () => NOW,
    protect: v => `ENC:${v}`,
    unprotect: v => v.replace(/^ENC:/, ''),
    fetchImpl: async () => response({}, 404),
  };
  const client = createAiClient(opts);

  await client.saveProvider({
    id: 'MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    apiKey: 'sk-mimo-keep-0001',
    activate: true,
    syncModels: false,
    models: ['mimo-v2.6-flash'],
  });
  await client.saveProvider({
    id: 'Zhipu',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiKey: 'zhipu-secret-to-wipe-0001',
    activate: true,
    syncModels: false,
    models: ['glm-4.6v-flash'],
  });
  assert.equal(client.status().providerId, 'Zhipu');

  // 删除内置渠道 Zhipu：从 providers 消失、进 deletedPresets、自动切回 MiMo、且磁盘文件不再含旧密文
  const afterDelete = client.clearProviderOrDelete({ id: 'Zhipu', action: 'delete' });
  assert.equal(afterDelete.providers.some(p => p.id === 'Zhipu'), false);
  assert.equal(afterDelete.deletedPresets.some(p => p.id === 'Zhipu'), true);
  assert.equal(afterDelete.providerId, 'MiMo');

  const rawSaved = readFileSync(join(directory, 'ai-providers.dpapi.json'), 'utf8');
  assert.equal(rawSaved.includes('zhipu-secret-to-wipe'), false, '删除渠道后磁盘文件不得残留旧 API Key');

  // 重启重新加载依然不出现已删除的 Zhipu
  const reloaded = createAiClient(opts);
  assert.equal(reloaded.status().providers.some(p => p.id === 'Zhipu'), false);
  assert.equal(reloaded.status().deletedPresets.some(p => p.id === 'Zhipu'), true);

  // 重新添加预设 Zhipu：只作为空白未配置渠道恢复，无旧密钥，必须重填
  const restored = reloaded.clearProviderOrDelete({ id: 'Zhipu', action: 'restore' });
  const zhipuBack = restored.providers.find(p => p.id === 'Zhipu');
  assert.ok(zhipuBack);
  assert.equal(zhipuBack.hasKey, false);
  assert.equal(zhipuBack.keyHint, '');
  assert.equal(restored.deletedPresets.some(p => p.id === 'Zhipu'), false);
});
