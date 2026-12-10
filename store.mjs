import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInitialState } from './domain.mjs';

export const STORAGE_LIMITS = {
  json: { maxSources: 100, maxItems: 500, maxEvents: 300 },
  sqlite: { maxSources: 2000, maxItems: 10000, maxEvents: 5000 },
};

export function saveFileAtomic(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(data, null, 2), { encoding: 'utf8', flag: 'wx' });
  renameSync(temporary, file);
}

export function validStoredState(state, limits = STORAGE_LIMITS.json) {
  const maxSources = Number.isSafeInteger(limits?.maxSources) ? limits.maxSources : STORAGE_LIMITS.json.maxSources;
  const maxItems = Number.isSafeInteger(limits?.maxItems) ? limits.maxItems : STORAGE_LIMITS.json.maxItems;
  const maxEvents = Number.isSafeInteger(limits?.maxEvents) ? limits.maxEvents : STORAGE_LIMITS.json.maxEvents;

  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const string = (value, max, empty = false) => typeof value === 'string' && (empty || value.trim().length > 0) && value.length <= max && !value.includes('\0');
  const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const number = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
  const url = value => {
    if (!string(value, 2000)) return false;
    try { const parsed = new URL(value); return parsed.protocol === 'https:' && !parsed.username && !parsed.password; } catch { return false; }
  };

  if (!object(state) || state.schemaVersion !== 1 || state.mode !== 'template' || !object(state.profile)) return false;
  const profileLimits = { name: 80, audience: 300, positioning: 600, platform: 100, tone: 300, goal: 600 };
  if (!Object.entries(profileLimits).every(([key, max]) => string(state.profile[key], max)) || !number(state.profile.weeklyHours, 1, 40)) return false;
  if (state.profile.writingRules !== undefined && !string(state.profile.writingRules, 600, true)) return false;
  if (!Array.isArray(state.sources) || state.sources.length > maxSources || !Array.isArray(state.items) || state.items.length > maxItems || !Array.isArray(state.events) || state.events.length > maxEvents) return false;
  if (!state.sources.every(source => object(source) && string(source.id, 100) && string(source.title, 200) && string(source.content, 20000) &&
      ['builtin', 'user'].includes(source.kind) &&
      (source.sourceType === undefined || ['text', 'video_transcript', 'manual_post', 'image_ocr'].includes(source.sourceType)) &&
      (source.url === '' || url(source.url)) && date(source.createdAt))) return false;
  const sources = new Set(state.sources.map(source => source.id));
  if (sources.size !== state.sources.length) return false;

  if (!state.items.every(item => {
    if (!object(item) || !string(item.id, 100) || !string(item.title, 200) || !string(item.body, 20000, true) ||
        !string(item.angle, 2000) || !string(item.reason, 2000) || !number(item.estimatedMinutes, 1, 10000) || !number(item.revision, 0, Number.MAX_SAFE_INTEGER) ||
        !['idea', 'draft', 'reviewed', 'approved', 'published'].includes(item.status) || !date(item.createdAt) || !date(item.updatedAt) ||
        !Array.isArray(item.sourceIds) || !item.sourceIds.every(sourceId => sources.has(sourceId))) return false;
    if (item.archived !== undefined && typeof item.archived !== 'boolean') return false;
    if (item.externalRecord !== undefined && typeof item.externalRecord !== 'boolean') return false;
    if (item.noteFormat !== undefined && item.noteFormat !== null && !string(item.noteFormat, 30, true)) return false;
    if (item.publishedTitle !== undefined && item.publishedTitle !== null && !string(item.publishedTitle, 200, true)) return false;
    if (item.review !== null && (!object(item.review) || !number(item.review.revision, 0, item.revision) || !date(item.review.createdAt) ||
        !Array.isArray(item.review.checks) || !item.review.checks.every(check => object(check) && ['pass', 'warning', 'blocker'].includes(check.level) && string(check.message, 2000)))) return false;
    if (item.externalRecord === true) {
      if (item.status !== 'published' || item.review !== null || item.publishedUrl !== null || !date(item.publishedAt)) return false;
    } else {
      if (['reviewed', 'approved', 'published'].includes(item.status) && item.review?.revision !== item.revision) return false;
      if (['approved', 'published'].includes(item.status) && item.review.checks.some(check => check.level === 'blocker')) return false;
      if (item.status === 'published' ? ((item.publishedUrl !== null && !url(item.publishedUrl)) || !date(item.publishedAt)) : item.publishedUrl !== null || item.publishedAt !== null || item.metrics !== null) return false;
    }
    const validMetricCore = entry => {
      if (!object(entry) || !date(entry.recordedAt) || !['views', 'likes', 'comments', 'saves'].every(key => number(entry[key], 0, 1_000_000_000))) return false;
      for (const optInt of ['impressions', 'shares', 'newFollowers', 'danmaku']) {
        if (entry[optInt] !== undefined && entry[optInt] !== null && !number(entry[optInt], 0, 1_000_000_000)) return false;
      }
      if (entry.avgWatchSeconds !== undefined && entry.avgWatchSeconds !== null && !number(entry.avgWatchSeconds, 0, 86400)) return false;
      if (entry.coverCtr !== undefined && entry.coverCtr !== null && (typeof entry.coverCtr !== 'number' || !Number.isFinite(entry.coverCtr) || entry.coverCtr < 0 || entry.coverCtr > 1)) return false;
      if (entry.source !== undefined && !['manual', 'xiaohongshu_export', 'table_paste'].includes(entry.source)) return false;
      return true;
    };
    if (item.metrics !== null) {
      if (!validMetricCore(item.metrics)) return false;
      if (item.metrics.noteFormat !== undefined && item.metrics.noteFormat !== null && !string(item.metrics.noteFormat, 30, true)) return false;
      if (item.metrics.history !== undefined) {
        if (!Array.isArray(item.metrics.history) || item.metrics.history.length > 90) return false;
        if (!item.metrics.history.every(h => object(h) && typeof h.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.date) && validMetricCore(h))) return false;
      }
    }
    if (item.ai !== undefined && item.ai !== null) {
      const ai = item.ai;
      if (!object(ai) || !string(ai.provider, 40) || !string(ai.model, 80) || !date(ai.createdAt)) return false;
      if (!Array.isArray(ai.cautions) || ai.cautions.length > 12 || !ai.cautions.every(value => string(value, 600))) return false;
      if (!Array.isArray(ai.toolTrace) || ai.toolTrace.length > 5 || !ai.toolTrace.every(entry => object(entry) && string(entry.tool, 80) && string(entry.summary, 2000))) return false;
      if (!Array.isArray(ai.usage) || ai.usage.length > 2 || !ai.usage.every(entry => object(entry) && number(entry.promptTokens, 0, 1_000_000_000) && number(entry.completionTokens, 0, 1_000_000_000) && number(entry.totalTokens, 0, 2_000_000_000))) return false;
      if (!Array.isArray(ai.requestIds) || ai.requestIds.length > 2 || !ai.requestIds.every(value => string(value, 100))) return false;
      if (ai.query !== undefined && !string(ai.query, 80)) return false;
      if (ai.querySource !== undefined && !['model', 'fallback:title', 'bound:direct'].includes(ai.querySource)) return false;
      if (ai.citations !== undefined) {
        if (!Array.isArray(ai.citations) || ai.citations.length > 20 || !ai.citations.every(c => object(c) && number(c.ref, 1, 100) && string(c.sourceTitle, 200) && string(c.quote, 300))) return false;
      }
      if (ai.retrievedChunks !== undefined) {
        if (!Array.isArray(ai.retrievedChunks) || ai.retrievedChunks.length > 20 || !ai.retrievedChunks.every(c => object(c) && string(c.chunkId, 100) && string(c.sourceId, 100) && string(c.sourceTitle, 200) && string(c.text, 5000))) return false;
      }
    }
    if (item.versions !== undefined) {
      if (!Array.isArray(item.versions) || item.versions.length > 10) return false;
      if (!item.versions.every(v => object(v) && string(v.id, 100) && number(v.revision, 0, 1_000_000) &&
          string(v.title, 200) && string(v.body, 20000, true) &&
          ['manual', 'ai-draft', 'ai-refine', 'restore'].includes(v.source) &&
          string(v.note, 200, true) && date(v.savedAt))) return false;
    }
    return true;
  })) return false;
  if (new Set(state.items.map(item => item.id)).size !== state.items.length) return false;
  if (state.playbook !== undefined) {
    if (!Array.isArray(state.playbook) || state.playbook.length > 20) return false;
    if (state.playbook.filter(p => p?.enabled === true).length > 10) return false;
    if (!state.playbook.every(p => object(p) && string(p.id, 100) && string(p.rule, 120) && string(p.evidence, 160, true) &&
        typeof p.enabled === 'boolean' && Array.isArray(p.scope) && p.scope.length >= 1 && p.scope.length <= 3 &&
        p.scope.every(s => ['planning', 'idea', 'draft'].includes(s)) && date(p.createdAt) && date(p.updatedAt))) return false;
    if (new Set(state.playbook.map(p => p.id)).size !== state.playbook.length) return false;
  }
  if (state.diagnoses !== undefined) {
    if (!Array.isArray(state.diagnoses) || state.diagnoses.length > 5) return false;
    if (!state.diagnoses.every(d => object(d) && string(d.id, 100) && date(d.createdAt) &&
        string(d.question, 1200, true) && number(d.measuredCount, 1, 100000) &&
        string(d.model, 80, true) && string(d.provider, 60, true) &&
        string(d.directAnswer, 600) && string(d.coreConclusion, 240) &&
        Array.isArray(d.comparisons) && d.comparisons.length >= 1 && d.comparisons.length <= 4 &&
        d.comparisons.every(c => object(c) && string(c.label, 40) && string(c.detail, 320)) &&
        Array.isArray(d.concreteFixes) && d.concreteFixes.length >= 1 && d.concreteFixes.length <= 4 &&
        d.concreteFixes.every(c => object(c) && string(c.area, 40) && string(c.beforeOrIssue, 200, true) && string(c.suggestion, 360)) &&
        Array.isArray(d.nextTopics) && d.nextTopics.length >= 1 && d.nextTopics.length <= 3 &&
        d.nextTopics.every(t => object(t) && string(t.title, 120) && string(t.angle, 320) && string(t.reason, 420) &&
          number(t.estimatedMinutes, 20, 180) && Array.isArray(t.sourceIds) && t.sourceIds.every(sid => string(sid, 100)) &&
          typeof t.needsMaterials === 'boolean') &&
        Array.isArray(d.suggestedRules) && d.suggestedRules.length <= 2 &&
        d.suggestedRules.every(r => object(r) && string(r.rule, 120) && string(r.evidence, 160, true) && string(r.reason, 200, true)) &&
        Array.isArray(d.staleRuleHints) && d.staleRuleHints.length <= 3 &&
        d.staleRuleHints.every(h => object(h) && string(h.ruleId, 100) && string(h.ruleText, 120) && string(h.advice, 220)))) return false;
    if (new Set(state.diagnoses.map(d => d.id)).size !== state.diagnoses.length) return false;
  }
  return state.events.every(entry => object(entry) && string(entry.id, 100) && string(entry.type, 100) && string(entry.message, 4000) && date(entry.createdAt));
}

export function createJsonStore({ dataFile, limits = STORAGE_LIMITS.json }) {
  return {
    kind: 'json',
    location: dataFile,
    limits,
    load() {
      if (!existsSync(dataFile)) {
        const state = createInitialState();
        saveFileAtomic(dataFile, state);
        return state;
      }
      let state;
      try {
        state = JSON.parse(readFileSync(dataFile, 'utf8'));
      } catch {
        throw new Error('本地数据无法读取。为保护资料，服务已停止；原文件不会被覆盖。请从备份恢复。');
      }
      if (!validStoredState(state, limits)) {
        throw new Error('本地数据格式不受支持或记录已损坏。为保护资料，未重置或覆盖原文件。');
      }
      return state;
    },
    save(nextState) {
      if (!validStoredState(nextState, limits)) {
        throw new Error('待保存数据格式不受支持，已阻止写入以免损坏工作区。');
      }
      saveFileAtomic(dataFile, nextState);
    },
    close() {},
  };
}
