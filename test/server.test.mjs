import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createApp } from '../server.mjs';
import { createAiClient } from '../ai-client.mjs';
import { createInitialState, InputError, mutate } from '../domain.mjs';

async function closeServer(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

// 所有磁盘写入限于本次 mkdtemp 目录；从不调用默认 dataFile。
async function sandbox(t, existingBytes) {
  const directory = await mkdtemp(join(tmpdir(), 'solo-workbench-node-test-'));
  const dataFile = join(directory, 'workspace.json');
  const servers = new Set();
  t.after(async () => {
    try {
      await Promise.all([...servers].map(closeServer));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  if (existingBytes !== undefined) await writeFile(dataFile, existingBytes, 'utf8');
  function create() {
    const server = createApp({ dataFile });
    servers.add(server);
    return server;
  }
  async function start() {
    const server = create();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    assert.equal(server.address().address, '127.0.0.1');
    assert.ok(server.address().port > 0);
    return server;
  }
  return { directory, dataFile, create, start };
}

// 使用原生 http.request，保留原始请求路径，避免 fetch 预先规范化遍历路径。
function request(server, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: server.address().port, path, method, agent: false,
      // 禁止 Node 自动补全空 Host，确保恶意请求测试真正发送指定头。
      setHost: false,
      headers: {
        Host: `127.0.0.1:${server.address().port}`,
        ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }), ...headers,
      },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try {
          resolve({
            status: res.statusCode, headers: res.headers, text,
            json: text && res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : null,
          });
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('本机测试请求超时')));
    req.end(body);
  });
}

const write = (server, method, path, body = {}, headers = {}) => request(server, path, {
  method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers },
});

async function getState(server) {
  const response = await request(server, '/api/state');
  assert.equal(response.status, 200);
  return response.json;
}

async function snapshot(server, fixture) {
  return { state: await getState(server), bytes: await readFile(fixture.dataFile, 'utf8') };
}

async function unchanged(server, fixture, before) {
  assert.deepEqual(await getState(server), before.state, '拒绝请求后内存 state 不变');
  assert.equal(await readFile(fixture.dataFile, 'utf8'), before.bytes, '拒绝请求后磁盘字节不变');
}

function errorResponse(response, status) {
  assert.equal(response.status, status, response.text);
  assert.match(response.headers['content-type'], /^application\/json\b/);
  assert.equal(typeof response.json.error, 'string');
  assert.ok(response.json.error.length > 0);
}

test('HTTP：随机 loopback 端口，新状态仅写入临时目录，健康检查明确未连接模型和平台', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const state = await getState(server);
  assert.equal(state.mode, 'template');
  assert.deepEqual(state.items, []);
  assert.deepEqual(JSON.parse(await readFile(fixture.dataFile, 'utf8')), state);
  assert.deepEqual(await readdir(fixture.directory), ['workspace.json']);
  const health = await request(server, '/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.json, { ok: true, mode: 'template', modelConnected: false, platformConnected: false });
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal(health.headers['x-content-type-options'], 'nosniff');
  assert.equal(health.headers['x-frame-options'], 'DENY');
  assert.match(health.headers['content-security-policy'], /default-src 'self'/);
});

test('HTTP：完整人工工作流持久化，关闭服务再启动后 state 与报告保持一致', async t => {
  const fixture = await sandbox(t);
  const first = await fixture.start();
  let response = await write(first, 'POST', '/api/profile', { name: '隔离测试工作台', weeklyHours: 40 });
  assert.equal(response.status, 200);
  response = await write(first, 'POST', '/api/sources', { title: '测试自有记录', content: '先记录待办，再复盘下一步，不宣称已有真实实验结果。' });
  assert.equal(response.status, 200);
  const sourceId = response.json.sources.at(-1).id;
  response = await write(first, 'POST', '/api/plan', {
    items: [{
      title: '持久化测试选题',
      angle: '把待办分三类',
      reason: '验证完整人工工作流与关联资料',
      estimatedMinutes: 40,
      sourceIds: [sourceId],
    }],
  });
  assert.equal(response.status, 200);
  const id = response.json.items[0].id;
  for (const [method, suffix, body] of [
    ['PATCH', '', { title: '持久化测试标题', body: '这是自动测试正文：先写出要做的事情，再拆解下一步，最后记录适用边界；只是测试工作流，不代表真实实验数据，也不声称有自动发布或事实核查能力。' }],
    ['POST', '/review', {}],
    ['POST', '/approve', {}],
    ['POST', '/publish', {}],
    ['POST', '/metrics', { views: 100, likes: 10, comments: 5, saves: 5 }],
  ]) {
    response = await write(first, method, `/api/items/${id}${suffix}`, body);
    assert.equal(response.status, 200, `${method} ${suffix}: ${response.text}`);
    assert.deepEqual(JSON.parse(await readFile(fixture.dataFile, 'utf8')), response.json);
  }
  const saved = response.json;
  assert.equal(saved.profile.name, '隔离测试工作台');
  assert.equal(saved.items[0].status, 'published');
  assert.equal(saved.items[0].publishedUrl, null);
  assert.deepEqual(saved.items[0].sourceIds, [sourceId]);
  const reportBefore = await request(first, '/api/report');
  assert.equal(reportBefore.status, 200);
  assert.equal(reportBefore.json.publishedCount, 1);
  assert.equal(reportBefore.json.measuredCount, 1);
  assert.deepEqual(reportBefore.json.totals, { views: 100, likes: 10, comments: 5, saves: 5 });
  assert.equal(reportBefore.json.interactionRate, 0.2);
  const bytes = await readFile(fixture.dataFile, 'utf8');
  await closeServer(first);
  const restarted = await fixture.start();
  assert.deepEqual(await getState(restarted), saved);
  assert.deepEqual((await request(restarted, '/api/report')).json, reportBefore.json);
  assert.equal(await readFile(fixture.dataFile, 'utf8'), bytes, '重启不重写已有有效文件');
  assert.deepEqual(await readdir(fixture.directory), ['workspace.json']);
});

test('HTTP 编辑并发：旧页面携带过期版本号时409，不覆盖新版本', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  let response = await write(server, 'POST', '/api/plan', { count: 1 });
  assert.equal(response.status, 200);
  const id = response.json.items[0].id;
  const original = response.json.items[0].revision;
  response = await write(server, 'PATCH', `/api/items/${id}`, { title: '页面甲保存', body: '页面甲的正文，用于并发测试。', expectedRevision: original });
  assert.equal(response.status, 200);
  const afterFirst = await readFile(fixture.dataFile, 'utf8');
  const stale = await write(server, 'PATCH', `/api/items/${id}`, { title: '页面乙覆盖', body: '页面乙的正文。', expectedRevision: original });
  assert.equal(stale.status, 409);
  assert.match(stale.json.error, /其他页面/);
  assert.equal(await readFile(fixture.dataFile, 'utf8'), afterFirst, '冲突不得写盘');
  const state = await getState(server);
  assert.equal(state.items[0].title, '页面甲保存');
  const current = await write(server, 'PATCH', `/api/items/${id}`, { title: '页面乙合并', body: '页面乙合并后的正文。', expectedRevision: state.items[0].revision });
  assert.equal(current.status, 200);
  assert.equal(current.json.items[0].title, '页面乙合并');
});

test('HTTP 启动保护：AI 生成记录字段损坏时拒绝启动且不覆盖原文件', async t => {
  let state = mutate(createInitialState(), 'POST', '/api/plan', { count: 1 });
  state.items[0].ai = { provider: 'DeepSeek' };
  const bytes = JSON.stringify(state);
  const fixture = await sandbox(t, bytes);
  assert.throws(() => fixture.create(), /记录已损坏|格式不受支持/);
  assert.equal(await readFile(fixture.dataFile, 'utf8'), bytes);
});

test('HTTP：业务校验失败不部分更新内存或磁盘，后续有效操作仍可保存', async t => {  const fixture = await sandbox(t);
  const server = await fixture.start();
  const before = await snapshot(server, fixture);
  errorResponse(await write(server, 'POST', '/api/profile', { name: '不得部分保存', weeklyHours: -1 }), 400);
  errorResponse(await write(server, 'POST', '/api/plan', { count: 6 }), 400);
  errorResponse(await write(server, 'POST', '/api/sources', { title: '资料', content: '正文', url: 'javascript:alert(1)' }), 400);
  await unchanged(server, fixture, before);
  const valid = await write(server, 'POST', '/api/profile', { name: '合法修改' });
  assert.equal(valid.status, 200);
  assert.equal(valid.json.profile.name, '合法修改');
  assert.deepEqual(JSON.parse(await readFile(fixture.dataFile, 'utf8')), valid.json);

  // V2 自定义 items 格式保存
  const sourceId = valid.json.sources[0].id;
  const customPlan = await write(server, 'POST', '/api/plan', {
    items: [{ title: 'HTTP自定义选题', angle: '从接口切入', reason: '针对测试', estimatedMinutes: 45, sourceIds: [sourceId] }],
  });
  assert.equal(customPlan.status, 200);
  assert.equal(customPlan.json.items.length, 1);
  assert.equal(customPlan.json.items[0].title, 'HTTP自定义选题');
  assert.deepEqual(JSON.parse(await readFile(fixture.dataFile, 'utf8')), customPlan.json);

  // V2 AI 规划接口在无模型实例时受控拒绝
  const noAiSuggest = await write(server, 'POST', '/api/plan/ai-suggest', {});
  errorResponse(noAiSuggest, 400);
});

test('HTTP：允许本机 Origin 与 Host，拒绝外域、错误端口和 null Origin', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const port = server.address().port;
  const before = await snapshot(server, fixture);
  for (const hostname of ['127.0.0.1', 'localhost']) {
    const response = await request(server, '/api/state', { headers: { Host: `${hostname}:${port}`, Origin: `http://${hostname}:${port}` } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, before.state);
  }
  for (const origin of [
    'https://evil.example', 'null', `http://127.0.0.1:${port === 65535 ? 65534 : port + 1}`,
    `https://localhost:${port}`, `http://127.0.0.1:${port}.evil.example`,
  ]) {
    errorResponse(await request(server, '/api/state', { headers: { Origin: origin } }), 403);
    errorResponse(await write(server, 'POST', '/api/profile', { name: '跨域不得写入' }, { Origin: origin }), 403);
  }
  await unchanged(server, fixture, before);
});

test('HTTP：拒绝恶意 Host、缺失 Host 及跨站请求，不泄露状态或修改文件', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const port = server.address().port;
  const before = await snapshot(server, fixture);
  for (const host of ['', 'evil.example', 'localhost', `127.0.0.1:${port}.evil.example`, `evil.example:${port}`, `localhost:${port === 65535 ? 65534 : port + 1}`]) {
    errorResponse(await request(server, '/api/state', { headers: { Host: host } }), 403);
    errorResponse(await write(server, 'POST', '/api/profile', { name: '伪造 Host' }, { Host: host }), 403);
  }
  errorResponse(await request(server, '/api/export', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403);
  errorResponse(await write(server, 'POST', '/api/profile', { name: '跨站不得写入' }, { 'Sec-Fetch-Site': 'cross-site' }), 403);
  await unchanged(server, fixture, before);
});

for (const contentType of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=test', 'application/jsonp', 'application/json-evil']) {
  test(`HTTP：拒绝非 JSON 媒体类型 ${contentType ?? '(缺失)'}，即使正文是合法 JSON`, async t => {
    const fixture = await sandbox(t);
    const server = await fixture.start();
    const before = await snapshot(server, fixture);
    const response = await request(server, '/api/profile', {
      method: 'POST', body: JSON.stringify({ name: '不应保存的媒体类型' }),
      headers: contentType === undefined ? {} : { 'Content-Type': contentType },
    });
    const after = await snapshot(server, fixture);
    assert.deepEqual({
      status: response.status,
      memoryUnchanged: isDeepStrictEqual(after.state, before.state),
      diskUnchanged: after.bytes === before.bytes,
    }, { status: 415, memoryUnchanged: true, diskUnchanged: true }, `拒绝 ${contentType ?? '缺失 Content-Type'}`);
    errorResponse(response, 415);
  });
}

test('HTTP：允许 JSON charset 参数与大小写媒体类型', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  for (const contentType of ['application/json; charset=utf-8', 'Application/JSON']) {
    const response = await write(server, 'POST', '/api/profile', { name: '合法 JSON 请求' }, { 'Content-Type': contentType });
    assert.equal(response.status, 200);
    assert.equal(response.json.profile.name, '合法 JSON 请求');
  }
});

test('HTTP：拒绝损坏 JSON、数组、null 与标量，不改变 state', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const before = await snapshot(server, fixture);
  for (const body of ['{"name":', '{invalid}', '[]', 'null', 'true', '42', '"text"']) {
    errorResponse(await request(server, '/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }), 400);
  }
  await unchanged(server, fixture, before);
});

test('HTTP：超出 192 KiB 的 JSON 请求被拒绝且不写入数据', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const before = await snapshot(server, fixture);
  try {
    const response = await write(server, 'POST', '/api/profile', { name: '过大请求', padding: 'x'.repeat(256 * 1024) });
    errorResponse(response, 413);
  } finally {
    await unchanged(server, fixture, before);
  }
});

test('HTTP：原型污染与越权字段不能更改运行模式或审核状态', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const payload = '{"name":"安全请求","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"mode":"agent","schemaVersion":99,"items":[{"status":"published"}]}';
  const response = await request(server, '/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
  assert.equal(response.status, 200);
  assert.equal(response.json.mode, 'template');
  assert.equal(response.json.schemaVersion, 1);
  assert.deepEqual(response.json.items, []);
  assert.equal(Object.hasOwn(response.json.profile, '__proto__'), false);
  assert.equal(Object.hasOwn(response.json.profile, 'constructor'), false);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(JSON.parse(await readFile(fixture.dataFile, 'utf8')), response.json);
});

test('HTTP：未知页面、接口、资源及不支持的方法返回 404', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const before = await snapshot(server, fixture);
  for (const path of ['/not-found', '/api/not-found', '/api/state/extra']) {
    errorResponse(await request(server, path), 404);
  }
  for (const [method, path] of [
    ['POST', '/api/not-found'], ['POST', '/api/items/missing/review'], ['POST', '/api/items/missing/draft'],
    ['DELETE', '/api/sources/missing'], ['PUT', '/api/profile'], ['PATCH', '/'],
  ]) errorResponse(await write(server, method, path), 404);
  await unchanged(server, fixture, before);
});

test('HTTP：静态文件白名单不能读取源码、真实数据路径或任意临时文件', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  const secretFile = join(fixture.directory, 'private-test.txt');
  const secret = 'PRIVATE_TEMPORARY_FIXTURE_NOT_FOR_HTTP';
  await writeFile(secretFile, secret, 'utf8');
  const before = await snapshot(server, fixture);
  const paths = [
    '/domain.mjs', '/server.mjs', '/package.json', '/data/workspace.json',
    '/data/workbench.db', '/data/workbench.db-wal', '/workbench.db',
    '/../server.mjs', '/public/../domain.mjs', '/%2e%2e/server.mjs',
    '/%2e%2e%2fserver.mjs', '/..%5cserver.mjs', '/%00/server.mjs',
    `/${secretFile.replaceAll('\\', '/')}`, `/${encodeURIComponent(secretFile)}`,
    `/${encodeURIComponent(fixture.dataFile)}`, '/ai-connection.js/../../server.mjs',
    '/ai-connection.js?file=../../server.mjs', '/assets/../server.mjs',
    '/assets/%2e%2e/server.mjs', '/assets/..%5cserver.mjs', '/assets/nonexistent.js',
  ];
  for (const path of paths) {
    const response = await request(server, path);
    assert.equal(response.text.includes(secret), false, path);
    if (path.startsWith('/ai-connection.js?')) {
      // 查询参数不可变成任意文件入口。
      if (response.status === 200) assert.match(response.headers['content-type'], /^text\/javascript/);
      else {
        errorResponse(response, 503);
        assert.match(response.json.error, /页面文件尚未准备好/);
      }
      assert.doesNotMatch(response.text, /export function createApp/);
    } else {
      errorResponse(response, 404);
    }
  }
  assert.equal(await readFile(secretFile, 'utf8'), secret);
  await unchanged(server, fixture, before);
});

test('HTTP：备份以 JSON 附件下载完整当前 state，下载本身不写入文件', async t => {
  const fixture = await sandbox(t);
  const server = await fixture.start();
  assert.equal((await write(server, 'POST', '/api/profile', { name: '备份测试工作台' })).status, 200);
  assert.equal((await write(server, 'POST', '/api/plan', { count: 2 })).status, 200);
  const before = await snapshot(server, fixture);
  const response = await request(server, '/api/export');
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /^application\/json; charset=utf-8$/);
  assert.match(response.headers['content-disposition'], /^attachment; filename="solo-workspace-\d{4}-\d{2}-\d{2}\.json"$/);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.json, before.state);
  await unchanged(server, fixture, before);
  // 备份还可作为另一个隔离目录的数据文件加载。
  const restoredFixture = await sandbox(t, response.text);
  const restored = await restoredFixture.start();
  assert.deepEqual(await getState(restored), before.state);
});

for (const [label, bytes] of [
  ['截断 JSON', '{"schemaVersion":1,'],
  ['空文件', ''],
  ['JSON null', 'null'],
  ['缺失必要结构', '{}'],
  ['不支持的 schemaVersion', JSON.stringify({ ...createInitialState(), schemaVersion: 2 })],
  ['不支持的模式', JSON.stringify({ ...createInitialState(), mode: 'agent' })],
  ['items 不是数组', JSON.stringify({ ...createInitialState(), items: {} })],
  ['sources 不是数组', JSON.stringify({ ...createInitialState(), sources: null })],
  ['events 不是数组', JSON.stringify({ ...createInitialState(), events: false })],
  ['损坏的嵌套内容记录', JSON.stringify({ ...createInitialState(), items: [null] })],
]) {
  test(`HTTP 启动保护：已有${label}时拒绝启动，原字节不被覆盖`, async t => {
    const fixture = await sandbox(t, bytes);
    try {
      assert.throws(() => fixture.create(), '损坏的已有数据必须拒绝加载，不可默默初始化或继续使用');
    } finally {
      assert.equal(await readFile(fixture.dataFile, 'utf8'), bytes);
      assert.deepEqual(await readdir(fixture.directory), ['workspace.json']);
    }
  });
}

test('HTTP：422 needs_materials 返回受控停止状态且不含已移除的采风问答', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-interview-http-test-'));
  const dataFile = join(dir, 'workspace.json');
  const aiClient = {
    status: () => ({
      configured: true, provider: 'DeepSeek', model: 'deepseek-flash', lastVerifiedAt: '2026-10-29T00:00:00.000Z',
      budget: { limitCny: 1, reservedCny: 0, remainingCny: 1, attempts: 0 },
      availability: { code: 'ready', canGenerateDraft: true, message: 'ready', checkedAt: '2026-10-29T00:00:00.000Z', priceCheckedUntil: '2026-12-16T00:00:00.000Z', remoteChecked: false },
    }),
    chat: async () => ({
      message: { role: 'assistant', content: JSON.stringify({ query: '完全无关火星轨道' }) },
      usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
      model: 'deepseek-flash', provider: 'DeepSeek', requestId: 'req-1',
    }),
  };
  const server = createApp({ dataFile, aiClient });
  t.after(async () => { await closeServer(server); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const planned = await write(server, 'POST', '/api/plan', { count: 1 });
  const itemId = planned.json.items[0].id;
  const res = await write(server, 'POST', `/api/items/${itemId}/ai-draft`, {});
  assert.equal(res.status, 422);
  assert.equal(res.json.code, 'needs_materials');
  assert.equal(res.json.interviewQuestions, undefined);
});

test('HTTP 启动兼容：bound:direct 单步直出 AI 草稿落盘后重启服务可正常加载', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-bound-direct-reload-'));
  const dataFile = join(dir, 'workspace.json');
  const validBody = '这是验证 bound:direct 重启兼容的合成草稿。'.repeat(6);
  let sourceId = '';
  const aiClient = {
    status: () => ({
      configured: true, provider: 'DeepSeek', model: 'deepseek-flash', lastVerifiedAt: '2026-12-02T00:00:00.000Z',
      budget: { limitCny: 6, reservedCny: 0, remainingCny: 6, attempts: 0 },
      availability: { code: 'ready', canGenerateDraft: true, message: 'ready', checkedAt: '2026-12-02T00:00:00.000Z', priceCheckedUntil: '2026-12-16T00:00:00.000Z', remoteChecked: false },
    }),
    chat: async () => ({
      message: {
        role: 'assistant',
        content: JSON.stringify({
          status: 'draft', reason: '', missing: [],
          title: '绑定直出兼容草稿', body: validBody,
          usedSourceIds: [sourceId], cautions: [],
        }),
      },
      usage: { promptTokens: 40, completionTokens: 60, totalTokens: 100 },
      model: 'deepseek-flash', provider: 'DeepSeek', requestId: 'bound-1',
    }),
  };
  const firstServer = createApp({ dataFile, aiClient });
  t.after(async () => { await closeServer(firstServer); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => firstServer.listen(0, '127.0.0.1', resolve));

  const srcRes = await write(firstServer, 'POST', '/api/sources', { title: '绑定直出测试资料', content: '参考内容足够写出完整正文。' });
  sourceId = srcRes.json.sources.at(-1).id;
  const planRes = await write(firstServer, 'POST', '/api/plan', {
    items: [{ title: '绑定直出测试选题', angle: '测试角度', reason: '测试理由', estimatedMinutes: 40, sourceIds: [sourceId] }],
  });
  const itemId = planRes.json.items[0].id;
  const draftRes = await write(firstServer, 'POST', `/api/items/${itemId}/ai-draft`, {});
  assert.equal(draftRes.status, 200);
  const item = draftRes.json.items.find(i => i.id === itemId);
  assert.equal(item.ai.querySource, 'bound:direct');
  await closeServer(firstServer);

  const reloaded = createApp({ dataFile, aiClient });
  t.after(async () => { await closeServer(reloaded); });
  await new Promise(resolve => reloaded.listen(0, '127.0.0.1', resolve));
  const stateRes = await request(reloaded, '/api/state');
  assert.equal(stateRes.status, 200);
  assert.equal(stateRes.json.items.find(i => i.id === itemId).ai.querySource, 'bound:direct');
});

test('HTTP：GET /api/connection/balance 透传实时余额探针并安全降级异常', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-balance-'));
  const dataFile = join(dir, 'workspace.json');
  let mode = 'ok';
  const aiClient = {
    status: () => ({
      configured: true, provider: 'DeepSeek', model: 'deepseek-flash', lastVerifiedAt: '2026-12-01T00:00:00.000Z',
      budget: { limitCny: 6, reservedCny: 2.45, remainingCny: 3.55, attempts: 49 },
      availability: { code: 'ready', canGenerateDraft: true, message: 'ready', checkedAt: '2026-12-01T00:00:00.000Z', priceCheckedUntil: '2026-12-16T00:00:00.000Z', remoteChecked: false },
    }),
    probeBalance: async () => {
      if (mode === 'fail') throw new InputError('只读探针超时');
      return { supported: true, checked: true, available: true, currency: 'CNY', totalCny: 0.97, grantedCny: 0, toppedUpCny: 0.97, checkedAt: '2026-12-01T06:00:00.000Z' };
    },
  };
  const server = createApp({ dataFile, aiClient });
  t.after(async () => { await closeServer(server); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const okRes = await request(server, '/api/connection/balance');
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.checked, true);
  assert.equal(okRes.json.totalCny, 0.97);

  mode = 'fail';
  const errRes = await request(server, '/api/connection/balance');
  assert.equal(errRes.status, 200);
  assert.equal(errRes.json.checked, false);
  assert.match(errRes.json.message, /只读探针超时/);
});

test('HTTP：POST /api/sources/import-file 只读提取文本且不修改业务 state，同时保持普通接口 192 KiB 限制', async t => {
  const f = await sandbox(t);
  const server = await f.start();
  const initialState = (await request(server, '/api/state')).json;

  const md = Buffer.from('# 导入测试文档\n\n这是 Markdown 资料正文，保留原始段落。', 'utf8').toString('base64');
  const okRes = await write(server, 'POST', '/api/sources/import-file', { fileName: 'sample.md', base64: md });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.title, '导入测试文档');
  assert.equal(okRes.json.content, '# 导入测试文档\n\n这是 Markdown 资料正文，保留原始段落。');
  assert.equal(okRes.json.fileType, 'md');
  assert.equal(okRes.json.exceedsLimit, false);

  const afterState = (await request(server, '/api/state')).json;
  assert.deepEqual(afterState.sources, initialState.sources, '文件导入预览不得越权自动写入知识库');

  const pdfRes = await write(server, 'POST', '/api/sources/import-file', { fileName: 'scan.pdf', base64: md });
  assert.equal(pdfRes.status, 400);
  assert.match(pdfRes.json.error, /暂不支持 PDF/);

  // 确认普通写入接口的 192 KiB 限制没有被放开
  const tooLargeSource = await write(server, 'POST', '/api/sources', { title: '过大文本', content: 'A'.repeat(210 * 1024) });
  assert.equal(tooLargeSource.status, 413);
});

test('HTTP：POST /api/items/:id/review 支持合并本地阻断与 AI 对照核查', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-review-ai-'));
  const dataFile = join(dir, 'workspace.json');
  let chatCalls = 0;
  const aiClient = {
    status: () => ({
      configured: true, provider: 'DeepSeek', model: 'deepseek-flash', lastVerifiedAt: '2026-12-02T00:00:00.000Z',
      budget: { limitCny: 6, reservedCny: 0, remainingCny: 6, attempts: chatCalls },
      availability: { code: 'ready', canGenerateDraft: true, message: 'ready', checkedAt: '2026-12-02T00:00:00.000Z', priceCheckedUntil: '2026-12-16T00:00:00.000Z', remoteChecked: false },
    }),
    chat: async () => {
      chatCalls += 1;
      return {
        message: {
          role: 'assistant',
          content: JSON.stringify({
            verdict: 'pass',
            summary: '正文步骤与资料完全吻合',
            findings: [{ level: 'pass', message: '分类三步骤与演示资料一致。' }],
          }),
        },
        usage: { promptTokens: 80, completionTokens: 40, totalTokens: 120 },
        model: 'deepseek-flash', provider: 'DeepSeek', requestId: 'verify-1',
      };
    },
  };
  const server = createApp({ dataFile, aiClient });
  t.after(async () => { await closeServer(server); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const planned = await write(server, 'POST', '/api/plan', { count: 1 });
  const itemId = planned.json.items[0].id;
  await write(server, 'PATCH', `/api/items/${itemId}`, { body: '这是一段尚未补充完毕的草稿：\n[待补充：真实实验观察后再提交]' });

  // 1) 草稿包含 [待补充：…] 阻断项：传 aiVerify=true 必须先被本地阻断，绝不花钱调 AI
  const blockedRes = await write(server, 'POST', `/api/items/${itemId}/review`, { aiVerify: true });
  assert.equal(blockedRes.status, 200);
  assert.equal(chatCalls, 0, '存在本地阻断项时不得调用 AI 核查');
  const blockedItem = blockedRes.json.items.find(i => i.id === itemId);
  assert.ok(blockedItem.review.checks.some(c => c.level === 'blocker'));
  assert.ok(blockedItem.review.checks.some(c => c.message.includes('未发起 AI 对照核查')));

  // 2) 编辑完善后勾 aiVerify=true：本地检查 + AI 对照核查结果合并入同一清单
  await write(server, 'PATCH', `/api/items/${itemId}`, { body: '把一周待办分成必须完成、可以推进、暂缓处理三类，并补上下一步动作。' });
  const okRes = await write(server, 'POST', `/api/items/${itemId}/review`, { aiVerify: true });
  assert.equal(okRes.status, 200);
  assert.equal(chatCalls, 1);
  const okItem = okRes.json.items.find(i => i.id === itemId);
  assert.ok(okItem.review.checks.some(c => c.message.includes('[AI 对照核查·结论] 正文步骤与资料完全吻合')));
  assert.ok(okItem.review.checks.some(c => c.message.includes('已完成本地规则检查 + AI 对照资料核查')));
});

test('HTTP：POST /api/plan/ai-suggest 接收并校验 count 与 focus 参数并传给规划模型', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-ai-plan-opts-'));
  const dataFile = join(dir, 'workspace.json');
  let capturedBody = null;
  let chatCalls = 0;
  const aiClient = {
    status: () => ({
      configured: true, provider: 'DeepSeek', model: 'deepseek-flash', lastVerifiedAt: '2026-12-02T00:00:00.000Z',
      budget: { limitCny: 6, reservedCny: 0, remainingCny: 6, attempts: chatCalls },
      availability: { code: 'ready', canGenerateDraft: true, message: 'ready', checkedAt: '2026-12-02T00:00:00.000Z', priceCheckedUntil: '2026-12-16T00:00:00.000Z', remoteChecked: false },
    }),
    chat: async messages => {
      chatCalls += 1;
      capturedBody = JSON.parse(messages[1].content);
      return {
        message: {
          role: 'assistant',
          content: JSON.stringify({
            status: 'plan',
            reason: '按要求生成 1 条聚焦主题',
            candidates: [{ title: '聚焦主题一', angle: '聚焦切口', reason: '贴合需求', estimatedMinutes: 40, sourceIds: [] }],
          }),
        },
        usage: { promptTokens: 50, completionTokens: 40, totalTokens: 90 },
        model: 'deepseek-flash', provider: 'DeepSeek', requestId: 'plan-1',
      };
    },
  };
  const server = createApp({ dataFile, aiClient });
  t.after(async () => { await closeServer(server); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const badCount = await write(server, 'POST', '/api/plan/ai-suggest', { count: 9 });
  assert.equal(badCount.status, 400);

  const okRes = await write(server, 'POST', '/api/plan/ai-suggest', { count: 1, focus: '待办分类，侧重实用步骤' });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.candidates.length, 1);
  assert.ok(okRes.json.candidates[0].overlapInfo && typeof okRes.json.candidates[0].overlapInfo.duplicateRisk === 'boolean');
  assert.ok(okRes.json.overlapReport && Array.isArray(okRes.json.overlapReport.sourceOverlaps) && Array.isArray(okRes.json.overlapReport.coveredAvoided));
  assert.equal(capturedBody.requestedCount, 1);
  assert.equal(capturedBody.userRequirement, '待办分类，侧重实用步骤');
  assert.equal(chatCalls, 1);

  const missRes = await write(server, 'POST', '/api/plan/ai-suggest', { count: 1, focus: '线性代数矩阵求逆' });
  assert.equal(missRes.status, 422);
  assert.equal(missRes.json.code, 'needs_materials');
  assert.equal(missRes.json.gap.gapType, 'no_local_match');
  assert.equal(missRes.json.gap.matchedCount, 0);
  assert.equal(chatCalls, 1, '本地 0 命中时不得调用模型');
});

test('HTTP：多渠道接口（保存/同步模型/切换当前模型/清除或删除）校验入参且不泄露凭据', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-multi-provider-http-'));
  const dataFile = join(dir, 'workspace.json');
  const aiDir = join(dir, 'ai');
  const mockAi = createAiClient({
    directory: aiDir,
    protect: v => `DPAPI:${v}`,
    unprotect: v => v.replace(/^DPAPI:/, ''),
    fetchImpl: async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/user/balance')) {
        return { ok: true, status: 200, json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', granted_balance: '1.00', topped_up_balance: '0.00' }] }) };
      }
      if (parsed.pathname.endsWith('/models')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'qwen-plus' }, { id: 'qwen-max' }] }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  const server = createApp({ dataFile, aiClient: mockAi });
  t.after(async () => { await closeServer(server); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const badParam = await write(server, 'POST', '/api/connection/provider', { id: 'Qwen', extraField: true });
  assert.equal(badParam.status, 400);

  const badSelected = await write(server, 'POST', '/api/connection/provider', {
    id: 'Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: 'sk-qwen-test-secret-0001',
    selectedModels: [123],
  });
  assert.equal(badSelected.status, 400);

  const saved = await write(server, 'POST', '/api/connection/provider', {
    id: 'Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: 'sk-qwen-test-secret-0001',
    selectedModels: ['qwen-max'],
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.configured, true);
  assert.equal(saved.json.providerId, 'Qwen');
  assert.equal(saved.json.model, 'qwen-max');
  assert.deepEqual(saved.json.providers.find(p => p.id === 'Qwen').selectedModels, ['qwen-max']);
  assert.deepEqual(saved.json.providers.find(p => p.id === 'Qwen').visibleModels, ['qwen-max']);
  assert.equal(JSON.stringify(saved.json).includes('sk-qwen-test-secret-0001'), false);

  const synced = await write(server, 'POST', '/api/connection/provider/sync', { providerId: 'Qwen' });
  assert.equal(synced.status, 200);
  assert.deepEqual(synced.json.observedModelIds, ['qwen-plus', 'qwen-max']);
  assert.deepEqual(synced.json.providers.find(p => p.id === 'Qwen').visibleModels, ['qwen-max']);

  const switched = await write(server, 'POST', '/api/connection/active-model', { providerId: 'Qwen', model: 'qwen-custom-preview' });
  assert.equal(switched.status, 200);
  assert.equal(switched.json.model, 'qwen-custom-preview');
  assert.ok(switched.json.providers.find(p => p.id === 'Qwen').visibleModels.includes('qwen-custom-preview'));

  const cleared = await write(server, 'POST', '/api/connection/provider/delete', { id: 'Qwen', action: 'clearKey' });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.configured, false);
});

test('HTTP：小红书数据预览导入、确认落盘与 AI 复盘诊断接口全流程', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-report-import-http-'));
  const dataFile = join(dir, 'workspace.json');
  const aiDir = join(dir, 'ai');
  let chatCalls = 0;
  const mockAi = createAiClient({
    directory: aiDir,
    protect: v => `DPAPI:${v}`,
    unprotect: v => v.replace(/^DPAPI:/, ''),
    fetchImpl: async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/user/balance')) {
        return { ok: true, status: 200, json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', granted_balance: '5.00', topped_up_balance: '0.00' }] }) };
      }
      if (parsed.pathname.endsWith('/models')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-flash' }] }) };
      }
      if (parsed.pathname.endsWith('/chat/completions')) {
        chatCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: `diag-${chatCalls}`,
            choices: [{
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  status: 'diagnosed',
                  directAnswer: '你最近两篇数据里，第一篇展示和浏览更高，主要是标题把具体题型点出来了。',
                  coreConclusion: '标题得直接写出具体考点和痛点，别只写期数。',
                  comparisons: [
                    { label: '标题信息量对比', detail: '专升本积分02 点出了考点，每100次展示约20人点进来看。' },
                  ],
                  concreteFixes: [
                    { area: '标题改写', beforeOrIssue: '期数标题看不出重点', suggestion: '可改为：专升本积分04｜看到这步先换元' },
                  ],
                  nextTopics: [
                    {
                      title: '专升本积分04｜凑微分易错对比卡',
                      angle: '对比错解与正解并测试关注引导尾图',
                      reason: '基于已有高点击标题模式做试验',
                      estimatedMinutes: 35,
                      sourceIds: ['src-nonexistent'],
                    },
                  ],
                  suggestedRules: [
                    { rule: '标题直接点明考点和易错点', evidence: '专升本积分02 点击明显更高', reason: '提升首页点开率' },
                  ],
                  staleRuleHints: [],
                }),
              },
            }],
            usage: { prompt_tokens: 120, completion_tokens: 90, total_tokens: 210 },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  await mockAi.installKey({ provider: 'deepseek', apiKey: 'sk-report-diag-test-0001' });

  const server = createApp({ dataFile, aiClient: mockAi });
  t.after(async () => { await closeServer(server); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  // 1) 无数据时先拒绝 AI 诊断且不耗费任何模型调用
  const blockedDiag = await write(server, 'POST', '/api/report/ai-diagnose', { trendHint: '测试参考' });
  assert.equal(blockedDiag.status, 400);
  assert.equal(chatCalls, 0);

  // 2) 创建一条已发布工作台条目，用于验证“命中已有 + 新增外部记录”双通道预览与落盘
  const planned = await write(server, 'POST', '/api/plan', {
    items: [{ title: '专升本积分02', angle: '定积分基础', reason: '高频考点', estimatedMinutes: 30, sourceIds: [] }],
  });
  const pubId = planned.json.items[0].id;
  await write(server, 'PATCH', `/api/items/${pubId}`, { title: '专升本积分02', body: '这是一段包含完整解题步骤、易错点提示与适用范围核查的积分教学正文内容。'.repeat(2) });
  await write(server, 'POST', `/api/items/${pubId}/review`, {});
  await write(server, 'POST', `/api/items/${pubId}/approve`, {});
  const pubNoUrl = await write(server, 'POST', `/api/items/${pubId}/publish`, { publishedTitle: '专升本积分02' });
  assert.equal(pubNoUrl.status, 200);
  assert.equal(pubNoUrl.json.items[0].publishedUrl, null);

  const pasted = [
    '笔记基础信息\t曝光\t观看\t封面点击率\t点赞\t评论\t收藏\t涨粉\t分享\t人均观看时长\t弹幕',
    '专升本积分02\n发布于2026-12-04 18:00\t1308\t318\t19.90%\t10\t6\t4\t0\t0\t11s\t0',
    '每日一积03\n发布于2026-12-04 20:00\t622\t161\t15.40%\t5\t3\t4\t1\t0\t16s\t0',
  ].join('\n');

  const preview = await write(server, 'POST', '/api/report/import-preview', { rawText: pasted });
  assert.equal(preview.status, 200);
  assert.equal(preview.json.matchedCount, 1);
  assert.equal(preview.json.unmatchedCount, 1);
  assert.equal(preview.json.rows[0].matchedItemId, pubId);
  assert.equal(preview.json.rows[1].matchType, 'unmatched');

  // 3) 预览只读，不应改动工作台数据
  const repBefore = await fetch(`http://127.0.0.1:${server.address().port}/api/report`).then(r => r.json());
  assert.equal(repBefore.measuredCount, 0);

  // 4) 提交批量导入确认
  const applied = await write(server, 'POST', '/api/report/import-apply', {
    sourceKind: preview.json.sourceKind,
    updates: [{ itemId: pubId, ...preview.json.rows[0] }],
    createExternal: [preview.json.rows[1]],
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.json.items.length, 2);

  const repAfter = await fetch(`http://127.0.0.1:${server.address().port}/api/report`).then(r => r.json());
  assert.equal(repAfter.measuredCount, 2);
  assert.equal(repAfter.funnelTotals.impressions, 1930);
  assert.equal(repAfter.funnelTotals.newFollowers, 1);

  // 5) 执行 AI 诊断（验证参数校验、诊断记录持久化 & 幻觉 sourceId 净化）
  const badDiag = await write(server, 'POST', '/api/report/ai-diagnose', { badKey: 1 });
  assert.equal(badDiag.status, 400);
  const diag = await write(server, 'POST', '/api/report/ai-diagnose', { question: '为什么第二篇浏览低？' });
  assert.equal(diag.status, 200, JSON.stringify(diag.json));
  assert.equal(chatCalls, 1);
  assert.deepEqual(diag.json.nextTopics[0].sourceIds, []);
  assert.equal(diag.json.nextTopics[0].needsMaterials, true);
  assert.equal(diag.json.savedRecord.question, '为什么第二篇浏览低？');
  assert.equal(diag.json.state.diagnoses.length, 1);

  // 6) 经验卡 HTTP 增改开关删接口与诊断记录删除接口
  const pbCreate = await write(server, 'POST', '/api/playbook', {
    rule: diag.json.suggestedRules[0].rule,
    evidence: diag.json.suggestedRules[0].evidence,
  });
  assert.equal(pbCreate.status, 200);
  assert.equal(pbCreate.json.playbook.length, 1);
  const pbId = pbCreate.json.playbook[0].id;
  const pbPatch = await write(server, 'PATCH', `/api/playbook/${pbId}`, { enabled: false });
  assert.equal(pbPatch.status, 200);
  assert.equal(pbPatch.json.playbook[0].enabled, false);
  const pbDelete = await write(server, 'DELETE', `/api/playbook/${pbId}`, {});
  assert.equal(pbDelete.status, 200);
  assert.equal(pbDelete.json.playbook.length, 0);

  const diagDelete = await write(server, 'DELETE', `/api/report/diagnoses/${diag.json.savedRecord.id}`, {});
  assert.equal(diagDelete.status, 200);
  assert.equal(diagDelete.json.diagnoses.length, 0);
});

test('HTTP：进行中 AI 任务状态感知、残留锁 POST /api/connection/unlock 与防强制清锁拦截', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-lock-unlock-http-'));
  const dataFile = join(dir, 'workspace.json');
  const aiDir = join(dir, 'ai');
  const lockFile = join(aiDir, 'ai-request.lock');
  let releaseChat = null;

  const mockAi = createAiClient({
    directory: aiDir,
    protect: v => `DPAPI:${v}`,
    unprotect: v => v.replace(/^DPAPI:/, ''),
    fetchImpl: async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/user/balance')) {
        return { ok: true, status: 200, json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', granted_balance: '5.00', topped_up_balance: '0.00' }] }) };
      }
      if (parsed.pathname.endsWith('/models')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'deepseek-flash' }] }) };
      }
      if (parsed.pathname.endsWith('/chat/completions')) {
        await new Promise(resolve => { releaseChat = resolve; });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ fit: 'recommended', fitReason: '测试通过', evidenceEvaluation: '充足', recommendedTitle: '并发锁定测试选题', recommendedAngle: '角度', matchedSourceIds: [], estimatedMinutes: 30 }) } }],
            usage: { prompt_tokens: 50, completion_tokens: 50, total_tokens: 100 },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  await mockAi.installKey('sk-lock-unlock-test-000000000001');
  const server = createApp({ dataFile, aiClient: mockAi });
  t.after(async () => {
    if (releaseChat) releaseChat();
    await closeServer(server);
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  // 1) 遗留死锁文件 -> availability 识别为 stale 且允许 POST /api/connection/unlock 解锁
  const { writeFileSync } = await import('node:fs');
  writeFileSync(lockFile, JSON.stringify({ pid: 999999, startedAt: '2026-12-08T00:00:00Z' }));
  const staleRes = await fetch(`${base}/api/connection/status`).then(r => r.json());
  assert.equal(staleRes.availability.code, 'request_locked');
  assert.equal(staleRes.availability.lockInfo?.kind, 'stale');
  assert.equal(staleRes.availability.lockInfo?.canClear, true);

  const unlocked = await write(server, 'POST', '/api/connection/unlock', {});
  assert.equal(unlocked.status, 200);
  assert.equal(unlocked.json.availability.canGenerateDraft, true);

  // 2) 进行中任务 -> GET /api/connection/status 识别为 active，且拒绝强制解锁 (409)
  const pendingEval = write(server, 'POST', '/api/plan/evaluate-idea', { idea: '测试并发活跃状态识别' });
  while (!releaseChat) await new Promise(r => setTimeout(r, 10));
  const activeRes = await fetch(`${base}/api/connection/status`).then(r => r.json());
  assert.equal(activeRes.availability.code, 'request_locked');
  assert.equal(activeRes.availability.lockInfo?.kind, 'active');
  assert.equal(activeRes.availability.lockInfo?.page, 'idea');
  assert.equal(activeRes.availability.lockInfo?.canClear, false);

  const denyUnlock = await write(server, 'POST', '/api/connection/unlock', {});
  assert.equal(denyUnlock.status, 409);

  releaseChat();
  const evalDone = await pendingEval;
  assert.equal(evalDone.status, 200);
  const readyAgain = await fetch(`${base}/api/connection/status`).then(r => r.json());
  assert.equal(readyAgain.availability.canGenerateDraft, true);
});

test('HTTP：GET /api/connection/logs 运行记录、POST /api/items/:id/ai-refine 局部微调与历史版本恢复闭环', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-refine-logs-http-'));
  const dataFile = join(dir, 'workspace.json');
  const aiDir = join(dir, 'ai');
  let refineCalls = 0;

  const mockAi = createAiClient({
    directory: aiDir,
    protect: v => `DPAPI:${v}`,
    unprotect: v => v.replace(/^DPAPI:/, ''),
    fetchImpl: async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/user/balance')) {
        return { ok: true, status: 200, json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', granted_balance: '5.00', topped_up_balance: '0.00' }] }) };
      }
      if (parsed.pathname.endsWith('/models')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'deepseek-flash' }] }) };
      }
      if (parsed.pathname.endsWith('/chat/completions')) {
        refineCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  status: 'refined',
                  title: '悬念改写｜三步搞定每周复习节奏',
                  body: '每次做周计划都半途而废？其实不是你不够自律，而是把所有事都堆成了高优先级。先把本周任务分成必须完成、可以推进和暂缓三类，再只给必须完成项安排固定时段。'.repeat(2),
                  changeSummary: '开头改成痛点提问，保留了三分类执行方法。',
                }),
              },
            }],
            usage: { prompt_tokens: 180, completion_tokens: 120, total_tokens: 300 },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  await mockAi.installKey('sk-refine-logs-test-0000000001');
  const server = createApp({ dataFile, aiClient: mockAi });
  t.after(async () => {
    await closeServer(server);
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  // 1) 创建选题并保存初稿
  const plannedRes = await write(server, 'POST', '/api/plan', { count: 1 });
  assert.equal(plannedRes.status, 200);
  const itemId = plannedRes.json.items[0].id;
  const origBody = '先列出本周所有学习任务，按轻重缓急分为必须完成、可以推进和暂缓三类，每天只专注完成最关键的两项并复盘。'.repeat(2);
  const patched = await write(server, 'PATCH', `/api/items/${itemId}`, { title: '原稿标题', body: origBody });
  assert.equal(patched.status, 200);
  const rev1 = patched.json.items[0].revision;

  // 2) 过期 expectedRevision 返回 409 且不发起模型调用
  const staleRefine = await write(server, 'POST', `/api/items/${itemId}/ai-refine`, {
    instruction: '开头更有悬念',
    expectedRevision: rev1 - 1,
  });
  assert.equal(staleRefine.status, 409);
  assert.equal(refineCalls, 0);

  // 3) 正常发起 AI 局部微调 -> 更新草稿、自动保留原稿快照、记录事件
  const refined = await write(server, 'POST', `/api/items/${itemId}/ai-refine`, {
    instruction: '开头更有悬念',
    expectedRevision: rev1,
  });
  assert.equal(refined.status, 200);
  assert.equal(refineCalls, 1);
  assert.match(refined.json.changeSummary, /痛点提问/);
  const updatedItem = refined.json.state.items.find(i => i.id === itemId);
  assert.equal(updatedItem.title, '悬念改写｜三步搞定每周复习节奏');
  assert.equal(updatedItem.versions.length, 1);
  assert.equal(updatedItem.versions[0].title, '原稿标题');
  assert.equal(updatedItem.versions[0].source, 'ai-refine');

  // 4) 查询 GET /api/connection/logs 验证运行记录与筛选参数校验
  const logsRes = await fetch(`${base}/api/connection/logs?limit=20&status=success`).then(r => r.json());
  assert.equal(logsRes.logs.length, 1);
  assert.equal(logsRes.logs[0].taskLabel, 'AI 局部微调');
  assert.equal(logsRes.logs[0].totalTokens, 300);
  assert.equal(logsRes.summary.todayAttempts, 1);
  assert.ok(!JSON.stringify(logsRes).includes('sk-refine-logs-test'));

  const badLogParam = await fetch(`${base}/api/connection/logs?limit=999`);
  assert.equal(badLogParam.status, 400);

  // 5) 通过 HTTP 恢复到微调前的历史版本
  const restoreRes = await write(server, 'POST', `/api/items/${itemId}/restore-version`, {
    versionId: updatedItem.versions[0].id,
    expectedRevision: updatedItem.revision,
  });
  assert.equal(restoreRes.status, 200);
  const restoredItem = restoreRes.json.items.find(i => i.id === itemId);
  assert.equal(restoredItem.title, '原稿标题');
  assert.equal(restoredItem.body, origBody);
  assert.equal(restoredItem.versions.length, 2);
  assert.equal(restoredItem.versions[0].source, 'restore');

  // 6) SSE 流式接口（Accept: text/event-stream）逐块推送 delta 与 done
  const sseRes = await fetch(`${base}/api/items/${itemId}/ai-refine`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Origin: base,
    },
    body: JSON.stringify({ instruction: '开头更有悬念', expectedRevision: restoredItem.revision }),
  });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
  const sseText = await sseRes.text();
  assert.match(sseText, /event: status/);
  assert.match(sseText, /event: delta/);
  assert.match(sseText, /event: done/);
  assert.match(sseText, /悬念改写｜三步搞定每周复习节奏/);

  // 7) POST /api/import-backup：导出 → 改动 → 一键恢复并自动生成备份文件；坏备份拒绝
  const exported = await fetch(`${base}/api/export`).then(r => r.json());
  await write(server, 'POST', '/api/profile', { name: '恢复前临时改名' });
  const badRestore = await write(server, 'POST', '/api/import-backup', { schemaVersion: 1, bad: true });
  assert.equal(badRestore.status, 400);

  const imported = await write(server, 'POST', '/api/import-backup', exported);
  assert.equal(imported.status, 200);
  assert.equal(imported.json.profile.name, exported.profile.name);
  assert.equal(imported.json.events[0].type, 'restore-backup');
  const { readdirSync } = await import('node:fs');
  assert.ok(readdirSync(dir).some(f => f.includes('.bak_before_import_backup.')), '恢复前应自动生成原数据安全备份');
});

test('本地 PDF 解析护栏：页码解析、扫描件/数学公式/乱码自动体检，且旧识图路由已下线', async t => {
  const { parsePageRanges, analyzePdfPageText } = await import('../frontend/src/utils/pdfImport.js');
  assert.deepEqual(parsePageRanges('1-3, 5', 10, 5), [1, 2, 3, 5]);
  assert.deepEqual(parsePageRanges('1～2，4，2', 8, 5), [1, 2, 4]);
  assert.throws(() => parsePageRanges('1-6', 10, 5), /最多处理 5 页/);
  assert.throws(() => parsePageRanges('1-12', 10, 50), /超出该 PDF 总页数/);

  // 1) 普通电子文字文章（即使带 1 个常规比较符号 ≤ 也不误报）
  const cleanRes = analyzePdfPageText({
    items: [{ str: '内容运营复盘步骤：每周控制在 3 篇以内，单次预算 ≤ 5 元，把读者评论整理进知识库。', fontName: 'f1', transform: [1, 0, 0, 1, 72, 720] }],
    styles: { f1: { fontFamily: 'sans-serif' } },
  });
  assert.equal(cleanRes.isScanned, false);
  assert.equal(cleanRes.hasFormulaOrGarbled, false);

  // 2) 扫描件 / 空白页（不足 20 个非空字符）
  const scannedRes = analyzePdfPageText({
    items: [{ str: '第 1 页', fontName: 'f1', transform: [1, 0, 0, 1, 72, 40] }],
    styles: { f1: { fontFamily: 'sans-serif' } },
  });
  assert.equal(scannedRes.isScanned, true);

  // 3) 数学公式页（公式字体 + 积分/求和符号）
  const formulaRes = analyzePdfPageText({
    items: [
      { str: '例题 1：计算定积分 ∫_0^1 x^2 dx 并求级数 ∑_{n=1}^∞ 1/n^2。', fontName: 'g_math', transform: [1, 0, 0, 1, 72, 700] },
    ],
    styles: { g_math: { fontFamily: 'CMMI10' } },
  });
  assert.equal(formulaRes.isScanned, false);
  assert.equal(formulaRes.hasFormulaOrGarbled, true);
  assert.equal(formulaRes.hasMathFont, true);
  assert.equal(formulaRes.hasMathSymbols, true);

  // 4) 乱码页（Unicode 替换符与私有区乱码）
  const garbledRes = analyzePdfPageText({
    items: [{ str: '正文提取异常\uFFFD\uFFFD\uE012\uE013\uE014此处字体映射已丢失，需要转换后导入。', fontName: 'f1', transform: [1, 0, 0, 1, 72, 680] }],
    styles: { f1: { fontFamily: 'sans-serif' } },
  });
  assert.equal(garbledRes.hasFormulaOrGarbled, true);
  assert.equal(garbledRes.hasGarbledChars, true);

  // 5) 确认旧版 /api/sources/ocr-image 识图路由已彻底下线（返回 404）
  const dir = await mkdtemp(join(tmpdir(), 'solo-pdf-only-http-'));
  const dataFile = join(dir, 'workspace.json');
  const server = createApp({ dataFile });
  t.after(async () => {
    await closeServer(server);
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const removedRoute = await write(server, 'POST', '/api/sources/ocr-image', { imageDataUrl: 'data:image/png;base64,AA==' });
  assert.equal(removedRoute.status, 404);
});

test('HTTP：PATCH /api/items/:id/sources 换料与 ai-draft 弱依据 422 拦截及 allowWeakEvidence 确认生成', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-weak-evidence-http-'));
  const dataFile = join(dir, 'workspace.json');
  let chatCalls = 0;
  const aiClient = {
    status: () => ({
      configured: true, provider: 'DeepSeek', model: 'deepseek-flash', lastVerifiedAt: '2026-12-02T00:00:00.000Z',
      budget: { limitCny: 6, reservedCny: 0, remainingCny: 6, attempts: chatCalls },
      availability: { code: 'ready', canGenerateDraft: true, message: 'ready', checkedAt: '2026-12-02T00:00:00.000Z', priceCheckedUntil: '2026-12-16T00:00:00.000Z', remoteChecked: false },
    }),
    chat: async () => {
      chatCalls += 1;
      return {
        message: {
          role: 'assistant',
          content: JSON.stringify({
            status: 'draft',
            reason: '',
            missing: [],
            title: '声译通界面上手与待核实清单',
            body: '本稿基于弱相关界面笔记与通用整理思路起草，涉及具体免费额度和方言识别准确率的部分请作者实测后再补充。先介绍深灰界面和音频波形图布局，再给出导入音频后的整理步骤建议。'.repeat(2),
            usedSourceIds: [],
            cautions: ['具体额度与识别率需作者人工实测补充。'],
          }),
        },
        usage: { promptTokens: 120, completionTokens: 110, totalTokens: 230 },
        model: 'deepseek-flash', provider: 'DeepSeek', requestId: 'weak-draft-1',
      };
    },
  };
  const server = createApp({ dataFile, aiClient });
  t.after(async () => { await closeServer(server); await rm(dir, { recursive: true, force: true }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  // 1) 添加一份仅讲界面布局的资料与一个追问免费额度/识别率的选题
  const srcRes = await write(server, 'POST', '/api/sources', {
    title: '声译通桌面端界面布局笔记',
    content: '声译通是一款录音整理软件，主界面采用深灰配色，左侧显示文件夹树，右侧显示音频波形图。',
  });
  assert.equal(srcRes.status, 200);
  const srcId = srcRes.json.sources.find(s => s.title === '声译通桌面端界面布局笔记').id;

  const planRes = await write(server, 'POST', '/api/plan', {
    items: [{ title: '声译通 Pro 2026 版免费额度与粤语识别准确率实测', angle: '对比免费转写分钟数与粤语识别准确率', reason: '测试弱依据关卡', sourceIds: [] }],
  });
  assert.equal(planRes.status, 200);
  const itemId = planRes.json.items[0].id;

  // 2) 通过专用接口 PATCH /api/items/:id/sources 绑定这份资料
  const bindRes = await write(server, 'PATCH', `/api/items/${itemId}/sources`, { sourceIds: [srcId] });
  assert.equal(bindRes.status, 200);
  assert.deepEqual(bindRes.json.items.find(i => i.id === itemId).sourceIds, [srcId]);

  // 3) 非法 allowWeakEvidence 类型返回 400
  const badParam = await write(server, 'POST', `/api/items/${itemId}/ai-draft`, { allowWeakEvidence: 'yes' });
  assert.equal(badParam.status, 400);

  // 4) 默认请求触发 weak_evidence 422 拦截且 0 模型调用
  const weakStop = await write(server, 'POST', `/api/items/${itemId}/ai-draft`, {});
  assert.equal(weakStop.status, 422);
  assert.equal(weakStop.json.code, 'weak_evidence');
  assert.equal(weakStop.json.details?.canProceedWithWeakEvidence, true);
  assert.equal(chatCalls, 0);

  // 5) 携带 allowWeakEvidence: true 确认生成，返回 200 且落盘 groundedness = weak
  const okDraft = await write(server, 'POST', `/api/items/${itemId}/ai-draft`, { allowWeakEvidence: true });
  assert.equal(okDraft.status, 200);
  assert.equal(chatCalls, 1);
  const savedItem = okDraft.json.items.find(i => i.id === itemId);
  assert.equal(savedItem.ai?.groundedness, 'weak');
  assert.equal(savedItem.ai?.evidence?.grade, 'weak');
});
