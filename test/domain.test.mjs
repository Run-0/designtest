import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, mutate, report, calculateTimeBudget, InputError } from '../domain.mjs';

const BODY = '这是一段自动测试使用的完整正文：先列出待办，再标注下一步动作，最后记录未完成的原因。仅描述操作步骤，不宣称已经验证效果，也不承诺结果；使用时应结合自己的时间安排。';
const itemPath = (id, action = '') => `/api/items/${id}${action ? `/${action}` : ''}`;

// 每次成功或失败的操作都检查输入快照，防止事务部分写入原 state。
function apply(state, method, path, body) {
  const before = structuredClone(state);
  let next;
  try {
    next = mutate(state, method, path, body);
  } finally {
    assert.deepEqual(state, before, `${method} ${path} 不得改变原 state`);
  }
  assert.notStrictEqual(next, state);
  for (const key of ['profile', 'sources', 'items', 'events']) {
    assert.notStrictEqual(next[key], state[key], `${key} 应与原 state 隔离`);
  }
  return next;
}

function rejects(state, method, path, body, status = 400) {
  assert.throws(() => apply(state, method, path, body), error => {
    assert.ok(error instanceof InputError, `应为 InputError，实际为 ${error}`);
    assert.equal(error.status, status);
    assert.ok(error.message.length > 0);
    return true;
  });
}

function planned(count = 1, weeklyHours = 40) {
  let state = apply(createInitialState(), 'POST', '/api/profile', { weeklyHours });
  return apply(state, 'POST', '/api/plan', { count });
}

function approve(state, id) {
  state = apply(state, 'PATCH', itemPath(id), { body: BODY });
  state = apply(state, 'POST', itemPath(id, 'review'));
  return apply(state, 'POST', itemPath(id, 'approve'));
}

function publish(state, id) {
  state = approve(state, id);
  return apply(state, 'POST', itemPath(id, 'publish'), {});
}

function published(count = 1) {
  let state = planned(count);
  for (const { id } of state.items) state = publish(state, id);
  return state;
}

const metrics = (state, id, values) => apply(state, 'POST', itemPath(id, 'metrics'), values);
const source = (state, title = '自有测试资料') => apply(state, 'POST', '/api/sources', {
  title, content: '这是测试资料，描述操作步骤，不构成效果证据。', url: 'https://example.com/reference',
});

test('createInitialState：独立初始对象，只标识本地模板而非已接入 AI', () => {
  const first = createInitialState();
  const second = createInitialState();
  assert.equal(first.schemaVersion, 1);
  assert.equal(first.mode, 'template');
  assert.equal(first.profile.weeklyHours, 3);
  assert.deepEqual(first.items, []);
  assert.equal(first.sources.length, 1);
  assert.equal(first.sources[0].kind, 'builtin');
  assert.equal(first.events[0].type, 'setup');
  assert.match(first.events[0].message, /尚未调用 AI/);
  assert.notEqual(first.sources[0].id, second.sources[0].id);
  assert.notEqual(first.events[0].id, second.events[0].id);
  assert.ok(Number.isFinite(Date.parse(first.sources[0].createdAt)));
  const before = structuredClone(second);
  first.profile.name = '仅改变第一个实例';
  first.sources[0].content = '仅改变第一个实例';
  first.items.push({ id: 'isolated' });
  first.events[0].message = '仅改变第一个实例';
  assert.deepEqual(second, before);
});

test('mutate：返回值的嵌套对象与原 state 彻底隔离', () => {
  const original = planned();
  const before = structuredClone(original);
  const next = apply(original, 'POST', '/api/profile', { name: '新定位' });
  next.profile.audience = '另一个受众';
  next.sources[0].title = '另一个资料';
  next.items[0].sourceIds.push('not-original');
  next.events.at(-1).message = '另一个事件';
  assert.deepEqual(original, before);
});

test('账号资料：去除首尾空白，接受长度、多选平台白名单与小时数边界，忽略越权字段', () => {
  let state = createInitialState();
  const limits = { name: 80, audience: 300, positioning: 600, tone: 300, goal: 600 };
  for (const [key, length] of Object.entries(limits)) {
    state = apply(state, 'POST', '/api/profile', { [key]: ` ${'字'.repeat(length)} ` });
    assert.equal(state.profile[key], '字'.repeat(length));
  }
  // 发布平台多选白名单：中英文/数字/词间空格，去重且最多 6 个、单个 ≤ 20 字
  state = apply(state, 'POST', '/api/profile', { platform: ' 小红书图文、抖音、B站、YouTube、Apple News、抖音、知乎 ' });
  assert.equal(state.profile.platform, '小红书图文、抖音、B站、YouTube、Apple News、知乎');
  state = apply(state, 'POST', '/api/profile', { platform: '字'.repeat(20) });
  assert.equal(state.profile.platform, '字'.repeat(20));
  for (const weeklyHours of [1, 40]) {
    state = apply(state, 'POST', '/api/profile', { weeklyHours });
    assert.equal(state.profile.weeklyHours, weeklyHours);
  }
  // 选填 writingRules：支持清空、首尾去空白与 600 字边界
  state = apply(state, 'POST', '/api/profile', { writingRules: '  固定按【原题/思路/答案】排版  ' });
  assert.equal(state.profile.writingRules, '固定按【原题/思路/答案】排版');
  state = apply(state, 'POST', '/api/profile', { writingRules: '   ' });
  assert.equal(state.profile.writingRules, '');
  state = apply(state, 'POST', '/api/profile', { writingRules: '规'.repeat(600) });
  assert.equal(state.profile.writingRules, '规'.repeat(600));
  const next = apply(state, 'POST', '/api/profile', { mode: 'agent', schemaVersion: 99, items: [] });
  assert.equal(next.mode, 'template');
  assert.equal(next.schemaVersion, 1);
  assert.equal(Object.hasOwn(next.profile, 'mode'), false);
});

test('账号资料：拒绝空白、非文字、空字符、超长、非法平台字符与非法小时数，失败无部分更新', () => {
  const state = createInitialState();
  const limits = { name: 80, audience: 300, positioning: 600, tone: 300, goal: 600 };
  for (const [key, length] of Object.entries(limits)) {
    for (const value of ['', ' \n ', null, 123, [], {}, '含\0空字符', '字'.repeat(length + 1)]) {
      rejects(state, 'POST', '/api/profile', { [key]: value });
    }
  }
  for (const badPlatform of [
    '', '  ', null, 123, [], {}, '含\0空字符',
    '小红书<script>', '抖音;DROP TABLE', "B站'", '小红书,抖音', '小红书🔥', '小红书\n抖音',
    '小红书（人工）', '小红书、', '小红书、、抖音', '字'.repeat(21), '一、二、三、四、五、六、七',
    Array(5).fill('字'.repeat(20)).join('、'),
  ]) {
    rejects(state, 'POST', '/api/profile', { platform: badPlatform });
  }
  for (const weeklyHours of [0, -1, 41, 1.5, '3', true, null, NaN, Infinity]) {
    rejects(state, 'POST', '/api/profile', { name: '不得部分保存', weeklyHours });
  }
  for (const badRules of [null, 123, [], {}, '含\0空字符', '规'.repeat(601)]) {
    rejects(state, 'POST', '/api/profile', { writingRules: badRules });
  }
});

test('计划：默认创建三条，结构、修订与估计预算正确', () => {
  const state = apply(createInitialState(), 'POST', '/api/plan');
  assert.equal(state.items.length, 3);
  assert.equal(new Set(state.items.map(item => item.id)).size, 3);
  assert.equal(new Set(state.items.map(item => item.title)).size, 3);
  for (const item of state.items) {
    assert.equal(item.status, 'idea');
    assert.equal(item.estimatedMinutes, 40);
    assert.equal(item.revision, 0);
    assert.equal(item.body, '');
    assert.deepEqual(item.sourceIds, []);
    for (const key of ['review', 'publishedUrl', 'publishedAt', 'metrics']) assert.equal(item[key], null);
    assert.ok(Number.isFinite(Date.parse(item.createdAt)));
  }
  assert.equal(state.events[0].type, 'plan');
});

test('计划：解除每周工时硬拦截后可连续建题，仍受模板余量与上限约束', () => {
  let state = planned(3, 2);
  state = apply(state, 'POST', '/api/plan', { count: 1 });
  assert.equal(state.items.length, 4);
  state = publish(state, state.items[0].id);
  state = apply(state, 'POST', '/api/plan', { count: 1 });
  assert.equal(state.items.length, 5);
  assert.equal(state.items.filter(item => item.status !== 'published').length, 4);
  // 5 个内置模板用尽后仍拒绝继续用模板创建
  rejects(state, 'POST', '/api/plan', { count: 1 });
  const smallHours = apply(createInitialState(), 'POST', '/api/profile', { weeklyHours: 1 });
  const added = apply(smallHours, 'POST', '/api/plan', { count: 2 });
  assert.equal(added.items.length, 2);
});

test('V2 时间预算计算：未发布内容统计工时，已发布释放工时', () => {
  let state = createInitialState();
  let b = calculateTimeBudget(state);
  assert.equal(b.totalMinutes, 180);
  assert.equal(b.usedMinutes, 0);
  assert.equal(b.remainingMinutes, 180);
  assert.equal(b.activeCount, 0);

  state = planned(1, 3);
  b = calculateTimeBudget(state);
  assert.equal(b.usedMinutes, 40);
  assert.equal(b.remainingMinutes, 140);
  assert.equal(b.activeCount, 1);

  state = publish(state, state.items[0].id);
  b = calculateTimeBudget(state);
  assert.equal(b.usedMinutes, 0);
  assert.equal(b.remainingMinutes, 180);
  assert.equal(b.activeCount, 0);
});

test('V2 自定义/AI 规划采纳：成功添加多项、不受每周工时拦截、校验资料有效性与防重名', () => {
  let state = createInitialState();
  const sourceId = state.sources[0].id;
  // 正常采纳 2 条
  state = apply(state, 'POST', '/api/plan', {
    items: [
      { title: '个性化新选题1', angle: '角度1', reason: '理由1', estimatedMinutes: 45, sourceIds: [sourceId] },
      { title: '个性化新选题2', angle: '角度2', reason: '理由2', estimatedMinutes: 45, sourceIds: [sourceId] },
    ],
  });
  assert.equal(state.items.length, 2);
  assert.equal(state.items[0].title, '个性化新选题1');
  assert.equal(state.items[0].estimatedMinutes, 45);
  assert.equal(state.items[0].status, 'idea');
  assert.deepEqual(state.items[0].sourceIds, [sourceId]);

  // 重复添加同名选题被拦截
  assert.throws(() => apply(state, 'POST', '/api/plan', {
    items: [{ title: '个性化新选题1', angle: '角度', reason: '理由', estimatedMinutes: 30, sourceIds: [] }],
  }), /已存在/);

  // 引用不存在的资料被拦截
  assert.throws(() => apply(state, 'POST', '/api/plan', {
    items: [{ title: '选题X', angle: '角度', reason: '理由', estimatedMinutes: 30, sourceIds: ['unknown-source-id'] }],
  }), /引用的资料不存在/);

  // 即使超过历史默认 weeklyHours 仍可自由采纳（不再受工时拦截）
  state = apply(state, 'POST', '/api/plan', {
    items: [{ title: '长篇深度选题', angle: '角度', reason: '理由', estimatedMinutes: 100, sourceIds: [] }],
  });
  assert.equal(state.items.length, 3);
});

test('计划：idea、draft、reviewed、approved 均计入活跃未发布列表且不阻断新建', () => {
  let state = planned(1, 1);
  const id = state.items[0].id;
  assert.equal(calculateTimeBudget(state).activeCount, 1);
  state = apply(state, 'PATCH', itemPath(id), { body: BODY });
  assert.equal(calculateTimeBudget(state).activeCount, 1);
  state = apply(state, 'POST', itemPath(id, 'review'));
  assert.equal(calculateTimeBudget(state).activeCount, 1);
  state = apply(state, 'POST', itemPath(id, 'approve'));
  assert.equal(calculateTimeBudget(state).activeCount, 1);
  state = apply(state, 'POST', '/api/plan', { count: 1 });
  assert.equal(state.items.length, 2);
});

test('计划：拒绝非法数量，不重复创建已使用或已发布的五个模板', () => {
  let state = planned();
  for (const count of [0, -1, 6, 1.1, '2', false, {}, [], NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    rejects(state, 'POST', '/api/plan', { count });
  }
  state = apply(state, 'POST', '/api/plan', { count: 4 });
  assert.equal(new Set(state.items.map(item => item.title)).size, 5);
  rejects(state, 'POST', '/api/plan', { count: 1 });
  for (const { id } of state.items) state = publish(state, id);
  rejects(state, 'POST', '/api/plan', { count: 1 });
});

test('计划：500 条存储上限在边界生效', () => {
  const state = published();
  const prototype = state.items[0];
  state.items = Array.from({ length: 499 }, (_, index) => ({
    ...structuredClone(prototype), id: `historical-${index}`, title: `历史测试内容 ${index}`,
  }));
  const full = apply(state, 'POST', '/api/plan', { count: 1 });
  assert.equal(full.items.length, 500);
  rejects(full, 'POST', '/api/plan', { count: 1 });
});

test('参考资料：校验并规范化，不自动抓取链接', () => {
  const state = apply(createInitialState(), 'POST', '/api/sources', {
    title: ' 测试标题 ', content: ' 测试正文 ', url: ' HTTPS://EXAMPLE.COM:443/reference ',
    kind: 'builtin', id: 'forged-id',
  });
  const added = state.sources.at(-1);
  assert.equal(added.title, '测试标题');
  assert.equal(added.content, '测试正文');
  assert.equal(added.url, 'https://example.com/reference');
  assert.equal(added.kind, 'user');
  assert.notEqual(added.id, 'forged-id');
  assert.match(state.events[0].message, /不会自动抓取/);
  const noUrl = apply(state, 'POST', '/api/sources', { title: '无链接', content: '自有记录' });
  assert.equal(noUrl.sources.at(-1).url, '');
  const boundary = apply(state, 'POST', '/api/sources', { title: '字'.repeat(200), content: '字'.repeat(20000) });
  assert.equal(boundary.sources.at(-1).content.length, 20000);
});

test('参考资料：PATCH /api/sources/:id 支持修改用户资料标题与正文，拒绝修改内置示例与非法长度', () => {
  let state = createInitialState();
  const builtinId = state.sources.find(s => s.kind === 'builtin')?.id;
  assert.ok(builtinId);
  rejects(state, 'PATCH', `/api/sources/${builtinId}`, { title: '试图篡改示例' });

  state = apply(state, 'POST', '/api/sources', { title: '原始资料标题', content: '原始资料正文内容。' });
  const created = state.sources.at(-1);
  // 即使已被内容条目引用，仍可修改标题与正文（ID 不变，不破坏外键）
  state = apply(state, 'POST', '/api/plan', { title: '测试引用选题', angle: '测试角度', sourceIds: [created.id] });
  state = apply(state, 'PATCH', `/api/sources/${created.id}`, {
    title: '修改后的资料标题',
    content: '修改后的资料正文内容，更准确。',
  });
  const updated = state.sources.find(s => s.id === created.id);
  assert.equal(updated.title, '修改后的资料标题');
  assert.equal(updated.content, '修改后的资料正文内容，更准确。');
  assert.match(state.events[0].message, /已修改资料/);

  rejects(state, 'PATCH', `/api/sources/${created.id}`, {});
  rejects(state, 'PATCH', `/api/sources/${created.id}`, { title: '' });
  rejects(state, 'PATCH', `/api/sources/${created.id}`, { content: '字'.repeat(20001) });
  rejects(state, 'PATCH', '/api/sources/not-exist', { title: '不存在' }, 404);
});

test('参考资料：支持指定素材类型（video_transcript / manual_post / text），默认 text', () => {
  const state = createInitialState();
  const transcript = apply(state, 'POST', '/api/sources', {
    title: '短视频口播文案',
    content: '这是从短视频字幕中提取的口播台词',
    sourceType: 'video_transcript',
  });
  assert.equal(transcript.sources.at(-1).sourceType, 'video_transcript');
  assert.match(transcript.events[0].message, /短视频台词/);

  const post = apply(state, 'POST', '/api/sources', {
    title: '历史爆款笔记',
    content: '这是在小红书获得千赞的笔记正文',
    sourceType: 'manual_post',
  });
  assert.equal(post.sources.at(-1).sourceType, 'manual_post');
  assert.match(post.events[0].message, /历史笔记/);

  const fallback = apply(state, 'POST', '/api/sources', {
    title: '非法类型回退',
    content: '回退为默认 text',
    sourceType: 'invalid_type',
  });
  assert.equal(fallback.sources.at(-1).sourceType, 'text');

  const fieldNoteRejectedAsDefault = apply(state, 'POST', '/api/sources', {
    title: '已移除类型回退',
    content: 'field_note 不再作为受支持分类，回退为默认 text',
    sourceType: 'field_note',
  });
  assert.equal(fieldNoteRejectedAsDefault.sources.at(-1).sourceType, 'text');
});

test('参考资料：拒绝缺失、错误类型、空字符、过长和危险 URL', () => {
  const state = createInitialState();
  const valid = { title: '标题', content: '资料正文', url: 'https://example.com/' };
  for (const key of ['title', 'content']) {
    for (const value of [undefined, '', ' \t ', null, 1, [], {}, '恶意\0输入']) {
      rejects(state, 'POST', '/api/sources', { ...valid, [key]: value });
    }
  }
  rejects(state, 'POST', '/api/sources', { ...valid, title: '字'.repeat(201) });
  rejects(state, 'POST', '/api/sources', { ...valid, content: '字'.repeat(20001) });
  for (const url of ['http://example.com', 'javascript:alert(1)', 'data:text/html,test', 'file:///etc/passwd', '//example.com', 'not a url', 'https://user:pass@example.com', 'https://user@example.com', 'https://example.com/\0', 'https://example.com/' + 'a'.repeat(2000), 42, {}]) {
    rejects(state, 'POST', '/api/sources', { ...valid, url });
  }
});

test('参考资料：100 份上限，删除未引用资料后可再新增', () => {
  const state = source(createInitialState());
  const prototype = state.sources.at(-1);
  state.sources = Array.from({ length: 99 }, (_, index) => ({ ...prototype, id: `source-${index}` }));
  const full = source(state);
  assert.equal(full.sources.length, 100);
  rejects(full, 'POST', '/api/sources', { title: '第 101 份', content: '不应保存' });
  const removed = apply(full, 'DELETE', `/api/sources/${full.sources[0].id}`);
  assert.equal(removed.sources.length, 99);
  assert.equal(source(removed).sources.length, 100);
  rejects(removed, 'DELETE', '/api/sources/not-found', {}, 404);
});

test('检查：两种冒号占位符“[待补充：…]”均阻止人工确认', () => {
  let state = planned();
  const id = state.items[0].id;
  const cases = [`${BODY}\n[待补充：真实经历]`, `${BODY}\n[待补充:真实经历]`];
  for (const body of cases) {
    let candidate = apply(state, 'PATCH', itemPath(id), { body });
    candidate = apply(candidate, 'POST', itemPath(id, 'review'));
    assert.equal(candidate.items[0].status, 'reviewed');
    assert.ok(candidate.items[0].review.checks.some(check => check.level === 'blocker' && /占位/.test(check.message)));
    rejects(candidate, 'POST', itemPath(id, 'approve'));
    rejects(candidate, 'POST', itemPath(id, 'publish'), {});
  }
});

test('状态机：PATCH 保存草稿 → review → approve → publish，只登记人工发布', () => {
  let state = planned();
  const id = state.items[0].id;
  rejects(state, 'POST', itemPath(id, 'approve'));
  rejects(state, 'POST', itemPath(id, 'publish'), {});
  state = apply(state, 'PATCH', itemPath(id), { body: BODY });
  assert.equal(state.items[0].status, 'draft');
  assert.equal(state.items[0].revision, 1);
  rejects(state, 'POST', itemPath(id, 'approve'));
  state = apply(state, 'POST', itemPath(id, 'review'));
  assert.equal(state.items[0].status, 'reviewed');
  assert.equal(state.items[0].review.revision, 1);
  assert.ok(Number.isFinite(Date.parse(state.items[0].review.createdAt)));
  assert.ok(state.items[0].review.checks.some(check => check.level === 'pass'));
  rejects(state, 'POST', itemPath(id, 'publish'), {});
  state = apply(state, 'POST', itemPath(id, 'approve'));
  assert.equal(state.items[0].status, 'approved');
  assert.equal(state.items[0].publishedAt, null);
  rejects(state, 'POST', itemPath(id, 'metrics'), { views: 1, likes: 0, comments: 0, saves: 0 });
  state = apply(state, 'POST', itemPath(id, 'publish'), { publishedTitle: '正式发布标题' });
  assert.equal(state.items[0].status, 'published');
  assert.equal(state.items[0].publishedUrl, null);
  assert.equal(state.items[0].publishedTitle, '正式发布标题');
  assert.ok(Number.isFinite(Date.parse(state.items[0].publishedAt)));
  assert.match(state.events[0].message, /系统没有向平台发送内容/);
  assert.doesNotMatch(state.events[0].message, /链接/);
});

test('审核：空正文阻止确认，warning 不冒充事实核查也不等于 blocker', () => {
  let state = planned();
  const id = state.items[0].id;
  state = apply(state, 'POST', itemPath(id, 'review'));
  assert.ok(state.items[0].review.checks.some(check => check.level === 'blocker'));
  rejects(state, 'POST', itemPath(id, 'approve'));
  state = apply(state, 'PATCH', itemPath(id), { body: '保证 100% 完全免费：这是用于触发警告的测试文本。' });
  state = apply(state, 'POST', itemPath(id, 'review'));
  const checks = state.items[0].review.checks;
  assert.equal(checks.some(check => check.level === 'blocker'), false);
  for (const pattern of [/较短/, /夸大/, /没有关联参考资料/, /未调用 AI/]) {
    assert.ok(checks.some(check => check.level === 'warning' && pattern.test(check.message)));
  }
  state = apply(state, 'POST', itemPath(id, 'approve'));
  assert.equal(state.items[0].status, 'approved');
});

for (const status of ['reviewed', 'approved']) {
  for (const change of [{ title: '新的测试标题' }, { body: `${BODY}\n补充适用边界。` }]) {
    test(`修改${Object.keys(change)[0]}：使 ${status} 旧审核失效，必须重新检查确认`, () => {
      let state = planned();
      const id = state.items[0].id;
      state = approve(state, id);
      if (status === 'reviewed') state = apply(state, 'POST', itemPath(id, 'review'));
      const oldReview = structuredClone(state.items[0].review);
      const oldRevision = state.items[0].revision;
      state = apply(state, 'PATCH', itemPath(id), change);
      assert.equal(state.items[0].revision, oldRevision + 1);
      assert.equal(state.items[0].status, 'draft');
      assert.equal(state.items[0].review, null);
      rejects(state, 'POST', itemPath(id, 'approve'));
      rejects(state, 'POST', itemPath(id, 'publish'), {});
      const stale = structuredClone(state);
      stale.items[0].status = 'reviewed';
      stale.items[0].review = oldReview;
      rejects(stale, 'POST', itemPath(id, 'approve'));
      state = apply(state, 'POST', itemPath(id, 'review'));
      state = apply(state, 'POST', itemPath(id, 'approve'));
      assert.equal(state.items[0].status, 'approved');
    });
  }
}

test('编辑并发：过期版本号返回409且不保存，匹配或缺省才写入', () => {
  let state = planned();
  const id = state.items[0].id;
  const base = state.items[0].revision;
  assert.throws(() => apply(state, 'PATCH', itemPath(id), { body: BODY, expectedRevision: 99 }), error => {
    assert.equal(error.status, 409);
    assert.match(error.message, /其他页面/);
    return true;
  });
  state = apply(state, 'PATCH', itemPath(id), { title: '另一个页面的标题', expectedRevision: base });
  assert.equal(state.items[0].revision, base + 1);
  assert.throws(() => apply(state, 'PATCH', itemPath(id), { title: '旧页面覆盖', expectedRevision: base }), error => error.status === 409);
  const compatible = apply(state, 'PATCH', itemPath(id), { body: BODY });
  assert.equal(compatible.items[0].revision, base + 2, '未带版本号时保持旧接口兼容');
  for (const expectedRevision of [-1, 1.5, '0', null, true]) {
    assert.throws(() => apply(compatible, 'PATCH', itemPath(id), { title: '无效版本', expectedRevision }), error => error.status === 400);
  }
});

test('编辑：校验长度与类型，空正文可以保存但不可确认，额外字段不能伪造审核', () => {  const state = planned();
  const id = state.items[0].id;
  rejects(state, 'PATCH', itemPath(id), {});
  for (const title of ['', '  ', 1, null, {}, [], '字'.repeat(201), '标题\0']) {
    rejects(state, 'PATCH', itemPath(id), { title });
  }
  for (const body of [null, 1, {}, [], '字'.repeat(20001), '正文\0']) {
    rejects(state, 'PATCH', itemPath(id), { title: '不得部分更新', body });
  }
  let next = apply(state, 'PATCH', itemPath(id), {
    title: '字'.repeat(200), body: '字'.repeat(20000), status: 'published', revision: 999,
    review: { revision: 999, checks: [] }, sourceIds: ['fake'], publishedUrl: 'https://example.com/',
  });
  assert.equal(next.items[0].status, 'draft');
  assert.equal(next.items[0].revision, 1);
  assert.equal(next.items[0].review, null);
  assert.equal(next.items[0].publishedUrl, null);
  assert.deepEqual(next.items[0].sourceIds, []);
  next = apply(next, 'PATCH', itemPath(id), { body: ' \n ' });
  assert.equal(next.items[0].body, '');
  next = apply(next, 'POST', itemPath(id, 'review'));
  rejects(next, 'POST', itemPath(id, 'approve'));
});

test('发布：全链路统一免填链接一键标记已发布，即使请求传入 url 也不保存外链', () => {
  for (const body of [{}, { url: undefined }, { url: null }, { url: '' }, { url: 'https://example.com/ignored' }, { url: 'not-a-url' }]) {
    let okState = planned();
    const okId = okState.items[0].id;
    okState = approve(okState, okId);
    okState = apply(okState, 'POST', itemPath(okId, 'publish'), body);
    assert.equal(okState.items[0].status, 'published');
    assert.equal(okState.items[0].publishedUrl, null);
    assert.ok(Number.isFinite(Date.parse(okState.items[0].publishedAt)));
  }
});

test('已发布：锁定标题正文、审核、重复确认和重复登记', () => {
  const state = published();
  const id = state.items[0].id;
  rejects(state, 'PATCH', itemPath(id), { title: '不应保存' });
  rejects(state, 'PATCH', itemPath(id), { body: BODY });
  for (const action of ['review', 'approve', 'publish']) {
    rejects(state, 'POST', itemPath(id, action), {});
  }
});

test('引用资料：草稿与已发布引用不能删除，未引用资料可删', () => {
  let state = apply(createInitialState(), 'POST', '/api/profile', { weeklyHours: 40 });
  state = source(state);
  const sourceId = state.sources.at(-1).id;
  state = apply(state, 'POST', '/api/plan', {
    items: [{ title: '引用资料测试选题', angle: '角度', reason: '理由', estimatedMinutes: 40, sourceIds: [sourceId] }],
  });
  const id = state.items[0].id;
  rejects(state, 'DELETE', `/api/sources/${sourceId}`);
  state = apply(state, 'DELETE', `/api/sources/${state.sources[0].id}`);
  assert.deepEqual(state.sources.map(entry => entry.id), [sourceId]);
  state = apply(state, 'PATCH', itemPath(id), { body: BODY });
  rejects(state, 'DELETE', `/api/sources/${sourceId}`);
  state = apply(state, 'POST', itemPath(id, 'review'));
  state = apply(state, 'POST', itemPath(id, 'approve'));
  state = apply(state, 'POST', itemPath(id, 'publish'), {});
  rejects(state, 'DELETE', `/api/sources/${sourceId}`);
});

test('手动指标：累计快照覆盖而非累加，允许将旧值改小或归零', () => {
  let state = published();
  const id = state.items[0].id;
  const revision = state.items[0].revision;
  const publishedAt = state.items[0].publishedAt;
  state = metrics(state, id, { views: 100, likes: 20, comments: 5, saves: 10 });
  state = metrics(state, id, { views: 50, likes: 3, comments: 1, saves: 2 });
  assert.deepEqual(report(state).totals, { views: 50, likes: 3, comments: 1, saves: 2 });
  assert.equal(state.items[0].revision, revision);
  assert.equal(state.items[0].publishedAt, publishedAt);
  assert.equal(state.items[0].status, 'published');
  assert.ok(Number.isFinite(Date.parse(state.items[0].metrics.recordedAt)));
  state = metrics(state, id, { views: 0, likes: 0, comments: 0, saves: 0 });
  assert.deepEqual(report(state).totals, { views: 0, likes: 0, comments: 0, saves: 0 });
  assert.equal(report(state).measuredCount, 1);
});

test('手动指标：各字段仅接受 0 到十亿的整数，拒绝缺失且失败不覆盖旧快照', () => {
  let state = published();
  const id = state.items[0].id;
  const valid = { views: 1_000_000_000, likes: 1_000_000_000, comments: 1_000_000_000, saves: 1_000_000_000 };
  state = metrics(state, id, valid);
  assert.equal(report(state).rows[0].interactions, 3_000_000_000);
  for (const key of Object.keys(valid)) {
    for (const value of [undefined, null, -1, 1.5, 1_000_000_001, '1', true, {}, [], NaN, Infinity]) {
      rejects(state, 'POST', itemPath(id, 'metrics'), { ...valid, [key]: value });
    }
  }
  const idea = planned();
  rejects(idea, 'POST', itemPath(idea.items[0].id, 'metrics'), valid);
});

test('report：无数据时返回零总数、null 比率和有限样本提示，且不改变输入', () => {
  for (const state of [createInitialState(), planned(), published()]) {
    const before = structuredClone(state);
    const result = report(state);
    assert.deepEqual(state, before);
    assert.equal(result.publishedCount, state.items.filter(item => item.status === 'published').length);
    assert.equal(result.measuredCount, 0);
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.totals, { views: 0, likes: 0, comments: 0, saves: 0 });
    assert.equal(result.interactionRate, null);
    assert.equal(result.best, null);
    assert.ok(result.recommendations.some(message => /尚未录入/.test(message)));
    assert.ok(result.recommendations.some(message => /不是 AI 分析/.test(message)));
  }
});

test('report：零分母不产生 Infinity/NaN，异常零浏览互动给出提醒', () => {
  let state = published(2);
  state = metrics(state, state.items[0].id, { views: 0, likes: 0, comments: 0, saves: 0 });
  state = metrics(state, state.items[1].id, { views: 0, likes: 3, comments: 2, saves: 1 });
  const result = report(state);
  assert.equal(result.interactionRate, null);
  assert.equal(result.best, null);
  assert.ok(result.rows.every(row => row.rate === null));
  assert.deepEqual(result.totals, { views: 0, likes: 3, comments: 2, saves: 1 });
  assert.ok(result.recommendations.some(message => /浏览量为 0、互动量却大于 0/.test(message)));
  assert.ok(result.recommendations.some(message => /无法计算互动率/.test(message)));
});

test('report：多条数据相加，按总浏览量计算比率而非平均各行比率', () => {
  let state = published(4);
  state = metrics(state, state.items[0].id, { views: 100, likes: 10, comments: 5, saves: 5 });
  state = metrics(state, state.items[1].id, { views: 300, likes: 15, comments: 10, saves: 5 });
  state = metrics(state, state.items[2].id, { views: 0, likes: 2, comments: 1, saves: 2 });
  state = apply(state, 'POST', '/api/plan', { count: 1 });
  // 非发布项即使含有导入的指标，也不应进入已发布统计。
  state.items[4].metrics = { views: 999, likes: 999, comments: 999, saves: 999 };
  const before = structuredClone(state);
  const result = report(state);
  assert.deepEqual(state, before);
  assert.equal(result.publishedCount, 4);
  assert.equal(result.measuredCount, 3);
  assert.deepEqual(result.totals, { views: 400, likes: 27, comments: 16, saves: 12 });
  assert.equal(result.interactionRate, 55 / 400);
  assert.deepEqual(result.rows.map(row => row.rate), [0.2, 0.1, null]);
  assert.equal(result.best.id, state.items[0].id);
  assert.equal(result.best.interactions, 20);
  assert.ok(result.recommendations.some(message => /样本不足/.test(message)));
  assert.ok(result.recommendations.some(message => /不能推断因果/.test(message)));
});

test('report：最高比率相同时优先高浏览量，超过 100% 给出解释', () => {
  let state = published(3);
  state = metrics(state, state.items[0].id, { views: 100, likes: 20, comments: 0, saves: 0 });
  state = metrics(state, state.items[1].id, { views: 200, likes: 40, comments: 0, saves: 0 });
  assert.equal(report(state).best.id, state.items[1].id);
  state = metrics(state, state.items[2].id, { views: 10, likes: 10, comments: 5, saves: 5 });
  const result = report(state);
  assert.equal(result.best.id, state.items[2].id);
  assert.equal(result.best.rate, 2);
  assert.ok(result.recommendations.some(message => /超过 100%/.test(message)));
});

test('恶意参数：拒绝非对象请求、未知资源与方法，不允许原型或越权字段注入', () => {
  const state = planned();
  const id = state.items[0].id;
  for (const body of [null, false, 1, 'text', [], NaN]) rejects(state, 'POST', '/api/profile', body);
  for (const [method, path] of [
    ['POST', '/api/unknown'], ['GET', '/api/profile'], ['PUT', itemPath(id)],
    ['POST', itemPath('missing', 'review')], ['POST', itemPath(id, 'draft')], ['POST', itemPath(id, 'delete')],
    ['DELETE', '/api/sources/../../workspace.json'], ['PATCH', '/api/items/__proto__'],
    ['POST', '/api/items/%2e%2e/review'],
  ]) rejects(state, method, path, {}, 404);
  const input = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"name":"安全标题","mode":"agent"}');
  const bodyBefore = structuredClone(input);
  const next = apply(state, 'POST', '/api/profile', input);
  assert.deepEqual(input, bodyBefore);
  assert.equal(next.profile.name, '安全标题');
  assert.equal(next.mode, 'template');
  assert.equal(Object.hasOwn(next.profile, '__proto__'), false);
  assert.equal(Object.hasOwn(next.profile, 'constructor'), false);
  assert.equal({}.polluted, undefined);
});

test('AI 草稿检查保留人工核实提醒，并细化字数分档报告', () => {
  let state = planned();
  const id = state.items[0].id;
  // 超出目标 (>650)
  state = apply(state, 'PATCH', itemPath(id), { body: '字'.repeat(699) });
  state.items[0].ai = { cautions: ['此内容尚未经过事实核查。'] };
  state = apply(state, 'POST', itemPath(id, 'review'));
  let warnings = state.items[0].review.checks.filter(check => check.level === 'warning');
  assert.ok(warnings.some(check => check.message.includes('699') && check.message.includes('400—650') && check.message.includes('超出')));
  assert.ok(warnings.some(check => check.message === '此内容尚未经过事实核查。'));
  assert.equal(state.items[0].status, 'reviewed');

  // 略低于目标 (300-399)
  state = apply(state, 'PATCH', itemPath(id), { body: '字'.repeat(350) });
  state.items[0].ai = { cautions: [] };
  state = apply(state, 'POST', itemPath(id, 'review'));
  warnings = state.items[0].review.checks.filter(check => check.level === 'warning');
  assert.ok(warnings.some(check => check.message.includes('350') && check.message.includes('400—650') && check.message.includes('略低于')));

  // 严重短于目标 (<300)
  state = apply(state, 'PATCH', itemPath(id), { body: '字'.repeat(250) });
  state.items[0].ai = { cautions: [] };
  state = apply(state, 'POST', itemPath(id, 'review'));
  warnings = state.items[0].review.checks.filter(check => check.level === 'warning');
  assert.ok(warnings.some(check => check.message.includes('250') && check.message.includes('400—650') && check.message.includes('严重短于')));

  // 达标区间 (400-650)
  state = apply(state, 'PATCH', itemPath(id), { body: '字'.repeat(500) });
  state.items[0].ai = { cautions: [] };
  state = apply(state, 'POST', itemPath(id, 'review'));
  warnings = state.items[0].review.checks.filter(check => check.level === 'warning');
  assert.ok(!warnings.some(check => check.message.includes('400—650')));
});

test('任务归档与取消归档：归档任务不计入当前周工时预算，已发布任务不可重复归档', () => {
  let state = planned(2, 3); // 2 items, 40m each = 80m. Total = 180m. Remaining = 100m.
  const [item1, item2] = state.items;
  let budget = calculateTimeBudget(state);
  assert.equal(budget.usedMinutes, 80);
  assert.equal(budget.remainingMinutes, 100);
  assert.equal(budget.activeCount, 2);

  // 归档 item1
  state = apply(state, 'POST', itemPath(item1.id, 'archive'));
  assert.equal(state.items.find(i => i.id === item1.id).archived, true);
  budget = calculateTimeBudget(state);
  assert.equal(budget.usedMinutes, 40); // 只有 item2 计入
  assert.equal(budget.remainingMinutes, 140);
  assert.equal(budget.activeCount, 1);

  // 取消归档 item1
  state = apply(state, 'POST', itemPath(item1.id, 'unarchive'));
  assert.equal(state.items.find(i => i.id === item1.id).archived, false);
  budget = calculateTimeBudget(state);
  assert.equal(budget.usedMinutes, 80);
  assert.equal(budget.remainingMinutes, 100);
  assert.equal(budget.activeCount, 2);

  // 已发布任务不可归档
  state = publish(state, item2.id);
  rejects(state, 'POST', itemPath(item2.id, 'archive'), {}, 400);
});

test('选题删除：未发布选题可删除并释放工时预算，已发布选题禁止删除', () => {
  let state = mutate(createInitialState(), 'POST', '/api/plan', { count: 2 });
  const [item1, item2] = state.items;
  assert.equal(state.items.length, 2);
  let budget = calculateTimeBudget(state);
  assert.equal(budget.usedMinutes, 80);

  // 删除未发布选题 item1
  state = mutate(state, 'DELETE', `/api/items/${item1.id}`);
  assert.equal(state.items.length, 1);
  assert.equal(state.items.find(i => i.id === item1.id), undefined);
  budget = calculateTimeBudget(state);
  assert.equal(budget.usedMinutes, 40);
  assert.equal(budget.remainingMinutes, 140);
  assert.ok(state.events.some(e => e.type === 'item_delete' && e.message.includes('已删除选题')));

  // 删除不存在的选题返回 404
  assert.throws(() => mutate(state, 'DELETE', '/api/items/non-existent-id'), { status: 404 });

  // 已发布选题不能删除
  state = mutate(state, 'PATCH', `/api/items/${item2.id}`, { body: '合法正文内容用于测试发布' });
  state = mutate(state, 'POST', `/api/items/${item2.id}/review`);
  state = mutate(state, 'POST', `/api/items/${item2.id}/approve`);
  state = mutate(state, 'POST', `/api/items/${item2.id}/publish`, { url: 'https://xiaohongshu.com/discovery/item/12345' });
  assert.throws(() => mutate(state, 'DELETE', `/api/items/${item2.id}`), { status: 400 });
});

test('规则检查升级：逐字核验 AI 引文真伪，并在极简短卡人设下免除 400-650 字误报', () => {
  let state = createInitialState();
  state.sources.push({
    id: 'real-src',
    title: '积分题 01',
    content: '计算定积分 ∫₀¹ x/√(1+x) dx。令 t = √(1+x)，最终答案为 (4-2√2)/3。',
    kind: 'user',
    url: '',
    createdAt: new Date().toISOString(),
  });
  state = mutate(state, 'POST', '/api/profile', {
    positioning: '极简短卡结构：只给原题、简单思路、答案',
    tone: '极简克制',
  });
  state = mutate(state, 'POST', '/api/plan', {
    items: [{ title: '根式换元', angle: '换元', reason: '高频', estimatedMinutes: 30, sourceIds: ['real-src'] }],
  });
  const id = state.items[0].id;
  state = mutate(state, 'PATCH', `/api/items/${id}`, {
    body: '【原题】∫₀¹ x/√(1+x) dx\n【思路】令 t=√(1+x)\n【答案】(4-2√2)/3。',
  });
  // 1) 引文真实存在：通过原文核对且短卡下不提示 400—650 字数不足
  state.items[0].ai = {
    cautions: [],
    citations: [{ ref: 1, sourceTitle: '积分题 01', quote: '最终答案为 (4-2√2)/3' }],
  };
  let checked = mutate(state, 'POST', `/api/items/${id}/review`);
  let checks = checked.items[0].review.checks;
  assert.ok(checks.some(c => c.level === 'pass' && c.message.includes('本地引用原文核对通过')));
  assert.ok(!checks.some(c => c.message.includes('400—650')), '极简短卡定位下不应误报 400—650 字短稿警告');

  // 2) 引文被 AI 篡改/编造：提示引用原文核对异常
  checked.items[0].ai.citations = [{ ref: 1, sourceTitle: '积分题 01', quote: '完全虚构的不存在结论 π/8' }];
  checked = mutate(checked, 'POST', `/api/items/${id}/review`);
  checks = checked.items[0].review.checks;
  assert.ok(checks.some(c => c.level === 'warning' && c.message.includes('引用原文核对异常')));
});

test('SQLite 扩展上限参数：允许传入更高上限放行 100 资料与 500 内容以上记录', () => {
  let state = createInitialState();
  state.sources = Array.from({ length: 105 }, (_, i) => ({
    id: `s-${i}`, title: `资料 ${i}`, content: `内容 ${i}`, url: '', kind: 'user', createdAt: new Date().toISOString(),
  }));
  assert.throws(() => mutate(state, 'POST', '/api/sources', { title: '默认拦截', content: '超 100' }), /最多保留 100/);
  const expanded = mutate(state, 'POST', '/api/sources', { title: '第 106 份', content: 'SQLite 上限放行' }, { maxSources: 2000, maxItems: 10000, maxEvents: 5000 });
  assert.equal(expanded.sources.length, 106);
});

test('全漏斗指标与历史去重：手动更新保留历史天数，同一北京时间自然日不重复累加', () => {
  let state = published();
  const id = state.items[0].id;
  // 构造一条旧的“昨天”快照（含历史兼容无 history 字段的情形）
  state.items[0].metrics = {
    views: 80,
    likes: 2,
    comments: 1,
    saves: 1,
    recordedAt: new Date(Date.now() - 48 * 3600_000).toISOString(),
  };

  state = mutate(state, 'POST', itemPath(id, 'metrics'), {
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
  });
  assert.equal(state.items[0].metrics.history.length, 2, '应保留前日兼容快照并写入今日快照');

  // 同一自然日再次更新：覆盖今日条目而非追加第三条
  state = mutate(state, 'POST', itemPath(id, 'metrics'), {
    views: 190,
    likes: 6,
    comments: 3,
    saves: 5,
    impressions: 700,
    coverCtr: 0.16,
  });
  assert.equal(state.items[0].metrics.history.length, 2, '同一北京时间日重复更新应覆盖当天快照');
  const rep = report(state);
  assert.deepEqual(rep.totals, { views: 190, likes: 6, comments: 3, saves: 5 });
  assert.equal(rep.funnelTotals.impressions, 700);
  assert.equal(rep.funnelTotals.impressionsCount, 1);
  assert.equal(rep.funnelTotals.avgCoverCtr, 0.16);
  assert.equal(rep.funnelTotals.newFollowers, 1);
  assert.equal(rep.funnelTotals.avgWatchSeconds, 16);
  assert.equal(rep.rows[0].snapshotCount, 2);
});

test('批量导入 /api/report/import-apply：更新已发布笔记、支持待发布自动转已发布并新增 externalRecord 历史记录，同时拦截未审核草稿', () => {
  let state = published();
  const pubId = state.items[0].id;
  state = mutate(state, 'POST', '/api/plan', { count: 2 });
  const ideaId = state.items[1].id;
  const approvedId = state.items[2].id;
  state = mutate(state, 'PATCH', `/api/items/${approvedId}`, { title: '待发布对齐测试题', body: '这是一段完整包含操作步骤与核对边界的待发布正文。'.repeat(2) });
  state = mutate(state, 'POST', `/api/items/${approvedId}/review`, {});
  state = mutate(state, 'POST', `/api/items/${approvedId}/approve`, {});

  // 拒绝将尚未审核确认的 idea/draft/reviewed 直接作为 updates 目标
  assert.throws(
    () => mutate(state, 'POST', '/api/report/import-apply', {
      sourceKind: 'xiaohongshu_export',
      updates: [{ itemId: ideaId, views: 50, likes: 1, comments: 0, saves: 0 }],
    }),
    /尚未完成检查与人工确认/,
  );

  // 允许对已审核确认的 approved（待发布）条目对齐并自动标为 published（无需链接）
  const withApprovedAligned = mutate(state, 'POST', '/api/report/import-apply', {
    sourceKind: 'xiaohongshu_export',
    updates: [{
      itemId: approvedId,
      title: '每日一积99（改标题）',
      publishedAt: '2026-12-06T08:00:00.000Z',
      bindPublishedTitle: true,
      views: 120,
      likes: 4,
      comments: 1,
      saves: 2,
    }],
  });
  const alignedItem = withApprovedAligned.items.find(x => x.id === approvedId);
  assert.equal(alignedItem.status, 'published');
  assert.equal(alignedItem.publishedUrl, null);
  assert.equal(alignedItem.publishedTitle, '每日一积99（改标题）');
  assert.equal(alignedItem.metrics.views, 120);

  const next = mutate(state, 'POST', '/api/report/import-apply', {
    sourceKind: 'xiaohongshu_export',
    updates: [{
      itemId: pubId,
      views: 318,
      likes: 10,
      comments: 6,
      saves: 4,
      impressions: 1308,
      coverCtr: 0.199,
      avgWatchSeconds: 11,
      noteFormat: '图文',
    }],
    createExternal: [{
      title: '每日一积01',
      publishedAt: '2026-12-01T07:27:11.000Z',
      noteFormat: '图文',
      views: 46,
      likes: 1,
      comments: 0,
      saves: 0,
      impressions: 246,
      coverCtr: 0.167,
      avgWatchSeconds: 21,
    }],
  });

  assert.equal(next.items.length, 4);
  const ext = next.items[3];
  assert.equal(ext.externalRecord, true);
  assert.equal(ext.status, 'published');
  assert.equal(ext.review, null);
  assert.equal(ext.publishedUrl, null);
  assert.equal(ext.noteFormat, '图文');

  const rep = report(next);
  assert.equal(rep.publishedCount, 2);
  assert.equal(rep.measuredCount, 2);
  assert.deepEqual(rep.totals, { views: 364, likes: 11, comments: 6, saves: 4 });
  assert.equal(rep.funnelTotals.impressions, 1554);
  assert.equal(rep.funnelTotals.impressionsCount, 2);
  assert.ok(Math.abs(rep.funnelTotals.avgCoverCtr - 0.183) < 1e-6);
});

test('发布标题别名（publishedTitle）：发布时登记、独立改别名不破坏版本审核、导入对齐自动记住', () => {
  let state = planned(1);
  const itemId = state.items[0].id;
  state = mutate(state, 'PATCH', `/api/items/${itemId}`, { title: 'AI起草标题｜分部积分精讲', body: '这是一段足够完整用于检查通过的分部积分公式讲解与实战步骤示例正文。'.repeat(2) });
  state = mutate(state, 'POST', `/api/items/${itemId}/review`, {});
  state = mutate(state, 'POST', `/api/items/${itemId}/approve`, {});
  state = mutate(state, 'POST', `/api/items/${itemId}/publish`, {
    url: 'https://www.xiaohongshu.com/explore/alias-test',
    publishedTitle: '每日一积05（改标题后发布）',
  });
  assert.equal(state.items[0].title, 'AI起草标题｜分部积分精讲');
  assert.equal(state.items[0].publishedTitle, '每日一积05（改标题后发布）');
  const revBefore = state.items[0].revision;

  // 修改别名不改动草稿 revision，且清空回与原草稿一致时置 null
  state = mutate(state, 'PATCH', `/api/items/${itemId}/published-title`, { publishedTitle: '手工修正后标题' });
  assert.equal(state.items[0].publishedTitle, '手工修正后标题');
  assert.equal(state.items[0].revision, revBefore);

  // 通过导入对齐 bindPublishedTitle=true 自动记住平台别名
  state = mutate(state, 'POST', '/api/report/import-apply', {
    sourceKind: 'xiaohongshu_export',
    updates: [{
      itemId,
      title: '专升本 | 每日一积05',
      bindPublishedTitle: true,
      views: 220,
      likes: 8,
      comments: 2,
      saves: 3,
      impressions: 900,
      coverCtr: 0.18,
    }],
  });
  assert.equal(state.items[0].publishedTitle, '专升本 | 每日一积05');
  assert.equal(report(state).rows[0].publishedTitle, '专升本 | 每日一积05');
});

test('复盘经验卡（Playbook）：增改开关删校验、总量20条与启用10条上限', () => {
  let state = createInitialState();
  state = mutate(state, 'POST', '/api/playbook', {
    rule: '标题直接点明易错点与题型',
    evidence: '第 1-3 篇点击率明显更高',
  });
  assert.equal(state.playbook.length, 1);
  assert.equal(state.playbook[0].enabled, true);
  assert.deepEqual(state.playbook[0].scope, ['planning', 'idea', 'draft']);

  // 重复规则拒绝
  rejects(state, 'POST', '/api/playbook', { rule: '标题直接点明易错点与题型' });

  // 再启用 9 条达到 10 条生效上限，第 11 条启用拒绝，但可新增为停用状态（最多总计 20 条）
  for (let i = 2; i <= 10; i += 1) {
    state = mutate(state, 'POST', '/api/playbook', { rule: `经验规则 ${i}` });
  }
  assert.equal(state.playbook.filter(p => p.enabled).length, 10);
  rejects(state, 'POST', '/api/playbook', { rule: '第 11 条启用规则' });
  state = mutate(state, 'POST', '/api/playbook', { rule: '第 11 条备用规则', enabled: false });
  assert.equal(state.playbook.length, 11);

  // 停用一条后，再把备用规则启用成功，并支持改字与删除
  const firstId = state.playbook[state.playbook.length - 1].id;
  const standbyId = state.playbook[0].id;
  state = mutate(state, 'PATCH', `/api/playbook/${firstId}`, { enabled: false });
  state = mutate(state, 'PATCH', `/api/playbook/${standbyId}`, { enabled: true, rule: '更新后的经验规则' });
  assert.equal(state.playbook.find(p => p.id === standbyId).rule, '更新后的经验规则');
  state = mutate(state, 'DELETE', `/api/playbook/${firstId}`, {});
  assert.equal(state.playbook.length, 10);
  rejects(state, 'DELETE', '/api/playbook/missing-id', {}, 404);
});

test('AI 诊断记录留档：保留最近 5 条并支持删除，同时清理无效 sourceIds', () => {
  let state = source(createInitialState(), '实测资料A');
  const validSourceId = state.sources.at(-1).id;
  for (let i = 1; i <= 6; i += 1) {
    state = mutate(state, 'POST', '/api/report/diagnoses', {
      question: `第 ${i} 轮提问`,
      measuredCount: 3,
      model: 'deepseek-chat',
      provider: 'DeepSeek',
      directAnswer: `直接回答 ${i}`,
      coreConclusion: `核心结论 ${i}`,
      comparisons: [{ label: '好坏对比', detail: '第 1 篇比第 2 篇更直白' }],
      concreteFixes: [{ area: '标题改写', beforeOrIssue: '太泛', suggestion: '改成带题型和痛点的新标题' }],
      nextTopics: [{
        title: `新选题 ${i}`,
        angle: '切入视角',
        reason: '验证改法',
        estimatedMinutes: 30,
        sourceIds: [validSourceId, 'fake-id'],
      }],
      suggestedRules: [{ rule: `经验 ${i}`, evidence: '数据对比', reason: '提升点击' }],
      staleRuleHints: [],
    });
  }
  assert.equal(state.diagnoses.length, 5, '最多只保留最新 5 条诊断记录');
  assert.equal(state.diagnoses[0].question, '第 6 轮提问');
  assert.deepEqual(state.diagnoses[0].nextTopics[0].sourceIds, [validSourceId]);
  assert.equal(state.diagnoses[0].nextTopics[0].needsMaterials, false);

  const dropId = state.diagnoses[0].id;
  state = mutate(state, 'DELETE', `/api/report/diagnoses/${dropId}`, {});
  assert.equal(state.diagnoses.length, 4);
  rejects(state, 'DELETE', `/api/report/diagnoses/${dropId}`, {}, 404);
});

test('草稿历史版本：自动保留最近 10 版快照、支持恢复并清空旧审核、拒绝过期版本与已发布项', () => {
  let state = planned(1);
  const id = state.items[0].id;

  // 首次从空正文保存不产生空快照
  state = mutate(state, 'PATCH', itemPath(id), { title: '草稿第1版', body: '这是第一版完整正文内容，用于验证草稿历史版本自动存档功能。'.repeat(2) });
  assert.equal((state.items[0].versions || []).length, 0);

  // 连续修改 12 次，只保留最近 10 版（最新在前）
  for (let i = 2; i <= 12; i += 1) {
    state = mutate(state, 'PATCH', itemPath(id), {
      title: `草稿第${i}版`,
      body: `这是第 ${i} 版正文内容，用于检验自动留存最近十个版本上限。`.repeat(2),
      versionSource: i % 2 === 0 ? 'manual' : 'ai-refine',
      versionNote: `第 ${i} 次修改前`,
    });
  }
  assert.equal(state.items[0].versions.length, 10);
  assert.equal(state.items[0].versions[0].title, '草稿第11版');
  assert.equal(state.items[0].versions[9].title, '草稿第2版');

  // 先通过 review + approve，再恢复历史版本 -> 应把当前第 12 版存档并退回 draft + 清空 review
  state = mutate(state, 'POST', itemPath(id, 'review'), {});
  state = mutate(state, 'POST', itemPath(id, 'approve'), {});
  assert.equal(state.items[0].status, 'approved');
  const revBeforeRestore = state.items[0].revision;
  const targetVer = state.items[0].versions.find(v => v.title === '草稿第5版');
  assert.ok(targetVer);

  // 过期 expectedRevision 返回 409
  rejects(state, 'POST', itemPath(id, 'restore-version'), { versionId: targetVer.id, expectedRevision: revBeforeRestore - 1 }, 409);
  rejects(state, 'POST', itemPath(id, 'restore-version'), { versionId: 'missing-ver', expectedRevision: revBeforeRestore }, 404);

  state = mutate(state, 'POST', itemPath(id, 'restore-version'), { versionId: targetVer.id, expectedRevision: revBeforeRestore });
  assert.equal(state.items[0].title, '草稿第5版');
  assert.equal(state.items[0].status, 'draft');
  assert.equal(state.items[0].review, null);
  assert.equal(state.items[0].revision, revBeforeRestore + 1);
  assert.equal(state.items[0].versions[0].title, '草稿第12版');
  assert.equal(state.items[0].versions[0].source, 'restore');

  // 已发布内容禁止恢复历史版本
  state = mutate(state, 'POST', itemPath(id, 'review'), {});
  state = mutate(state, 'POST', itemPath(id, 'approve'), {});
  state = mutate(state, 'POST', itemPath(id, 'publish'), {});
  rejects(state, 'POST', itemPath(id, 'restore-version'), { versionId: targetVer.id }, 400);
});

test('弱依据发布核实提醒与 PATCH /api/items/:id/sources 绑定资料更新', () => {
  let state = planned();
  const s1 = state.sources[0].id;
  const itemId = state.items[0].id;

  // 1) 专用接口支持更新绑定资料，校验非法 ID 与乐观并发，更新后若已审核则清空审核
  rejects(state, 'PATCH', itemPath(itemId, 'sources'), { sourceIds: ['not-exists'] });
  state = mutate(state, 'PATCH', itemPath(itemId, 'sources'), { sourceIds: [s1, s1] });
  assert.deepEqual(state.items[0].sourceIds, [s1]);
  assert.equal(state.items[0].status, 'idea', '仅改绑定资料时草稿前条目仍保持 idea');

  // 2) 写入正文与弱依据 ai 标记后，review 必须强制给出弱依据人工核实提醒
  state = mutate(state, 'PATCH', itemPath(itemId), {
    title: '弱依据验证测试标题',
    body: '这是一段用于测试弱依据发布检查提醒的正文内容，长度超过八十个字符以确保触发完整规则检查并检查弱依据告警是否正确输出到检查清单里。'.repeat(2),
  });
  state.items[0].ai = { groundedness: 'weak', evidence: { grade: 'weak' } };
  state = mutate(state, 'POST', itemPath(itemId, 'review'), {});
  assert.ok(
    state.items[0].review.checks.some(c => c.level === 'warning' && c.message.includes('弱依据')),
    '弱依据草稿在发布检查中必须包含强制人工核实提醒',
  );

  // 3) 审核后更换绑定资料必须使旧审核失效，且过期版本返回 409
  const curRev = state.items[0].revision;
  rejects(state, 'PATCH', itemPath(itemId, 'sources'), { sourceIds: [], expectedRevision: curRev - 1 }, 409);
  state = mutate(state, 'PATCH', itemPath(itemId, 'sources'), { sourceIds: [], expectedRevision: curRev });
  assert.equal(state.items[0].review, null);
  assert.equal(state.items[0].status, 'draft');

  // 4) 已发布内容不可修改绑定资料
  state = mutate(state, 'POST', itemPath(itemId, 'review'), {});
  state = mutate(state, 'POST', itemPath(itemId, 'approve'), {});
  state = mutate(state, 'POST', itemPath(itemId, 'publish'), {});
  rejects(state, 'PATCH', itemPath(itemId, 'sources'), { sourceIds: [s1] }, 400);
});
