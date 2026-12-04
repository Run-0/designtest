// 本机配置每日 AI 防刷上限（离线运维脚本，直接读写 SQLite workbench.db 或回退 ai-usage.json）。
// 用法：
//   node evaluation/extend-budget.mjs 10 "扩大每日防刷上限"
//   node evaluation/extend-budget.mjs unlimited "个人长期使用关闭每日上限"
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSqliteStore } from '../sqlite-store.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = join(ROOT, 'data', 'workbench.db');
const usageFile = join(ROOT, '.local', 'ai-usage.json');

const raw = process.argv[2];
const reason = process.argv.slice(3).join(' ').trim();
if (!raw || !reason) {
  console.error('用法：node evaluation/extend-budget.mjs <每日上限元(0.5–1000) 或 unlimited> "原因"');
  process.exit(1);
}

const nextLimit = raw === 'unlimited' || raw === 'null' || raw === '0' ? null : Number(raw);
if (nextLimit !== null && (!Number.isFinite(nextLimit) || nextLimit < 0.5 || nextLimit > 1000)) {
  console.error('上限须为 unlimited 或 0.5 到 1000 之间的数字。');
  process.exit(1);
}

if (existsSync(dbFile)) {
  const store = createSqliteStore({ dbFile });
  try {
    store.load();
    const updated = store.usageStore.setAiDailyLimit(nextLimit);
    console.log(JSON.stringify({ storage: 'sqlite', ...updated, reason }, null, 2));
  } finally {
    store.close();
  }
} else if (existsSync(usageFile)) {
  const data = JSON.parse(readFileSync(usageFile, 'utf8'));
  data.dailyLimitCny = nextLimit === null ? null : Math.round(nextLimit * 100) / 100;
  data.updatedAt = new Date().toISOString();
  const temp = `${usageFile}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(data, null, 2), { flag: 'wx', encoding: 'utf8', mode: 0o600 });
  renameSync(temp, usageFile);
  console.log(JSON.stringify({ storage: 'json', dailyLimitCny: data.dailyLimitCny, reason }, null, 2));
} else {
  console.error('未找到 workbench.db 或 ai-usage.json，请先启动一次工作台服务。');
  process.exit(1);
}
