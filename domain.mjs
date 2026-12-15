import { randomUUID } from 'node:crypto';

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const now = () => new Date().toISOString();
const id = () => randomUUID();
const fail = (message, status) => { throw new InputError(message, status); };
const own = (obj, key) => Object.hasOwn(obj, key);

function text(value, label, max, required = true) {
  if (typeof value !== 'string') fail(`${label}必须是文字。`);
  const result = value.trim();
  if (required && !result) fail(`请填写${label}。`);
  if (result.length > max) fail(`${label}最多 ${max} 个字符。`);
  if (result.includes('\0')) fail(`${label}不能包含空字符。`);
  return result;
}
const MAX_PLATFORM_COUNT = 6;
const MAX_PLATFORM_ITEM_LEN = 20;
const PLATFORM_ITEM_RE = /^[A-Za-z0-9\u4e00-\u9fff]+(?: [A-Za-z0-9\u4e00-\u9fff]+)*$/;

function validatePlatformList(value) {
  if (typeof value !== 'string') fail('发布平台必须是文字。');
  const trimmed = value.trim();
  if (!trimmed) fail('请至少选择一个发布平台。');
  if (trimmed.length > 100) fail('发布平台总长度最多 100 个字符。');
  if (/[\0\r\n\t]/.test(trimmed)) fail('发布平台不能包含换行或控制字符。');
  const rawParts = trimmed.split('、');
  const cleaned = [];
  const seen = new Set();
  for (const part of rawParts) {
    const item = part.trim();
    if (!item) fail('发布平台格式无效，请不要包含多余的顿号或空项。');
    if (Array.from(item).length > MAX_PLATFORM_ITEM_LEN) {
      fail(`单个发布平台名称最多 ${MAX_PLATFORM_ITEM_LEN} 个字。`);
    }
    if (!PLATFORM_ITEM_RE.test(item)) {
      fail('发布平台仅允许输入中文、英文字母、数字和词间空格，不能包含标点、特殊符号或表情。');
    }
    if (!seen.has(item)) {
      seen.add(item);
      cleaned.push(item);
    }
  }
  if (!cleaned.length) fail('请至少选择一个发布平台。');
  if (cleaned.length > MAX_PLATFORM_COUNT) fail(`最多选择 ${MAX_PLATFORM_COUNT} 个发布平台。`);
  const joined = cleaned.join('、');
  if (joined.length > 100) fail('发布平台总长度最多 100 个字符。');
  return joined;
}
function integer(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    fail(`${label}须为 ${min} 到 ${max} 之间的整数。`);
  }
  return value;
}
function webUrl(value, required = false) {
  const result = text(value, '链接', 2000, required);
  if (!result) return '';
  let url;
  try { url = new URL(result); } catch { fail('请输入完整的 HTTPS 网页链接。'); }
  if (url.protocol !== 'https:' || url.username || url.password) fail('仅接受不包含账号密码的 HTTPS 网页链接。');
  return url.href;
}
const MAX_PLAYBOOK_TOTAL = 20;
const MAX_PLAYBOOK_ENABLED = 10;
const MAX_DIAGNOSES = 5;
const PLAYBOOK_SCOPES = ['planning', 'idea', 'draft'];

function normalizePlaybookScope(raw) {
  if (raw === undefined) return [...PLAYBOOK_SCOPES];
  if (!Array.isArray(raw)) fail('适用环节格式无效。');
  const clean = [...new Set(raw.filter(s => PLAYBOOK_SCOPES.includes(s)))];
  if (!clean.length || clean.length !== raw.length) fail('适用环节只能包含 planning、idea 或 draft。');
  return clean;
}

function buildDiagnosisRecord(body, sourcesSet) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('诊断记录格式无效。');
  const question = own(body, 'question') && body.question !== null ? text(body.question, '提问内容', 1200, false) : '';
  const measuredCount = integer(body.measuredCount, '诊断样本数', 1, 100000);
  const model = own(body, 'model') && body.model !== null ? text(body.model, '模型名称', 80, false) : '';
  const provider = own(body, 'provider') && body.provider !== null ? text(body.provider, '模型渠道', 60, false) : '';
  const directAnswer = text(body.directAnswer, '直接回答', 600);
  const coreConclusion = text(body.coreConclusion, '核心诊断结论', 240);

  if (!Array.isArray(body.comparisons) || !body.comparisons.length || body.comparisons.length > 4) {
    fail('好坏对比条目数量须在 1 到 4 条之间。');
  }
  const comparisons = body.comparisons.map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`第 ${idx + 1} 条对比格式无效。`);
    return {
      label: text(entry.label, `第 ${idx + 1} 条对比标题`, 40),
      detail: text(entry.detail, `第 ${idx + 1} 条对比说明`, 320),
    };
  });

  if (!Array.isArray(body.concreteFixes) || !body.concreteFixes.length || body.concreteFixes.length > 4) {
    fail('可抄改法条目数量须在 1 到 4 条之间。');
  }
  const concreteFixes = body.concreteFixes.map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`第 ${idx + 1} 条改法格式无效。`);
    return {
      area: text(entry.area, `第 ${idx + 1} 条改法位置`, 40),
      beforeOrIssue: own(entry, 'beforeOrIssue') && entry.beforeOrIssue !== null
        ? text(entry.beforeOrIssue, `第 ${idx + 1} 条原写法`, 200, false)
        : '',
      suggestion: text(entry.suggestion, `第 ${idx + 1} 条改写建议`, 360),
    };
  });

  if (!Array.isArray(body.nextTopics) || !body.nextTopics.length || body.nextTopics.length > 3) {
    fail('下篇选题数量须在 1 到 3 条之间。');
  }
  const nextTopics = body.nextTopics.map((topic, idx) => {
    if (!topic || typeof topic !== 'object' || Array.isArray(topic)) fail(`第 ${idx + 1} 个选题格式无效。`);
    const rawIds = Array.isArray(topic.sourceIds) ? topic.sourceIds.filter(sid => typeof sid === 'string' && sourcesSet.has(sid)) : [];
    const sourceIds = [...new Set(rawIds)];
    const rawSimilar = Array.isArray(topic.similarItems) ? topic.similarItems.slice(0, 2) : [];
    const similarItems = rawSimilar
      .filter(s => s && typeof s === 'object' && typeof s.title === 'string' && s.title.trim())
      .map(s => ({
        id: typeof s.id === 'string' ? s.id.slice(0, 100) : '',
        title: s.title.trim().slice(0, 80),
        status: typeof s.status === 'string' ? s.status.slice(0, 20) : 'published',
        similarity: Number.isFinite(Number(s.similarity)) ? Math.max(0, Math.min(100, Math.round(Number(s.similarity)))) : 0,
      }));
    const evidenceGrade = ['strong', 'weak', 'none'].includes(topic.evidenceGrade)
      ? topic.evidenceGrade
      : (sourceIds.length > 0 ? 'strong' : 'none');
    return {
      title: text(topic.title, `第 ${idx + 1} 个选题标题`, 120),
      angle: text(topic.angle, `第 ${idx + 1} 个选题角度`, 320),
      reason: text(topic.reason, `第 ${idx + 1} 个选题依据`, 420),
      estimatedMinutes: integer(topic.estimatedMinutes ?? 35, `第 ${idx + 1} 个选题用时`, 20, 180),
      sourceIds,
      needsMaterials: sourceIds.length === 0,
      evidenceGrade,
      evidenceSourceType: 'knowledge',
      evidenceReason: typeof topic.evidenceReason === 'string' ? topic.evidenceReason.trim().slice(0, 260) : '',
      duplicateRisk: Boolean(topic.duplicateRisk),
      similarItems,
      autoMatchedSources: Boolean(topic.autoMatchedSources),
    };
  });

  const rawRules = body.suggestedRules === undefined ? [] : body.suggestedRules;
  if (!Array.isArray(rawRules) || rawRules.length > 2) fail('经验卡建议最多 2 条。');
  const suggestedRules = rawRules.map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`第 ${idx + 1} 条经验卡建议格式无效。`);
    return {
      rule: text(entry.rule, `第 ${idx + 1} 条经验规则`, 120),
      evidence: own(entry, 'evidence') && entry.evidence !== null ? text(entry.evidence, `第 ${idx + 1} 条经验依据`, 160, false) : '',
      reason: own(entry, 'reason') && entry.reason !== null ? text(entry.reason, `第 ${idx + 1} 条推荐理由`, 200, false) : '',
    };
  });

  const rawStale = body.staleRuleHints === undefined ? [] : body.staleRuleHints;
  if (!Array.isArray(rawStale) || rawStale.length > 3) fail('旧经验淘汰提醒最多 3 条。');
  const staleRuleHints = rawStale.map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`第 ${idx + 1} 条旧经验提醒格式无效。`);
    return {
      ruleId: text(entry.ruleId, `第 ${idx + 1} 条旧经验编号`, 100),
      ruleText: text(entry.ruleText, `第 ${idx + 1} 条旧经验内容`, 120),
      advice: text(entry.advice, `第 ${idx + 1} 条调整建议`, 220),
    };
  });

  return {
    id: id(),
    createdAt: now(),
    question,
    measuredCount,
    model,
    provider,
    directAnswer,
    coreConclusion,
    comparisons,
    concreteFixes,
    nextTopics,
    suggestedRules,
    staleRuleHints,
  };
}

function event(state, type, message, maxEvents = 300) {
  state.events.unshift({ id: id(), type, message, createdAt: now() });
  state.events = state.events.slice(0, maxEvents);
}

export function createInitialState() {
  return {
    schemaVersion: 1,
    mode: 'template',
    profile: {
      name: '一人效率实验室',
      audience: '希望把学习与工作安排得更清楚的大学生和职场新人',
      positioning: '分享亲自验证过的工具用法与小方法，一篇内容解决一个具体问题',
      platform: '小红书图文',
      tone: '清楚、具体、不夸大，不虚构使用体验',
      writingRules: '',
      weeklyHours: 3,
      goal: '每周完成 3 篇经过人工核实的图文，积累可复盘的内容记录',
    },
    sources: [{
      id: id(), title: '内置演示：把一周待办整理成三类', kind: 'builtin', url: '',
      content: '这是一份用于体验流程的自编演示资料，不是外部研究或产品测评。示例方法：把待办分成必须完成、可以推进、暂缓处理三类；为必须完成的事项补上下一步动作；周末记录哪些完成、哪些需要调整。没有真实试验结果，不可声称必然提高效率或节省了具体时长。正式发布前请替换为自己验证过的资料。',
      createdAt: now(),
    }],
    items: [],
    events: [{ id: id(), type: 'setup', message: '本地工作台已准备好。当前尚未调用 AI 或连接平台账号，可先手动创作并管理知识库。', createdAt: now() }],
  };
}

const ideas = [
  { title: '待办越写越多？试试先分成这三类', angle: '用一个具体的一周任务例子，讲清分类方法。', reason: '问题明确，可用自己的任务清单拍图验证，不依赖付费工具。' },
  { title: '一份能照着做的周末复盘清单', angle: '围绕完成、卡住、下周调整三个问题展开。', reason: '适合图文清单，也方便后续用自己的实践补充证据。' },
  { title: '任务清单为什么写了却没开始？', angle: '把模糊目标改写成能立刻执行的下一步动作。', reason: '切口小，能用修改前后的任务描述进行对照。' },
  { title: '用一页纸规划明天：先留出缓冲时间', angle: '展示一页计划如何容纳必要任务与意外事项。', reason: '制作成本低，不需要引用无法核实的产品功能。' },
  { title: '别急着换工具，先记录你卡在哪一步', angle: '从个人工作流程找问题，再决定是否需要新工具。', reason: '避免空泛推荐，鼓励真实记录而不是夸大效率收益。' },
];

export function calculateTimeBudget(state) {
  const active = state.items.filter(item => item.status !== 'published' && !item.archived);
  const usedMinutes = active.reduce((sum, item) => sum + item.estimatedMinutes, 0);
  const totalMinutes = state.profile.weeklyHours * 60;
  const remainingMinutes = Math.max(0, totalMinutes - usedMinutes);
  return { totalMinutes, usedMinutes, remainingMinutes, activeCount: active.length };
}

function plan(state, body, { maxItems = 500, maxEvents = 300 } = {}) {
  if (Array.isArray(body.items)) {
    if (!body.items.length || body.items.length > 5) fail('一次最多采纳 1 到 5 个选题。');
    const sourcesSet = new Set(state.sources.map(s => s.id));
    const candidates = body.items.map((item, idx) => {
      if (!item || typeof item !== 'object') fail(`第 ${idx + 1} 个选题格式无效。`);
      const title = text(item.title, `第 ${idx + 1} 个选题标题`, 200);
      if (state.items.some(existing => existing.title === title)) {
        fail(`选题「${title}」已存在，请勿重复添加。`);
      }
      const angle = text(item.angle, `选题「${title}」的内容角度`, 2000);
      const reason = text(item.reason, `选题「${title}」的规划理由`, 2000);
      const estimatedMinutes = integer(item.estimatedMinutes ?? 40, `选题「${title}」预估用时`, 20, 180);
      const sourceIds = Array.isArray(item.sourceIds) ? item.sourceIds : [];
      if (!sourceIds.every(sourceId => sourcesSet.has(sourceId))) {
        fail(`选题「${title}」引用的资料不存在。`);
      }
      return {
        id: id(), title, angle, reason, estimatedMinutes, status: 'idea', body: '',
        sourceIds: [...new Set(sourceIds)], revision: 0, review: null, publishedUrl: null,
        publishedAt: null, metrics: null, archived: false, createdAt: now(), updatedAt: now(),
      };
    });
    if (state.items.length + candidates.length > maxItems) fail(`当前工作台最多保留 ${maxItems} 条内容，请先导出备份或清理历史。`);
    state.items.push(...candidates);
    event(state, 'plan', `已采纳 ${candidates.length} 个规划选题。`, maxEvents);
    return;
  }
  const count = integer(body.count ?? 3, '选题数量', 1, 5);
  if (state.items.length + count > maxItems) fail(`当前工作台最多保留 ${maxItems} 条内容，请先导出备份或清理历史。`);
  const available = ideas.filter(idea => !state.items.some(item => item.title === idea.title));
  if (available.length < count) fail(`内置模板只剩 ${available.length} 个未使用选题，请减少数量。更多选题需要后续接入 AI。`);
  const created = available.slice(0, count).map(idea => ({
    id: id(), ...idea, estimatedMinutes: 40, status: 'idea', body: '', sourceIds: [], revision: 0,
    review: null, publishedUrl: null, publishedAt: null, metrics: null, archived: false, createdAt: now(), updatedAt: now(),
  }));
  state.items.push(...created);
  event(state, 'plan', `用内置模板创建了 ${created.length} 个选题。`, maxEvents);
}

function review(state, item, maxEvents = 300) {
  if (item.status === 'published') fail('已发布内容不可重新审核。');
  const checks = [];
  if (!item.title.trim() || !item.body.trim()) checks.push({ level: 'blocker', message: '标题和正文不能为空。' });
  if (/\[待补充[：:]/.test(item.body)) checks.push({ level: 'blocker', message: '正文仍有“[待补充：…]”占位内容，请写成真实内容后再确认。' });
  if (item.body.length > 0 && item.body.length < 80) checks.push({ level: 'warning', message: '正文较短，请确认是否讲清问题、步骤和适用范围。' });
  if (/(100[%％]|保证|稳赚|全网第一|永久免费|完全免费|零风险)/.test(`${item.title}\n${item.body}`)) {
    checks.push({ level: 'warning', message: '发现可能夸大或需证据支持的用语，请逐一核实。这不是平台完整合规检测。' });
  }
  if (!item.sourceIds.length) checks.push({ level: 'warning', message: '没有关联参考资料，请自行核实事实依据。' });
  const builtin = item.sourceIds.some(sourceId => state.sources.find(source => source.id === sourceId)?.kind === 'builtin');
  if (builtin) checks.push({ level: 'warning', message: '引用了内置演示资料，不是外部权威证据；正式发布前请替换或自行验证。' });
  if (item.ai?.groundedness === 'weak' || item.ai?.groundedness === 'ungrounded' || item.ai?.evidence?.grade === 'weak') {
    checks.push({ level: 'warning', message: '本稿是在「资料依据偏弱」情况下经确认生成的弱依据草稿，存在较多通用表述或未充分佐证的内容，发布前请务必逐条人工核实事实与数据。' });
  }
  if (!checks.some(check => check.level === 'blocker')) checks.push({ level: 'pass', message: '基础完整性检查通过；不代表事实、版权或平台审核通过。' });
  const normalizeText = value => String(value || '').replace(/\s+/g, '');
  const citations = Array.isArray(item.ai?.citations) ? item.ai.citations : [];
  if (citations.length) {
    const refPool = item.sourceIds.length ? state.sources.filter(s => item.sourceIds.includes(s.id)) : state.sources;
    const haystack = normalizeText(refPool.map(s => `${s.title}${s.content}`).join(''));
    const mismatched = citations.filter(c => {
      const q = normalizeText(c?.quote);
      return q.length >= 2 && !haystack.includes(q);
    });
    if (mismatched.length) {
      const sample = String(mismatched[0].quote || '').slice(0, 24);
      checks.push({ level: 'warning', message: `引用原文核对异常：有 ${mismatched.length} 条引文（如“${sample}”）未能在关联资料原文中找到精确原句，请发布前手工比对核实。` });
    } else {
      checks.push({ level: 'pass', message: '本地引用原文核对通过：AI 列出的引文摘录均存在于知识库原文中。' });
    }
  }
  for (const caution of item.ai?.cautions ?? []) checks.push({ level: 'warning', message: caution });
  const bodyPoints = Array.from(item.body).length;
  const conciseMode = /极简|短卡|每日一题/.test(`${state.profile.positioning}\n${state.profile.tone}\n${state.profile.writingRules || ''}`);
  if (item.ai) {
    if (!conciseMode && bodyPoints < 300) {
      checks.push({ level: 'warning', message: `当前 AI 草稿正文为 ${bodyPoints} 个字符（按码点计），严重短于本次起草目标 400—650 字，缺少充分的步骤展开，请人工补充。` });
    } else if (!conciseMode && bodyPoints < 400) {
      checks.push({ level: 'warning', message: `当前 AI 草稿正文为 ${bodyPoints} 个字符（按码点计），略低于本次起草目标 400—650 字，建议补充具体操作细节或使用注意。` });
    } else if (bodyPoints > 650) {
      checks.push({ level: 'warning', message: `当前 AI 草稿正文为 ${bodyPoints} 个字符（按码点计），超出本次起草目标 400—650 字，建议精简冗余表述。` });
    }
  }
  checks.push({ level: 'warning', message: '本次检查只运行本地文字规则，未调用 AI 核查，也未联网核查；请人工核实内容并按平台要求标注 AI 使用情况。' });
  item.review = { revision: item.revision, checks, createdAt: now() };
  item.status = 'reviewed';
  event(state, 'review', `「${item.title}」完成本地规则检查：${checks.filter(check => check.level === 'blocker').length} 个待修复项。`, maxEvents);
}

function optionalInteger(value, label, min, max) {
  if (value === undefined || value === null || value === '') return null;
  return integer(value, label, min, max);
}
function optionalUnitFloat(value, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    fail(`${label}须为 0 到 1 之间的小数。`);
  }
  return Math.round(value * 1_000_000) / 1_000_000;
}
function optionalIsoDate(value, label = '发布时间') {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') fail(`${label}格式无效。`);
  const clean = value.trim();
  if (!clean) return null;
  const ts = Date.parse(clean);
  if (!Number.isFinite(ts)) fail(`${label}不是有效时间。`);
  return new Date(ts).toISOString();
}
export function beijingDayKey(iso = now()) {
  const ms = Date.parse(iso);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + 8 * 3600_000).toISOString().slice(0, 10);
}
function buildMetricsSnapshot(body, existingMetrics = null, defaultSource = 'manual') {
  const source = ['manual', 'xiaohongshu_export', 'table_paste'].includes(body.source)
    ? body.source
    : defaultSource;
  const recordedAt = now();
  const resolveOpt = (key, parser, ...args) => (
    own(body, key) ? parser(body[key], ...args) : (existingMetrics?.[key] ?? null)
  );
  const core = {
    views: integer(body.views, '浏览量', 0, 1_000_000_000),
    likes: integer(body.likes, '点赞数', 0, 1_000_000_000),
    comments: integer(body.comments, '评论数', 0, 1_000_000_000),
    saves: integer(body.saves, '收藏数', 0, 1_000_000_000),
    impressions: resolveOpt('impressions', optionalInteger, '曝光量', 0, 1_000_000_000),
    coverCtr: resolveOpt('coverCtr', optionalUnitFloat, '封面点击率'),
    shares: resolveOpt('shares', optionalInteger, '分享数', 0, 1_000_000_000),
    newFollowers: resolveOpt('newFollowers', optionalInteger, '涨粉数', 0, 1_000_000_000),
    avgWatchSeconds: resolveOpt('avgWatchSeconds', optionalInteger, '人均观看时长', 0, 86400),
    danmaku: resolveOpt('danmaku', optionalInteger, '弹幕数', 0, 1_000_000_000),
    source,
  };
  const cleanFormat = own(body, 'noteFormat')
    ? (text(body.noteFormat ?? '', '体裁', 30, false) || null)
    : (existingMetrics?.noteFormat ?? null);

  // 同一个北京时间自然日重复录入时直接覆盖当天快照，防止历史趋势序列和累计口径混淆。
  const dayKey = beijingDayKey(recordedAt);
  let history = Array.isArray(existingMetrics?.history)
    ? existingMetrics.history.map(entry => ({ ...entry }))
    : [];
  if (!history.length && existingMetrics && Number.isSafeInteger(existingMetrics.views)) {
    const prevDate = beijingDayKey(existingMetrics.recordedAt);
    if (prevDate !== dayKey) {
      history.push({
        date: prevDate,
        recordedAt: existingMetrics.recordedAt,
        views: existingMetrics.views,
        likes: existingMetrics.likes,
        comments: existingMetrics.comments,
        saves: existingMetrics.saves,
        impressions: existingMetrics.impressions ?? null,
        coverCtr: existingMetrics.coverCtr ?? null,
        shares: existingMetrics.shares ?? null,
        newFollowers: existingMetrics.newFollowers ?? null,
        avgWatchSeconds: existingMetrics.avgWatchSeconds ?? null,
        danmaku: existingMetrics.danmaku ?? null,
        source: existingMetrics.source || 'manual',
      });
    }
  }
  const daySnapshot = { date: dayKey, recordedAt, ...core };
  const idx = history.findIndex(entry => entry.date === dayKey);
  if (idx >= 0) history[idx] = daySnapshot;
  else history.push(daySnapshot);
  history.sort((a, b) => a.date.localeCompare(b.date));
  history = history.slice(-90);

  return {
    ...core,
    noteFormat: cleanFormat,
    recordedAt,
    history,
  };
}

function editProfile(state, body, maxEvents = 300) {
  const limits = { name: 80, audience: 300, positioning: 600, tone: 300, goal: 600 };
  for (const [key, max] of Object.entries(limits)) {
    if (own(body, key)) state.profile[key] = text(body[key], '账号资料', max);
  }
  if (own(body, 'platform')) state.profile.platform = validatePlatformList(body.platform);
  if (own(body, 'writingRules')) state.profile.writingRules = text(body.writingRules, '写作要求与禁忌', 600, false);
  if (own(body, 'weeklyHours')) state.profile.weeklyHours = integer(body.weeklyHours, '每周投入小时数', 1, 40);
  event(state, 'profile', '账号人设底稿已更新。已有草稿不会被覆盖。', maxEvents);
}

function importMetricsBatch(state, body, { maxItems = 500, maxEvents = 300 } = {}) {
  const sourceKind = ['xiaohongshu_export', 'table_paste'].includes(body.sourceKind)
    ? body.sourceKind
    : 'xiaohongshu_export';
  const updates = body.updates === undefined ? [] : body.updates;
  const createExternal = body.createExternal === undefined ? [] : body.createExternal;
  if (!Array.isArray(updates) || !Array.isArray(createExternal)) {
    fail('导入请求中的更新列表或外部记录列表格式无效。');
  }
  if (!updates.length && !createExternal.length) {
    fail('请至少勾选一条需要导入的笔记数据。');
  }
  if (updates.length > 500 || createExternal.length > 500) {
    fail('单次批量导入最多处理 500 条更新与 500 条新增记录。');
  }
  if (state.items.length + createExternal.length > maxItems) {
    fail(`当前条目加新增外部记录会超过 ${maxItems} 条上限，请清理归档或分批导入。`);
  }

  const seenIds = new Set();
  for (const entry of updates) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('更新条目格式无效。');
    const itemId = text(entry.itemId, '目标条目编号', 100);
    if (seenIds.has(itemId)) fail('同一次导入包含重复的目标条目，请合并后再试。');
    seenIds.add(itemId);
    const item = state.items.find(row => row.id === itemId && !row.archived);
    if (!item) fail(`找不到对应的活跃内容（${itemId}）。`, 404);
    if (!['published', 'approved'].includes(item.status)) {
      fail(`「${item.title}」尚未完成检查与人工确认（当前：${item.status}），请先在创作空间审核确认，或改导入为外部历史记录。`);
    }
    if (item.status === 'approved') {
      if (item.review?.revision !== item.revision || item.review.checks.some(c => c.level === 'blocker')) {
        fail(`「${item.title}」的审核已失效或存在阻断项，请重新检查确认后再导入。`);
      }
      item.status = 'published';
      item.publishedUrl = item.publishedUrl ?? null;
      item.publishedAt = optionalIsoDate(entry.publishedAt, '首次发布时间') || item.publishedAt || now();
    }
    const nextMetrics = buildMetricsSnapshot(entry, item.metrics, sourceKind);
    item.metrics = nextMetrics;
    if (nextMetrics.noteFormat) item.noteFormat = nextMetrics.noteFormat;
    if (entry.bindPublishedTitle === true && typeof entry.title === 'string') {
      const boundTitle = text(entry.title, '笔记标题', 200, false);
      if (boundTitle && boundTitle !== item.title) {
        item.publishedTitle = boundTitle;
      }
    }
    item.updatedAt = now();
  }

  for (const entry of createExternal) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('外部记录条目格式无效。');
    const title = text(entry.title, '笔记标题', 200);
    const publishedAt = optionalIsoDate(entry.publishedAt, '首次发布时间') || now();
    const noteFormat = text(entry.noteFormat ?? '', '体裁', 30, false) || null;
    const metrics = buildMetricsSnapshot({ ...entry, noteFormat: noteFormat || '' }, null, sourceKind);
    const ts = now();
    state.items.push({
      id: id(),
      externalRecord: true,
      noteFormat,
      title,
      body: '',
      angle: '外部平台发布记录（由小红书数据表导入）',
      reason: '补充全量平台发布样本用于漏斗与复盘分析（非本工作台起草/审核稿件）',
      estimatedMinutes: 15,
      status: 'published',
      revision: 1,
      review: null,
      sourceIds: [],
      createdAt: publishedAt,
      updatedAt: ts,
      publishedUrl: null,
      publishedAt,
      metrics,
    });
  }

  const parts = [];
  if (updates.length) parts.push(`更新 ${updates.length} 条已有已发布笔记`);
  if (createExternal.length) parts.push(`新增 ${createExternal.length} 条外部历史发布记录`);
  event(state, 'metrics_import', `已批量导入小红书数据（${parts.join('，')}；累计快照按自然日覆盖，不重复累加）。`, maxEvents);
}

export function mutate(original, method, path, body = {}, options = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('请求内容必须是一个对象。');
  const maxSources = Number.isSafeInteger(options.maxSources) ? options.maxSources : 100;
  const maxItems = Number.isSafeInteger(options.maxItems) ? options.maxItems : 500;
  const maxEvents = Number.isSafeInteger(options.maxEvents) ? options.maxEvents : 300;
  const state = structuredClone(original);
  if (method === 'POST' && path === '/api/profile') editProfile(state, body, maxEvents);
  else if (method === 'POST' && path === '/api/plan') plan(state, body, { maxItems, maxEvents });
  else if (method === 'POST' && path === '/api/report/import-apply') importMetricsBatch(state, body, { maxItems, maxEvents });
  else if (method === 'POST' && path === '/api/sources') {
    if (state.sources.length >= maxSources) fail(`最多保留 ${maxSources} 份参考资料。`);
    const allowedTypes = ['text', 'video_transcript', 'manual_post', 'image_ocr'];
    const sourceType = own(body, 'sourceType') && allowedTypes.includes(body.sourceType) ? body.sourceType : 'text';
    const source = {
      id: id(),
      title: text(body.title, '资料标题', 200),
      content: text(body.content, '资料正文', 20000),
      url: webUrl(body.url ?? ''),
      sourceType,
      kind: 'user',
      createdAt: now()
    };
    state.sources.push(source);
    const typeLabels = { video_transcript: '短视频台词', manual_post: '历史笔记' };
    const label = typeLabels[sourceType] || '资料';
    event(state, 'source', `已保存${label}「${source.title}」。链接仅作来源记录，不会自动抓取。`, maxEvents);
  } else if (method === 'POST' && path === '/api/playbook') {
    if (!Array.isArray(state.playbook)) state.playbook = [];
    if (state.playbook.length >= MAX_PLAYBOOK_TOTAL) {
      fail(`经验卡最多保存 ${MAX_PLAYBOOK_TOTAL} 条，请先删除不需要的旧经验。`);
    }
    const rule = text(body.rule, '经验规则', 120);
    if (state.playbook.some(entry => entry.rule === rule)) {
      fail('这条经验已经保存过了，无需重复添加。');
    }
    const evidence = own(body, 'evidence') && body.evidence !== null
      ? text(body.evidence, '依据说明', 160, false)
      : '';
    const scope = normalizePlaybookScope(body.scope);
    if (own(body, 'enabled') && typeof body.enabled !== 'boolean') fail('启用状态必须是布尔值。');
    const enabled = body.enabled === undefined ? true : body.enabled;
    if (enabled && state.playbook.filter(entry => entry.enabled).length >= MAX_PLAYBOOK_ENABLED) {
      fail(`当前最多同时启用 ${MAX_PLAYBOOK_ENABLED} 条经验卡，以免挤占资料正文预算；请先停用一条旧经验。`);
    }
    const ts = now();
    state.playbook.unshift({ id: id(), rule, scope, evidence, enabled, createdAt: ts, updatedAt: ts });
    event(state, 'playbook', `已采纳账号经验卡：「${rule}」。`, maxEvents);
  } else if (method === 'POST' && path === '/api/report/diagnoses') {
    if (!Array.isArray(state.diagnoses)) state.diagnoses = [];
    const sourcesSet = new Set(state.sources.map(s => s.id));
    const record = buildDiagnosisRecord(body, sourcesSet);
    state.diagnoses.unshift(record);
    state.diagnoses = state.diagnoses.slice(0, MAX_DIAGNOSES);
    event(state, 'diagnose', `已完成 AI 诊断（基于 ${record.measuredCount} 篇已发布数据），结果已保留在最近记录中。`, maxEvents);
  } else {
    const sourceMatch = path.match(/^\/api\/sources\/([^/]+)$/);
    const playbookMatch = path.match(/^\/api\/playbook\/([^/]+)$/);
    const diagnosisMatch = path.match(/^\/api\/report\/diagnoses\/([^/]+)$/);
    const itemMatch = path.match(/^\/api\/items\/([^/]+)(?:\/(review|approve|publish|published-title|sources|metrics|archive|unarchive|restore-version))?$/);
    if (method === 'DELETE' && sourceMatch) {
      const source = state.sources.find(entry => entry.id === sourceMatch[1]);
      if (!source) fail('资料不存在。', 404);
      if (state.items.some(item => item.sourceIds.includes(source.id))) fail('该资料已被内容引用，不能删除。');
      state.sources = state.sources.filter(entry => entry.id !== source.id);
      event(state, 'source', `已删除资料「${source.title}」。`, maxEvents);
    } else if (method === 'PATCH' && sourceMatch) {
      const source = state.sources.find(entry => entry.id === sourceMatch[1]);
      if (!source) fail('资料不存在。', 404);
      if (source.kind === 'builtin') fail('内置示例资料不能直接修改，你可以新建一份自己的资料。');
      if (!own(body, 'title') && !own(body, 'content')) {
        fail('没有提交需要修改的资料标题或正文。');
      }
      if (own(body, 'title')) source.title = text(body.title, '资料标题', 200);
      if (own(body, 'content')) source.content = text(body.content, '资料正文', 20000);
      event(state, 'source', `已修改资料「${source.title}」。`, maxEvents);
    } else if (playbookMatch && method === 'PATCH') {
      if (!Array.isArray(state.playbook)) state.playbook = [];
      const entry = state.playbook.find(p => p.id === playbookMatch[1]);
      if (!entry) fail('找不到这条经验卡。', 404);
      if (!own(body, 'rule') && !own(body, 'evidence') && !own(body, 'scope') && !own(body, 'enabled')) {
        fail('没有提交需要修改的经验卡内容。');
      }
      if (own(body, 'rule')) {
        const nextRule = text(body.rule, '经验规则', 120);
        if (state.playbook.some(p => p.id !== entry.id && p.rule === nextRule)) {
          fail('已存在相同内容的操作经验卡。');
        }
        entry.rule = nextRule;
      }
      if (own(body, 'evidence')) {
        entry.evidence = body.evidence === null ? '' : text(body.evidence, '依据说明', 160, false);
      }
      if (own(body, 'scope')) {
        entry.scope = normalizePlaybookScope(body.scope);
      }
      if (own(body, 'enabled')) {
        if (typeof body.enabled !== 'boolean') fail('启用状态必须是布尔值。');
        if (body.enabled && !entry.enabled && state.playbook.filter(p => p.enabled).length >= MAX_PLAYBOOK_ENABLED) {
          fail(`当前最多同时启用 ${MAX_PLAYBOOK_ENABLED} 条经验卡，请先停用一条旧经验。`);
        }
        entry.enabled = body.enabled;
      }
      entry.updatedAt = now();
      event(state, 'playbook', `已更新经验卡「${entry.rule}」${entry.enabled ? '' : '（已停用）'}。`, maxEvents);
    } else if (playbookMatch && method === 'DELETE') {
      if (!Array.isArray(state.playbook)) state.playbook = [];
      const entry = state.playbook.find(p => p.id === playbookMatch[1]);
      if (!entry) fail('找不到这条经验卡。', 404);
      state.playbook = state.playbook.filter(p => p.id !== entry.id);
      event(state, 'playbook', `已删除经验卡「${entry.rule}」。`, maxEvents);
    } else if (diagnosisMatch && method === 'DELETE') {
      if (!Array.isArray(state.diagnoses)) state.diagnoses = [];
      const entry = state.diagnoses.find(d => d.id === diagnosisMatch[1]);
      if (!entry) fail('找不到这条诊断记录。', 404);
      state.diagnoses = state.diagnoses.filter(d => d.id !== entry.id);
      event(state, 'diagnose', '已删除一条历史 AI 诊断记录。', maxEvents);
    } else if (method === 'DELETE' && itemMatch && !itemMatch[2]) {
      const item = state.items.find(entry => entry.id === itemMatch[1]);
      if (!item) fail('内容不存在。', 404);
      if (item.status === 'published') fail('已发布内容已计入发布历史与数据复盘，不能直接删除。');
      state.items = state.items.filter(entry => entry.id !== item.id);
      event(state, 'item_delete', `已删除选题「${item.title}」。`, maxEvents);
    } else if (itemMatch) {
      const item = state.items.find(entry => entry.id === itemMatch[1]);
      if (!item) fail('内容不存在。', 404);
      const action = itemMatch[2];
      if (method === 'PATCH' && !action) {
        if (item.status === 'published') fail('已发布内容不能编辑，请保留发布时版本。');
        if (!own(body, 'title') && !own(body, 'body')) fail('没有提交需要修改的内容。');
        // 多页面同时编辑时，用页面看到的修订号做乐观并发校验，避免后保存者静默覆盖别人。
        if (own(body, 'expectedRevision')) {
          if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) fail('版本号无效。');
          if (body.expectedRevision !== item.revision) {
            fail(`这条内容已在其他页面被修改（服务器当前为第 ${item.revision} 版）。本次保存未生效，请刷新查看最新版本后合并你的修改，避免覆盖。`, 409);
          }
        }
        const versionSource = own(body, 'versionSource') && ['manual', 'ai-draft', 'ai-refine'].includes(body.versionSource)
          ? body.versionSource
          : 'manual';
        const versionNote = own(body, 'versionNote') && typeof body.versionNote === 'string'
          ? body.versionNote.trim().slice(0, 160)
          : '';
        const nextTitle = own(body, 'title') ? text(body.title, '标题', 200) : item.title;
        const nextBody = own(body, 'body') ? text(body.body, '正文', 20000, false) : item.body;
        if (item.body.trim() && (nextTitle !== item.title || nextBody !== item.body)) {
          if (!Array.isArray(item.versions)) item.versions = [];
          const newest = item.versions[0];
          if (!newest || newest.title !== item.title || newest.body !== item.body) {
            item.versions.unshift({
              id: id(),
              revision: item.revision,
              title: item.title,
              body: item.body,
              source: versionSource,
              note: versionNote,
              savedAt: now(),
            });
            item.versions = item.versions.slice(0, 10);
          }
        }
        item.title = nextTitle;
        item.body = nextBody;
        item.revision += 1;
        item.review = null;
        item.status = 'draft';
        event(state, 'edit', `「${item.title}」保存为第 ${item.revision} 版，需重新检查与确认。`, maxEvents);
      } else if (method === 'PATCH' && action === 'sources') {
        if (item.status === 'published') fail('已发布内容不能更改绑定资料，请保留发布时记录。');
        if (own(body, 'expectedRevision')) {
          if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) fail('版本号无效。');
          if (body.expectedRevision !== item.revision) {
            fail(`这条内容已在其他页面被修改（服务器当前为第 ${item.revision} 版），请刷新后再更换参考资料。`, 409);
          }
        }
        if (!Array.isArray(body.sourceIds) || body.sourceIds.length > 10) fail('绑定资料列表无效（最多关联 10 份）。');
        const sourcesSet = new Set(state.sources.map(s => s.id));
        if (!body.sourceIds.every(sid => typeof sid === 'string' && sourcesSet.has(sid))) {
          fail('绑定的参考资料不存在。');
        }
        item.sourceIds = [...new Set(body.sourceIds)];
        item.revision += 1;
        if (item.status === 'reviewed' || item.status === 'approved') {
          item.review = null;
          item.status = item.body.trim() ? 'draft' : 'idea';
        }
        event(state, 'edit', `「${item.title}」已更新绑定的参考资料（共 ${item.sourceIds.length} 份）。`, maxEvents);
      } else if (method === 'POST' && action === 'restore-version') {
        if (item.status === 'published') fail('已发布内容不能恢复历史版本，请保留发布时版本。');
        if (own(body, 'expectedRevision')) {
          if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) fail('版本号无效。');
          if (body.expectedRevision !== item.revision) {
            fail(`这条内容已在其他页面被修改（服务器当前为第 ${item.revision} 版），请刷新后再恢复版本。`, 409);
          }
        }
        const versionId = text(body.versionId, '历史版本编号', 100);
        const target = Array.isArray(item.versions) ? item.versions.find(v => v.id === versionId) : null;
        if (!target) fail('找不到指定的草稿历史版本。', 404);
        if (item.body.trim() && (item.title !== target.title || item.body !== target.body)) {
          const newest = item.versions[0];
          if (!newest || newest.title !== item.title || newest.body !== item.body) {
            item.versions.unshift({
              id: id(),
              revision: item.revision,
              title: item.title,
              body: item.body,
              source: 'restore',
              note: `恢复到第 ${target.revision} 版前自动保留`,
              savedAt: now(),
            });
            item.versions = item.versions.slice(0, 10);
          }
        }
        item.title = target.title;
        item.body = target.body;
        item.revision += 1;
        item.review = null;
        item.status = 'draft';
        event(state, 'restore', `已将「${item.title}」恢复至历史第 ${target.revision} 版快照（当前升为第 ${item.revision} 版，需重新检查与确认）。`, maxEvents);
      } else if (method === 'POST' && action === 'review') review(state, item, maxEvents);
      else if (method === 'POST' && action === 'approve') {
        if (item.status !== 'reviewed' || item.review?.revision !== item.revision) fail('请先对当前版本运行内容检查。');
        if (item.review.checks.some(check => check.level === 'blocker')) fail('请先修复检查中的待修复项，再重新检查。');
        item.status = 'approved';
        event(state, 'approve', `用户已人工确认「${item.title}」第 ${item.revision} 版，尚未发布到平台。`, maxEvents);
      } else if (method === 'POST' && action === 'publish') {
        if (item.status !== 'approved') fail('请先完成检查并人工确认当前版本。');
        // 全链路统一为免填发布链接：发布不再接收或保存外链，仅保留列兼容
        item.publishedUrl = null;
        const rawPubTitle = own(body, 'publishedTitle') && body.publishedTitle !== null
          ? text(body.publishedTitle, '实际发布标题', 200, false)
          : '';
        item.publishedTitle = rawPubTitle && rawPubTitle !== item.title ? rawPubTitle : null;
        item.publishedAt = now();
        item.status = 'published';
        event(state, 'publish', `已标记「${item.publishedTitle || item.title}」为已发布；系统没有向平台发送内容。`, maxEvents);
      } else if (method === 'PATCH' && action === 'published-title') {
        if (item.status !== 'published') fail('仅已发布记录支持设置平台实际发布标题。');
        const nextPubTitle = text(body.publishedTitle ?? '', '平台实际发布标题', 200, false);
        item.publishedTitle = nextPubTitle && nextPubTitle !== item.title ? nextPubTitle : null;
        event(state, 'publish', `已更新「${item.title}」的平台发布标题别名${item.publishedTitle ? `为「${item.publishedTitle}」` : '（恢复与原草稿一致）'}。`, maxEvents);
      } else if (method === 'POST' && action === 'metrics') {
        if (item.status !== 'published') fail('请先登记发布，再录入表现数据。');
        const nextMetrics = buildMetricsSnapshot(body, item.metrics, 'manual');
        item.metrics = nextMetrics;
        if (nextMetrics.noteFormat) item.noteFormat = nextMetrics.noteFormat;
        event(state, 'metrics', `已保存「${item.title}」的手动录入数据（累计快照，覆盖上一次数值，不重复累加）。`, maxEvents);
      } else if (method === 'POST' && action === 'archive') {
        if (item.status === 'published') fail('已发布内容已归入发布历史，无需重复归档。');
        item.archived = true;
        event(state, 'archive', `已将「${item.title}」移入归档。`, maxEvents);
      } else if (method === 'POST' && action === 'unarchive') {
        item.archived = false;
        event(state, 'unarchive', `已将「${item.title}」移回活跃任务列表。`, maxEvents);
      } else fail('没有这个操作。', 404);
      item.updatedAt = now();
    } else fail('没有这个接口。', 404);
  }
  return state;
}

export function report(state) {
  const published = state.items.filter(item => item.status === 'published');
  const rows = published.filter(item => item.metrics).map(item => {
    const m = item.metrics;
    const { views, likes, comments, saves } = m;
    const interactions = likes + comments + saves;
    return {
      id: item.id,
      title: item.title,
      publishedTitle: item.publishedTitle ?? null,
      views,
      likes,
      comments,
      saves,
      interactions,
      rate: views > 0 ? interactions / views : null,
      impressions: m.impressions ?? null,
      coverCtr: m.coverCtr ?? null,
      shares: m.shares ?? null,
      newFollowers: m.newFollowers ?? null,
      avgWatchSeconds: m.avgWatchSeconds ?? null,
      danmaku: m.danmaku ?? null,
      noteFormat: item.noteFormat ?? m.noteFormat ?? null,
      externalRecord: Boolean(item.externalRecord),
      source: m.source || 'manual',
      publishedAt: item.publishedAt,
      recordedAt: m.recordedAt,
      snapshotCount: Array.isArray(m.history) && m.history.length ? m.history.length : 1,
    };
  });
  const totals = rows.reduce((sum, row) => {
    for (const key of ['views', 'likes', 'comments', 'saves']) sum[key] += row[key];
    return sum;
  }, { views: 0, likes: 0, comments: 0, saves: 0 });

  let impressions = 0;
  let impressionsCount = 0;
  let ctrSum = 0;
  let ctrMeasuredCount = 0;
  let shares = 0;
  let newFollowers = 0;
  let danmaku = 0;
  let watchSum = 0;
  let watchMeasuredCount = 0;
  for (const row of rows) {
    if (typeof row.impressions === 'number') {
      impressions += row.impressions;
      impressionsCount += 1;
    }
    if (typeof row.coverCtr === 'number') {
      ctrSum += row.coverCtr;
      ctrMeasuredCount += 1;
    }
    if (typeof row.shares === 'number') shares += row.shares;
    if (typeof row.newFollowers === 'number') newFollowers += row.newFollowers;
    if (typeof row.danmaku === 'number') danmaku += row.danmaku;
    if (typeof row.avgWatchSeconds === 'number') {
      watchSum += row.avgWatchSeconds;
      watchMeasuredCount += 1;
    }
  }
  const funnelTotals = {
    impressions,
    impressionsCount,
    avgCoverCtr: ctrMeasuredCount > 0 ? Math.round((ctrSum / ctrMeasuredCount) * 1_000_000) / 1_000_000 : null,
    ctrMeasuredCount,
    shares,
    newFollowers,
    danmaku,
    avgWatchSeconds: watchMeasuredCount > 0 ? Math.round(watchSum / watchMeasuredCount) : null,
    watchMeasuredCount,
  };

  const bestRow = rows.filter(row => row.views > 0).sort((a, b) => b.rate - a.rate || b.views - a.views)[0];
  const recommendations = [];
  if (!rows.length) recommendations.push('尚未录入已发布内容的数据。先手动发布并登记，再录入同一观察周期的数据；不要用虚构数字代替真实实验。');
  else {
    if (rows.length < 5) recommendations.push(`目前只有 ${rows.length} 条内容数据，样本不足，不能据此断言某种选题更有效。`);
    if (bestRow) recommendations.push(`在已录入内容中，「${bestRow.title}」的互动次数/浏览量比率最高。建议检查它的选题与表达差异，再用新内容验证，不能推断因果。`);
    if (rows.some(row => row.views === 0 && row.interactions > 0)) recommendations.push('存在浏览量为 0、互动量却大于 0 的记录，请检查统计口径或录入数值；这类记录不计算互动率。');
    if (rows.some(row => row.rate > 1)) recommendations.push('部分互动率超过 100%。同一人可多次互动，此指标不是独立用户占比；也请检查录入口径。');
    if (!bestRow) recommendations.push('当前浏览量均为 0，无法计算互动率，请等待有效数据。');
    if (impressionsCount > 0 && funnelTotals.avgCoverCtr !== null) {
      recommendations.push(`已记录 ${impressionsCount} 条曝光与 ${ctrMeasuredCount} 条封面点击率（平均 ${(funnelTotals.avgCoverCtr * 100).toFixed(1)}%），可结合下方 AI 漏斗诊断定位曝光或点击环节瓶颈。`);
    }
  }
  recommendations.push('请比较发布后相同时间长度的数据。这里是本地统计与规则提示，不是 AI 分析；不代表平台实时数据，也不能保证涨粉。');
  return {
    publishedCount: published.length, measuredCount: rows.length, totals, funnelTotals,
    interactionRate: totals.views > 0 ? (totals.likes + totals.comments + totals.saves) / totals.views : null,
    best: bestRow ? { id: bestRow.id, title: bestRow.title, views: bestRow.views, interactions: bestRow.interactions, rate: bestRow.rate } : null,
    recommendations, rows,
  };
}
