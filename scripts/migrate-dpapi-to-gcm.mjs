import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputError } from '../domain.mjs';
import { PROVIDERS, dpapi, maskKeyHint } from '../ai-client.mjs';
import { encryptSecret, decryptSecret } from '../crypto-creds.mjs';
import { createSqliteStore } from '../sqlite-store.mjs';
import { loadRuntimeConfig } from '../env-config.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

function buildLegacyMap(aiDirectory) {
  const providersFile = join(aiDirectory, 'ai-providers.dpapi.json');
  const keyFile = join(aiDirectory, 'deepseek-key.dpapi.json');
  const resultMap = new Map();
  let activeProviderId = 'DeepSeek';
  let activeModel = 'deepseek-flash';

  if (existsSync(providersFile)) {
    const parsed = JSON.parse(readFileSync(providersFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.providers)) {
      throw new InputError('ai-providers.dpapi.json 格式损坏，已中止迁移。');
    }
    for (const entry of parsed.providers) {
      if (!entry || typeof entry.id !== 'string') continue;
      const preset = PROVIDERS[entry.id];
      resultMap.set(entry.id, {
        id: entry.id,
        name: entry.name || preset?.name || entry.id,
        custom: Boolean(entry.custom ?? !preset),
        noKeyNeeded: Boolean(entry.noKeyNeeded ?? preset?.noKeyNeeded),
        baseUrl: entry.baseUrl || preset?.baseUrl || '',
        keyLink: entry.keyLink || preset?.keyLink || '',
        models: Array.isArray(entry.models) ? entry.models : [...(preset?.seedModels || [])],
        selectedModels: Array.isArray(entry.selectedModels) ? entry.selectedModels : null,
        legacyEncryptedKey: entry.encryptedKey || null,
        keyHint: entry.keyHint || '',
        verifiedAt: entry.verifiedAt || null,
      });
    }
    if (typeof parsed.activeProviderId === 'string' && parsed.activeProviderId) {
      activeProviderId = parsed.activeProviderId;
    }
    if (typeof parsed.activeModel === 'string' && parsed.activeModel) {
      activeModel = parsed.activeModel;
    }
  }

  if (existsSync(keyFile)) {
    const saved = JSON.parse(readFileSync(keyFile, 'utf8'));
    if (saved && typeof saved.encryptedKey === 'string' && saved.encryptedKey) {
      const pid = saved.provider && Object.hasOwn(PROVIDERS, saved.provider) ? saved.provider : 'DeepSeek';
      const preset = PROVIDERS[pid];
      const existing = resultMap.get(pid);
      if (!existing || !existing.legacyEncryptedKey) {
        const models = [...new Set([
          ...(saved.model ? [saved.model] : []),
          ...(existing?.models || preset?.seedModels || []),
        ])];
        resultMap.set(pid, {
          id: pid,
          name: existing?.name || preset?.name || pid,
          custom: Boolean(existing?.custom ?? (pid === 'Custom')),
          noKeyNeeded: Boolean(existing?.noKeyNeeded ?? preset?.noKeyNeeded),
          baseUrl: saved.baseUrl || existing?.baseUrl || preset?.baseUrl || '',
          keyLink: existing?.keyLink || preset?.keyLink || '',
          models,
          legacyEncryptedKey: saved.encryptedKey,
          keyHint: saved.keyHint || existing?.keyHint || '',
          verifiedAt: saved.verifiedAt || existing?.verifiedAt || null,
        });
      }
      if (!existsSync(providersFile)) {
        activeProviderId = pid;
        if (saved.model) activeModel = saved.model;
      }
    }
  }

  return { entries: [...resultMap.values()], activeProviderId, activeModel };
}

export function migrateDpapiProvidersToSqlite({
  dbFile,
  aiDirectory,
  masterKeyBytes,
  userId = 1,
  unprotect = value => dpapi(value, true),
}) {
  if (!Buffer.isBuffer(masterKeyBytes) || masterKeyBytes.length < 32) {
    throw new InputError('缺少有效的 32 字节以上 CREDS_MASTER_KEY，已中止密钥迁移。');
  }
  const legacy = buildLegacyMap(aiDirectory);
  const migratedSummary = [];
  const entries = [];

  for (const item of legacy.entries) {
    let encryptedKey = null;
    let keyHint = item.keyHint || '';
    if (item.legacyEncryptedKey) {
      const plaintext = unprotect(item.legacyEncryptedKey);
      encryptedKey = encryptSecret(plaintext, masterKeyBytes, { userId, providerId: item.id });
      const roundTrip = decryptSecret(encryptedKey, masterKeyBytes, { userId, providerId: item.id });
      if (roundTrip !== plaintext) {
        throw new Error(`渠道 ${item.id} 密钥重加密校验不一致，已中止迁移。`);
      }
      keyHint = maskKeyHint(plaintext);
      migratedSummary.push({ id: item.id, name: item.name, keyHint, modelsCount: item.models.length });
    } else if (item.custom || item.verifiedAt) {
      migratedSummary.push({ id: item.id, name: item.name, keyHint: item.noKeyNeeded ? '免密钥' : '未填密钥', modelsCount: item.models.length });
    }

    if (encryptedKey || item.custom || item.verifiedAt) {
      entries.push({
        id: item.id,
        name: item.name,
        custom: item.custom,
        noKeyNeeded: item.noKeyNeeded,
        baseUrl: item.baseUrl,
        keyLink: item.keyLink,
        models: item.models,
        selectedModels: item.selectedModels ?? null,
        encryptedKey,
        keyHint,
        verifiedAt: item.verifiedAt,
      });
    }
  }

  const store = createSqliteStore({ dbFile });
  try {
    store.load(userId);
    store.providerStore.replaceAllUserProvidersTx(userId, {
      activeProviderId: legacy.activeProviderId,
      activeModel: legacy.activeModel,
      entries,
    });
    const verified = store.providerStore.getUserProvidersState(userId);
    if (verified.providers.length !== entries.length) {
      throw new Error('写入数据库后的渠道数量不一致，请核对备份文件。');
    }
    return {
      activeProviderId: verified.activeProviderId,
      activeModel: verified.activeModel,
      migratedCount: migratedSummary.length,
      items: migratedSummary,
    };
  } finally {
    store.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.platform !== 'win32') {
      throw new InputError('DPAPI 本机解密只能在原来生成密钥的 Windows 电脑上运行，请勿先复制到 Linux 再执行。');
    }
    const config = loadRuntimeConfig(process.env, { rootDir: ROOT, loadDotEnv: true });
    if (!config.credsMasterKey) {
      throw new InputError('请先在 .env 中填写 32 字节以上高熵 CREDS_MASTER_KEY（可用 node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))" 生成）。');
    }
    const dbFile = join(ROOT, 'data', 'workbench.db');
    const aiDirectory = join(ROOT, '.local');
    const res = migrateDpapiProvidersToSqlite({
      dbFile,
      aiDirectory,
      masterKeyBytes: config.credsMasterKey,
      userId: 1,
    });
    console.log(`密钥迁移成功（HKDF-SHA256 + AES-256-GCM -> SQLite user_id=1），共处理 ${res.migratedCount} 个渠道：`);
    for (const item of res.items) {
      console.log(`- ${item.name} (${item.id}): ${item.keyHint}，模型数 ${item.modelsCount}`);
    }
    console.log('提示：原有 .local/*.dpapi.json 未删除，保留作本机回退；上云前请勿打包上传 .local/ 与 .env。');
  } catch (error) {
    console.error('迁移失败：' + error.message);
    process.exitCode = 1;
  }
}
