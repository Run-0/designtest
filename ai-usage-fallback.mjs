import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { InputError } from './domain.mjs';
import { MODEL, DEFAULT_DAILY_LIMIT_CNY, MIN_DAILY_LIMIT_CNY, MAX_DAILY_LIMIT_CNY, DEFAULT_TIMEZONE } from './ai-providers.mjs';

export function atomic(file, value) {
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx', encoding: 'utf8', mode: 0o600 });
  renameSync(temp, file);
}

export function createJsonUsageStore(directory, clock) {
  const usageFile = join(directory, 'ai-usage.json');

  function validLedger(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.logs)) return false;
    const limit = parsed.dailyLimitCny;
    if (limit !== null && (typeof limit !== 'number' || !Number.isFinite(limit) || limit < MIN_DAILY_LIMIT_CNY || limit > MAX_DAILY_LIMIT_CNY)) {
      return false;
    }
    const lastLimit = parsed.lastDailyLimitCny;
    if (lastLimit !== undefined && lastLimit !== null && (typeof lastLimit !== 'number' || !Number.isFinite(lastLimit) || lastLimit < MIN_DAILY_LIMIT_CNY || lastLimit > MAX_DAILY_LIMIT_CNY)) {
      return false;
    }
    return parsed.logs.every(entry => entry && typeof entry.id === 'string' && typeof entry.dayKey === 'string');
  }

  function readOrInit() {
    if (!existsSync(usageFile)) {
      const initial = {
        schemaVersion: 1,
        dailyLimitCny: DEFAULT_DAILY_LIMIT_CNY,
        lastDailyLimitCny: DEFAULT_DAILY_LIMIT_CNY,
        timezone: DEFAULT_TIMEZONE,
        updatedAt: new Date(clock()).toISOString(),
        logs: [],
      };
      atomic(usageFile, initial);
      return initial;
    }
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(usageFile, 'utf8'));
    } catch {
      throw new InputError('用量审计日志无法读取，AI 调用已暂停。');
    }
    if (!validLedger(parsed)) {
      throw new InputError('用量审计日志格式损坏，AI 调用已暂停。');
    }
    return parsed;
  }

  return {
    getAiGuardSettings() {
      const data = readOrInit();
      const lastDailyLimitCny = (typeof data.lastDailyLimitCny === 'number' && Number.isFinite(data.lastDailyLimitCny))
        ? data.lastDailyLimitCny
        : (typeof data.dailyLimitCny === 'number' && Number.isFinite(data.dailyLimitCny) ? data.dailyLimitCny : null);
      return {
        dailyLimitCny: data.dailyLimitCny,
        lastDailyLimitCny,
        timezone: data.timezone || DEFAULT_TIMEZONE,
        updatedAt: data.updatedAt,
      };
    },
    setAiDailyLimit(dailyLimitCny) {
      const normalized = dailyLimitCny === null || dailyLimitCny === 0 ? null : Number(dailyLimitCny);
      if (normalized !== null && (!Number.isFinite(normalized) || normalized < MIN_DAILY_LIMIT_CNY || normalized > MAX_DAILY_LIMIT_CNY)) {
        throw new InputError(`每日防刷上限须为空（不限制）或 ${MIN_DAILY_LIMIT_CNY} 到 ${MAX_DAILY_LIMIT_CNY} 之间的数字。`);
      }
      const data = readOrInit();
      data.dailyLimitCny = normalized === null ? null : Math.round(normalized * 100) / 100;
      if (data.dailyLimitCny !== null) {
        data.lastDailyLimitCny = data.dailyLimitCny;
      }
      data.updatedAt = new Date(clock()).toISOString();
      atomic(usageFile, data);
      return {
        dailyLimitCny: data.dailyLimitCny,
        lastDailyLimitCny: (typeof data.lastDailyLimitCny === 'number' ? data.lastDailyLimitCny : data.dailyLimitCny) ?? null,
        timezone: data.timezone,
        updatedAt: data.updatedAt,
      };
    },
    getAiUsageSummary(dayKey) {
      const roundCost = value => Math.round(Number(value || 0) * 1_000_000) / 1_000_000;
      const data = readOrInit();
      const todayLogs = data.logs.filter(l => l.dayKey === dayKey);
      const todaySpentCny = roundCost(todayLogs.reduce((s, l) => s + (l.status === 'success' ? (Number(l.estimatedCny) || 0) : 0), 0));
      const totalSpentCny = roundCost(data.logs.reduce((s, l) => s + (l.status === 'success' ? (Number(l.estimatedCny) || 0) : 0), 0));
      const dailyLimitCny = data.dailyLimitCny;
      const lastDailyLimitCny = (typeof data.lastDailyLimitCny === 'number' && Number.isFinite(data.lastDailyLimitCny))
        ? data.lastDailyLimitCny
        : dailyLimitCny;
      return {
        mode: 'daily_guard',
        dayKey,
        dailyLimitCny,
        lastDailyLimitCny: lastDailyLimitCny ?? null,
        todaySpentCny,
        todayRemainingCny: dailyLimitCny === null ? null : Math.max(0, roundCost(dailyLimitCny - todaySpentCny)),
        todayAttempts: todayLogs.length,
        todayTokens: todayLogs.reduce((s, l) => s + (Number(l.totalTokens) || 0), 0),
        totalSpentCny,
        totalAttempts: data.logs.length,
        totalTokens: data.logs.reduce((s, l) => s + (Number(l.totalTokens) || 0), 0),
        unlimited: dailyLimitCny === null,
      };
    },
    recordAiUsageStart(entry) {
      const data = readOrInit();
      data.logs.push({ ...entry, taskLabel: entry.taskLabel || null, status: 'pending', promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCny: 0 });
      if (data.logs.length > 5000) data.logs = data.logs.slice(-5000);
      atomic(usageFile, data);
    },
    recordAiUsageFinish(entry) {
      const data = readOrInit();
      const target = data.logs.find(l => l.id === entry.id);
      if (target) Object.assign(target, entry);
      atomic(usageFile, data);
    },
    listAiUsageLogs({ limit = 50, status = 'all' } = {}) {
      const data = readOrInit();
      const safeLimit = Math.min(100, Math.max(1, Number.isSafeInteger(limit) ? limit : 50));
      const filterStatus = ['success', 'failed', 'pending'].includes(status) ? status : null;
      const filtered = filterStatus ? data.logs.filter(l => l.status === filterStatus) : data.logs;
      return filtered.slice(-safeLimit).reverse().map(l => {
        const startMs = Date.parse(l.createdAt);
        const endMs = l.completedAt ? Date.parse(l.completedAt) : NaN;
        const durationMs = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs ? endMs - startMs : null;
        const preview = typeof l.responseShape?.contentPreview === 'string' ? l.responseShape.contentPreview : '';
        let inferred = 'AI 调用';
        if (typeof l.taskLabel === 'string' && l.taskLabel.trim()) inferred = l.taskLabel.trim();
        else if (/"status"\s*:\s*"diagnosed"/.test(preview)) inferred = 'AI 诊断';
        else if (/"status"\s*:\s*"refined"/.test(preview)) inferred = 'AI 局部微调';
        else if (/"status"\s*:\s*"draft"/.test(preview)) inferred = 'AI 资料起草';
        else if (/"status"\s*:\s*"plan"/.test(preview)) inferred = '选题规划';
        else if (/"verdict"\s*:/.test(preview)) inferred = 'AI 对照核查';
        else if (/"fit"\s*:/.test(preview)) inferred = '评估新想法';
        else if (/"queries"\s*:/.test(preview)) inferred = '资料检索词';
        return {
          id: l.id,
          dayKey: l.dayKey,
          provider: l.provider || 'DeepSeek',
          model: l.model || MODEL,
          status: l.status || 'failed',
          taskLabel: inferred,
          promptTokens: Number(l.promptTokens || 0),
          completionTokens: Number(l.completionTokens || 0),
          totalTokens: Number(l.totalTokens || 0),
          estimatedCny: Number(l.estimatedCny || 0),
          errorMessage: l.errorMessage || null,
          responseShape: l.responseShape || null,
          createdAt: l.createdAt,
          completedAt: l.completedAt || null,
          durationMs,
        };
      });
    },
  };
}

export function dpapi(value, decrypt = false) {
  if (process.platform !== 'win32') throw new InputError('当前凭据保护仅支持 Windows，请勿改为明文存储。');
  const command = decrypt
    ? "$s=ConvertTo-SecureString -String ([Console]::In.ReadToEnd());[System.Net.NetworkCredential]::new('', $s).Password"
    : "$s=ConvertTo-SecureString -String ([Console]::In.ReadToEnd()) -AsPlainText -Force;$s|ConvertFrom-SecureString";
  const env = { ...process.env };
  delete env.PSModulePath;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    input: value, encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024, env,
  });
  if (result.status !== 0 || !result.stdout?.trim()) throw new InputError('Windows 本机密钥保护失败；没有改用明文。');
  return result.stdout.trim();
}
