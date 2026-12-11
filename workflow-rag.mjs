import { InputError } from './domain.mjs';

export function packActivePlaybook(state, scopeName, maxBytes = 900) {
  const list = Array.isArray(state?.playbook) ? state.playbook : [];
  const packed = [];
  for (const entry of list) {
    if (!entry || entry.enabled !== true) continue;
    if (Array.isArray(entry.scope) && !entry.scope.includes(scopeName)) continue;
    const candidate = {
      rule: String(entry.rule || '').slice(0, 120),
      ...(entry.evidence ? { evidence: String(entry.evidence).slice(0, 120) } : {}),
    };
    const next = [...packed, candidate];
    if (Buffer.byteLength(JSON.stringify(next), 'utf8') > maxBytes) break;
    packed.push(candidate);
    if (packed.length >= 10) break;
  }
  return packed;
}

export function termsOf(queryInput) {
  const combined = Array.isArray(queryInput) ? queryInput.filter(Boolean).join(' ') : String(queryInput || '');
  const terms = new Set(combined.toLowerCase().split(/[\s，。！？、:：;；,.!?()（）]+/).filter(term => term.length > 1 || /[\u4e00-\u9fff]/.test(term)));
  const chinese = combined.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const word of chinese) for (let i = 0; i < word.length - 1; i += 1) terms.add(word.slice(i, i + 2));
  return [...terms].filter(term => term.length >= 2);
}

const FOCUS_FILLER_RE = /我想出?|想要|帮我|只出|围绕|结合|关于|有关|相关|方面|领域|话题|主题|方向|范围|内容|资料|题目|例题|练习|文章|笔记|教程|指南|方法|技巧|总结|整理|汇总|推荐|建议|生成|挑选|适合|针对|一下|一些|几道|几篇|几个|什么|怎么|如何|为什么/g;

// 从用户口语化的“选题方向陈述”里过滤寒暄和通用泛词，提取真正有检索区分度的主题词
export function extractFocusSignals(focus) {
  const raw = String(focus || '').trim().toLowerCase();
  if (!raw) return [];
  const cleaned = raw
    .replace(FOCUS_FILLER_RE, ' ')
    .replace(/[的了和与或在从对把被给让用做讲写出看偏类型中里上下]+/g, ' ');
  const tokens = termsOf(cleaned);
  return tokens.length ? tokens : termsOf(raw);
}

const COMPARE_BOILERPLATE_RE = /\[章节：[^\]]+\]|\[近期已写参考\]|【(?:原题|简单思路|最终答案|LaTeX\s*源码|思路|答案|方法示例|适用边界)】/g;
const COMPARE_NOISE_ZH_RE = /每日|一题|考研|专升本|高数|数学|微积分|积分|求|解|计算|必看|秒杀|技巧|解法|思路|步骤|例题|怎么|如何|试|整理|笔记|教程|方法/g;

function normalizeCompareText(text) {
  return String(text || '')
    .replace(COMPARE_BOILERPLATE_RE, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stripUnbalancedParens(expr) {
  let out = expr.replace(/^[\s)]+/, '').replace(/[\s(]+$/, '');
  while (out.startsWith('(') && out.endsWith(')')) {
    let depth = 0;
    let balancedOuter = true;
    for (let i = 0; i < out.length - 1; i += 1) {
      if (out[i] === '(') depth += 1;
      else if (out[i] === ')') depth -= 1;
      if (depth === 0) { balancedOuter = false; break; }
    }
    if (!balancedOuter) break;
    out = out.slice(1, -1);
  }
  return out;
}

function extractFormulaTokens(cleanText) {
  const formulas = new Set();
  const compact = cleanText.replace(/\s+/g, '');
  const matches = compact.match(/(?:[a-z0-9]+(?:\([a-z0-9+\-*/^_=√]+\))?|[()√∫]+)(?:[+\-*/^_=√]+[a-z0-9()√]+)+/g) || [];
  for (const raw of matches) {
    const cleaned = stripUnbalancedParens(raw.replace(/^[∫]+/, '').replace(/(?:dx|dy|dz|du|dt)$/g, ''));
    if (cleaned.length >= 4 && !/^(1\/2|\+c|dx|dy|du)$/i.test(cleaned)) {
      formulas.add(cleaned);
    }
  }
  return formulas;
}

export function buildCompareProfile(text) {
  const clean = normalizeCompareText(text);
  const formulas = extractFormulaTokens(clean);
  const compact = clean.replace(/[\s，。！？、:：;；,.!?|｜()（）【】\[\]「」『』\-—_]+/g, '');
  const ngrams = new Set();
  for (let i = 0; i <= compact.length - 3; i += 1) ngrams.add(compact.slice(i, i + 3));
  const substantiveZh = clean.replace(COMPARE_NOISE_ZH_RE, ' ');
  const tokens = new Set();
  const zhRuns = substantiveZh.match(/[\u4e00-\u9fff]+/g) || [];
  for (const w of zhRuns) {
    for (let i = 0; i < w.length - 1; i += 1) tokens.add(w.slice(i, i + 2));
  }
  for (const f of formulas) tokens.add(f);
  return { clean, compact, ngrams, tokens, formulas };
}

function setIntersectionCount(a, b) {
  if (!a.size || !b.size) return 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  let hits = 0;
  for (const x of smaller) if (larger.has(x)) hits += 1;
  return hits;
}

export function computeProfileSimilarity(a, b, { asymmetric = false } = {}) {
  if (!a?.compact || !b?.compact) return 0;
  if (a.compact.length >= 16 && b.compact.length >= 16) {
    const [shorter, longer] = a.compact.length <= b.compact.length ? [a.compact, b.compact] : [b.compact, a.compact];
    if (longer.includes(shorter)) {
      return Math.min(0.96, 0.75 + 0.21 * (shorter.length / longer.length));
    }
  }
  const ngramHits = setIntersectionCount(a.ngrams, b.ngrams);
  const tokenHits = setIntersectionCount(a.tokens, b.tokens);
  const ngramScore = a.ngrams.size && b.ngrams.size
    ? (asymmetric ? ngramHits / Math.min(a.ngrams.size, b.ngrams.size) : (2 * ngramHits) / (a.ngrams.size + b.ngrams.size))
    : 0;
  const tokenScore = a.tokens.size && b.tokens.size
    ? (asymmetric ? tokenHits / Math.min(a.tokens.size, b.tokens.size) : (2 * tokenHits) / (a.tokens.size + b.tokens.size))
    : 0;
  const formulaShared = setIntersectionCount(a.formulas, b.formulas) > 0 ? 0.35 : 0;
  return Math.min(0.95, 0.55 * ngramScore + 0.45 * tokenScore + formulaShared);
}

function plainBlockSnippet(text, maxChars = 100) {
  return String(text || '').replace(/\[章节：[^\]]+\]\s*/g, '').replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

// 出题前本地预处理：识别参评资料间的内容重叠，以及与活跃/已发布旧作的覆盖重合（已归档项不强拦）。
export function analyzePlanningContext(pool, items = [], prioritizedPool = pool) {
  const blockCache = new Map();
  const getBlocks = source => {
    if (blockCache.has(source.id)) return blockCache.get(source.id);
    const rawBlocks = buildParentBlocks(source, { parentSize: 360 });
    const built = (rawBlocks.length ? rawBlocks : [{ parentId: `${source.id}#p0`, heading: '', text: source.content || source.title || '' }])
      .map(b => ({ ...b, sourceId: source.id, sourceTitle: source.title, profile: buildCompareProfile(`${source.title} ${b.text}`) }));
    blockCache.set(source.id, built);
    return built;
  };

  // 1. 跨资料片段重叠检测（Sources <-> Sources）
  const pairBest = new Map();
  const prioritizedSet = new Set(prioritizedPool.map(s => s.id));
  for (const sA of prioritizedPool) {
    const blocksA = getBlocks(sA);
    for (const sB of pool) {
      if (sA.id === sB.id) continue;
      if (prioritizedSet.has(sB.id) && sA.id > sB.id) continue;
      const blocksB = getBlocks(sB);
      const pairKey = sA.id < sB.id ? `${sA.id}::${sB.id}` : `${sB.id}::${sA.id}`;
      let best = pairBest.get(pairKey) || null;
      for (const bA of blocksA) {
        if (bA.profile.compact.length < 12) continue;
        for (const bB of blocksB) {
          if (bB.profile.compact.length < 12) continue;
          const score = computeProfileSimilarity(bA.profile, bB.profile, { asymmetric: false });
          if (score >= 0.45 && (!best || score > best.rawScore)) {
            const first = sA.id <= sB.id ? { s: sA, b: bA } : { s: sB, b: bB };
            const second = sA.id <= sB.id ? { s: sB, b: bB } : { s: sA, b: bA };
            best = {
              rawScore: score,
              sourceAId: first.s.id,
              sourceATitle: first.s.title,
              sourceBId: second.s.id,
              sourceBTitle: second.s.title,
              similarity: Math.round(score * 100),
              excerpt: plainBlockSnippet(first.b.text, 90),
              partnerExcerpt: plainBlockSnippet(second.b.text, 90),
            };
          }
        }
      }
      if (best) pairBest.set(pairKey, best);
    }
  }
  const sourceOverlaps = [...pairBest.values()]
    .sort((a, b) => b.rawScore - a.rawScore)
    .slice(0, 8)
    .map(({ rawScore: _raw, ...rest }) => rest);

  // 2. 活跃未发布队列 + 已发布历史覆盖比对（同时比对草稿标题与平台实际发布标题 publishedTitle）
  const activeItems = (items || []).filter(item => !item.archived || item.status === 'published');
  const coveredItemEntries = activeItems.map(item => {
    const citations = Array.isArray(item.ai?.citations) ? item.ai.citations.map(c => c?.quote || '').filter(Boolean) : [];
    const retrieved = Array.isArray(item.ai?.retrievedChunks) ? item.ai.retrievedChunks.map(c => c?.text || '').filter(Boolean) : [];
    const pubTitle = String(item.publishedTitle || '').trim();
    const summaryText = [item.title, pubTitle, item.angle, item.body?.slice(0, 1200), ...citations].filter(Boolean).join('\n');
    const searchBlocks = [
      buildCompareProfile([item.title, pubTitle, item.angle].filter(Boolean).join('\n')),
      ...(pubTitle && pubTitle !== item.title ? [buildCompareProfile(pubTitle)] : []),
      ...fragments([item.body, ...citations, ...retrieved].filter(Boolean).join('\n'))
        .slice(0, 24)
        .map(f => buildCompareProfile(f)),
    ].filter(p => p.compact.length >= 8);
    return {
      id: item.id,
      title: item.title,
      publishedTitle: pubTitle,
      status: item.status,
      sourceIds: new Set(item.sourceIds || []),
      coreExcerpt: plainBlockSnippet(item.angle || item.body || item.title, 90),
      fullProfile: buildCompareProfile(summaryText),
      subProfiles: searchBlocks.length ? searchBlocks : [buildCompareProfile(item.title)],
    };
  });

  const coveredParentIds = new Set();
  const avoidedByItem = new Map();
  for (const source of prioritizedPool) {
    for (const blk of getBlocks(source)) {
      if (blk.profile.compact.length < 12) continue;
      let bestHit = null;
      for (const entry of coveredItemEntries) {
        const directScore = computeProfileSimilarity(blk.profile, entry.fullProfile, { asymmetric: true });
        let subScore = 0;
        for (const sp of entry.subProfiles) {
          const s = computeProfileSimilarity(blk.profile, sp, { asymmetric: false });
          if (s > subScore) subScore = s;
        }
        const score = Math.max(directScore, subScore);
        if (score >= 0.42 && (!bestHit || score > bestHit.rawScore)) {
          bestHit = {
            rawScore: score,
            itemId: entry.id,
            title: entry.title,
            status: entry.status,
            sourceId: source.id,
            sourceTitle: source.title,
            similarity: Math.round(score * 100),
            excerpt: plainBlockSnippet(blk.text, 80),
          };
        }
      }
      if (bestHit) {
        coveredParentIds.add(blk.parentId);
        const prev = avoidedByItem.get(bestHit.itemId);
        if (!prev || bestHit.rawScore > prev.rawScore) avoidedByItem.set(bestHit.itemId, bestHit);
      }
    }
  }
  const coveredAvoided = [...avoidedByItem.values()]
    .sort((a, b) => b.rawScore - a.rawScore)
    .slice(0, 8)
    .map(({ rawScore: _raw, ...rest }) => rest);

  return { sourceOverlaps, coveredAvoided, coveredParentIds, coveredItemEntries };
}

// 为大文档构造可读的规划视图：优先提取匹配焦点且尚未被历史写过的新鲜章节块，再降权回退到已写参考。
export function buildStructuredExcerpt(source, focusSignals, maxChars, coveredParentIds = null) {
  const content = String(source.content || '').trim();
  if (content.length <= maxChars) return content;
  const blocks = buildParentBlocks(source, { parentSize: Math.min(maxChars, 480) });
  if (!blocks.length) return content.slice(0, maxChars);

  let chosen = [];
  if (focusSignals.length) {
    chosen = scoreBm25Items(blocks, focusSignals, b => b.text, () => source.title)
      .sort((a, b) => {
        const covA = coveredParentIds?.has(a.parentId) ? 1 : 0;
        const covB = coveredParentIds?.has(b.parentId) ? 1 : 0;
        return covA - covB || b.score - a.score || a.idx - b.idx;
      });
  }
  if (!chosen.length) {
    // 优先把未被历史写过/发过的新鲜区块排在前面采样（类 MMR 新颖度保留），不够再补充已写参考
    const uncovered = coveredParentIds?.size ? blocks.filter(b => !coveredParentIds.has(b.parentId)) : blocks;
    const samplePool = uncovered.length ? uncovered : blocks;
    const step = samplePool.length > 4 ? Math.max(1, Math.floor(samplePool.length / 4)) : 1;
    for (let i = 0; i < samplePool.length && chosen.length < 4; i += step) {
      chosen.push(samplePool[i]);
    }
  }

  let out = '';
  const seen = new Set();
  for (const blk of chosen) {
    const idx = blk.idx ?? blocks.indexOf(blk);
    if (seen.has(idx)) continue;
    seen.add(idx);
    const rawPiece = String(blk.text || '').trim();
    if (!rawPiece) continue;
    const piece = coveredParentIds?.has(blk.parentId) ? `[近期已写参考]\n${rawPiece}` : rawPiece;
    const candidate = out ? `${out}\n---\n${piece}` : piece;
    if (candidate.length > maxChars) {
      if (!out) out = piece.slice(0, maxChars);
      break;
    }
    out = candidate;
  }
  return out || content.slice(0, maxChars);
}

function fragments(content) {
  return content.split(/(?<=[。！？；\n])/).map(part => part.trim()).filter(Boolean);
}

function isHeadingLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 60) return false;
  if (/^#{1,6}\s+\S/.test(trimmed)) return true;
  if (/[。！？]$/.test(trimmed)) return false;
  return /^(第[一二三四五六七八九十百\d]+[章节部分讲题篇](?:[：:\s].*)?|[一二三四五六七八九十]+[、.．]\s*\S.*|\d+[、.]\s+\S.*|【[^】]{1,24}】\s*)$/.test(trimmed);
}

function splitSections(content) {
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
  const sections = [];
  let currentHeading = '';
  let buffer = [];

  const flush = () => {
    const text = buffer.join('\n').trim();
    if (text) sections.push({ heading: currentHeading, text });
    buffer = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    if (isHeadingLine(trimmed)) {
      flush();
      currentHeading = trimmed.replace(/^#{1,6}\s+/, '').trim();
      buffer.push(trimmed);
      continue;
    }
    buffer.push(rawLine);
  }
  flush();
  return sections;
}

function buildParentBlocks(source, { parentSize = 620 } = {}) {
  const content = (source.content || '').trim();
  if (!content) return [];
  const sections = splitSections(content);
  const parents = [];
  let currentText = '';
  let currentHeading = '';
  let parentIndex = 0;

  const pushParent = (heading, text) => {
    const clean = text.trim();
    if (!clean) return;
    const finalText = heading && !clean.startsWith(heading) && !clean.startsWith(`#${heading}`) && !clean.includes(`[章节：${heading}]`)
      ? `[章节：${heading}]\n${clean}`
      : clean;
    parents.push({
      parentId: `${source.id}#p${parentIndex++}`,
      heading,
      text: finalText,
    });
  };

  for (const sec of sections) {
    if (sec.text.length > parentSize) {
      if (currentText) {
        pushParent(currentHeading, currentText);
        currentText = '';
      }
      const parts = fragments(sec.text);
      let block = '';
      for (const part of parts) {
        if (part.length > parentSize) {
          if (block) {
            pushParent(sec.heading, block);
            block = '';
          }
          for (let pos = 0; pos < part.length; pos += parentSize) {
            pushParent(sec.heading, part.slice(pos, pos + parentSize));
          }
          continue;
        }
        if (block.length + part.length + 1 > parentSize && block) {
          pushParent(sec.heading, block);
          block = part;
        } else {
          block = block ? `${block}\n${part}` : part;
        }
      }
      if (block) pushParent(sec.heading, block);
      currentHeading = sec.heading;
      continue;
    }

    const headingChanged = sec.heading && currentHeading && sec.heading !== currentHeading;
    if (currentText && (headingChanged || currentText.length + sec.text.length + 2 > parentSize)) {
      pushParent(currentHeading, currentText);
      currentText = sec.text;
      currentHeading = sec.heading;
    } else {
      currentText = currentText ? `${currentText}\n\n${sec.text}` : sec.text;
      if (!currentHeading) currentHeading = sec.heading;
    }
  }

  if (currentText) pushParent(currentHeading, currentText);
  return parents;
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count += 1;
    pos += needle.length;
  }
  return count;
}

export function scoreBm25Items(items, terms, getText, getTitle = () => '') {
  if (!items.length || !terms.length) return [];
  const docCount = items.length;
  const parsed = items.map((item, idx) => {
    const text = String(getText(item) || '').toLowerCase();
    const title = String(getTitle(item) || '').toLowerCase();
    return { item, idx, text, title, length: Math.max(1, text.length) };
  });
  const avgLen = parsed.reduce((sum, doc) => sum + doc.length, 0) / docCount;
  const k1 = 1.2;
  const b = 0.75;

  const df = new Map();
  for (const term of terms) {
    let docsWithTerm = 0;
    for (const doc of parsed) {
      if (doc.text.includes(term) || doc.title.includes(term)) docsWithTerm += 1;
    }
    df.set(term, docsWithTerm);
  }

  const scored = [];
  for (const doc of parsed) {
    let score = 0;
    let matchedTerms = 0;
    for (const term of terms) {
      const freq = countOccurrences(doc.text, term) + (doc.title.includes(term) ? 2 : 0);
      if (freq <= 0) continue;
      matchedTerms += 1;
      const docFreq = df.get(term) || 0;
      const idf = Math.log(1 + (docCount - docFreq + 0.5) / (docFreq + 0.5));
      const tfNorm = (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (doc.length / avgLen)));
      score += idf * tfNorm;
    }
    if (matchedTerms > 0) {
      score *= (1 + 0.15 * (matchedTerms - 1));
      scored.push({ ...doc.item, item: doc.item, score, idx: doc.idx });
    }
  }
  return scored;
}

// 倒排融合（RRF）：预留多路检索融合接口，可直接合并 BM25 与未来的 Embedding 向量排名。
export function reciprocalRankFusion(rankedLists, k = 60) {
  const fused = new Map();
  for (const list of rankedLists) {
    if (!Array.isArray(list)) continue;
    list.forEach((entry, rank) => {
      const id = entry?.chunkId || entry?.id;
      if (!id) return;
      const prev = fused.get(id) || { entry, rrfScore: 0 };
      prev.rrfScore += 1 / (k + rank + 1);
      fused.set(id, prev);
    });
  }
  return [...fused.values()]
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .map(({ entry, rrfScore }) => ({ ...entry, score: rrfScore }));
}

// 全文块级挑句：按结构块与 BM25 选段，保底连带相邻句上下文，解决长文后半段与答案漏招。
export function selectMaterials(sources, queryInput, { perSource = 700 } = {}) {
  const terms = termsOf(queryInput);
  if (!terms.length || !sources.length) return [];
  const userSources = sources.filter(source => source.kind === 'user');
  const pool = userSources.length ? userSources : sources;

  const sourceCandidates = [];
  for (let index = 0; index < pool.length; index += 1) {
    const source = pool[index];
    const blocks = buildParentBlocks(source, { parentSize: Math.min(perSource, 380) });
    if (!blocks.length) continue;
    const scoredBlocks = scoreBm25Items(blocks, terms, block => block.text, () => source.title)
      .sort((a, b) => b.score - a.score || a.idx - b.idx);
    if (!scoredBlocks.length) continue;

    // 优先取最高分父块，按需连带相邻后继块补齐完整步骤/答案，再严格按原文顺序拼接。
    const pickedIndices = new Set();
    let totalScore = 0;
    for (const hit of scoredBlocks) totalScore += hit.score;

    let lengthUsed = 0;
    for (const hit of scoredBlocks) {
      if (pickedIndices.has(hit.idx)) continue;
      if (lengthUsed + hit.text.length > perSource) continue;
      pickedIndices.add(hit.idx);
      lengthUsed += hit.text.length;

      const nextIdx = hit.idx + 1;
      if (nextIdx < blocks.length && !pickedIndices.has(nextIdx)) {
        const nextBlock = blocks[nextIdx];
        const sameSection = !nextBlock.heading || nextBlock.heading === hit.heading;
        if (sameSection && lengthUsed + nextBlock.text.length + 1 <= perSource) {
          pickedIndices.add(nextIdx);
          lengthUsed += nextBlock.text.length + 1;
        }
      }
    }

    const titleMatches = terms.some(t => source.title.toLowerCase().includes(t));
    let ordered = [...pickedIndices]
      .sort((a, b) => a - b)
      .map(i => blocks[i].text)
      .join('\n')
      .trim();
    if (titleMatches && ordered && !ordered.toLowerCase().includes(source.title.toLowerCase())) {
      ordered = `${source.title}。\n${ordered}`;
    }
    ordered = ordered.slice(0, perSource).trim();

    if (ordered) {
      sourceCandidates.push({ source, index, score: totalScore, excerpt: ordered });
    }
  }

  return sourceCandidates
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 2)
    .map(({ source, excerpt }) => ({ id: source.id, title: source.title, excerpt, kind: source.kind }));
}

// 结构感知 + 父子块切片：按章节标题与段落构建完整父块，内部切出带上级标题前缀的子切片。
export function chunkSource(source, { chunkSize = 220, overlap = 40, parentSize = 620 } = {}) {
  const parents = buildParentBlocks(source, { parentSize: Math.max(parentSize, chunkSize) });
  if (!parents.length) return [];
  const chunks = [];
  let chunkIndex = 0;

  for (const parent of parents) {
    const clean = parent.text;
    const prefix = parent.heading ? `[章节：${parent.heading}]\n` : '';
    const sliceText = (rawSlice, includePrefix) => {
      const trimmed = rawSlice.trim();
      if (!includePrefix || !prefix || trimmed.startsWith(prefix) || trimmed.startsWith(parent.heading)) return trimmed;
      return `${prefix}${trimmed}`;
    };

    if (clean.length <= chunkSize) {
      chunks.push({
        chunkId: `${source.id}#c${chunkIndex++}`,
        parentId: parent.parentId,
        sourceId: source.id,
        sourceTitle: source.title,
        heading: parent.heading,
        text: clean,
        parentText: parent.text,
      });
      continue;
    }

    const sentences = fragments(clean);
    let current = '';
    for (const sentence of sentences) {
      if (sentence.length > chunkSize) {
        if (current.trim()) {
          chunks.push({
            chunkId: `${source.id}#c${chunkIndex++}`,
            parentId: parent.parentId,
            sourceId: source.id,
            sourceTitle: source.title,
            heading: parent.heading,
            text: sliceText(current, true),
            parentText: parent.text,
          });
          current = '';
        }
        let start = 0;
        while (start < sentence.length) {
          const piece = sentence.slice(start, start + chunkSize);
          chunks.push({
            chunkId: `${source.id}#c${chunkIndex++}`,
            parentId: parent.parentId,
            sourceId: source.id,
            sourceTitle: source.title,
            heading: parent.heading,
            text: sliceText(piece, start > 0),
            parentText: parent.text,
          });
          start += Math.max(1, chunkSize - overlap);
        }
        continue;
      }

      if (current.length + sentence.length > chunkSize && current.length > 0) {
        chunks.push({
          chunkId: `${source.id}#c${chunkIndex++}`,
          parentId: parent.parentId,
          sourceId: source.id,
          sourceTitle: source.title,
          heading: parent.heading,
          text: sliceText(current, true),
          parentText: parent.text,
        });
        const overlapText = overlap > 0 ? current.slice(-overlap) : '';
        current = overlapText + sentence;
      } else {
        current += sentence;
      }
    }

    if (current.trim()) {
      chunks.push({
        chunkId: `${source.id}#c${chunkIndex++}`,
        parentId: parent.parentId,
        sourceId: source.id,
        sourceTitle: source.title,
        heading: parent.heading,
        text: sliceText(current, chunks.length > 0),
        parentText: parent.text,
      });
    }
  }

  return chunks;
}

// BM25 内存切片检索 + Small-to-Big 父块回捞（保留 RRF 接口以支持未来 Embedding 扩展）
export function retrieveChunks(sources, queryInput, { topK = 4, chunkSize = 220, overlap = 40, parentSize = 620, allowedSourceIds = null, expandParent = false } = {}) {
  const terms = termsOf(queryInput);
  if (!terms.length || !sources.length) return [];
  const userSources = sources.filter(source => source.kind === 'user');
  const pool = userSources.length ? userSources : sources;
  const filteredPool = allowedSourceIds ? pool.filter(s => allowedSourceIds.has(s.id)) : pool;

  const allChildren = [];
  for (const source of filteredPool) {
    const chunks = chunkSource(source, { chunkSize, overlap, parentSize });
    allChildren.push(...chunks);
  }

  const scored = scoreBm25Items(allChildren, terms, chunk => chunk.text, chunk => chunk.sourceTitle)
    .sort((a, b) => b.score - a.score);

  if (!expandParent) {
    return scored
      .slice(0, topK)
      .map(({ chunkId, sourceId, sourceTitle, text, score }) => ({ chunkId, sourceId, sourceTitle, text, score }));
  }

  const results = [];
  const seenParents = new Set();
  for (const hit of scored) {
    const dedupeKey = hit.parentId || hit.chunkId;
    if (seenParents.has(dedupeKey)) continue;
    seenParents.add(dedupeKey);
    results.push({
      chunkId: hit.chunkId,
      parentId: hit.parentId,
      sourceId: hit.sourceId,
      sourceTitle: hit.sourceTitle,
      text: hit.parentText || hit.text,
      score: hit.score,
    });
    if (results.length >= topK) break;
  }
  return results;
}

export function queryFromModel(content) {
  let parsed;
  try { parsed = JSON.parse(content); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (Object.keys(parsed).some(key => key !== 'query' && key !== 'queries')) return null;
  if (typeof parsed.query !== 'string') return null;
  const primary = parsed.query.trim();
  if (!primary || primary.length > 40) return null;

  let expanded = [primary];
  if (parsed.queries !== undefined) {
    if (!Array.isArray(parsed.queries) || parsed.queries.length > 4) return null;
    for (const q of parsed.queries) {
      if (typeof q !== 'string' || !q.trim() || q.trim().length > 40) return null;
      if (!expanded.includes(q.trim())) expanded.push(q.trim());
    }
  }
  return { query: primary, queries: expanded.slice(0, 4) };
}

export function controlledStop(message, details = {}) {
  const error = new InputError(message, 422);
  error.code = 'needs_materials';
  Object.assign(error, details);
  return error;
}

// 在字节上限内打包检索资料与父子切片，保证既能看清题库上下文、又不触发模型 12000 字节保护上限
export function packDraftContext(sources, boundSources, queries) {
  const userSources = sources.filter(s => s.kind === 'user');
  const pool = userSources.length ? userSources : sources;
  const boundIds = new Set(boundSources.map(s => s.id));
  const selected = [];
  let bytesUsed = 0;
  const MAX_SELECTED_BYTES = 4400;

  if (boundSources.length) {
    const querySignals = extractFocusSignals(queries.join(' '));
    const perLimit = Math.min(1800, Math.floor(3800 / Math.min(boundSources.length, 3)));
    for (const source of boundSources.slice(0, 3)) {
      const content = String(source.content || '').trim();
      let excerpt = content;
      if (content.length > perLimit) {
        const picked = selectMaterials([source], queries, { perSource: perLimit });
        excerpt = picked.length ? picked[0].excerpt : buildStructuredExcerpt(source, querySignals, perLimit);
      }
      const entry = { id: source.id, title: source.title, excerpt, kind: source.kind };
      const b = Buffer.byteLength(JSON.stringify(entry), 'utf8');
      if (selected.length >= 1 && bytesUsed + b > MAX_SELECTED_BYTES) break;
      selected.push(entry);
      bytesUsed += b;
    }
    if (bytesUsed < 3200) {
      const extraPool = pool.filter(s => !boundIds.has(s.id));
      for (const extra of selectMaterials(extraPool, queries, { perSource: 700 }).slice(0, 1)) {
        const b = Buffer.byteLength(JSON.stringify(extra), 'utf8');
        if (bytesUsed + b <= MAX_SELECTED_BYTES) {
          selected.push(extra);
          bytesUsed += b;
        }
      }
    }
  } else {
    for (const entry of selectMaterials(sources, queries, { perSource: 1100 })) {
      const b = Buffer.byteLength(JSON.stringify(entry), 'utf8');
      if (selected.length >= 1 && bytesUsed + b > MAX_SELECTED_BYTES) break;
      selected.push(entry);
      bytesUsed += b;
    }
  }

  let selectedChunks = retrieveChunks(sources, queries, {
    topK: 4,
    parentSize: 550,
    expandParent: true,
    allowedSourceIds: new Set(selected.map(s => s.id)),
  });
  if (!selectedChunks.length && boundSources.length) {
    // 绑定资料本身即使未字面命中检索词，也提供其首段结构切片方便 citations 溯源
    selectedChunks = boundSources
      .slice(0, 2)
      .flatMap(s => chunkSource(s, { chunkSize: 220, parentSize: 550 }).slice(0, 1))
      .map(c => ({ chunkId: c.chunkId, parentId: c.parentId, sourceId: c.sourceId, sourceTitle: c.sourceTitle, text: c.parentText || c.text, score: 1 }));
  }

  const packedChunks = [];
  let chunkBytes = 0;
  for (const c of selectedChunks) {
    const compact = { chunkId: c.chunkId, sourceId: c.sourceId, sourceTitle: c.sourceTitle, text: String(c.text || '').slice(0, 550) };
    const b = Buffer.byteLength(JSON.stringify(compact), 'utf8');
    if (bytesUsed + chunkBytes + b > 6600 && packedChunks.length >= 1) break;
    packedChunks.push(compact);
    chunkBytes += b;
  }

  return { selected, selectedChunks: packedChunks };
}

export function assertAiReady(ai) {
  const connection = ai.status();
  if (!connection?.usageSummary && !connection?.budget) {
    throw new InputError('无法读取可靠的 AI 用量状态，已停止生成；请先检查本地记录。');
  }
  if (connection.availability && !connection.availability.canGenerateDraft) {
    throw new InputError(connection.availability.message);
  }
  return connection;
}
