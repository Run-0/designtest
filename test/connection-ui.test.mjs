import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

// 全部是合成状态；直接导入共享类，不创建 DOM、不访问服务或真实数据。
const CHECKED_AT = '2026-12-03T12:00:00+08:00';
let AiConnectionStatus;

function replaceGlobal(name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  return () => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  };
}

function statusData({
  code = 'ready',
  configured = code !== 'not_configured',
  usageSummary = {
    mode: 'daily_guard',
    dayKey: '2026-12-03',
    dailyLimitCny: 5,
    todaySpentCny: 0.02,
    todayRemainingCny: 4.98,
    todayAttempts: 2,
    totalSpentCny: 0.15,
    totalAttempts: 10,
    unlimited: false,
  },
  checkedAt = CHECKED_AT,
} = {}) {
  return {
    provider: 'DeepSeek',
    model: 'deepseek-flash',
    configured,
    usageSummary,
    availability: {
      code,
      message: `合成测试：${code}，仅检查本机护栏。`,
      canGenerateDraft: code === 'ready',
      remoteChecked: false,
      checkedAt,
    },
  };
}

function ok(data) {
  return { ok: true, status: 200, json: async () => data };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(t) {
  let now = 1000;
  let wallNow = Date.parse('2040-01-01T00:00:00Z');
  let nextTimer = 0;
  let reply = async () => ok(statusData());
  const timers = new Map();
  const fakeWindow = {
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  const restoreWindow = replaceGlobal('window', fakeWindow);
  let fetchMock;
  t.after(() => {
    try {
      for (const { arguments: [url, options = {}] } of fetchMock?.mock.calls || []) {
        assert.equal(url, '/api/connection/status', '只允许读取状态端点');
        assert.equal(options.method || 'GET', 'GET', '刷新不得 POST 或写入');
        assert.equal(options.body, undefined, '读取状态不得携带请求体');
      }
    } finally {
      timers.clear();
      t.mock.restoreAll();
      restoreWindow();
    }
  });
  t.mock.method(performance, 'now', () => now);
  t.mock.method(Date, 'now', () => wallNow);
  t.mock.method(fakeWindow, 'setTimeout');
  t.mock.method(fakeWindow, 'clearTimeout');
  t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  fetchMock = t.mock.method(globalThis, 'fetch', (...args) => reply(...args));
  const views = [];
  const onChange = t.mock.fn(() => { views.push(connection.view()); });
  const connection = new AiConnectionStatus(onChange);
  return {
    connection,
    onChange,
    views,
    timers,
    window: fakeWindow,
    fetch: fetchMock,
    replyWith(handler) { reply = handler; },
    setWallNow(value) { wallNow = value; },
    advance(milliseconds) {
      assert.ok(milliseconds >= 0);
      const target = now + milliseconds;
      while (true) {
        const next = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, timer] = next;
        now = timer.at;
        timers.delete(id);
        timer.callback();
      }
      now = target;
    },
  };
}

function assertUnknown(connection) {
  const view = connection.view();
  assert.equal(connection.data, null);
  assert.equal(view.fresh, false);
  assert.equal(view.canGenerateDraft, false);
  assert.equal(view.label, 'AI状态未知 · 已禁用');
  assert.equal(view.usageSummary, null);
  assert.ok(view.reason.length > 0);
}

describe('AiConnectionStatus 共享类（离线）', { concurrency: false }, () => {
  beforeEach(async t => {
    if (AiConnectionStatus) return;
    const querySelector = t.mock.fn(() => null);
    const restoreDocument = replaceGlobal('document', { querySelector });
    const noNetwork = t.mock.method(globalThis, 'fetch', async () => {
      throw new Error('导入共享类时禁止任何网络请求');
    });
    try {
      ({ AiConnectionStatus } = await import('../public/ai-connection.js'));
      assert.equal(noNetwork.mock.callCount(), 0);
    } finally {
      t.mock.restoreAll();
      restoreDocument();
    }
  });

  test('初始禁用；ready 仅表示本机护栏就绪，远端仍未验证', async t => {
    const f = fixture(t);
    assertUnknown(f.connection);
    const data = await f.connection.refresh();
    const view = f.connection.view();
    assert.equal(data.availability.remoteChecked, false);
    assert.equal(view.fresh, true);
    assert.equal(view.canGenerateDraft, true);
    assert.equal(view.label, 'AI可尝试 · 本机护栏就绪');
    assert.equal(view.reason, data.availability.message);
    assert.match(view.times, /本机检查：.*00:00 自动重置/);
    assert.equal(f.views[0].canGenerateDraft, false, '读取期间必须禁用');
    assert.equal(f.views.at(-1).canGenerateDraft, true);
    assert.equal(f.fetch.mock.callCount(), 1);
  });

  test('所有不允许状态均禁用并保留明确原因', async t => {
    const f = fixture(t);
    const cases = [
      ['not_configured', 'AI未配置'],
      ['daily_limit_reached', 'AI暂停 · 已达今日防刷上限'],
      ['usage_paused', 'AI暂停 · 用量保护'],
      ['request_locked', 'AI暂停 · 请求锁定'],
      ['usage_unreadable', 'AI暂停 · 用量记录不可读'],
    ];
    for (const [code, label] of cases) {
      const data = statusData({ code, ...(code === 'usage_unreadable' ? { usageSummary: null } : {}) });
      f.replyWith(async () => ok(data));
      assert.strictEqual(await f.connection.refresh(), data, code);
      const view = f.connection.view();
      assert.equal(view.fresh, true, code);
      assert.equal(view.canGenerateDraft, false, code);
      assert.equal(view.label, label, code);
      assert.equal(view.reason, data.availability.message, code);
    }
  });

  test('响应缺 availability 或用量字段格式错误时清除旧许可并显示未知', async t => {
    const f = fixture(t);
    const malformed = [
      ['无 availability', data => { delete data.availability; }],
      ['配置类型错误', data => { data.configured = 'true'; }],
      ['缺少 provider', data => { delete data.provider; }],
      ['缺少 model', data => { delete data.model; }],
      ['未知状态', data => { data.availability.code = 'other'; }],
      ['ready 却不允许', data => { data.availability.canGenerateDraft = false; }],
      ['暂停却允许', data => { data.availability.code = 'request_locked'; }],
      ['没有原因', data => { data.availability.message = ' '; }],
      ['检查时间无时区', data => { data.availability.checkedAt = '2026-12-03T12:00:00'; }],
      ['缺少用量摘要', data => { delete data.usageSummary; }],
      ['负消费额', data => { data.usageSummary.todaySpentCny = -1; }],
      ['非有限消费额', data => { data.usageSummary.todaySpentCny = Infinity; }],
      ['ready 但用量不可读', data => { data.usageSummary = null; }],
      ['ready 但未配置', data => { data.configured = false; }],
    ];
    for (const [name, mutate] of malformed) {
      f.replyWith(async () => ok(statusData()));
      await f.connection.refresh();
      assert.equal(f.connection.view().canGenerateDraft, true, name);
      const bad = statusData();
      mutate(bad);
      f.replyWith(async () => ok(bad));
      assert.equal(await f.connection.refresh(), null, name);
      assertUnknown(f.connection);
    }
    for (const bad of [null, [], 'not a status']) {
      f.replyWith(async () => ok(bad));
      assert.equal(await f.connection.refresh(), null);
      assertUnknown(f.connection);
    }
  });

  test('错误 JSON、HTTP 拒绝、网络异常及超时均禁用，不沿用旧状态', async t => {
    const f = fixture(t);
    const rejectedJson = t.mock.fn(async () => statusData());
    const failures = [
      async () => ({ ok: true, json: async () => { throw new SyntaxError('synthetic invalid JSON'); } }),
      ...[403, 500].map(status => async () => ({ ok: false, status, json: rejectedJson })),
      async () => { throw new TypeError('synthetic network failure'); },
      async () => { throw new DOMException('synthetic timeout', 'TimeoutError'); },
    ];
    for (const failure of failures) {
      f.replyWith(async () => ok(statusData()));
      await f.connection.refresh();
      assert.equal(f.connection.view().canGenerateDraft, true);
      f.replyWith(failure);
      assert.equal(await f.connection.refresh(), null);
      assertUnknown(f.connection);
      assert.equal(f.connection.loading, false);
      assert.equal(f.connection.pending, null);
      assert.equal(f.timers.size, 0);
    }
    assert.equal(rejectedJson.mock.callCount(), 0, 'HTTP 拒绝不得信任响应体中的 ready');
    assert.match(f.connection.view().reason, /超时/);
  });

  test('usageSummary:null 保持不可读，与正常 0 消费区分开', async t => {
    const f = fixture(t);
    f.replyWith(async () => ok(statusData({ code: 'usage_unreadable', usageSummary: null })));
    const data = await f.connection.refresh();
    assert.equal(data.usageSummary, null);
    assert.equal(f.connection.view().usageSummary, null);
    assert.equal(f.connection.view().canGenerateDraft, false);
    assert.match(f.connection.view().label, /不可读/);
    const zero = {
      mode: 'daily_guard', dayKey: '2026-12-03', dailyLimitCny: null,
      todaySpentCny: 0, todayRemainingCny: null, todayAttempts: 0,
      totalSpentCny: 0, totalAttempts: 0, unlimited: true,
    };
    f.replyWith(async () => ok(statusData({ code: 'ready', usageSummary: zero })));
    await f.connection.refresh();
    assert.deepEqual(f.connection.view().usageSummary, zero);
    assert.equal(f.connection.view().canGenerateDraft, true);
  });

  test('30 秒失鲜使用单调时钟，系统时间前后跳变不延长许可', async t => {
    const f = fixture(t);
    await f.connection.refresh();
    f.setWallNow(Date.parse('2100-01-01T00:00:00Z'));
    assert.equal(f.connection.view().canGenerateDraft, true);
    f.advance(29999);
    f.setWallNow(Date.parse('2000-01-01T00:00:00Z'));
    assert.equal(f.connection.view().fresh, true);
    assert.equal(f.connection.view().canGenerateDraft, true);
    const notifications = f.onChange.mock.callCount();
    f.advance(1);
    assert.equal(f.connection.view().fresh, false);
    assert.equal(f.connection.view().canGenerateDraft, false);
    assert.match(f.connection.view().label, /需刷新/);
    assert.equal(f.onChange.mock.callCount(), notifications + 1);
    assert.equal(f.views.at(-1).canGenerateDraft, false, '到期定时器必须通知消费页面禁用');
    assert.equal(f.timers.size, 0);
    assert.equal(f.fetch.mock.callCount(), 1, '失鲜不得自动发起请求');
  });

  test('GET 和 JSON 读取延迟均从 30 秒新鲜有效期中扣除', async t => {
    const f = fixture(t);
    const response = deferred();
    const body = deferred();
    const readJson = t.mock.fn(() => body.promise);
    f.replyWith(() => response.promise);
    const pending = f.connection.refresh();
    f.advance(2000);
    response.resolve({ ok: true, json: readJson });
    await Promise.resolve();
    assert.equal(readJson.mock.callCount(), 1);
    f.advance(3000);
    assert.equal(f.connection.view().canGenerateDraft, false, 'JSON 尚未读取完时不得允许');
    body.resolve(statusData());
    await pending;
    assert.equal(f.connection.view().canGenerateDraft, true);
    f.advance(24999);
    assert.equal(f.connection.view().canGenerateDraft, true);
    f.advance(1);
    assert.equal(f.connection.view().fresh, false, '有效期从请求开始计算，不从响应完成重新起算');
    assert.equal(f.connection.view().canGenerateDraft, false);
  });

  test('并发 refresh 共用同一 GET 和 Promise，等待新数据而非返回旧数据', async t => {
    const f = fixture(t);
    const old = await f.connection.refresh();
    const response = deferred();
    const latest = statusData({ code: 'request_locked' });
    f.replyWith(() => response.promise);
    const first = f.connection.refresh();
    const second = f.connection.refresh();
    const third = f.connection.refresh();
    assert.strictEqual(first, second);
    assert.strictEqual(second, third);
    assert.equal(f.fetch.mock.callCount(), 2, '包含第一次预热请求，并发刷新只能再增加一次');
    assert.equal(f.connection.view().fresh, false);
    assert.equal(f.connection.view().canGenerateDraft, false);
    assert.match(f.connection.view().label, /读取中/);
    let settled = false;
    second.then(() => { settled = true; });
    await Promise.resolve();
    assert.equal(settled, false, '不能立即 resolve 为旧 ready 数据');
    response.resolve(ok(latest));
    for (const result of await Promise.all([first, second, third])) {
      assert.strictEqual(result, latest);
      assert.notStrictEqual(result, old);
    }
    assert.equal(f.connection.pending, null);
    assert.equal(f.connection.loading, false);
    assert.equal(f.connection.view().canGenerateDraft, false);
    assert.match(f.connection.view().label, /请求锁定/);
    f.replyWith(async () => ok(statusData()));
    await f.connection.refresh();
    assert.equal(f.fetch.mock.callCount(), 3, '结束后刷新必须允许建立新的 GET');
    assert.equal(f.connection.view().canGenerateDraft, true);
  });

  test('invalidate 立即禁用、通知页面并清除到期计时器，直到重新刷新', async t => {
    const f = fixture(t);
    const lastKnown = await f.connection.refresh();
    assert.equal(f.timers.size, 1);
    const notifications = f.onChange.mock.callCount();
    f.connection.invalidate();
    assert.equal(f.connection.view().fresh, false);
    assert.equal(f.connection.view().canGenerateDraft, false);
    assert.match(f.connection.view().label, /需刷新/);
    assert.strictEqual(f.connection.data, lastKnown, '保留上次状态用于解释，不保留许可');
    assert.equal(f.onChange.mock.callCount(), notifications + 1);
    assert.equal(f.views.at(-1).canGenerateDraft, false);
    assert.equal(f.timers.size, 0);
    f.advance(30000);
    assert.equal(f.onChange.mock.callCount(), notifications + 1);
    assert.equal(f.fetch.mock.callCount(), 1);
    await f.connection.refresh();
    assert.equal(f.connection.view().canGenerateDraft, true);
  });

  test('刷新始终只发无缓存 GET，查看、失鲜和 invalidate 均不 POST 或自动调用', async t => {
    const f = fixture(t);
    for (let index = 0; index < 3; index++) {
      await f.connection.refresh();
      f.connection.view();
      f.connection.invalidate();
    }
    await f.connection.refresh();
    f.advance(60000);
    assert.equal(f.fetch.mock.callCount(), 4);
    for (const { arguments: [url, options] } of f.fetch.mock.calls) {
      assert.equal(url, '/api/connection/status');
      assert.equal(options.method || 'GET', 'GET');
      assert.equal(options.body, undefined);
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers.Accept, 'application/json');
      assert.ok(options.signal instanceof AbortSignal);
    }
  });
});
