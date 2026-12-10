import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInitialState, mutate } from '../domain.mjs';
import { STORAGE_LIMITS, createJsonStore } from '../store.mjs';
import { createSqliteStore } from '../sqlite-store.mjs';
import { createApp } from '../server.mjs';

const VALID_BODY = '这是 SQLite 集成测试的完整正文内容，用于校验事务落盘、状态机检查、发布登记与备份下载，不代表实际发布文章或真实运营效果。'.repeat(2);

async function makeTempDir(t, prefix = 'solo-sqlite-test-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

test('SqliteStore：开启 WAL 与外键约束，全字段（引文、切片、同毫秒事件顺序）重启无损还原', async t => {
  const dir = await makeTempDir(t);
  const dbFile = join(dir, 'workbench.db');
  const store = createSqliteStore({ dbFile });

  let state = store.load();
  state = mutate(state, 'POST', '/api/sources', {
    title: '视频字幕资料',
    content: '正文：先把待办分成三类再推进。',
    url: 'https://example.com/video',
    sourceType: 'video_transcript',
  }, store.limits);
  const srcId = state.sources.at(-1).id;
  state = mutate(state, 'POST', '/api/plan', {
    items: [{ title: 'SQLite 落盘验证选题', angle: '测试关联资料', reason: '单测验证', estimatedMinutes: 45, sourceIds: [srcId] }],
  }, store.limits);
  const itemId = state.items[0].id;
  state = mutate(state, 'PATCH', `/api/items/${itemId}`, { title: 'SQLite 落盘验证选题', body: VALID_BODY }, store.limits);
  state.items[0].ai = {
    provider: 'DeepSeek',
    model: 'deepseek-flash',
    createdAt: new Date().toISOString(),
    cautions: ['测试注意事项'],
    toolTrace: [{ tool: 'read_bound_materials', summary: '已直读绑定资料' }],
    usage: [{ promptTokens: 120, completionTokens: 80, totalTokens: 200 }],
    requestIds: ['req-sqlite-1'],
    querySource: 'bound:direct',
    citations: [{ ref: 1, sourceTitle: '视频字幕资料', quote: '先把待办分成三类' }],
    retrievedChunks: [{ chunkId: `${srcId}#c0`, sourceId: srcId, sourceTitle: '视频字幕资料', text: '正文：先把待办分成三类再推进。' }],
  };
  // 验证同一毫秒连续插入多条事件的倒序读出保序。
  const sameTs = '2026-12-03T08:00:00.000Z';
  state.events.unshift({ id: 'evt-same-1', type: 't', message: '较早同毫秒事件', createdAt: sameTs });
  state.events.unshift({ id: 'evt-same-2', type: 't', message: '最新同毫秒事件', createdAt: sameTs });

  store.save(state);
  store.close();

  const rawDb = new DatabaseSync(dbFile);
  assert.equal(rawDb.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  rawDb.close();

  const reopened = createSqliteStore({ dbFile });
  const reloaded = reopened.load();
  reopened.close();
  assert.deepEqual(reloaded, state);
  assert.equal(reloaded.events[0].id, 'evt-same-2');
  assert.equal(reloaded.events[1].id, 'evt-same-1');
});

test('SqliteStore：首次从 workspace.json 无损自动迁移，生成不可覆盖备份且兼容旧预算记录', async t => {
  const dir = await makeTempDir(t);
  const jsonFile = join(dir, 'workspace.json');
  const budgetFile = join(dir, 'ai-budget.json');
  const dbFile = join(dir, 'workbench.db');

  let legacy = createInitialState();
  legacy = mutate(legacy, 'POST', '/api/sources', { title: '考研积分笔记', content: '求 ∫x e^(x^2) dx = (1/2)e^(x^2)+C' });
  const srcId = legacy.sources.at(-1).id;
  legacy = mutate(legacy, 'POST', '/api/plan', {
    items: [{ title: '每日一题｜凑微分', angle: '直接绑定资料', reason: '来自旧 JSON', estimatedMinutes: 40, sourceIds: [srcId] }],
  });
  await writeFile(jsonFile, JSON.stringify(legacy, null, 2), 'utf8');
  const originalJsonBytes = await readFile(jsonFile, 'utf8');

  await writeFile(budgetFile, JSON.stringify({
    limitCents: 300,
    reservedCents: 10,
    calls: [
      { id: 'old-1', status: 'success', estimatedUpperCny: 0.004, usage: { promptTokens: 50, completionTokens: 20, totalTokens: 70 }, createdAt: '2026-11-01T10:00:00Z' },
      { id: 'old-2', status: 'failed', reservedCny: 0.05, createdAt: '2026-11-01T10:05:00Z' },
    ],
  }), 'utf8');

  const store = createSqliteStore({ dbFile, migrateFromJson: jsonFile, legacyBudgetFile: budgetFile });
  const loaded = store.load();
  assert.deepEqual(loaded, legacy);
  const summary = store.usageStore.getAiUsageSummary('2026-12-03');
  assert.equal(summary.dailyLimitCny, 5);
  assert.equal(summary.todayAttempts, 0);
  assert.equal(summary.totalAttempts, 2);
  assert.ok(Math.abs(summary.totalSpentCny - 0.004) < 1e-9);
  store.close();

  const files = await readdir(dir);
  const backup = files.find(name => name.startsWith('workspace.json.bak_before_sqlite.'));
  assert.ok(backup, '迁移前必须保留备份副本');
  assert.equal(await readFile(join(dir, backup), 'utf8'), originalJsonBytes);
  assert.equal(await readFile(jsonFile, 'utf8'), originalJsonBytes);

  // 再次打开不得重复导入或改写状态。
  const second = createSqliteStore({ dbFile, migrateFromJson: jsonFile, legacyBudgetFile: budgetFile });
  assert.deepEqual(second.load(), legacy);
  assert.equal(second.usageStore.getAiUsageSummary('2026-12-03').totalAttempts, 2);
  second.close();
});

test('SqliteStore：损坏的空库、非 SQLite 文件、缺表库与损坏迁移源均拒绝加载且不覆写磁盘', async t => {
  const dir = await makeTempDir(t);
  for (const [label, content] of [['空文件', ''], ['乱码字节', 'not-a-sqlite-file']]) {
    const badDb = join(dir, `bad-${label}.db`);
    await writeFile(badDb, content, 'utf8');
    const store = createSqliteStore({ dbFile: badDb });
    assert.throws(() => store.load(), /损坏|空文件|无法读取/);
    store.close();
    assert.equal(await readFile(badDb, 'utf8'), content);
  }

  const wrongTableDb = join(dir, 'wrong-schema.db');
  const raw = new DatabaseSync(wrongTableDb);
  raw.exec('CREATE TABLE random_table (x INTEGER);');
  raw.close();
  const storeMissing = createSqliteStore({ dbFile: wrongTableDb });
  assert.throws(() => storeMissing.load(), /缺少必要业务表/);
  storeMissing.close();

  const badJson = join(dir, 'broken.json');
  await writeFile(badJson, '{bad', 'utf8');
  const targetDb = join(dir, 'never-created.db');
  const migStore = createSqliteStore({ dbFile: targetDb, migrateFromJson: badJson });
  assert.throws(() => migStore.load(), /无法读取/);
  assert.equal(existsSync(targetDb), false, '源 JSON 损坏时不得创建空库');
});

test('SqliteStore：突破 100/500 条原型上限并受数据库外键 RESTRICT 保护', async t => {
  const dir = await makeTempDir(t);
  const dbFile = join(dir, 'scale.db');
  const store = createSqliteStore({ dbFile });
  let state = store.load();
  state = mutate(state, 'POST', '/api/profile', {
    weeklyHours: 40,
    platform: 'YouTube',
    writingRules: '固定三段结构，控制在 300 字内',
  }, store.limits);
  for (let i = 0; i < 105; i += 1) {
    state = mutate(state, 'POST', '/api/sources', { title: `扩展资料 ${i}`, content: `正文 ${i}` }, store.limits);
  }
  assert.equal(state.sources.length, 106);

  const boundId = state.sources.at(-1).id;
  for (let i = 0; i < 505; i += 1) {
    state = mutate(state, 'POST', '/api/plan', {
      items: [{ title: `大库选题 ${i}`, angle: '测试扩展上限', reason: 'SQLite 容量测试', estimatedMinutes: 20, sourceIds: [boundId] }],
    }, store.limits);
    const createdId = state.items.at(-1).id;
    state = mutate(state, 'POST', `/api/items/${createdId}/archive`, {}, store.limits);
  }
  assert.equal(state.items.length, 505);
  store.save(state);
  store.close();

  const reopened = createSqliteStore({ dbFile });
  const reloaded = reopened.load();
  assert.equal(reloaded.profile.platform, 'YouTube');
  assert.equal(reloaded.profile.writingRules, '固定三段结构，控制在 300 字内');
  assert.equal(reloaded.sources.length, 106);
  assert.equal(reloaded.items.length, 505);
  assert.throws(() => mutate(reloaded, 'DELETE', `/api/sources/${boundId}`, {}, reopened.limits), /已被内容引用/);

  // 绕过 domain 层直接删除 SQLite 中仍被 item_sources 引用的资料也必须被外键拦截。
  const raw = new DatabaseSync(dbFile);
  raw.exec('PRAGMA foreign_keys = ON;');
  assert.throws(() => raw.prepare('DELETE FROM sources WHERE id = ?').run(boundId), /FOREIGN KEY/);
  raw.close();
  reopened.close();
});

test('SqliteStore：每日防刷上限支持调整、关闭及按北京时间自然日清零统计', async t => {
  const dir = await makeTempDir(t);
  const dbFile = join(dir, 'usage.db');
  const store = createSqliteStore({ dbFile });
  store.load();

  assert.equal(store.usageStore.getAiGuardSettings().dailyLimitCny, 5);
  assert.throws(() => store.usageStore.setAiDailyLimit(0.2), /0\.5 到 1000/);
  assert.throws(() => store.usageStore.setAiDailyLimit(-3), /0\.5 到 1000/);

  store.usageStore.setAiDailyLimit(1.5);
  store.usageStore.recordAiUsageStart({ id: 'u1', dayKey: '2026-12-03', provider: 'DeepSeek', model: 'deepseek-flash', createdAt: '2026-12-03T10:00:00Z' });
  store.usageStore.recordAiUsageFinish({ id: 'u1', status: 'success', promptTokens: 1000, completionTokens: 500, totalTokens: 1500, estimatedCny: 0.9, completedAt: '2026-12-03T10:00:02Z' });
  store.usageStore.recordAiUsageStart({ id: 'u2', dayKey: '2026-12-03', provider: 'DeepSeek', model: 'deepseek-flash', createdAt: '2026-12-03T10:01:00Z' });
  store.usageStore.recordAiUsageFinish({ id: 'u2', status: 'failed', errorMessage: 'HTTP 503', completedAt: '2026-12-03T10:01:02Z' });

  const today = store.usageStore.getAiUsageSummary('2026-12-03');
  assert.equal(today.dailyLimitCny, 1.5);
  assert.equal(today.todaySpentCny, 0.9);
  assert.equal(today.todayAttempts, 2);
  assert.equal(today.todayTokens, 1500);
  assert.equal(today.unlimited, false);

  const tomorrow = store.usageStore.getAiUsageSummary('2026-12-04');
  assert.equal(tomorrow.todaySpentCny, 0);
  assert.equal(tomorrow.todayAttempts, 0);
  assert.equal(tomorrow.totalSpentCny, 0.9);
  assert.equal(tomorrow.totalAttempts, 2);

  store.usageStore.setAiDailyLimit(null);
  const unlimited = store.usageStore.getAiUsageSummary('2026-12-03');
  assert.equal(unlimited.unlimited, true);
  assert.equal(unlimited.dailyLimitCny, null);
  assert.equal(unlimited.lastDailyLimitCny, 1.5, '开启不限制后仍应记住上次设置过的日上限数值');

  store.usageStore.setAiDailyLimit(35);
  store.usageStore.setAiDailyLimit(null);
  store.close();

  const reopened = createSqliteStore({ dbFile });
  reopened.load();
  const afterRestartGuard = reopened.usageStore.getAiUsageSummary('2026-12-03');
  assert.equal(afterRestartGuard.dailyLimitCny, null);
  assert.equal(afterRestartGuard.lastDailyLimitCny, 35);

  reopened.providerStore.saveUserProviderStateTx(1, {
    activeProviderId: 'MiMo',
    activeModel: 'mimo-v2.6-flash',
    entry: {
      id: 'MiMo',
      name: '小米 MiMo',
      custom: false,
      noKeyNeeded: false,
      baseUrl: 'https://api.xiaomimimo.com/v1',
      keyLink: 'https://platform.xiaomimimo.com',
      models: ['mimo-v2.5-asr', 'mimo-v2.6-flash', 'mimo-v2.6-pro'],
      selectedModels: ['mimo-v2.6-flash', 'mimo-v2.6-pro'],
      encryptedKey: 'CIPHER:mimo',
      keyHint: 'sk-m••••0001',
      verifiedAt: '2026-12-08T00:00:00Z',
    },
  });
  reopened.close();

  const reopened2 = createSqliteStore({ dbFile });
  reopened2.load();
  const providerState = reopened2.providerStore.getUserProvidersState(1);
  const savedMimo = providerState.providers.find(p => p.id === 'MiMo');
  assert.deepEqual(savedMimo?.selectedModels, ['mimo-v2.6-flash', 'mimo-v2.6-pro']);
  reopened2.close();
});

test('HTTP + SQLite 全闭环：状态流转、409 乐观锁、备份导出、每日护栏接口与 .db 防穿越', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-sqlite-http-'));
  const dbFile = join(dir, 'workbench.db');
  const app = createApp({ dbFile });
  t.after(async () => {
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const req = async (path, method = 'GET', body) => {
    const res = await fetch(base + path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, text: await res.text(), headers: res.headers };
  };

  assert.equal((await req('/data/workbench.db')).status, 404);
  assert.equal((await req('/workbench.db')).status, 404);
  assert.equal((await req('/workbench.db-wal')).status, 404);

  const planned = await req('/api/plan', 'POST', {
    items: [{ title: 'HTTP SQLite 闭环选题', angle: '测试全程', reason: '回归闭环', estimatedMinutes: 30, sourceIds: [] }],
  });
  assert.equal(planned.status, 200);
  const itemId = JSON.parse(planned.text).items[0].id;

  const saved = await req(`/api/items/${itemId}`, 'PATCH', { title: 'HTTP SQLite 闭环选题', body: VALID_BODY, expectedRevision: 0 });
  assert.equal(saved.status, 200);
  const stale = await req(`/api/items/${itemId}`, 'PATCH', { title: '覆盖尝试', body: VALID_BODY, expectedRevision: 0 });
  assert.equal(stale.status, 409);

  assert.equal((await req(`/api/items/${itemId}/review`, 'POST', {})).status, 200);
  assert.equal((await req(`/api/items/${itemId}/approve`, 'POST', {})).status, 200);
  assert.equal((await req(`/api/items/${itemId}/publish`, 'POST', { url: 'https://example.com/ignored' })).status, 200);
  assert.equal((await req(`/api/items/${itemId}/metrics`, 'POST', { views: 200, likes: 30, comments: 5, saves: 5 })).status, 200);

  const reportRes = await req('/api/report');
  assert.equal(reportRes.status, 200);
  assert.equal(JSON.parse(reportRes.text).interactionRate, 0.2);

  const guardUpdated = await req('/api/connection/guard', 'POST', { dailyLimitCny: 12 });
  assert.equal(guardUpdated.status, 200);
  assert.equal(JSON.parse(guardUpdated.text).usageSummary.dailyLimitCny, 12);

  const guardOff = await req('/api/connection/guard', 'POST', { dailyLimitCny: null });
  assert.equal(guardOff.status, 200);
  assert.equal(JSON.parse(guardOff.text).usageSummary.unlimited, true);

  assert.equal((await req('/api/connection/guard', 'POST', { dailyLimitCny: 0.1 })).status, 400);

  const exported = await req('/api/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-disposition'), /\.json/);
  assert.equal(JSON.parse(exported.text).items[0].publishedUrl, null);
  assert.equal(STORAGE_LIMITS.sqlite.maxItems, 10000);
});

test('SqliteStore：无损持久化 externalRecord、noteFormat 与全漏斗指标，并幂等补齐旧 v2 库新增列', async t => {
  const dir = await makeTempDir(t, 'solo-sqlite-ext-');
  const dbFile = join(dir, 'workbench.db');

  // 1) 初始化并写入外部记录与漏斗指标
  const store1 = createSqliteStore({ dbFile });
  let state = store1.load();
  state = mutate(state, 'POST', '/api/report/import-apply', {
    sourceKind: 'xiaohongshu_export',
    createExternal: [{
      title: '每日一积03',
      publishedAt: '2026-12-04T12:00:33.000Z',
      noteFormat: '图文',
      views: 161,
      likes: 5,
      comments: 3,
      saves: 4,
      impressions: 622,
      coverCtr: 0.154,
      shares: 0,
      newFollowers: 1,
      avgWatchSeconds: 16,
      danmaku: 0,
    }],
  }, store1.limits);
  store1.save(state);
  store1.close();

  // 2) 重新打开检查字段与 history 完整还原
  const store2 = createSqliteStore({ dbFile });
  const loaded = store2.load();
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].externalRecord, true);
  assert.equal(loaded.items[0].noteFormat, '图文');
  assert.equal(loaded.items[0].metrics.impressions, 622);
  assert.equal(loaded.items[0].metrics.coverCtr, 0.154);
  assert.equal(loaded.items[0].metrics.history.length, 1);
  store2.close();

  // 3) 模拟只有旧 v2 表（不含 external_record / note_format / published_title 列）的场景，验证无损 ALTER TABLE
  const legacyDir = await makeTempDir(t, 'solo-sqlite-legacy-v2-');
  const legacyDbFile = join(legacyDir, 'workbench.db');
  const sInit = createSqliteStore({ dbFile: legacyDbFile });
  sInit.save(mutate(sInit.load(), 'POST', '/api/plan', { count: 1 }));
  sInit.close();

  const rawDb = new DatabaseSync(legacyDbFile);
  rawDb.exec('ALTER TABLE items DROP COLUMN external_record; ALTER TABLE items DROP COLUMN note_format; ALTER TABLE items DROP COLUMN published_title;');
  rawDb.close();

  const sUpgrade = createSqliteStore({ dbFile: legacyDbFile });
  let upgradedState = sUpgrade.load();
  assert.equal(upgradedState.items.length, 1);
  assert.equal(upgradedState.items[0].externalRecord, undefined);
  assert.equal(upgradedState.items[0].publishedTitle, undefined);
  // 通过 publish 存入 publishedTitle 并验证持久化读回
  const itemId = upgradedState.items[0].id;
  upgradedState = mutate(upgradedState, 'PATCH', `/api/items/${itemId}`, { title: '原草稿题', body: VALID_BODY });
  upgradedState = mutate(upgradedState, 'POST', `/api/items/${itemId}/review`, {});
  upgradedState = mutate(upgradedState, 'POST', `/api/items/${itemId}/approve`, {});
  upgradedState = mutate(upgradedState, 'POST', `/api/items/${itemId}/publish`, { url: 'https://example.com/alias', publishedTitle: '小红书改后标题' });
  sUpgrade.save(upgradedState);
  sUpgrade.close();

  const sReload = createSqliteStore({ dbFile: legacyDbFile });
  assert.equal(sReload.load().items[0].publishedTitle, '小红书改后标题');

  // 4) 验证 playbook 与 diagnoses 在 SQLite 中的无损持久化与重启还原
  let withPlaybook = mutate(sReload.load(), 'POST', '/api/playbook', {
    rule: '标题写出具体题型与避坑点',
    evidence: '实测点击更高',
  });
  withPlaybook = mutate(withPlaybook, 'POST', '/api/report/diagnoses', {
    question: '为什么最近点击降了？',
    measuredCount: 2,
    model: 'deepseek-chat',
    provider: 'DeepSeek',
    directAnswer: '最近标题泛化导致点开少。',
    coreConclusion: '标题缺少具体考点锚点。',
    comparisons: [{ label: '标题对比', detail: '带题型篇点击更高' }],
    concreteFixes: [{ area: '标题改写', beforeOrIssue: '太宽泛', suggestion: '改为：专升本积分｜易错换元三步' }],
    nextTopics: [{ title: '易错换元对比卡', angle: '对比错解', reason: '测试改版', estimatedMinutes: 30, sourceIds: [] }],
    suggestedRules: [{ rule: '标题带题型', evidence: '实测', reason: '提高点击' }],
    staleRuleHints: [],
  });
  sReload.save(withPlaybook);
  sReload.close();

  const sVerifyPlaybook = createSqliteStore({ dbFile: legacyDbFile });
  const reloadedMeta = sVerifyPlaybook.load();
  assert.equal(reloadedMeta.playbook.length, 1);
  assert.equal(reloadedMeta.playbook[0].rule, '标题写出具体题型与避坑点');
  assert.equal(reloadedMeta.diagnoses.length, 1);
  assert.equal(reloadedMeta.diagnoses[0].coreConclusion, '标题缺少具体考点锚点。');
  sVerifyPlaybook.close();
});

test('SqliteStore：无损持久化草稿历史版本 versions_json、支持 AI 运行记录筛选与旧表幂等升级', async t => {
  const dir = await makeTempDir(t, 'solo-sqlite-versions-logs-');
  const dbFile = join(dir, 'workbench.db');
  const store1 = createSqliteStore({ dbFile });
  let state = mutate(store1.load(), 'POST', '/api/plan', { count: 1 }, store1.limits);
  const itemId = state.items[0].id;
  state = mutate(state, 'PATCH', `/api/items/${itemId}`, { title: '初版标题', body: VALID_BODY }, store1.limits);
  state = mutate(state, 'PATCH', `/api/items/${itemId}`, {
    title: '微调后标题',
    body: `${VALID_BODY} 补充第二版段落。`,
    versionSource: 'ai-refine',
    versionNote: '微调前自动保留',
  }, store1.limits);
  store1.save(state);

  // 写入多条 AI 调用记录（含显式 taskLabel 与无 taskLabel 的历史推断场景）
  store1.usageStore.recordAiUsageStart({
    id: 'log-1',
    dayKey: '2026-12-10',
    provider: 'DeepSeek',
    model: 'deepseek-chat',
    taskLabel: null,
    createdAt: '2026-12-10T01:00:00.000Z',
  });
  store1.usageStore.recordAiUsageFinish({
    id: 'log-1',
    status: 'success',
    promptTokens: 320,
    completionTokens: 180,
    totalTokens: 500,
    estimatedCny: 0.0012,
    responseShape: { finishReason: 'stop', contentPreview: '{"status":"diagnosed","coreConclusion":"测试"}' },
    completedAt: '2026-12-10T01:00:03.500Z',
  });
  store1.usageStore.recordAiUsageStart({
    id: 'log-2',
    dayKey: '2026-12-10',
    provider: 'MiMo',
    model: 'mimo-v2.6-flash',
    taskLabel: 'AI 局部微调',
    createdAt: '2026-12-10T01:05:00.000Z',
  });
  store1.usageStore.recordAiUsageFinish({
    id: 'log-2',
    status: 'failed',
    errorMessage: '模型接口超时',
    completedAt: '2026-12-10T01:05:10.000Z',
  });
  store1.close();

  // 重新打开验证 versions_json 与 listAiUsageLogs
  const store2 = createSqliteStore({ dbFile });
  const loaded = store2.load();
  assert.equal(loaded.items[0].versions.length, 1);
  assert.equal(loaded.items[0].versions[0].title, '初版标题');
  assert.equal(loaded.items[0].versions[0].source, 'ai-refine');

  const allLogs = store2.usageStore.listAiUsageLogs({ limit: 10, status: 'all' });
  assert.equal(allLogs.length, 2);
  assert.equal(allLogs[0].id, 'log-2');
  assert.equal(allLogs[0].taskLabel, 'AI 局部微调');
  assert.equal(allLogs[0].durationMs, 10000);
  assert.equal(allLogs[1].id, 'log-1');
  assert.equal(allLogs[1].taskLabel, 'AI 诊断', '历史无 task_label 记录应按 responseShape 推断任务名称');
  assert.equal(allLogs[1].durationMs, 3500);

  const failedOnly = store2.usageStore.listAiUsageLogs({ limit: 10, status: 'failed' });
  assert.equal(failedOnly.length, 1);
  assert.equal(failedOnly[0].errorMessage, '模型接口超时');
  store2.close();

  // 模拟缺失 versions_json 与 task_label 的旧 v2 库，验证无损幂等补列
  const rawDb = new DatabaseSync(dbFile);
  rawDb.exec('ALTER TABLE items DROP COLUMN versions_json; ALTER TABLE ai_usage_logs DROP COLUMN task_label;');
  rawDb.close();

  const store3 = createSqliteStore({ dbFile });
  const upgraded = store3.load();
  assert.equal(upgraded.items.length, 1);
  assert.equal(store3.usageStore.listAiUsageLogs({ limit: 10 }).length, 2);
  store3.close();
});
