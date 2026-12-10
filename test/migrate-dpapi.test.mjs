import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { migrateDpapiProvidersToSqlite } from '../scripts/migrate-dpapi-to-gcm.mjs';
import { createSqliteStore } from '../sqlite-store.mjs';
import { decryptSecret } from '../crypto-creds.mjs';

test('migrateDpapiProvidersToSqlite：将模拟 DPAPI 多渠道凭据与遗留 DeepSeek 密钥无损转存为 HKDF+GCM 密文', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-migrate-creds-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const aiDir = join(dir, 'local');
  const dbFile = join(dir, 'workbench.db');
  const masterKey = randomBytes(32);

  // 初始化 DB 与 local AI 文件
  const initStore = createSqliteStore({ dbFile });
  initStore.load(1);
  initStore.close();

  const fakeDpapiMap = new Map([
    ['dpapi:deepseek-main', 'sk-deepseek-real-1234567890abcdef'],
    ['dpapi:custom-proxy', 'sk-proxy-real-abcdef1234567890'],
  ]);

  const { mkdirSync } = await import('node:fs');
  mkdirSync(aiDir, { recursive: true });
  await writeFile(join(aiDir, 'ai-providers.dpapi.json'), JSON.stringify({
    schemaVersion: 1,
    activeProviderId: 'DeepSeek',
    activeModel: 'deepseek-chat',
    providers: [
      {
        id: 'DeepSeek',
        name: 'DeepSeek',
        custom: false,
        noKeyNeeded: false,
        baseUrl: 'https://api.deepseek.com',
        encryptedKey: 'dpapi:deepseek-main',
        keyHint: 'sk-de••••••cdef',
        verifiedAt: '2026-12-04T10:00:00Z',
        models: ['deepseek-chat', 'deepseek-reasoner'],
        selectedModels: ['deepseek-chat'],
      },
      {
        id: 'custom-1',
        name: '我的备用渠道',
        custom: true,
        noKeyNeeded: false,
        baseUrl: 'https://relay.example.com/v1',
        encryptedKey: 'dpapi:custom-proxy',
        keyHint: 'sk-pr••••••7890',
        verifiedAt: '2026-12-04T10:05:00Z',
        models: ['gpt-4o-mini'],
      },
    ],
  }), 'utf8');

  const res = migrateDpapiProvidersToSqlite({
    dbFile,
    aiDirectory: aiDir,
    masterKeyBytes: masterKey,
    userId: 1,
    unprotect: val => fakeDpapiMap.get(val),
  });
  assert.equal(res.migratedCount, 2);
  assert.equal(res.activeProviderId, 'DeepSeek');
  assert.equal(res.activeModel, 'deepseek-chat');

  const reopened = createSqliteStore({ dbFile });
  const dbProviders = reopened.providerStore.getUserProvidersState(1);
  assert.equal(dbProviders.providers.length, 2);
  const dsRow = dbProviders.providers.find(p => p.id === 'DeepSeek');
  const customRow = dbProviders.providers.find(p => p.id === 'custom-1');
  assert.equal(decryptSecret(dsRow.encryptedKey, masterKey, { userId: 1, providerId: 'DeepSeek' }), 'sk-deepseek-real-1234567890abcdef');
  assert.deepEqual(dsRow.selectedModels, ['deepseek-chat']);
  assert.equal(decryptSecret(customRow.encryptedKey, masterKey, { userId: 1, providerId: 'custom-1' }), 'sk-proxy-real-abcdef1234567890');

  // 重复执行保持幂等不报错、不重复插入
  const second = migrateDpapiProvidersToSqlite({
    dbFile,
    aiDirectory: aiDir,
    masterKeyBytes: masterKey,
    userId: 1,
    unprotect: val => fakeDpapiMap.get(val),
  });
  assert.equal(second.migratedCount, 2);
  assert.equal(reopened.providerStore.getUserProvidersState(1).providers.length, 2);
  reopened.close();
});
