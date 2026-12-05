import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { createSqliteStore } from '../sqlite-store.mjs';
import { hashOtpCode, verifyOtpCode, hashPassword, hashOpaqueToken } from '../crypto-creds.mjs';

async function makeTempDir(t, prefix = 'solo-sqlite-v2-test-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

function buildGenuineV1Database(dbFile) {
  const db = new DatabaseSync(dbFile);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE profiles (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, audience TEXT NOT NULL, positioning TEXT NOT NULL,
      platform TEXT NOT NULL, tone TEXT NOT NULL, weekly_hours INTEGER NOT NULL, goal TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE sources (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL, url TEXT NOT NULL,
      source_type TEXT, kind TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE items (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, angle TEXT NOT NULL, reason TEXT NOT NULL,
      estimated_minutes INTEGER NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL, revision INTEGER NOT NULL,
      review_json TEXT, ai_json TEXT, published_url TEXT, published_at TEXT, metrics_json TEXT,
      archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE item_sources (
      item_id TEXT NOT NULL, source_id TEXT NOT NULL, position INTEGER NOT NULL,
      PRIMARY KEY (item_id, source_id),
      FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE RESTRICT
    );
    CREATE TABLE events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE ai_guard_settings (
      id TEXT PRIMARY KEY, daily_limit_cny REAL, timezone TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE ai_usage_logs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, day_key TEXT NOT NULL, provider TEXT NOT NULL,
      model TEXT NOT NULL, status TEXT NOT NULL, prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cny REAL NOT NULL DEFAULT 0, error_message TEXT, response_shape_json TEXT, created_at TEXT NOT NULL, completed_at TEXT
    );
  `);
  const ts = '2026-12-03T12:00:00.000Z';
  db.prepare("INSERT INTO meta (key, value) VALUES ('db_schema_version', '1'), ('app_schema_version', '1'), ('mode', 'template')").run();
  db.prepare("INSERT INTO profiles VALUES ('default', '我的私密本地实验室', '考研生', '真题解析', '小红书', '温和清楚', 6, '日更一道积分题', ?)").run(ts);
  db.prepare("INSERT INTO sources VALUES ('src-legacy-1', '内部绝密题库', '求 ∫x e^(x^2) dx 答案是 1/2 e^(x^2) + C', '', 'text', 'user', ?)").run(ts);
  db.prepare(`
    INSERT INTO items VALUES (
      'item-legacy-1', '每日一题：凑微分秒杀', '高数技巧', '旧库自带', 40, 'draft', '旧库草稿正文', 1,
      NULL, NULL, NULL, NULL, NULL, 0, ?, ?
    )
  `).run(ts, ts);
  db.prepare("INSERT INTO item_sources VALUES ('item-legacy-1', 'src-legacy-1', 0)").run();
  db.prepare("INSERT INTO events (id, type, message, created_at) VALUES ('evt-legacy-1', 'setup', '最早事件', ?), ('evt-legacy-2', 'edit', '最新事件', ?)").run(ts, ts);
  db.prepare("INSERT INTO ai_guard_settings VALUES ('default', 8.5, 'Asia/Shanghai', ?)").run(ts);
  db.prepare("INSERT INTO ai_usage_logs (id, day_key, provider, model, status, prompt_tokens, completion_tokens, total_tokens, estimated_cny, created_at, completed_at) VALUES ('log-1', '2026-12-03', 'DeepSeek', 'deepseek-flash', 'success', 100, 50, 150, 0.001, ?, ?)").run(ts, ts);
  db.close();
}

test('v1 -> v2 无损升级、WAL 备份与 ADMIN_EMAIL 防抢注锁保护旧数据', async t => {
  const dir = await makeTempDir(t);
  const dbFile = join(dir, 'workbench.db');
  buildGenuineV1Database(dbFile);

  const store = createSqliteStore({ dbFile });
  const localState = store.load(1);
  assert.equal(localState.profile.name, '我的私密本地实验室');
  assert.equal(localState.sources[0].id, 'src-legacy-1');
  assert.equal(localState.items[0].id, 'item-legacy-1');
  assert.deepEqual(localState.items[0].sourceIds, ['src-legacy-1']);
  assert.equal(localState.events[0].id, 'evt-legacy-2');

  const flags = store.authStore.getMetaFlags();
  assert.equal(flags.dbSchemaVersion, '2');
  assert.equal(flags.hasLegacyData, true);
  assert.equal(flags.legacyOwnerClaimed, false);

  const files = await readdir(dir);
  assert.ok(files.some(name => name.startsWith('workbench.db.bak_before_v2.')), '升级前须自动产生完整 v1 备份');

  const otpSecret = randomBytes(32);
  const passHash = await hashPassword('StrongPassword123');
  const nowIso = '2026-12-04T12:00:00.000Z';
  const expIso = '2026-12-04T12:10:00.000Z';

  // 陌生人试图抢先注册：在 has_legacy_data=1 且未匹配 ADMIN_EMAIL 时，绝不能分到 id=1！
  store.authStore.saveEmailCode({
    email: 'stranger@example.com',
    purpose: 'register',
    codeHash: hashOtpCode(otpSecret, 'stranger@example.com', 'register', '111222'),
    expiresAt: expIso,
    createdAt: nowIso,
  });
  const strangerReg = store.authStore.registerUserWithOtpTx({
    email: 'stranger@example.com',
    displayName: '陌生创作者',
    passwordHash: passHash,
    adminEmail: 'owner@example.com',
    allowLocalClaim: false,
    nowIso,
    verifyOtpFn: expected => verifyOtpCode(otpSecret, 'stranger@example.com', 'register', '111222', expected),
  });
  assert.equal(strangerReg.ok, true);
  assert.equal(strangerReg.claimedLegacy, false);
  assert.equal(strangerReg.user.id, 2);
  assert.equal(strangerReg.user.role, 'user');
  const strangerState = store.load(2);
  assert.equal(strangerState.items.length, 0);
  assert.equal(strangerState.sources.length, 1);
  assert.notEqual(strangerState.sources[0].id, 'src-legacy-1');

  // 真正的管理员按 ADMIN_EMAIL 稍后注册，仍然准确认领 id=1 的完整历史资产。
  store.authStore.saveEmailCode({
    email: 'owner@example.com',
    purpose: 'register',
    codeHash: hashOtpCode(otpSecret, 'owner@example.com', 'register', '654321'),
    expiresAt: expIso,
    createdAt: nowIso,
  });
  const ownerReg = store.authStore.registerUserWithOtpTx({
    email: 'owner@example.com',
    displayName: '站长本人',
    passwordHash: passHash,
    adminEmail: 'owner@example.com',
    allowLocalClaim: false,
    nowIso,
    verifyOtpFn: expected => verifyOtpCode(otpSecret, 'owner@example.com', 'register', '654321', expected),
  });
  assert.equal(ownerReg.ok, true);
  assert.equal(ownerReg.claimedLegacy, true);
  assert.equal(ownerReg.user.id, 1);
  assert.equal(ownerReg.user.role, 'admin');
  assert.equal(store.load(1).items[0].id, 'item-legacy-1');
  assert.equal(store.usageStore.getAiGuardSettings(1).dailyLimitCny, 8.5);
  assert.equal(store.usageStore.getAiGuardSettings(2).dailyLimitCny, 5);
  store.close();

  // 数据库外键强制约束：用户 2 不能绑定用户 1 的资料 ID。
  const raw = new DatabaseSync(dbFile);
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.prepare(`
    INSERT INTO items (
      user_id, id, title, angle, reason, estimated_minutes, status, body, revision,
      review_json, ai_json, published_url, published_at, metrics_json, archived, created_at, updated_at
    ) VALUES (2, 'item-u2', 'U2 标题', '角', '理', 30, 'idea', '', 0, NULL, NULL, NULL, NULL, NULL, 0, ?, ?)
  `).run(nowIso, nowIso);
  assert.throws(() => {
    raw.prepare("INSERT INTO item_sources (user_id, item_id, source_id, position) VALUES (2, 'item-u2', 'src-legacy-1', 0)").run();
  }, /FOREIGN KEY/);
  raw.close();
});

test('OTP 5 次试错作废 & Refresh Token 重放自动全吊销', async t => {
  const dir = await makeTempDir(t);
  const store = createSqliteStore({ dbFile: join(dir, 'auth.db') });
  store.load(1);

  const otpSecret = randomBytes(32);
  const nowIso = '2026-12-04T12:00:00.000Z';
  const expIso = '2026-12-04T12:10:00.000Z';
  const passHash = await hashPassword('MySecurePass99');

  store.authStore.saveEmailCode({
    email: 'user@example.com',
    purpose: 'register',
    codeHash: hashOtpCode(otpSecret, 'user@example.com', 'register', '888999'),
    expiresAt: expIso,
    createdAt: nowIso,
  });

  for (let i = 1; i <= 5; i += 1) {
    const attempt = store.authStore.registerUserWithOtpTx({
      email: 'user@example.com',
      displayName: '测试用户',
      passwordHash: passHash,
      allowLocalClaim: true,
      nowIso,
      verifyOtpFn: expected => verifyOtpCode(otpSecret, 'user@example.com', 'register', '000000', expected),
    });
    assert.equal(attempt.ok, false);
    assert.equal(attempt.otpError.reason, 'mismatch');
  }

  // 第 6 次就算输对 888999 也必须因为超限而被锁定作废。
  const blocked = store.authStore.registerUserWithOtpTx({
    email: 'user@example.com',
    displayName: '测试用户',
    passwordHash: passHash,
    allowLocalClaim: true,
    nowIso,
    verifyOtpFn: expected => verifyOtpCode(otpSecret, 'user@example.com', 'register', '888999', expected),
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.otpError.reason, 'too_many_attempts');

  // 重新发新码并注册。
  store.authStore.saveEmailCode({
    email: 'user@example.com',
    purpose: 'register',
    codeHash: hashOtpCode(otpSecret, 'user@example.com', 'register', '777666'),
    expiresAt: expIso,
    createdAt: nowIso,
  });
  const okReg = store.authStore.registerUserWithOtpTx({
    email: 'user@example.com',
    displayName: '测试用户',
    passwordHash: passHash,
    allowLocalClaim: true,
    nowIso,
    verifyOtpFn: expected => verifyOtpCode(otpSecret, 'user@example.com', 'register', '777666', expected),
  });
  assert.equal(okReg.ok, true);

  const hash1 = hashOpaqueToken('tok-1');
  const hash2 = hashOpaqueToken('tok-2');
  const hash3 = hashOpaqueToken('tok-3');
  store.authStore.insertRefreshToken({ id: 'jti-1', userId: 1, tokenHash: hash1, expiresAt: '2026-12-20T00:00:00Z', createdAt: nowIso });
  const rot1 = store.authStore.rotateRefreshTokenTx({
    currentTokenHash: hash1, nextId: 'jti-2', nextTokenHash: hash2, nextExpiresAt: '2026-12-20T00:00:00Z', nowIso,
  });
  assert.equal(rot1.ok, true);

  // 用已轮换作废的 tok-1 重放攻击 -> 触发全端吊销并递增 token_version！
  const replay = store.authStore.rotateRefreshTokenTx({
    currentTokenHash: hash1, nextId: 'jti-3', nextTokenHash: hash3, nextExpiresAt: '2026-12-20T00:00:00Z', nowIso,
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.reason, 'reused');
  assert.equal(store.authStore.findUserById(1).tokenVersion, 2);

  // 连带合法的新令牌 jti-2 也已被吊销，确保盗号方与受害会话强制重登。
  const afterReplay = store.authStore.rotateRefreshTokenTx({
    currentTokenHash: hash2, nextId: 'jti-4', nextTokenHash: hashOpaqueToken('tok-4'), nextExpiresAt: '2026-12-20T00:00:00Z', nowIso,
  });
  assert.equal(afterReplay.ok, false);
  assert.equal(afterReplay.reason, 'reused');
  store.close();
});
