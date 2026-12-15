import { packDraftContext, retrieveChunks, termsOf, extractFocusSignals } from './workflow-rag.mjs';

export const EVIDENCE_SOURCE_TYPES = Object.freeze({
  KNOWLEDGE: 'knowledge',
  PUBLISHED: 'published',
});

// 基于 evaluation/thesis-benchmark-cases.json（16 例）与 test/fixtures/content-cases.json（8 例）
// 零费用基线标定的 CRAG 式本地检索分级阈值；支持单测或评测覆盖。
export const EVIDENCE_THRESHOLDS = Object.freeze({
  // 大库长句高分通道（避免超长 angle 稀释覆盖率）
  strongMinScore: 7.0,
  strongMinCoverage: 0.15,
  strongMinMatchedTerms: 10,
  // 尺度无关高覆盖率通道（适配 1～3 份小资料库，避免 BM25 IDF 随文档数坍缩误判）
  highCoverageStrong: 0.20,
  highCoverageMinMatched: 3,
  boundHighCoverageStrong: 0.18,
  shortQueryMaxTerms: 4,
  shortQueryMinCoverage: 0.5,
  shortTitleMaxTerms: 3,
  shortTitleMinCoverage: 0.66,
  boundStrongMinScore: 4.5,
  boundStrongMinCoverage: 0.12,
  boundStrongMinMatchedTerms: 4,
  planFocusStrongMinScore: 4.5,
  planFocusStrongMinCoverage: 0.16,
  planFocusStrongMinMatchedTerms: 6,
  diagnoseTopicStrongMinScore: 4.5,
  diagnoseTopicStrongMinCoverage: 0.14,
  diagnoseTopicStrongMinMatchedTerms: 5,
});

const GENERIC_MISSING_STOPWORDS = new Set([
  '怎么', '如何', '什么', '是否', '可以', '为什么', '哪里', '多少', '一个', '几个',
  '这个', '那个', '我们', '自己', '内容', '资料', '选题', '文章', '笔记', '问题',
  '建议', '对比', '实测', '要点', '方法', '步骤', '指南', '合集', '整理', '解析',
  '值得', '需要', '适合', '帮助', '读者', '围绕', '结合', '说明', '给出', '分享',
]);

function normalizeQueries(queries) {
  const list = Array.isArray(queries) ? queries : [queries];
  const deduped = [];
  for (const q of list) {
    const clean = String(q || '').trim();
    if (clean && !deduped.includes(clean)) deduped.push(clean);
  }
  return deduped;
}

function pickMissingTerms(focusSignals, combinedLower, limit = 6) {
  const out = [];
  const seen = new Set();
  for (const signal of focusSignals) {
    const clean = String(signal || '').trim();
    const low = clean.toLowerCase();
    if (!clean || clean.length < 2 || seen.has(low) || GENERIC_MISSING_STOPWORDS.has(clean)) continue;
    if (combinedLower.includes(low)) continue;
    seen.add(low);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

function buildGradeReason({ grade, purpose, matchedCount, totalTerms, termCoverage, topScore, missingTerms, hasBoundSources }) {
  const pct = Math.round(termCoverage * 100);
  const scoreStr = topScore.toFixed(1);
  if (grade === 'none') {
    if (purpose === 'plan') return '当前知识库中未检索到与该选题方向相关的参考资料。';
    if (purpose === 'diagnose') return '当前知识库中暂无与该新选题直接对应的参考资料。';
    return '当前知识库中未找到与本选题相关的参考片段。';
  }
  if (grade === 'strong') {
    const prefix = hasBoundSources ? '已绑定资料与选题匹配良好' : '知识库依据充分';
    return `${prefix}（命中 ${matchedCount}/${Math.max(1, totalTerms)} 个词，覆盖率 ${pct}%，最高相关度 ${scoreStr}）。`;
  }
  const missingHint = missingTerms.length
    ? `；可能缺少与「${missingTerms.slice(0, 4).join('、')}」直接相关的具体依据`
    : '';
  const prefix = hasBoundSources ? '已绑定资料与当前选题关键词重合偏弱' : '知识库只找到弱相关片段';
  return `${prefix}（命中 ${matchedCount}/${Math.max(1, totalTerms)} 个词，覆盖率 ${pct}%，最高相关度 ${scoreStr}）${missingHint}。`;
}

/**
 * 统一实时依据包构建器（零外部依赖、零模型调用）。
 * 复用 workflow-rag.mjs 的 packDraftContext 与 retrieveChunks，不重写 BM25 或父子切片；
 * 返回带统一编号（E1..En）、来源类型（knowledge/published）、打分覆盖率与三档分级（strong/weak/none）的依据包。
 */
export function buildEvidencePack(sources, queries, options = {}) {
  const {
    purpose = 'draft',
    boundSources = [],
    subjectText = '',
    sourceType = EVIDENCE_SOURCE_TYPES.KNOWLEDGE,
    thresholds: customThresholds = null,
  } = options;

  const t = customThresholds ? { ...EVIDENCE_THRESHOLDS, ...customThresholds } : EVIDENCE_THRESHOLDS;
  const safeSources = Array.isArray(sources) ? sources : [];
  const safeBound = Array.isArray(boundSources) ? boundSources.filter(Boolean) : [];
  const normalizedQueries = normalizeQueries(queries);
  const evalText = [subjectText, ...normalizedQueries].filter(Boolean).join(' ').trim();
  const allTerms = termsOf(evalText);
  const focusSignals = extractFocusSignals(evalText);

  if (!safeSources.length || (!normalizedQueries.length && !safeBound.length)) {
    const missingTerms = pickMissingTerms(focusSignals, '', 6);
    return {
      purpose,
      sourceType,
      grade: 'none',
      topScore: 0,
      termCoverage: 0,
      signalCoverage: 0,
      matchedTerms: [],
      missingTerms,
      totalTerms: allTerms.length,
      hasBoundSources: safeBound.length > 0,
      reason: buildGradeReason({
        grade: 'none',
        purpose,
        matchedCount: 0,
        totalTerms: allTerms.length,
        termCoverage: 0,
        topScore: 0,
        missingTerms,
        hasBoundSources: safeBound.length > 0,
      }),
      items: [],
      selected: [],
      selectedChunks: [],
    };
  }

  const { selected, selectedChunks } = packDraftContext(safeSources, safeBound, normalizedQueries);
  const selectedIds = new Set(selected.map(s => s.id));
  // 在全库上计算 BM25 分数以保持稳定的 IDF 尺度，再映射回入选资料，避免小范围 allowedSourceIds 导致 IDF 坍缩
  const lexicalChunks = normalizedQueries.length
    ? retrieveChunks(safeSources, normalizedQueries, {
      topK: Math.max(8, selectedChunks.length * 2),
      parentSize: 550,
      expandParent: true,
    }).filter(chunk => selectedIds.has(chunk.sourceId))
    : [];

  const lexicalScoreByChunkId = new Map();
  const lexicalScoreBySourceId = new Map();
  for (const chunk of lexicalChunks) {
    const score = Number(chunk.score) || 0;
    lexicalScoreByChunkId.set(chunk.chunkId, Math.max(lexicalScoreByChunkId.get(chunk.chunkId) || 0, score));
    lexicalScoreBySourceId.set(chunk.sourceId, Math.max(lexicalScoreBySourceId.get(chunk.sourceId) || 0, score));
  }

  const sourceMap = new Map(safeSources.map(s => [s.id, s]));
  const items = selectedChunks.map((chunk, idx) => {
    const source = sourceMap.get(chunk.sourceId);
    const score = lexicalScoreByChunkId.get(chunk.chunkId) ?? 0;
    const entryLower = `${chunk.sourceTitle || ''} ${chunk.text || ''}`.toLowerCase();
    const entryMatched = allTerms.filter(term => entryLower.includes(term));
    const entryCov = allTerms.length ? entryMatched.length / allTerms.length : 0;
    return {
      id: `E${idx + 1}`,
      chunkId: chunk.chunkId,
      sourceId: chunk.sourceId,
      sourceTitle: chunk.sourceTitle,
      sourceType,
      sourceKind: source?.kind || 'user',
      score: Number(score.toFixed(2)),
      termCoverage: Number(entryCov.toFixed(3)),
      matchedTerms: entryMatched.slice(0, 8),
      snippet: String(chunk.text || '').replace(/\s+/g, ' ').trim().slice(0, 260),
      text: chunk.text,
    };
  });

  // 同时纳入 selected 摘录与切片文本来评估词覆盖率，避免有效片段刚好在摘录中却被切片截断导致误判
  const combinedLower = [
    ...selected.map(s => `${s.title || ''} ${s.excerpt || ''}`),
    ...items.map(it => `${it.sourceTitle || ''} ${it.text || ''}`),
  ].join('\n').toLowerCase();

  const matchedTerms = allTerms.filter(term => combinedLower.includes(term));
  const termCoverage = allTerms.length ? matchedTerms.length / allTerms.length : 0;
  const titleSeed = String(subjectText || normalizedQueries[0] || '').trim();
  const titleTerms = termsOf(titleSeed);
  const matchedTitleTerms = titleTerms.filter(term => combinedLower.includes(term));
  const titleTermCoverage = titleTerms.length ? matchedTitleTerms.length / titleTerms.length : 0;
  const matchedSignals = focusSignals.filter(sig => combinedLower.includes(sig.toLowerCase()));
  const signalCoverage = focusSignals.length ? matchedSignals.length / focusSignals.length : 0;
  const missingTerms = pickMissingTerms(focusSignals, combinedLower, 6);

  const topChunkScore = items.reduce((max, it) => Math.max(max, it.score), 0);
  const topLexicalSourceScore = [...lexicalScoreBySourceId.values()].reduce((max, s) => Math.max(max, s), 0);
  const topScore = Number(Math.max(topChunkScore, topLexicalSourceScore).toFixed(2));
  const hasBoundSources = safeBound.length > 0;

  let grade = 'none';
  if (selected.length > 0 && items.length > 0) {
    const isShortQueryHit = allTerms.length > 0
      && allTerms.length <= t.shortQueryMaxTerms
      && termCoverage >= t.shortQueryMinCoverage
      && (topScore > 0 || matchedTerms.length >= 1);
    const isShortTitleHit = titleTerms.length > 0
      && titleTerms.length <= t.shortTitleMaxTerms
      && titleTermCoverage >= t.shortTitleMinCoverage
      && (topScore > 0 || matchedTitleTerms.length >= 1);
    const highCovThreshold = (hasBoundSources || purpose === 'diagnose')
      ? t.boundHighCoverageStrong
      : t.highCoverageStrong;
    const isHighCoverageHit = termCoverage >= highCovThreshold
      && matchedTerms.length >= t.highCoverageMinMatched
      && (topScore > 0 || hasBoundSources);

    if (isShortQueryHit || isShortTitleHit || isHighCoverageHit) {
      grade = 'strong';
    } else if (purpose === 'plan') {
      const effectivePlanCov = Math.max(termCoverage, signalCoverage);
      grade = (effectivePlanCov >= t.planFocusStrongMinCoverage && matchedTerms.length >= 2)
        || (topScore >= t.planFocusStrongMinScore && matchedTerms.length >= t.planFocusStrongMinMatchedTerms)
        ? 'strong'
        : 'weak';
    } else if (purpose === 'diagnose') {
      grade = (topScore >= t.diagnoseTopicStrongMinScore
        && (termCoverage >= t.diagnoseTopicStrongMinCoverage || matchedTerms.length >= t.diagnoseTopicStrongMinMatchedTerms))
        ? 'strong'
        : 'weak';
    } else if (hasBoundSources) {
      grade = (topScore >= t.boundStrongMinScore
        && (termCoverage >= t.boundStrongMinCoverage || matchedTerms.length >= t.boundStrongMinMatchedTerms))
        ? 'strong'
        : 'weak';
    } else {
      grade = (topScore >= t.strongMinScore
        && (termCoverage >= t.strongMinCoverage || matchedTerms.length >= t.strongMinMatchedTerms))
        ? 'strong'
        : 'weak';
    }
  }

  return {
    purpose,
    sourceType,
    grade,
    topScore,
    termCoverage: Number(termCoverage.toFixed(3)),
    signalCoverage: Number(signalCoverage.toFixed(3)),
    matchedTerms: matchedTerms.slice(0, 16),
    missingTerms,
    totalTerms: allTerms.length,
    hasBoundSources,
    reason: buildGradeReason({
      grade,
      purpose,
      matchedCount: matchedTerms.length,
      totalTerms: allTerms.length,
      termCoverage,
      topScore,
      missingTerms,
      hasBoundSources,
    }),
    items,
    selected,
    selectedChunks,
  };
}

/**
 * 裁剪为可持久化写入 item.ai.evidence 或返回前端展示的精简结构。
 */
export function summarizeEvidenceForPersistence(pack, { groundedness = null } = {}) {
  if (!pack || typeof pack !== 'object') return null;
  const resolvedGroundedness = groundedness
    || (pack.grade === 'strong' ? 'grounded' : (pack.grade === 'weak' ? 'weak' : 'ungrounded'));
  return {
    grade: pack.grade || 'none',
    groundedness: resolvedGroundedness,
    sourceType: pack.sourceType || EVIDENCE_SOURCE_TYPES.KNOWLEDGE,
    topScore: Number(pack.topScore || 0),
    termCoverage: Number(pack.termCoverage || 0),
    reason: String(pack.reason || ''),
    missingTerms: Array.isArray(pack.missingTerms) ? pack.missingTerms.slice(0, 6) : [],
    items: Array.isArray(pack.items)
      ? pack.items.slice(0, 6).map(it => ({
        id: it.id,
        chunkId: it.chunkId,
        sourceId: it.sourceId,
        sourceTitle: it.sourceTitle,
        sourceType: it.sourceType || EVIDENCE_SOURCE_TYPES.KNOWLEDGE,
        score: it.score,
        termCoverage: it.termCoverage,
        snippet: it.snippet,
      }))
      : [],
  };
}
