import { existsSync, mkdirSync, readFileSync, copyFileSync, statSync, constants } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInitialState, InputError } from './domain.mjs';
import { STORAGE_LIMITS, validStoredState } from './store.mjs';

const DB_SCHEMA_VERSION = '2';
const DEFAULT_DAILY_LIMIT_CNY = 5;
const DEFAULT_TIMEZONE = 'Asia/Shanghai';
const LOCAL_PLACEHOLDER_EMAIL = 'local@workbench.invalid';

const SCHEMA_V2_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'active',
  token_version INTEGER NOT NULL DEFAULT 1,
  email_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS user_meta (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS email_verification_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TEXT,
  request_ip TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_providers (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  custom INTEGER NOT NULL DEFAULT 0,
  no_key_needed INTEGER NOT NULL DEFAULT 0,
  base_url TEXT NOT NULL,
  key_link TEXT NOT NULL DEFAULT '',
  models_json TEXT NOT NULL DEFAULT '[]',
  selected_models_json TEXT,
  encrypted_api_key TEXT,
  key_hint TEXT NOT NULL DEFAULT '',
  verified_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  audience TEXT NOT NULL,
  positioning TEXT NOT NULL,
  platform TEXT NOT NULL,
  tone TEXT NOT NULL,
  writing_rules TEXT NOT NULL DEFAULT '',
  weekly_hours INTEGER NOT NULL,
  goal TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  url TEXT NOT NULL,
  source_type TEXT,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS items (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  angle TEXT NOT NULL,
  reason TEXT NOT NULL,
  estimated_minutes INTEGER NOT NULL,
  status TEXT NOT NULL,
  body TEXT NOT NULL,
  revision INTEGER NOT NULL,
  review_json TEXT,
  ai_json TEXT,
  versions_json TEXT,
  published_url TEXT,
  published_at TEXT,
  published_title TEXT,
  metrics_json TEXT,
  external_record INTEGER NOT NULL DEFAULT 0,
  note_format TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS item_sources (
  user_id INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id, source_id),
  FOREIGN KEY (user_id, item_id) REFERENCES items(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, source_id) REFERENCES sources(user_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, id)
);

CREATE TABLE IF NOT EXISTS ai_guard_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  daily_limit_cny REAL,
  last_daily_limit_cny REAL,
  timezone TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cny REAL NOT NULL DEFAULT 0,
  error_message TEXT,
  response_shape_json TEXT,
  task_label TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (user_id, id)
);
`;

const INDEXES_V2_SQL = `
CREATE INDEX IF NOT EXISTS idx_items_user_status_updated ON items(user_id, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_item_sources_user_source ON item_sources(user_id, source_id);
CREATE INDEX IF NOT EXISTS idx_sources_user_created ON sources(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_user_seq ON events(user_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user_day ON ai_usage_logs(user_id, day_key, status);
CREATE INDEX IF NOT EXISTS idx_email_codes_lookup ON email_verification_codes(email, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, revoked_at);
`;

function parseJsonColumn(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  return JSON.parse(value);
}

function runInTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* 事务已中止 */ }
    throw error;
  }
}

function createBackupPath(sourcePath, tag = 'bak_before_sqlite') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = attempt === 0 ? '' : `-${attempt}`;
    const candidate = `${sourcePath}.${tag}.${stamp}${suffix}`;
    try {
      copyFileSync(sourcePath, candidate, constants.COPYFILE_EXCL);
      return candidate;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('无法生成迁移前备份文件。');
}

function ensureLocalPlaceholderUserTx(db, nowIso) {
  db.prepare(`
    INSERT OR IGNORE INTO users (
      id, email, display_name, password_hash, role, status, token_version, email_verified_at, created_at, updated_at
    ) VALUES (1, ?, '本地工作台用户', '', 'admin', 'legacy_unclaimed', 1, NULL, ?, ?)
  `).run(LOCAL_PLACEHOLDER_EMAIL, nowIso, nowIso);
}

function ensureUserAiGuardTx(db, userId, nowIso) {
  db.prepare(`
    INSERT OR IGNORE INTO ai_guard_settings (user_id, daily_limit_cny, last_daily_limit_cny, timezone, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, DEFAULT_DAILY_LIMIT_CNY, DEFAULT_DAILY_LIMIT_CNY, DEFAULT_TIMEZONE, nowIso);
}

function writeFullStateTx(db, state, userId = 1) {
  const updatedAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO profiles (user_id, name, audience, positioning, platform, tone, writing_rules, weekly_hours, goal, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      name = excluded.name,
      audience = excluded.audience,
      positioning = excluded.positioning,
      platform = excluded.platform,
      tone = excluded.tone,
      writing_rules = excluded.writing_rules,
      weekly_hours = excluded.weekly_hours,
      goal = excluded.goal,
      updated_at = excluded.updated_at
  `).run(
    userId,
    state.profile.name,
    state.profile.audience,
    state.profile.positioning,
    state.profile.platform,
    state.profile.tone,
    typeof state.profile.writingRules === 'string' ? state.profile.writingRules : '',
    state.profile.weeklyHours,
    state.profile.goal,
    updatedAt,
  );

  const upsertUserMeta = db.prepare(`
    INSERT INTO user_meta (user_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `);
  upsertUserMeta.run(userId, 'app_schema_version', String(state.schemaVersion));
  upsertUserMeta.run(userId, 'mode', state.mode);
  const deleteUserMeta = db.prepare('DELETE FROM user_meta WHERE user_id = ? AND key = ?');
  if (state.playbook !== undefined) upsertUserMeta.run(userId, 'playbook_json', JSON.stringify(state.playbook));
  else deleteUserMeta.run(userId, 'playbook_json');
  if (state.diagnoses !== undefined) upsertUserMeta.run(userId, 'diagnoses_json', JSON.stringify(state.diagnoses));
  else deleteUserMeta.run(userId, 'diagnoses_json');

  const upsertSource = db.prepare(`
    INSERT INTO sources (user_id, id, title, content, url, source_type, kind, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      title = excluded.title,
      content = excluded.content,
      url = excluded.url,
      source_type = excluded.source_type,
      kind = excluded.kind,
      created_at = excluded.created_at
  `);
  for (const s of state.sources) {
    upsertSource.run(userId, s.id, s.title, s.content, s.url, s.sourceType ?? null, s.kind, s.createdAt);
  }

  const upsertItem = db.prepare(`
    INSERT INTO items (
      user_id, id, title, angle, reason, estimated_minutes, status, body, revision,
      review_json, ai_json, versions_json, published_url, published_at, published_title, metrics_json, external_record, note_format, archived, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      title = excluded.title,
      angle = excluded.angle,
      reason = excluded.reason,
      estimated_minutes = excluded.estimated_minutes,
      status = excluded.status,
      body = excluded.body,
      revision = excluded.revision,
      review_json = excluded.review_json,
      ai_json = excluded.ai_json,
      versions_json = excluded.versions_json,
      published_url = excluded.published_url,
      published_at = excluded.published_at,
      published_title = excluded.published_title,
      metrics_json = excluded.metrics_json,
      external_record = excluded.external_record,
      note_format = excluded.note_format,
      archived = excluded.archived,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `);
  const deleteItemSources = db.prepare('DELETE FROM item_sources WHERE user_id = ? AND item_id = ?');
  const insertItemSource = db.prepare('INSERT INTO item_sources (user_id, item_id, source_id, position) VALUES (?, ?, ?, ?)');

  for (const item of state.items) {
    upsertItem.run(
      userId,
      item.id,
      item.title,
      item.angle,
      item.reason,
      item.estimatedMinutes,
      item.status,
      item.body,
      item.revision,
      item.review === null ? null : JSON.stringify(item.review),
      item.ai === undefined || item.ai === null ? null : JSON.stringify(item.ai),
      Array.isArray(item.versions) && item.versions.length ? JSON.stringify(item.versions) : null,
      item.publishedUrl,
      item.publishedAt,
      item.publishedTitle ?? null,
      item.metrics === null ? null : JSON.stringify(item.metrics),
      item.externalRecord ? 1 : 0,
      item.noteFormat ?? null,
      item.archived ? 1 : 0,
      item.createdAt,
      item.updatedAt,
    );
    deleteItemSources.run(userId, item.id);
    for (let pos = 0; pos < item.sourceIds.length; pos += 1) {
      insertItemSource.run(userId, item.id, item.sourceIds[pos], pos);
    }
  }

  // 只针对当前 user_id 清理已移除的内容与资料，绝不影响其他租户数据。
  const activeItemIds = new Set(state.items.map(i => i.id));
  const deleteItemStmt = db.prepare('DELETE FROM items WHERE user_id = ? AND id = ?');
  for (const row of db.prepare('SELECT id FROM items WHERE user_id = ?').all(userId)) {
    if (!activeItemIds.has(row.id)) deleteItemStmt.run(userId, row.id);
  }
  const activeSourceIds = new Set(state.sources.map(s => s.id));
  const deleteSourceStmt = db.prepare('DELETE FROM sources WHERE user_id = ? AND id = ?');
  for (const row of db.prepare('SELECT id FROM sources WHERE user_id = ?').all(userId)) {
    if (!activeSourceIds.has(row.id)) deleteSourceStmt.run(userId, row.id);
  }

  db.prepare('DELETE FROM events WHERE user_id = ?').run(userId);
  const insertEvent = db.prepare('INSERT INTO events (user_id, id, type, message, created_at) VALUES (?, ?, ?, ?, ?)');
  // 倒序插入使最新事件拥有最大 seq，确保按 seq DESC 读回时顺序与 unshift 完全一致。
  for (let i = state.events.length - 1; i >= 0; i -= 1) {
    const e = state.events[i];
    insertEvent.run(userId, e.id, e.type, e.message, e.createdAt);
  }
}

function readFullState(db, userId = 1) {
  const metaRows = db.prepare('SELECT key, value FROM user_meta WHERE user_id = ?').all(userId);
  const meta = Object.fromEntries(metaRows.map(r => [r.key, r.value]));
  const profileRow = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId);
  if (!profileRow) return null;

  const sources = db.prepare(`
    SELECT id, title, content, url, source_type, kind, created_at
    FROM sources WHERE user_id = ? ORDER BY rowid ASC
  `).all(userId).map(r => ({
    id: r.id,
    title: r.title,
    content: r.content,
    url: r.url,
    ...(r.source_type ? { sourceType: r.source_type } : {}),
    kind: r.kind,
    createdAt: r.created_at,
  }));

  const linkMap = new Map();
  for (const row of db.prepare(`
    SELECT item_id, source_id FROM item_sources WHERE user_id = ? ORDER BY item_id ASC, position ASC
  `).all(userId)) {
    if (!linkMap.has(row.item_id)) linkMap.set(row.item_id, []);
    linkMap.get(row.item_id).push(row.source_id);
  }

  const items = db.prepare('SELECT * FROM items WHERE user_id = ? ORDER BY rowid ASC').all(userId).map(r => {
    const item = {
      id: r.id,
      title: r.title,
      angle: r.angle,
      reason: r.reason,
      estimatedMinutes: r.estimated_minutes,
      status: r.status,
      body: r.body,
      sourceIds: linkMap.get(r.id) || [],
      revision: r.revision,
      review: parseJsonColumn(r.review_json, null),
      publishedUrl: r.published_url ?? null,
      publishedAt: r.published_at ?? null,
      ...(r.published_title ? { publishedTitle: r.published_title } : {}),
      metrics: parseJsonColumn(r.metrics_json, null),
      ...(r.external_record ? { externalRecord: true } : {}),
      ...(r.note_format ? { noteFormat: r.note_format } : {}),
      archived: Boolean(r.archived),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
    if (r.ai_json !== null && r.ai_json !== undefined) {
      item.ai = parseJsonColumn(r.ai_json, undefined);
    }
    if (r.versions_json !== null && r.versions_json !== undefined) {
      const parsedVersions = parseJsonColumn(r.versions_json, []);
      if (Array.isArray(parsedVersions) && parsedVersions.length) item.versions = parsedVersions;
    }
    return item;
  });

  const events = db.prepare(`
    SELECT id, type, message, created_at FROM events WHERE user_id = ? ORDER BY seq DESC
  `).all(userId).map(r => ({
    id: r.id,
    type: r.type,
    message: r.message,
    createdAt: r.created_at,
  }));

  return {
    schemaVersion: Number(meta.app_schema_version),
    mode: meta.mode,
    profile: {
      name: profileRow.name,
      audience: profileRow.audience,
      positioning: profileRow.positioning,
      platform: profileRow.platform,
      tone: profileRow.tone,
      writingRules: typeof profileRow.writing_rules === 'string' ? profileRow.writing_rules : '',
      weeklyHours: profileRow.weekly_hours,
      goal: profileRow.goal,
    },
    sources,
    items,
    ...(meta.playbook_json !== undefined ? { playbook: parseJsonColumn(meta.playbook_json, []) } : {}),
    ...(meta.diagnoses_json !== undefined ? { diagnoses: parseJsonColumn(meta.diagnoses_json, []) } : {}),
    events,
  };
}

function importLegacyBudgetLogsTx(db, legacyBudgetFile, userId = 1) {
  if (!legacyBudgetFile || !existsSync(legacyBudgetFile)) return;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(legacyBudgetFile, 'utf8'));
  } catch {
    return;
  }
  if (!parsed || !Array.isArray(parsed.calls) || !parsed.calls.length) return;
  const insertLog = db.prepare(`
    INSERT OR IGNORE INTO ai_usage_logs (
      user_id, id, day_key, provider, model, status, prompt_tokens, completion_tokens, total_tokens,
      estimated_cny, error_message, response_shape_json, created_at, completed_at
    ) VALUES (?, ?, 'legacy', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
  `);
  for (const c of parsed.calls) {
    if (!c || typeof c.id !== 'string' || !c.id.trim()) continue;
    const promptTokens = Number.isSafeInteger(c.usage?.promptTokens) ? c.usage.promptTokens : 0;
    const completionTokens = Number.isSafeInteger(c.usage?.completionTokens) ? c.usage.completionTokens : 0;
    const totalTokens = Number.isSafeInteger(c.usage?.totalTokens) ? c.usage.totalTokens : (promptTokens + completionTokens);
    const estimatedCny = typeof c.estimatedUpperCny === 'number' && Number.isFinite(c.estimatedUpperCny) && c.estimatedUpperCny >= 0
      ? c.estimatedUpperCny
      : 0;
    insertLog.run(
      userId,
      c.id,
      typeof c.provider === 'string' && c.provider ? c.provider : 'DeepSeek',
      typeof c.model === 'string' && c.model ? c.model : 'deepseek-flash',
      c.status === 'success' ? 'success' : 'failed',
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCny,
      c.responseShape ? JSON.stringify(c.responseShape) : null,
      typeof c.createdAt === 'string' ? c.createdAt : new Date().toISOString(),
      typeof c.completedAt === 'string' ? c.completedAt : null,
    );
  }
}

function upgradeV1ToV2(instance, dbFile) {
  const existingTables = new Set(
    instance.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name),
  );
  const nowIso = new Date().toISOString();

  // 先截断并落盘 WAL 到主库文件，确保生成的备份快照包含全部最近提交。
  instance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  createBackupPath(dbFile, 'bak_before_v2');

  const metaRows = instance.prepare('SELECT key, value FROM meta').all();
  const v1Meta = Object.fromEntries(metaRows.map(r => [r.key, r.value]));

  instance.exec('PRAGMA foreign_keys = OFF;');
  try {
    runInTransaction(instance, () => {
      const legacyRenameTables = [
        'profiles',
        'sources',
        'items',
        'item_sources',
        'events',
        'ai_guard_settings',
        'ai_usage_logs',
      ].filter(name => existingTables.has(name));

      for (const name of legacyRenameTables) {
        instance.exec(`ALTER TABLE ${name} RENAME TO ${name}_v1_old;`);
      }
      // 丢弃旧表上的遗留索引名称避免与新索引冲突。
      for (const idx of instance.prepare("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").all()) {
        instance.exec(`DROP INDEX IF EXISTS "${idx.name.replace(/"/g, '""')}";`);
      }

      instance.exec(SCHEMA_V2_SQL);
      ensureLocalPlaceholderUserTx(instance, nowIso);

      const upsertUserMeta = instance.prepare(`
        INSERT OR REPLACE INTO user_meta (user_id, key, value) VALUES (1, ?, ?)
      `);
      upsertUserMeta.run('app_schema_version', String(v1Meta.app_schema_version ?? '1'));
      upsertUserMeta.run('mode', String(v1Meta.mode ?? 'template'));

      if (existingTables.has('profiles')) {
        instance.exec(`
          INSERT INTO profiles (user_id, name, audience, positioning, platform, tone, weekly_hours, goal, updated_at)
          SELECT 1, name, audience, positioning, platform, tone, weekly_hours, goal, updated_at
          FROM profiles_v1_old
          ORDER BY CASE WHEN id = 'default' THEN 0 ELSE 1 END, rowid ASC
          LIMIT 1;
        `);
      }

      if (existingTables.has('sources')) {
        instance.exec(`
          INSERT INTO sources (user_id, id, title, content, url, source_type, kind, created_at)
          SELECT 1, id, title, content, url, source_type, kind, created_at
          FROM sources_v1_old ORDER BY rowid ASC;
        `);
      }

      if (existingTables.has('items')) {
        instance.exec(`
          INSERT INTO items (
            user_id, id, title, angle, reason, estimated_minutes, status, body, revision,
            review_json, ai_json, published_url, published_at, metrics_json, archived, created_at, updated_at
          )
          SELECT
            1, id, title, angle, reason, estimated_minutes, status, body, revision,
            review_json, ai_json, published_url, published_at, metrics_json, archived, created_at, updated_at
          FROM items_v1_old ORDER BY rowid ASC;
        `);
      }

      if (existingTables.has('item_sources')) {
        instance.exec(`
          INSERT INTO item_sources (user_id, item_id, source_id, position)
          SELECT 1, item_id, source_id, position FROM item_sources_v1_old;
        `);
      }

      if (existingTables.has('events')) {
        instance.exec(`
          INSERT INTO events (seq, user_id, id, type, message, created_at)
          SELECT seq, 1, id, type, message, created_at FROM events_v1_old ORDER BY seq ASC;
        `);
      }

      if (existingTables.has('ai_guard_settings')) {
        instance.exec(`
          INSERT OR IGNORE INTO ai_guard_settings (user_id, daily_limit_cny, last_daily_limit_cny, timezone, updated_at)
          SELECT 1, daily_limit_cny, daily_limit_cny, timezone, updated_at FROM ai_guard_settings_v1_old LIMIT 1;
        `);
      }
      ensureUserAiGuardTx(instance, 1, nowIso);

      if (existingTables.has('ai_usage_logs')) {
        instance.exec(`
          INSERT INTO ai_usage_logs (
            seq, user_id, id, day_key, provider, model, status, prompt_tokens, completion_tokens, total_tokens,
            estimated_cny, error_message, response_shape_json, created_at, completed_at
          )
          SELECT
            seq, 1, id, day_key, provider, model, status, prompt_tokens, completion_tokens, total_tokens,
            estimated_cny, error_message, response_shape_json, created_at, completed_at
          FROM ai_usage_logs_v1_old ORDER BY seq ASC;
        `);
      }

      for (const name of legacyRenameTables) {
        instance.exec(`DROP TABLE ${name}_v1_old;`);
      }
      instance.exec(INDEXES_V2_SQL);

      const fkViolations = instance.prepare('PRAGMA foreign_key_check').all();
      if (fkViolations.length > 0) {
        throw new Error('v2 数据库外键完整性校验未通过，已自动回滚。');
      }

      const upsertMeta = instance.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
      upsertMeta.run('db_schema_version', DB_SCHEMA_VERSION);
      upsertMeta.run('has_legacy_data', '1');
      upsertMeta.run('legacy_owner_claimed', '0');
      upsertMeta.run('migrated_v2_at', nowIso);
    });
  } finally {
    instance.exec('PRAGMA foreign_keys = ON;');
  }
}

export function createSqliteStore({ dbFile, migrateFromJson = null, legacyBudgetFile = null, limits = STORAGE_LIMITS.sqlite }) {
  let db = null;

  function ensureOpen() {
    if (db) return db;
    const existed = existsSync(dbFile);
    if (existed && statSync(dbFile).size === 0) {
      throw new Error('本地数据库为空文件（疑似损坏）。为保护资料，服务已停止；原文件不会被覆盖。');
    }

    // 若首次建库且存在历史 JSON，先解析校验并创建不可覆盖备份，失败时绝不写库。
    let pendingLegacyState = null;
    if (!existed && migrateFromJson && existsSync(migrateFromJson)) {
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(migrateFromJson, 'utf8'));
      } catch {
        throw new Error('迁移来源 workspace.json 无法读取。为保护资料，已中止迁移。');
      }
      if (!validStoredState(parsed, limits)) {
        throw new Error('迁移来源 workspace.json 结构损坏，已中止 SQLite 迁移。');
      }
      createBackupPath(migrateFromJson, 'bak_before_sqlite');
      pendingLegacyState = parsed;
    }

    mkdirSync(dirname(dbFile), { recursive: true });
    let instance;
    try {
      instance = new DatabaseSync(dbFile);
      instance.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
      if (existed) {
        const tables = instance.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
        const required = ['meta', 'profiles', 'sources', 'items', 'item_sources', 'events'];
        if (!required.every(name => tables.includes(name))) {
          throw new Error('已有数据库缺少必要业务表结构，为保护数据已拒绝覆写或重置。');
        }
        const versionRow = instance.prepare("SELECT value FROM meta WHERE key = 'db_schema_version'").get();
        const existingVersion = versionRow?.value ?? '1';
        if (existingVersion === '1') {
          upgradeV1ToV2(instance, dbFile);
        } else if (existingVersion !== DB_SCHEMA_VERSION) {
          throw new Error(`不支持的数据库架构版本（v${existingVersion}），已停止加载以保护数据。`);
        } else {
          const authRequired = ['users', 'user_meta', 'email_verification_codes', 'refresh_tokens', 'user_providers'];
          if (!authRequired.every(name => tables.includes(name))) {
            throw new Error('数据库标记为 v2 但缺少账户安全表结构，已拒绝启动。');
          }
        }
      }

      runInTransaction(instance, () => {
        const nowIso = new Date().toISOString();
        instance.exec(SCHEMA_V2_SQL);
        const itemCols = new Set(instance.prepare('PRAGMA table_info(items)').all().map(c => c.name));
        if (!itemCols.has('external_record')) {
          instance.exec('ALTER TABLE items ADD COLUMN external_record INTEGER NOT NULL DEFAULT 0');
        }
        if (!itemCols.has('note_format')) {
          instance.exec('ALTER TABLE items ADD COLUMN note_format TEXT');
        }
        if (!itemCols.has('published_title')) {
          instance.exec('ALTER TABLE items ADD COLUMN published_title TEXT');
        }
        if (!itemCols.has('versions_json')) {
          instance.exec('ALTER TABLE items ADD COLUMN versions_json TEXT');
        }
        const providerCols = new Set(instance.prepare('PRAGMA table_info(user_providers)').all().map(c => c.name));
        if (!providerCols.has('selected_models_json')) {
          instance.exec('ALTER TABLE user_providers ADD COLUMN selected_models_json TEXT');
        }
        const guardCols = new Set(instance.prepare('PRAGMA table_info(ai_guard_settings)').all().map(c => c.name));
        if (!guardCols.has('last_daily_limit_cny')) {
          instance.exec('ALTER TABLE ai_guard_settings ADD COLUMN last_daily_limit_cny REAL');
          instance.exec('UPDATE ai_guard_settings SET last_daily_limit_cny = daily_limit_cny WHERE daily_limit_cny IS NOT NULL');
        }
        const usageLogCols = new Set(instance.prepare('PRAGMA table_info(ai_usage_logs)').all().map(c => c.name));
        if (!usageLogCols.has('task_label')) {
          instance.exec('ALTER TABLE ai_usage_logs ADD COLUMN task_label TEXT');
        }
        const profileCols = new Set(instance.prepare('PRAGMA table_info(profiles)').all().map(c => c.name));
        if (!profileCols.has('writing_rules')) {
          instance.exec("ALTER TABLE profiles ADD COLUMN writing_rules TEXT NOT NULL DEFAULT ''");
        }
        instance.exec(INDEXES_V2_SQL);
        ensureLocalPlaceholderUserTx(instance, nowIso);
        ensureUserAiGuardTx(instance, 1, nowIso);

        instance.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('db_schema_version', ?)").run(DB_SCHEMA_VERSION);
        if (!existed) {
          instance.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('has_legacy_data', ?)").run(pendingLegacyState ? '1' : '0');
          instance.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('legacy_owner_claimed', '0')").run();
        }

        if (pendingLegacyState) {
          writeFullStateTx(instance, pendingLegacyState, 1);
          instance.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('migrated_from', ?)").run(migrateFromJson);
          instance.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('migrated_at', ?)").run(nowIso);
          const verified = readFullState(instance, 1);
          if (!verified || verified.sources.length !== pendingLegacyState.sources.length ||
              verified.items.length !== pendingLegacyState.items.length ||
              verified.events.length !== pendingLegacyState.events.length ||
              !validStoredState(verified, limits)) {
            throw new Error('SQLite 迁移后核对条数或完整性不一致，已回滚。');
          }
        } else if (!existed) {
          writeFullStateTx(instance, createInitialState(), 1);
        }

        if (!existed && legacyBudgetFile) {
          importLegacyBudgetLogsTx(instance, legacyBudgetFile, 1);
        }
      });
    } catch (error) {
      if (instance) {
        try { instance.close(); } catch { /* 忽略清理异常 */ }
      }
      if (/not a database|file is not a database|malformed|disk image/i.test(error?.message || '')) {
        throw new Error('本地数据库无法读取或文件已损坏。为保护资料，服务已停止；原文件不会被覆盖。');
      }
      throw error;
    }
    db = instance;
    return db;
  }

  function load(userId = 1) {
    const conn = ensureOpen();
    let state;
    try {
      state = readFullState(conn, userId);
    } catch {
      throw new Error('本地数据库内容解析失败。为保护资料，服务已停止；原文件不会被覆盖。');
    }
    if (!validStoredState(state, limits)) {
      throw new Error('本地数据库记录已损坏或格式不受支持。为保护资料，未重置或覆盖原文件。');
    }
    return state;
  }

  function save(nextState, userId = 1) {
    if (!validStoredState(nextState, limits)) {
      throw new Error('待保存数据格式不受支持，已阻止写入以免损坏工作区。');
    }
    const conn = ensureOpen();
    runInTransaction(conn, () => writeFullStateTx(conn, nextState, userId));
  }

  function getAiGuardSettings(userId = 1) {
    const conn = ensureOpen();
    const row = conn.prepare('SELECT daily_limit_cny, last_daily_limit_cny, timezone, updated_at FROM ai_guard_settings WHERE user_id = ?').get(userId);
    if (!row) throw new Error('用量护栏配置读取失败。');
    const dailyLimitCny = typeof row.daily_limit_cny === 'number' && Number.isFinite(row.daily_limit_cny) ? row.daily_limit_cny : null;
    const rawLast = typeof row.last_daily_limit_cny === 'number' && Number.isFinite(row.last_daily_limit_cny) ? row.last_daily_limit_cny : null;
    return {
      dailyLimitCny,
      lastDailyLimitCny: rawLast ?? dailyLimitCny,
      timezone: row.timezone || DEFAULT_TIMEZONE,
      updatedAt: row.updated_at,
    };
  }

  function setAiDailyLimit(dailyLimitCny, userId = 1) {
    const normalized = dailyLimitCny === null || dailyLimitCny === 0 ? null : Number(dailyLimitCny);
    if (normalized !== null && (!Number.isFinite(normalized) || normalized < 0.5 || normalized > 1000)) {
      throw new InputError('每日防刷上限须为空（不限制）或 0.5 到 1000 之间的数字。');
    }
    const rounded = normalized === null ? null : Math.round(normalized * 100) / 100;
    const conn = ensureOpen();
    const nowIso = new Date().toISOString();
    runInTransaction(conn, () => {
      ensureUserAiGuardTx(conn, userId, nowIso);
      if (rounded !== null) {
        conn.prepare(`
          UPDATE ai_guard_settings SET daily_limit_cny = ?, last_daily_limit_cny = ?, updated_at = ? WHERE user_id = ?
        `).run(rounded, rounded, nowIso, userId);
      } else {
        conn.prepare(`
          UPDATE ai_guard_settings SET daily_limit_cny = NULL, updated_at = ? WHERE user_id = ?
        `).run(nowIso, userId);
      }
    });
    return getAiGuardSettings(userId);
  }

  function getAiUsageSummary(dayKey, userId = 1) {
    const conn = ensureOpen();
    const settings = getAiGuardSettings(userId);
    const today = conn.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'success' THEN estimated_cny ELSE 0 END), 0) AS spent,
        COUNT(*) AS attempts,
        COALESCE(SUM(total_tokens), 0) AS tokens
      FROM ai_usage_logs WHERE user_id = ? AND day_key = ?
    `).get(userId, dayKey);
    const total = conn.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'success' THEN estimated_cny ELSE 0 END), 0) AS spent,
        COUNT(*) AS attempts,
        COALESCE(SUM(total_tokens), 0) AS tokens
      FROM ai_usage_logs WHERE user_id = ?
    `).get(userId);
    const roundCost = value => Math.round(Number(value || 0) * 1_000_000) / 1_000_000;
    const todaySpentCny = roundCost(today?.spent);
    const totalSpentCny = roundCost(total?.spent);
    const dailyLimitCny = settings.dailyLimitCny;
    return {
      mode: 'daily_guard',
      dayKey,
      dailyLimitCny,
      lastDailyLimitCny: settings.lastDailyLimitCny ?? dailyLimitCny,
      todaySpentCny,
      todayRemainingCny: dailyLimitCny === null ? null : Math.max(0, roundCost(dailyLimitCny - todaySpentCny)),
      todayAttempts: Number(today?.attempts || 0),
      todayTokens: Number(today?.tokens || 0),
      totalSpentCny,
      totalAttempts: Number(total?.attempts || 0),
      totalTokens: Number(total?.tokens || 0),
      unlimited: dailyLimitCny === null,
    };
  }

  function inferTaskLabel(explicitLabel, shape) {
    if (typeof explicitLabel === 'string' && explicitLabel.trim()) return explicitLabel.trim();
    const preview = typeof shape?.contentPreview === 'string' ? shape.contentPreview : '';
    if (/"status"\s*:\s*"diagnosed"/.test(preview)) return 'AI 诊断';
    if (/"status"\s*:\s*"refined"/.test(preview)) return 'AI 局部微调';
    if (/"status"\s*:\s*"draft"/.test(preview)) return 'AI 资料起草';
    if (/"status"\s*:\s*"plan"/.test(preview)) return '选题规划';
    if (/"verdict"\s*:/.test(preview)) return 'AI 对照核查';
    if (/"fit"\s*:/.test(preview)) return '评估新想法';
    if (/"queries"\s*:/.test(preview)) return '资料检索词';
    return 'AI 调用';
  }

  function recordAiUsageStart({ userId = 1, id, dayKey, provider, model, taskLabel = null, createdAt }) {
    const conn = ensureOpen();
    runInTransaction(conn, () => {
      conn.prepare(`
        INSERT INTO ai_usage_logs (user_id, id, day_key, provider, model, status, task_label, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
      `).run(userId, id, dayKey, provider, model, taskLabel || null, createdAt);
    });
  }

  function recordAiUsageFinish({
    userId = 1,
    id,
    status,
    promptTokens = 0,
    completionTokens = 0,
    totalTokens = 0,
    estimatedCny = 0,
    errorMessage = null,
    responseShape = null,
    completedAt,
  }) {
    const conn = ensureOpen();
    runInTransaction(conn, () => {
      conn.prepare(`
        UPDATE ai_usage_logs
        SET status = ?, prompt_tokens = ?, completion_tokens = ?, total_tokens = ?,
            estimated_cny = ?, error_message = ?, response_shape_json = ?, completed_at = ?
        WHERE user_id = ? AND id = ?
      `).run(
        status,
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCny,
        errorMessage,
        responseShape ? JSON.stringify(responseShape) : null,
        completedAt,
        userId,
        id,
      );
    });
  }

  function listAiUsageLogs({ userId = 1, limit = 50, status = 'all' } = {}) {
    const conn = ensureOpen();
    const safeLimit = Math.min(100, Math.max(1, Number.isSafeInteger(limit) ? limit : 50));
    const filterStatus = ['success', 'failed', 'pending'].includes(status) ? status : null;
    const rows = filterStatus
      ? conn.prepare(`
          SELECT id, day_key, provider, model, status, prompt_tokens, completion_tokens, total_tokens,
                 estimated_cny, error_message, response_shape_json, task_label, created_at, completed_at
          FROM ai_usage_logs
          WHERE user_id = ? AND status = ?
          ORDER BY seq DESC LIMIT ?
        `).all(userId, filterStatus, safeLimit)
      : conn.prepare(`
          SELECT id, day_key, provider, model, status, prompt_tokens, completion_tokens, total_tokens,
                 estimated_cny, error_message, response_shape_json, task_label, created_at, completed_at
          FROM ai_usage_logs
          WHERE user_id = ?
          ORDER BY seq DESC LIMIT ?
        `).all(userId, safeLimit);
    return rows.map(r => {
      const responseShape = parseJsonColumn(r.response_shape_json, null);
      const startMs = Date.parse(r.created_at);
      const endMs = r.completed_at ? Date.parse(r.completed_at) : NaN;
      const durationMs = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs ? endMs - startMs : null;
      return {
        id: r.id,
        dayKey: r.day_key,
        provider: r.provider,
        model: r.model,
        status: r.status,
        taskLabel: inferTaskLabel(r.task_label, responseShape),
        promptTokens: Number(r.prompt_tokens || 0),
        completionTokens: Number(r.completion_tokens || 0),
        totalTokens: Number(r.total_tokens || 0),
        estimatedCny: Number(r.estimated_cny || 0),
        errorMessage: r.error_message || null,
        responseShape,
        createdAt: r.created_at,
        completedAt: r.completed_at || null,
        durationMs,
      };
    });
  }

  // ---- 多租户账号、验证码与刷新令牌事务接口 ----

  function mapUserRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      passwordHash: row.password_hash,
      role: row.role,
      status: row.status,
      tokenVersion: row.token_version,
      emailVerifiedAt: row.email_verified_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at,
    };
  }

  function verifyLatestOtpTx(conn, { email, purpose, nowIso, verifyFn }) {
    const codeRow = conn.prepare(`
      SELECT id, code_hash, expires_at, attempts
      FROM email_verification_codes
      WHERE email = ? AND purpose = ? AND consumed_at IS NULL
      ORDER BY id DESC LIMIT 1
    `).get(email, purpose);
    if (!codeRow) return { ok: false, reason: 'missing' };
    if (codeRow.expires_at <= nowIso) return { ok: false, reason: 'expired' };
    if (codeRow.attempts >= 5) return { ok: false, reason: 'too_many_attempts' };
    if (!verifyFn(codeRow.code_hash)) {
      const nextAttempts = codeRow.attempts + 1;
      conn.prepare('UPDATE email_verification_codes SET attempts = ? WHERE id = ?').run(nextAttempts, codeRow.id);
      return { ok: false, reason: 'mismatch', attempts: nextAttempts };
    }
    conn.prepare('UPDATE email_verification_codes SET consumed_at = ? WHERE id = ?').run(nowIso, codeRow.id);
    return { ok: true, id: codeRow.id };
  }

  const authStore = {
    getMetaFlags() {
      const conn = ensureOpen();
      const rows = conn.prepare("SELECT key, value FROM meta WHERE key IN ('db_schema_version', 'has_legacy_data', 'legacy_owner_claimed')").all();
      const map = Object.fromEntries(rows.map(r => [r.key, r.value]));
      const activeUsers = conn.prepare("SELECT COUNT(*) AS cnt FROM users WHERE status != 'legacy_unclaimed'").get()?.cnt || 0;
      return {
        dbSchemaVersion: map.db_schema_version || DB_SCHEMA_VERSION,
        hasLegacyData: map.has_legacy_data === '1',
        legacyOwnerClaimed: map.legacy_owner_claimed === '1',
        activeUsers: Number(activeUsers),
      };
    },
    findUserByEmail(email) {
      const conn = ensureOpen();
      return mapUserRow(conn.prepare('SELECT * FROM users WHERE email = ?').get(email));
    },
    findUserById(userId) {
      const conn = ensureOpen();
      return mapUserRow(conn.prepare('SELECT * FROM users WHERE id = ?').get(userId));
    },
    saveEmailCode({ email, purpose, codeHash, expiresAt, requestIp = '', createdAt }) {
      const conn = ensureOpen();
      runInTransaction(conn, () => {
        conn.prepare(`
          INSERT INTO email_verification_codes (email, purpose, code_hash, expires_at, attempts, consumed_at, request_ip, created_at)
          VALUES (?, ?, ?, ?, 0, NULL, ?, ?)
        `).run(email, purpose, codeHash, expiresAt, requestIp, createdAt);
      });
    },
    registerUserWithOtpTx({
      email,
      displayName,
      passwordHash,
      adminEmail = '',
      allowLocalClaim = false,
      nowIso,
      verifyOtpFn,
    }) {
      const conn = ensureOpen();
      return runInTransaction(conn, () => {
        const otp = verifyLatestOtpTx(conn, { email, purpose: 'register', nowIso, verifyFn: verifyOtpFn });
        if (!otp.ok) return { ok: false, otpError: otp };

        const existing = conn.prepare("SELECT id, status FROM users WHERE email = ? AND status != 'legacy_unclaimed'").get(email);
        if (existing) {
          throw new InputError('该邮箱已注册，请直接登录或使用找回密码。', 409);
        }

        const placeholder = conn.prepare("SELECT id, status FROM users WHERE id = 1").get();
        const metaRows = conn.prepare("SELECT key, value FROM meta WHERE key IN ('has_legacy_data', 'legacy_owner_claimed')").all();
        const meta = Object.fromEntries(metaRows.map(r => [r.key, r.value]));
        const hasEditedLocalData = Boolean(
          conn.prepare("SELECT 1 FROM sources WHERE user_id = 1 AND kind != 'builtin' LIMIT 1").get()
          || conn.prepare('SELECT 1 FROM items WHERE user_id = 1 LIMIT 1').get()
          || conn.prepare('SELECT 1 FROM user_providers WHERE user_id = 1 LIMIT 1').get(),
        );
        const hasLegacy = meta.has_legacy_data === '1' || hasEditedLocalData;
        const unclaimed = meta.legacy_owner_claimed !== '1' && placeholder?.status === 'legacy_unclaimed';

        let shouldClaimSlotOne = false;
        if (unclaimed) {
          if (adminEmail) {
            shouldClaimSlotOne = email === adminEmail;
          } else if (hasLegacy) {
            // 有本地历史数据的情况下，仅允许在本机地址下首次认领，禁止公网未设 ADMIN_EMAIL 时被陌生人抢占。
            shouldClaimSlotOne = allowLocalClaim === true;
          } else {
            shouldClaimSlotOne = true;
          }
        }

        let userId;
        if (shouldClaimSlotOne) {
          conn.prepare(`
            UPDATE users
            SET email = ?, display_name = ?, password_hash = ?, role = 'admin', status = 'active',
                token_version = 1, email_verified_at = ?, updated_at = ?, last_login_at = ?
            WHERE id = 1
          `).run(email, displayName, passwordHash, nowIso, nowIso, nowIso);
          conn.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('legacy_owner_claimed', '1')").run();
          ensureUserAiGuardTx(conn, 1, nowIso);
          userId = 1;
        } else {
          const inserted = conn.prepare(`
            INSERT INTO users (
              email, display_name, password_hash, role, status, token_version, email_verified_at, created_at, updated_at, last_login_at
            ) VALUES (?, ?, ?, 'user', 'active', 1, ?, ?, ?, ?)
          `).run(email, displayName, passwordHash, nowIso, nowIso, nowIso, nowIso);
          userId = Number(inserted.lastInsertRowid);
          const initial = createInitialState();
          if (displayName) initial.profile.name = displayName;
          writeFullStateTx(conn, initial, userId);
          ensureUserAiGuardTx(conn, userId, nowIso);
        }
        return {
          ok: true,
          claimedLegacy: shouldClaimSlotOne && hasLegacy,
          user: mapUserRow(conn.prepare('SELECT * FROM users WHERE id = ?').get(userId)),
        };
      });
    },
    loginUserWithOtpTx({ email, nowIso, verifyOtpFn }) {
      const conn = ensureOpen();
      return runInTransaction(conn, () => {
        const otp = verifyLatestOtpTx(conn, { email, purpose: 'login', nowIso, verifyFn: verifyOtpFn });
        if (!otp.ok) return { ok: false, otpError: otp };

        const user = conn.prepare("SELECT * FROM users WHERE email = ? AND status = 'active'").get(email);
        if (!user) return { ok: false, reason: 'user_not_found' };

        conn.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, user.id);
        return { ok: true, user: mapUserRow(conn.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) };
      });
    },
    resetPasswordWithOtpTx({ email, newPasswordHash, nowIso, verifyOtpFn }) {
      const conn = ensureOpen();
      return runInTransaction(conn, () => {
        const otp = verifyLatestOtpTx(conn, { email, purpose: 'reset_password', nowIso, verifyFn: verifyOtpFn });
        if (!otp.ok) return { ok: false, otpError: otp };

        const user = conn.prepare("SELECT * FROM users WHERE email = ? AND status = 'active'").get(email);
        if (!user) return { ok: false, reason: 'user_not_found' };

        conn.prepare(`
          UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?
        `).run(newPasswordHash, nowIso, user.id);
        conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso, user.id);
        return { ok: true, user: mapUserRow(conn.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) };
      });
    },
    updateUserPassword(userId, newPasswordHash, nowIso) {
      const conn = ensureOpen();
      return runInTransaction(conn, () => {
        conn.prepare(`
          UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?
        `).run(newPasswordHash, nowIso, userId);
        conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso, userId);
        return mapUserRow(conn.prepare('SELECT * FROM users WHERE id = ?').get(userId));
      });
    },
    touchUserLogin(userId, nowIso) {
      const conn = ensureOpen();
      runInTransaction(conn, () => {
        conn.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, userId);
      });
    },
    insertRefreshToken({ id, userId, tokenHash, userAgent = '', expiresAt, createdAt }) {
      const conn = ensureOpen();
      runInTransaction(conn, () => {
        conn.prepare(`
          INSERT INTO refresh_tokens (id, user_id, token_hash, user_agent, expires_at, revoked_at, created_at)
          VALUES (?, ?, ?, ?, ?, NULL, ?)
        `).run(id, userId, tokenHash, userAgent, expiresAt, createdAt);
      });
    },
    rotateRefreshTokenTx({ currentTokenHash, nextId, nextTokenHash, userAgent = '', nextExpiresAt, nowIso }) {
      const conn = ensureOpen();
      return runInTransaction(conn, () => {
        const tokenRow = conn.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?').get(currentTokenHash);
        if (!tokenRow) return { ok: false, reason: 'not_found' };
        if (tokenRow.revoked_at !== null) {
          // 检测到已被轮换作废的旧刷新令牌遭重放，吊销该用户全部活跃会话并递增 token_version。
          conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso, tokenRow.user_id);
          conn.prepare('UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?').run(nowIso, tokenRow.user_id);
          return { ok: false, reason: 'reused', userId: tokenRow.user_id };
        }
        if (tokenRow.expires_at <= nowIso) {
          conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(nowIso, tokenRow.id);
          return { ok: false, reason: 'expired' };
        }
        const user = conn.prepare('SELECT * FROM users WHERE id = ?').get(tokenRow.user_id);
        if (!user || user.status !== 'active') {
          conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(nowIso, tokenRow.id);
          return { ok: false, reason: 'inactive' };
        }
        conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(nowIso, tokenRow.id);
        conn.prepare(`
          INSERT INTO refresh_tokens (id, user_id, token_hash, user_agent, expires_at, revoked_at, created_at)
          VALUES (?, ?, ?, ?, ?, NULL, ?)
        `).run(nextId, user.id, nextTokenHash, userAgent, nextExpiresAt, nowIso);
        return { ok: true, user: mapUserRow(user) };
      });
    },
    revokeRefreshToken(tokenHash, nowIso, { userId = null, allDevices = false } = {}) {
      const conn = ensureOpen();
      runInTransaction(conn, () => {
        if (tokenHash) {
          conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(nowIso, tokenHash);
        }
        if (allDevices && userId) {
          conn.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso, userId);
          conn.prepare('UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?').run(nowIso, userId);
        }
      });
    },
  };

  // ---- 每用户 BYOK 模型渠道与加密密钥表读写接口 ----

  const providerStore = {
    getUserProvidersState(userId = 1) {
      const conn = ensureOpen();
      const rows = conn.prepare('SELECT * FROM user_providers WHERE user_id = ? ORDER BY rowid ASC').all(userId);
      const metaRows = conn.prepare("SELECT key, value FROM user_meta WHERE user_id = ? AND key IN ('active_provider_id', 'active_model', 'deleted_preset_providers')").all(userId);
      const meta = Object.fromEntries(metaRows.map(r => [r.key, r.value]));
      return {
        activeProviderId: meta.active_provider_id || null,
        activeModel: meta.active_model || null,
        deletedPresets: parseJsonColumn(meta.deleted_preset_providers, []),
        providers: rows.map(r => ({
          id: r.id,
          name: r.name,
          custom: Boolean(r.custom),
          noKeyNeeded: Boolean(r.no_key_needed),
          baseUrl: r.base_url,
          keyLink: r.key_link,
          models: parseJsonColumn(r.models_json, []),
          selectedModels: r.selected_models_json === null || r.selected_models_json === undefined
            ? null
            : parseJsonColumn(r.selected_models_json, []),
          encryptedKey: r.encrypted_api_key || null,
          keyHint: r.key_hint || '',
          verifiedAt: r.verified_at || null,
          updatedAt: r.updated_at,
        })),
      };
    },
    saveUserProviderStateTx(userId = 1, { activeProviderId, activeModel, entry, deletedPresets = null }) {
      const conn = ensureOpen();
      const nowIso = new Date().toISOString();
      const serializedSelected = Array.isArray(entry.selectedModels) ? JSON.stringify(entry.selectedModels) : null;
      runInTransaction(conn, () => {
        conn.prepare(`
          INSERT INTO user_providers (
            user_id, id, name, custom, no_key_needed, base_url, key_link, models_json, selected_models_json,
            encrypted_api_key, key_hint, verified_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, id) DO UPDATE SET
            name = excluded.name,
            custom = excluded.custom,
            no_key_needed = excluded.no_key_needed,
            base_url = excluded.base_url,
            key_link = excluded.key_link,
            models_json = excluded.models_json,
            selected_models_json = excluded.selected_models_json,
            encrypted_api_key = excluded.encrypted_api_key,
            key_hint = excluded.key_hint,
            verified_at = excluded.verified_at,
            updated_at = excluded.updated_at
        `).run(
          userId,
          entry.id,
          entry.name,
          entry.custom ? 1 : 0,
          entry.noKeyNeeded ? 1 : 0,
          entry.baseUrl,
          entry.keyLink || '',
          JSON.stringify(entry.models || []),
          serializedSelected,
          entry.encryptedKey || null,
          entry.keyHint || '',
          entry.verifiedAt || null,
          nowIso,
        );
        const upsertMeta = conn.prepare('INSERT OR REPLACE INTO user_meta (user_id, key, value) VALUES (?, ?, ?)');
        if (activeProviderId) upsertMeta.run(userId, 'active_provider_id', activeProviderId);
        if (activeModel) upsertMeta.run(userId, 'active_model', activeModel);
        if (Array.isArray(deletedPresets)) upsertMeta.run(userId, 'deleted_preset_providers', JSON.stringify(deletedPresets));
      });
    },
    setUserActiveModel(userId = 1, { activeProviderId, activeModel, models = null, selectedModels = undefined, providerId = null }) {
      const conn = ensureOpen();
      const nowIso = new Date().toISOString();
      runInTransaction(conn, () => {
        if (providerId && Array.isArray(models)) {
          if (selectedModels !== undefined) {
            conn.prepare(`
              UPDATE user_providers SET models_json = ?, selected_models_json = ?, updated_at = ? WHERE user_id = ? AND id = ?
            `).run(JSON.stringify(models), Array.isArray(selectedModels) ? JSON.stringify(selectedModels) : null, nowIso, userId, providerId);
          } else {
            conn.prepare(`
              UPDATE user_providers SET models_json = ?, updated_at = ? WHERE user_id = ? AND id = ?
            `).run(JSON.stringify(models), nowIso, userId, providerId);
          }
        }
        const upsertMeta = conn.prepare('INSERT OR REPLACE INTO user_meta (user_id, key, value) VALUES (?, ?, ?)');
        if (activeProviderId) upsertMeta.run(userId, 'active_provider_id', activeProviderId);
        if (activeModel) upsertMeta.run(userId, 'active_model', activeModel);
      });
    },
    deleteUserProvider(userId = 1, { id, activeProviderId, activeModel, deletedPresets = null }) {
      const conn = ensureOpen();
      runInTransaction(conn, () => {
        conn.prepare('DELETE FROM user_providers WHERE user_id = ? AND id = ?').run(userId, id);
        const upsertMeta = conn.prepare('INSERT OR REPLACE INTO user_meta (user_id, key, value) VALUES (?, ?, ?)');
        if (activeProviderId) upsertMeta.run(userId, 'active_provider_id', activeProviderId);
        if (activeModel) upsertMeta.run(userId, 'active_model', activeModel);
        if (Array.isArray(deletedPresets)) upsertMeta.run(userId, 'deleted_preset_providers', JSON.stringify(deletedPresets));
      });
    },
    setUserDeletedPresets(userId = 1, deletedPresets = []) {
      const conn = ensureOpen();
      runInTransaction(conn, () => {
        conn.prepare('INSERT OR REPLACE INTO user_meta (user_id, key, value) VALUES (?, ?, ?)').run(
          userId,
          'deleted_preset_providers',
          JSON.stringify(Array.isArray(deletedPresets) ? deletedPresets : []),
        );
      });
    },
    replaceAllUserProvidersTx(userId = 1, { activeProviderId, activeModel, entries }) {
      const conn = ensureOpen();
      const nowIso = new Date().toISOString();
      runInTransaction(conn, () => {
        conn.prepare('DELETE FROM user_providers WHERE user_id = ?').run(userId);
        const insertStmt = conn.prepare(`
          INSERT INTO user_providers (
            user_id, id, name, custom, no_key_needed, base_url, key_link, models_json, selected_models_json,
            encrypted_api_key, key_hint, verified_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const entry of entries) {
          insertStmt.run(
            userId,
            entry.id,
            entry.name,
            entry.custom ? 1 : 0,
            entry.noKeyNeeded ? 1 : 0,
            entry.baseUrl,
            entry.keyLink || '',
            JSON.stringify(entry.models || []),
            Array.isArray(entry.selectedModels) ? JSON.stringify(entry.selectedModels) : null,
            entry.encryptedKey || null,
            entry.keyHint || '',
            entry.verifiedAt || null,
            nowIso,
          );
        }
        const upsertMeta = conn.prepare('INSERT OR REPLACE INTO user_meta (user_id, key, value) VALUES (?, ?, ?)');
        if (activeProviderId) upsertMeta.run(userId, 'active_provider_id', activeProviderId);
        if (activeModel) upsertMeta.run(userId, 'active_model', activeModel);
      });
    },
  };

  function createBackupSnapshot(suffix = 'restore') {
    if (!dbFile || !existsSync(dbFile)) return null;
    const conn = ensureOpen();
    try {
      conn.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch { /* 非 WAL 或已空闲时继续复制 */ }
    const backupPath = `${dbFile}.bak_before_${suffix}.${Date.now()}`;
    copyFileSync(dbFile, backupPath);
    return backupPath;
  }

  function close() {
    if (!db) return;
    try { db.close(); } finally { db = null; }
  }

  return {
    kind: 'sqlite',
    location: dbFile,
    limits,
    load,
    save,
    createBackupSnapshot,
    close,
    usageStore: {
      getAiGuardSettings,
      setAiDailyLimit,
      getAiUsageSummary,
      recordAiUsageStart,
      recordAiUsageFinish,
      listAiUsageLogs,
    },
    authStore,
    providerStore,
  };
}
