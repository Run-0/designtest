import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAiClient } from '../ai-client.mjs';
import { createApp } from '../server.mjs';

// 全部使用隔离文件和固定测试时钟；禁止网络或真实凭据解密。
const NOW = Date.parse('2026-12-03T12:00:00+08:00');
const DAY = '2026-12-03';

function fixture(t, { configured = true, dailyLimitCny = 5, todaySpentCny = 0, locked = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'solo-availability-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const usageFile = join(directory, 'ai-usage.json');
  const keyFile = join(directory, 'deepseek-key.dpapi.json');
  const lockFile = join(directory, 'ai-request.lock');
  const logs = todaySpentCny > 0
    ? [{ id: 'synthetic-1', dayKey: DAY, status: 'success', estimatedCny: todaySpentCny, totalTokens: 1000, createdAt: new Date(NOW).toISOString() }]
    : [];
  writeFileSync(usageFile, JSON.stringify({
    schemaVersion: 1,
    dailyLimitCny,
    timezone: 'Asia/Shanghai',
    updatedAt: new Date(NOW).toISOString(),
    logs,
  }));
  if (configured) writeFileSync(keyFile, JSON.stringify({ provider: 'DeepSeek', encryptedKey: 'synthetic-no-real-key', verifiedAt: new Date(NOW).toISOString() }));
  if (locked) writeFileSync(lockFile, 'synthetic-lock');
  const f = { directory, usageFile, keyFile, lockFile, now: NOW, requests: 0, decrypts: 0 };
  f.client = createAiClient({
    directory,
    clock: () => f.now,
    fetchImpl: async () => { f.requests++; throw new Error('此测试不允许任何远端请求'); },
    unprotect: () => { f.decrypts++; throw new Error('此测试不允许解密'); },
  });
  return f;
}

function availability(f, code, allowed = false) {
  const before = readFileSync(f.usageFile, 'utf8');
  const result = f.client.status();
  assert.equal(result.availability.code, code);
  assert.equal(result.availability.canGenerateDraft, allowed);
  assert.equal(result.availability.remoteChecked, false);
  assert.equal(result.availability.checkedAt, Number.isFinite(f.now) ? new Date(f.now).toISOString() : null);
  assert.ok(result.availability.message.length > 5);
  assert.equal(readFileSync(f.usageFile, 'utf8'), before, '读取状态不得重写用量文件');
  assert.equal(f.requests, 0);
  assert.equal(f.decrypts, 0);
  assert.ok(!JSON.stringify(result).includes('synthetic-no-real-key'));
  return result;
}

test('状态：已配置且未达今日上限时允许尝试，不代表远端已验证', t => {
  const f = fixture(t);
  const status = availability(f, 'ready', true);
  assert.equal(status.configured, true);
  assert.equal(status.usageSummary.dailyLimitCny, 5);
  assert.equal(status.usageSummary.todaySpentCny, 0);
});

test('状态：未配置和凭据被移走时拒绝，不解密也不联网', t => {
  const first = fixture(t, { configured: false });
  assert.equal(availability(first, 'not_configured').configured, false);
  const second = fixture(t);
  rmSync(second.keyFile);
  assert.equal(availability(second, 'not_configured').configured, false);
});

test('状态：达到今日防刷上限时停机，关闭上限（null）或进入下一自然日恢复 ready', t => {
  const f = fixture(t, { dailyLimitCny: 2, todaySpentCny: 2 });
  availability(f, 'daily_limit_reached', false);
  f.client.updateGuard({ dailyLimitCny: null });
  availability(f, 'ready', true);
  f.client.updateGuard({ dailyLimitCny: 2 });
  availability(f, 'daily_limit_reached', false);
  f.now = Date.parse('2026-12-04T00:00:00+08:00');
  availability(f, 'ready', true);
});

test('状态：活动或残留锁暂停，GET 不删除锁', t => {
  const f = fixture(t, { locked: true });
  availability(f, 'request_locked');
  assert.equal(existsSync(f.lockFile), true);
});

test('状态：运行中用量日志被损坏或系统时间不可读，返回 usage_unreadable 而非误放行', t => {
  const f = fixture(t);
  for (const bad of ['{', 'null', JSON.stringify({ schemaVersion: 2, dailyLimitCny: 5, logs: [] })]) {
    writeFileSync(f.usageFile, bad);
    const status = availability(f, 'usage_unreadable');
    assert.equal(status.usageSummary, null);
    assert.equal(status.configured, true);
  }
  const clockBroken = fixture(t);
  clockBroken.now = NaN;
  const status = clockBroken.client.status();
  assert.equal(status.availability.canGenerateDraft, false);
  assert.equal(status.availability.code, 'usage_unreadable');
});

test('HTTP 状态：无模型实例仍有完整禁用原因与今日用量摘要', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'solo-status-http-test-'));
  const server = createApp({ dataFile: join(directory, 'state.json') });
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    rmSync(directory, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/connection/status`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.configured, false);
  assert.equal(data.availability.code, 'not_configured');
  assert.equal(data.availability.canGenerateDraft, false);
  assert.equal(data.availability.remoteChecked, false);
  assert.equal(data.usageSummary.dailyLimitCny, 5);
});

test('HTTP 状态：运行中用量日志损坏仍能解释暂停，工作台读取与本地新建不受影响', async t => {
  const f = fixture(t);
  const server = createApp({ dataFile: join(f.directory, 'state.json'), aiDirectory: f.directory });
  t.after(async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  writeFileSync(f.usageFile, '{');
  const data = await (await fetch(base + '/api/connection/status')).json();
  assert.equal(data.availability.code, 'usage_unreadable');
  assert.equal(data.usageSummary, null);
  const denied = await fetch(base + '/api/items/placeholder/ai-draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(denied.status, 400);
  assert.equal((await denied.json()).error, data.availability.message);
  assert.equal((await fetch(base + '/api/state')).status, 200);
  const state = await (await fetch(base + '/api/state')).json();
  const planned = await fetch(base + '/api/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"count":1}' });
  assert.equal(planned.status, 200);
  assert.equal((await planned.json()).items.length, state.items.length + 1);
  assert.equal(readFileSync(f.usageFile, 'utf8'), '{');
});

for (const [label, setup, code, httpStatus] of [
  ['今日防刷上限已满', { dailyLimitCny: 2, todaySpentCny: 2 }, 'daily_limit_reached', 400],
  ['保护锁', { locked: true }, 'request_locked', 409],
]) {
  test(`HTTP ${label}：页面状态和POST拒绝一致，用量与原稿不变`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const f = fixture(t, setup);
    const dataFile = join(f.directory, 'state.json');
    const server = createApp({ dataFile, aiDirectory: f.directory });
    t.after(async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const usageBefore = readFileSync(f.usageFile, 'utf8');
    const dataBefore = readFileSync(dataFile, 'utf8');
    const status = await (await fetch(base + '/api/connection/status')).json();
    assert.equal(status.availability.code, code);
    const response = await fetch(base + '/api/items/placeholder/ai-draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(response.status, httpStatus);
    assert.equal((await response.json()).error, status.availability.message);
    assert.equal(readFileSync(f.usageFile, 'utf8'), usageBefore);
    assert.equal(readFileSync(dataFile, 'utf8'), dataBefore);
  });
}
