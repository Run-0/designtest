import { readFileSync, writeSync, existsSync, mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InputError } from './domain.mjs';
import { encryptSecret, decryptSecret } from './crypto-creds.mjs';
import {
  API, MODEL, DEFAULT_DAILY_LIMIT_CNY, MAX_DAILY_LIMIT_CNY, MIN_DAILY_LIMIT_CNY,
  MAX_OUTPUT_TOKENS, MAX_REQUEST_BYTES, MIN_ACCOUNT_BALANCE_CNY, DEFAULT_TIMEZONE, PROVIDERS,
  isPrivateOrLocalHostname, normalizeProviderBaseUrl, maskKeyHint, beijingDayKey,
  estimateUsageCny, normalizeModelsList, filterDefaultChatModels, validateModelArrayInput,
  resolveVisibleModels, buildPresetProvidersList, isPidAlive, describeAiAvailability,
  buildSeedProviderMap, extractRemoteErrorDetail,
} from './ai-providers.mjs';
import { atomic, createJsonUsageStore, dpapi } from './ai-usage-fallback.mjs';

export {
  DEFAULT_DAILY_LIMIT_CNY, PROVIDERS, isPrivateOrLocalHostname, normalizeProviderBaseUrl,
  maskKeyHint, beijingDayKey, estimateUsageCny, resolveVisibleModels, buildPresetProvidersList,
  describeAiAvailability, dpapi,
};

export function createAiClient({
  directory = null,
  usageStore = null,
  providerStore = null,
  masterKeyBytes = null,
  multiTenant = false,
  allowLocalHttp = !multiTenant,
  fetchImpl = fetch,
  protect = value => dpapi(value),
  unprotect = value => dpapi(value, true),
  clock = () => Date.now(),
  allowToppedUp = true,
}) {
  const isDbMultiTenant = Boolean(multiTenant && providerStore);
  if (!isDbMultiTenant && !directory) {
    throw new InputError('缺少 AI 凭据存储目录配置。');
  }
  if (isDbMultiTenant && (!Buffer.isBuffer(masterKeyBytes) || masterKeyBytes.length < 32)) {
    throw new InputError('多租户模式下缺少有效的高熵 CREDS_MASTER_KEY。', 500);
  }

  if (directory) mkdirSync(directory, { recursive: true });
  const keyFile = directory ? join(directory, 'deepseek-key.dpapi.json') : null;
  const providersFile = directory ? join(directory, 'ai-providers.dpapi.json') : null;
  const lockFile = directory ? join(directory, 'ai-request.lock') : null;
  const usageAdapter = usageStore ?? createJsonUsageStore(directory, clock);

  // 单机兼容状态（仅当 !isDbMultiTenant 时使用）
  let busy = false;
  const keyCaches = new Map();
  let multiStoreLoaded = false;
  let legacyProviderId = null;
  let singleActiveProviderId = 'DeepSeek';
  let singleActiveModel = MODEL;
  const singleProviderMap = buildSeedProviderMap({ excludeLocalOnly: !allowLocalHttp });
  const singleDeletedPresets = new Set();

  // 多租户按 userId 分离的并发锁集合及进行中元数据
  const activeUsers = new Set();
  const activeTaskStartedAt = new Map();

  if (!isDbMultiTenant) {
    if (existsSync(providersFile)) {
      try {
        const parsed = JSON.parse(readFileSync(providersFile, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1 || !Array.isArray(parsed.providers)) {
          throw new Error();
        }
        multiStoreLoaded = true;
        if (Array.isArray(parsed.deletedPresets)) {
          for (const hiddenId of parsed.deletedPresets) {
            if (typeof hiddenId === 'string' && hiddenId.trim()) {
              singleDeletedPresets.add(hiddenId.trim());
              singleProviderMap.delete(hiddenId.trim());
            }
          }
        }
        for (const item of parsed.providers) {
          if (!item || typeof item.id !== 'string' || !item.id.trim()) throw new Error();
          if (item.encryptedKey !== null && item.encryptedKey !== undefined && typeof item.encryptedKey !== 'string') throw new Error();
          if (singleDeletedPresets.has(item.id)) continue;
          const existing = singleProviderMap.get(item.id);
          const normalizedModels = Array.isArray(item.models)
            ? [...new Set(item.models.filter(m => typeof m === 'string' && m.trim()).map(m => m.trim()))]
            : [...(existing?.models || [])];
          singleProviderMap.set(item.id, {
            id: item.id,
            name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : (existing?.name || item.id),
            custom: Boolean(item.custom ?? !existing),
            noKeyNeeded: Boolean(item.noKeyNeeded ?? existing?.noKeyNeeded),
            baseUrl: typeof item.baseUrl === 'string' ? item.baseUrl : (existing?.baseUrl || ''),
            keyLink: typeof item.keyLink === 'string' ? item.keyLink : (existing?.keyLink || ''),
            encryptedKey: item.encryptedKey || null,
            keyHint: typeof item.keyHint === 'string' ? item.keyHint : '',
            verifiedAt: item.verifiedAt ?? null,
            models: normalizedModels,
            selectedModels: Array.isArray(item.selectedModels) ? normalizeModelsList(item.selectedModels) : null,
          });
        }
        if (typeof parsed.activeProviderId === 'string' && singleProviderMap.has(parsed.activeProviderId)) {
          singleActiveProviderId = parsed.activeProviderId;
        } else if (!singleProviderMap.has(singleActiveProviderId)) {
          singleActiveProviderId = singleProviderMap.keys().next().value || 'DeepSeek';
        }
        if (typeof parsed.activeModel === 'string' && parsed.activeModel.trim()) {
          singleActiveModel = parsed.activeModel.trim();
        }
      } catch {
        throw new Error('本机多渠道凭据文件损坏，已停止加载；没有覆盖原文件。');
      }
    }

    if (existsSync(keyFile)) {
      try {
        const saved = JSON.parse(readFileSync(keyFile, 'utf8'));
        if (typeof saved.encryptedKey !== 'string') throw new Error();
        const legId = saved.provider && Object.hasOwn(PROVIDERS, saved.provider) ? saved.provider : 'DeepSeek';
        if (legId === 'Custom' && !singleProviderMap.has('Custom')) {
          singleProviderMap.set('Custom', {
            id: 'Custom',
            name: '自定义 OpenAI 兼容接口',
            custom: true,
            noKeyNeeded: false,
            baseUrl: '',
            keyLink: '',
            encryptedKey: null,
            keyHint: '',
            verifiedAt: null,
            models: [],
            selectedModels: null,
          });
        }
        const target = singleProviderMap.get(legId);
        if (target && !target.encryptedKey && !singleDeletedPresets.has(legId)) {
          legacyProviderId = legId;
          target.encryptedKey = saved.encryptedKey;
          target.keyHint = typeof saved.keyHint === 'string' ? saved.keyHint : '';
          target.verifiedAt = saved.verifiedAt ?? null;
          if (typeof saved.baseUrl === 'string' && saved.baseUrl.trim()) target.baseUrl = saved.baseUrl.trim();
          const savedModel = typeof saved.model === 'string' && saved.model.trim() ? saved.model.trim() : '';
          if (savedModel && !target.models.includes(savedModel)) {
            target.models = [savedModel, ...target.models];
          }
          if (!multiStoreLoaded) {
            singleActiveProviderId = legId;
            singleActiveModel = savedModel || MODEL;
          }
        }
      } catch {
        throw new Error('本机加密凭据文件损坏，已停止加载；没有覆盖原文件。');
      }
    }
  }

  // 在未落盘密钥前先预初始化本地用量文件，保证首次读取与损坏拦截逻辑一致。
  if (!usageStore) {
    try { usageAdapter.getAiGuardSettings(1); } catch (error) {
      throw new Error(error?.message || '用量记录无法初始化或已损坏。');
    }
  }

  function loadUserBundle(userId = 1) {
    if (!isDbMultiTenant) {
      return {
        providerMap: singleProviderMap,
        deletedPresets: new Set(singleDeletedPresets),
        activeProviderId: singleActiveProviderId,
        activeModel: singleActiveModel,
      };
    }
    const dbState = providerStore.getUserProvidersState(userId);
    const deletedPresets = new Set(Array.isArray(dbState.deletedPresets) ? dbState.deletedPresets.filter(x => typeof x === 'string') : []);
    const providerMap = buildSeedProviderMap({ excludeLocalOnly: !allowLocalHttp });
    for (const hiddenId of deletedPresets) {
      providerMap.delete(hiddenId);
    }
    for (const row of dbState.providers) {
      if (deletedPresets.has(row.id)) continue;
      const existing = providerMap.get(row.id);
      if (!allowLocalHttp && row.noKeyNeeded) continue;
      providerMap.set(row.id, {
        id: row.id,
        name: row.name || existing?.name || row.id,
        custom: Boolean(row.custom ?? !existing),
        noKeyNeeded: Boolean(row.noKeyNeeded ?? existing?.noKeyNeeded),
        baseUrl: row.baseUrl || existing?.baseUrl || '',
        keyLink: row.keyLink || existing?.keyLink || '',
        encryptedKey: row.encryptedKey || null,
        keyHint: row.keyHint || '',
        verifiedAt: row.verifiedAt || null,
        models: Array.isArray(row.models) && row.models.length ? row.models : [...(existing?.models || [])],
        selectedModels: Array.isArray(row.selectedModels) ? normalizeModelsList(row.selectedModels) : null,
      });
    }
    const fallbackId = providerMap.keys().next().value || 'DeepSeek';
    const activeProviderId = dbState.activeProviderId && providerMap.has(dbState.activeProviderId)
      ? dbState.activeProviderId
      : fallbackId;
    const activeModel = dbState.activeModel || MODEL;
    return { providerMap, deletedPresets, activeProviderId, activeModel };
  }

  const isEntryReady = entry => {
    if (!entry) return false;
    if (entry.noKeyNeeded) return Boolean(entry.verifiedAt && entry.baseUrl);
    if (!entry.encryptedKey || !entry.verifiedAt) return false;
    if (!isDbMultiTenant && !multiStoreLoaded && entry.id === legacyProviderId && !existsSync(keyFile)) return false;
    return true;
  };

  function persistSingleProviders() {
    multiStoreLoaded = true;
    const serializedProviders = [...singleProviderMap.values()].map(p => ({
      id: p.id,
      name: p.name,
      custom: Boolean(p.custom),
      noKeyNeeded: Boolean(p.noKeyNeeded),
      baseUrl: p.baseUrl,
      keyLink: p.keyLink,
      encryptedKey: p.encryptedKey,
      keyHint: p.keyHint,
      verifiedAt: p.verifiedAt,
      models: p.models,
      selectedModels: Array.isArray(p.selectedModels) ? [...p.selectedModels] : null,
    }));
    atomic(providersFile, {
      schemaVersion: 1,
      activeProviderId: singleActiveProviderId,
      activeModel: singleActiveModel,
      deletedPresets: [...singleDeletedPresets],
      providers: serializedProviders,
    });
  }

  function encryptKeyForUser(userId, providerId, plaintext) {
    if (isDbMultiTenant) {
      return encryptSecret(plaintext, masterKeyBytes, { userId, providerId });
    }
    return protect(plaintext);
  }

  function decryptKeyForUser(userId, entry) {
    if (!entry) throw new InputError('所选模型渠道不存在。');
    if (entry.noKeyNeeded && !entry.encryptedKey) return '';
    if (!entry.encryptedKey || (!isDbMultiTenant && !multiStoreLoaded && entry.id === legacyProviderId && !existsSync(keyFile))) {
      throw new InputError('请先在设置页为当前渠道保存专用 API 密钥。');
    }
    if (isDbMultiTenant) {
      // HKDF + AES-256-GCM 耗时亚毫秒级，不在服务端内存跨请求缓存用户明文密钥。
      return decryptSecret(entry.encryptedKey, masterKeyBytes, { userId, providerId: entry.id });
    }
    if (!keyCaches.has(entry.id)) {
      keyCaches.set(entry.id, unprotect(entry.encryptedKey));
    }
    return keyCaches.get(entry.id);
  }

  function safeUsageSummary(nowMs, userId = 1) {
    const dayKey = beijingDayKey(nowMs);
    if (!dayKey) return null;
    try {
      return usageAdapter.getAiUsageSummary(dayKey, userId);
    } catch {
      return null;
    }
  }

  function publicProviders(providerMap) {
    return [...providerMap.values()].map(p => ({
      id: p.id,
      name: p.name,
      custom: Boolean(p.custom),
      noKeyNeeded: Boolean(p.noKeyNeeded),
      hasKey: isEntryReady(p),
      keyHint: isEntryReady(p) && !p.noKeyNeeded ? (p.keyHint || (isDbMultiTenant ? '已加密托管' : '已本机加密保存')) : '',
      baseUrl: p.baseUrl,
      keyLink: p.keyLink || '',
      models: [...p.models],
      selectedModels: Array.isArray(p.selectedModels) ? [...p.selectedModels] : null,
      visibleModels: resolveVisibleModels(p),
    }));
  }

  function inspectLock(userId = 1) {
    if (isDbMultiTenant ? activeUsers.has(userId) : busy) {
      return {
        kind: 'active',
        startedAt: activeTaskStartedAt.get(userId) || null,
        pid: process.pid,
        pidAlive: true,
        canClear: false,
      };
    }
    if (!isDbMultiTenant && lockFile && existsSync(lockFile)) {
      let pid = null;
      let startedAt = null;
      try {
        const parsed = JSON.parse(readFileSync(lockFile, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          if (Number.isSafeInteger(parsed.pid)) pid = parsed.pid;
          if (typeof parsed.startedAt === 'string') startedAt = parsed.startedAt;
        }
      } catch {
        // 旧版空锁或测试写入的纯文本锁文件，视为可确认清理的残留锁
      }
      const externalAlive = Boolean(pid && pid !== process.pid && isPidAlive(pid));
      return {
        kind: externalAlive ? 'external' : 'stale',
        pid,
        pidAlive: externalAlive,
        startedAt,
        canClear: !externalAlive,
      };
    }
    return null;
  }

  function isLocked(userId = 1) {
    return inspectLock(userId) !== null;
  }

  function clearStaleLock(userId = 1) {
    const info = inspectLock(userId);
    if (!info) return status(userId);
    if (info.kind === 'active') {
      throw new InputError('后台仍有 AI 任务正在运行，请等待完成，不能强制解除保护锁。', 409);
    }
    if (info.kind === 'external' && info.pidAlive) {
      throw new InputError(`检测到另一个服务进程（PID ${info.pid}）仍在运行，请先核对或等待其结束。`, 409);
    }
    if (lockFile && existsSync(lockFile)) {
      unlinkSync(lockFile);
    }
    return status(userId);
  }

  function publicDeletedPresets(deletedSet) {
    const out = [];
    for (const id of deletedSet || []) {
      const conf = PROVIDERS[id];
      if (!conf || id === 'Custom') continue;
      if (!allowLocalHttp && conf.noKeyNeeded) continue;
      out.push({ id, name: conf.name, baseUrl: conf.baseUrl, keyLink: conf.keyLink || '' });
    }
    return out;
  }

  function status(userId = 1) {
    const nowMs = clock();
    const usageSummary = safeUsageSummary(nowMs, userId);
    const { providerMap, deletedPresets, activeProviderId, activeModel } = loadUserBundle(userId);
    const activeEntry = providerMap.get(activeProviderId) || providerMap.values().next().value || null;
    const readyList = [...providerMap.values()].filter(isEntryReady);
    const hasConfiguration = isEntryReady(activeEntry) || readyList.length > 0;
    const displayEntry = isEntryReady(activeEntry) ? activeEntry : (readyList[0] || activeEntry);
    const effectiveModel = displayEntry && displayEntry.id === activeEntry?.id
      ? (activeModel || displayEntry.models[0] || MODEL)
      : (displayEntry?.models[0] || MODEL);
    const lockInfo = inspectLock(userId);
    return {
      configured: hasConfiguration,
      provider: displayEntry?.id || 'DeepSeek',
      providerId: displayEntry?.id || 'DeepSeek',
      providerName: displayEntry?.name || 'DeepSeek',
      model: effectiveModel,
      baseUrl: displayEntry?.baseUrl || API,
      lastVerifiedAt: displayEntry?.verifiedAt || null,
      providers: publicProviders(providerMap),
      deletedPresets: publicDeletedPresets(deletedPresets),
      usageSummary,
      availability: describeAiAvailability({
        configured: hasConfiguration,
        usageSummary,
        locked: lockInfo !== null,
        lockInfo,
        now: nowMs,
      }),
    };
  }

  function updateGuard({ dailyLimitCny }, userId = 1) {
    try {
      usageAdapter.setAiDailyLimit(dailyLimitCny, userId);
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError(error?.message || '更新每日防刷上限失败。');
    }
    return status(userId);
  }

  async function readOnly(path, apiKey, rawBaseUrl) {
    const cleanUrl = normalizeProviderBaseUrl(rawBaseUrl || API, { allowLocalHttp });
    const target = `${cleanUrl}${path}`;
    const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    let response;
    try {
      response = await fetchImpl(target, { headers, signal: AbortSignal.timeout(15000), redirect: 'error' });
    } catch {
      throw new InputError('无法连接模型服务接口，请检查网络与接口地址后重试。', 502);
    }
    if (!response.ok) {
      const err = new InputError(
        response.status === 401 || response.status === 403
          ? '密钥验证失败，请检查是否复制完整。'
          : `模型服务只读验证失败（HTTP ${response.status}），未发起付费生成。`,
        response.status >= 400 && response.status < 500 ? response.status : 400,
      );
      err.httpStatus = response.status;
      throw err;
    }
    return response.json();
  }

  function verifyAccountBalance(balance) {
    const cny = Array.isArray(balance?.balance_infos) ? balance.balance_infos.find(entry => entry?.currency === 'CNY') : null;
    const amount = value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
    const granted = amount(cny?.granted_balance);
    const topped = amount(cny?.topped_up_balance);
    if (balance?.is_available !== true || !cny || !Number.isFinite(granted) || !Number.isFinite(topped)) {
      throw new InputError('无法确认可用余额，已暂停模型生成。');
    }
    if (!allowToppedUp && topped !== 0) {
      throw new InputError('当前策略仅允许使用赠送余额；检测到充值余额后已暂停。');
    }
    const totalAvailable = allowToppedUp ? (granted + topped) : granted;
    if (totalAvailable < MIN_ACCOUNT_BALANCE_CNY) {
      throw new InputError(`可用账户余额不足 ¥${MIN_ACCOUNT_BALANCE_CNY.toFixed(2)}，已停止，不会自动充值。`);
    }
    return { grantedCny: granted, toppedUpCny: topped };
  }

  function extractModelIds(modelsPayload) {
    const list = Array.isArray(modelsPayload?.data)
      ? modelsPayload.data.map(entry => entry?.id)
      : Array.isArray(modelsPayload?.models)
        ? modelsPayload.models.map(entry => entry?.name || entry?.id)
        : [];
    return [...new Set(list.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))];
  }

  function validateKeyFormat(providerId, apiKey) {
    const isStrictSk = providerId === 'DeepSeek' || providerId === 'OpenAI';
    const keyPattern = isStrictSk ? /^sk-[a-zA-Z0-9_-]{20,240}$/ : /^[^\s\0]{6,240}$/;
    if (!apiKey || !keyPattern.test(apiKey)) {
      throw new InputError(providerId === 'DeepSeek' ? '请输入完整的 DeepSeek API 密钥。' : '请输入完整的 API 密钥。');
    }
  }

  async function installKey(value, options = {}, userId = 1) {
    let provider = 'DeepSeek';
    let apiKey = '';
    let model = '';
    let baseUrl = '';
    let overwrite = Boolean(options?.overwrite);

    if (typeof value === 'string') {
      apiKey = value.trim();
    } else if (value && typeof value === 'object') {
      provider = typeof value.provider === 'string' && Object.hasOwn(PROVIDERS, value.provider) ? value.provider : 'DeepSeek';
      apiKey = typeof value.apiKey === 'string' ? value.apiKey.trim() : '';
      model = typeof value.model === 'string' ? value.model.trim() : '';
      baseUrl = typeof value.baseUrl === 'string' ? value.baseUrl.trim() : '';
      if (value.overwrite) overwrite = true;
    }

    validateKeyFormat(provider, apiKey);

    if (!isDbMultiTenant && existsSync(keyFile) && !overwrite) {
      throw new InputError('本机已有专用凭据，为避免覆盖，未重复保存。');
    }

    const conf = PROVIDERS[provider] || PROVIDERS.DeepSeek;
    if (!model) model = conf.defaultModel;
    baseUrl = normalizeProviderBaseUrl(baseUrl || conf.baseUrl, { allowLocalHttp });

    let verifiedBalance = null;
    let observedModelIds = [];

    if (provider === 'DeepSeek') {
      const balance = await readOnly('/user/balance', apiKey, baseUrl);
      const models = await readOnly('/models', apiKey, baseUrl);
      verifiedBalance = verifyAccountBalance(balance);
      observedModelIds = extractModelIds(models);
      if (!observedModelIds.includes(model)) {
        throw new InputError(`当前账号可用模型列表中没有已配置型号（${model}），未保存密钥。`);
      }
    } else {
      const probeRes = await readOnly(conf.probePath, apiKey, baseUrl);
      observedModelIds = extractModelIds(probeRes);
    }

    const encryptedKey = encryptKeyForUser(userId, provider, apiKey);
    const verifiedAt = new Date(clock()).toISOString();
    const keyHint = maskKeyHint(apiKey);
    const bundle = loadUserBundle(userId);
    const targetEntry = bundle.providerMap.get(provider) || {
      id: provider,
      name: conf.name,
      custom: provider === 'Custom',
      noKeyNeeded: Boolean(conf.noKeyNeeded),
      baseUrl,
      keyLink: conf.keyLink || '',
      encryptedKey: null,
      keyHint: '',
      verifiedAt: null,
      models: [],
    };
    targetEntry.baseUrl = baseUrl;
    targetEntry.encryptedKey = encryptedKey;
    targetEntry.keyHint = keyHint;
    targetEntry.verifiedAt = verifiedAt;
    targetEntry.models = observedModelIds.length ? [...new Set([model, ...observedModelIds])] : [model];

    if (isDbMultiTenant) {
      providerStore.saveUserProviderStateTx(userId, {
        activeProviderId: provider,
        activeModel: model,
        entry: targetEntry,
      });
    } else {
      singleProviderMap.set(provider, targetEntry);
      singleActiveProviderId = provider;
      singleActiveModel = model;
      keyCaches.set(provider, apiKey);
      legacyProviderId = provider;
      atomic(keyFile, { provider, model, baseUrl, encryptedKey, keyHint, verifiedAt });
      if (multiStoreLoaded) persistSingleProviders();
    }
    return { ...status(userId), verifiedBalance, observedModelIds };
  }

  async function saveProvider(input = {}, userId = 1) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new InputError('渠道配置参数无效。');
    }
    const explicitModels = input.models !== undefined ? validateModelArrayInput(input.models, '模型列表') : undefined;
    const explicitSelected = input.selectedModels === undefined
      ? undefined
      : (input.selectedModels === null ? null : validateModelArrayInput(input.selectedModels, '可见模型列表'));
    const bundle = loadUserBundle(userId);
    const rawId = typeof input.id === 'string' ? input.id.trim() : '';
    const isNewCustom = input.custom === true && (!rawId || !bundle.providerMap.has(rawId));
    let entry;
    if (isNewCustom) {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 40 || name.includes('\0')) {
        throw new InputError('自定义渠道名称须为 1 到 40 个字。');
      }
      const noKeyNeeded = allowLocalHttp ? Boolean(input.noKeyNeeded) : false;
      entry = {
        id: `custom-${randomUUID().slice(0, 8)}`,
        name,
        custom: true,
        noKeyNeeded,
        baseUrl: '',
        keyLink: '',
        encryptedKey: null,
        keyHint: '',
        verifiedAt: null,
        models: [],
        selectedModels: null,
      };
    } else {
      entry = bundle.providerMap.get(rawId);
      if (!entry) throw new InputError('所选供应商渠道不存在。');
      if (entry.custom && typeof input.name === 'string' && input.name.trim()) {
        const nextName = input.name.trim();
        if (nextName.length > 40 || nextName.includes('\0')) throw new InputError('渠道名称长度无效。');
        entry.name = nextName;
      }
    }

    const cleanUrl = normalizeProviderBaseUrl(input.baseUrl ?? entry.baseUrl, { allowLocalHttp });
    const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    const isDraftCustom = isNewCustom && !incomingKey && !entry.noKeyNeeded && input.syncModels === false;
    if (incomingKey) {
      validateKeyFormat(entry.id, incomingKey);
    } else if (!entry.noKeyNeeded && !entry.encryptedKey && !isDraftCustom) {
      throw new InputError('首次配置该渠道请填写 API Key。');
    }

    const probeKey = incomingKey || (entry.encryptedKey ? decryptKeyForUser(userId, entry) : '');
    const doSync = input.syncModels !== false && !isDraftCustom;
    let verifiedBalance = null;
    let syncWarning = '';
    let observed = [];

    if (doSync) {
      if (entry.id === 'DeepSeek') {
        const balance = await readOnly('/user/balance', probeKey, cleanUrl);
        verifiedBalance = verifyAccountBalance(balance);
      }
      try {
        observed = extractModelIds(await readOnly('/models', probeKey, cleanUrl));
      } catch (error) {
        if (entry.custom && error?.httpStatus && error.httpStatus !== 401 && error.httpStatus !== 403) {
          syncWarning = `该自定义接口未提供 /models 列表（HTTP ${error.httpStatus}），后续可在工作区下拉框或下方模型筛选手动添加模型名称。`;
        } else {
          throw error;
        }
      }
    }

    if (incomingKey) {
      entry.encryptedKey = encryptKeyForUser(userId, entry.id, incomingKey);
      entry.keyHint = maskKeyHint(incomingKey);
      if (!isDbMultiTenant) keyCaches.set(entry.id, incomingKey);
    }
    entry.baseUrl = cleanUrl;
    if (!isDraftCustom) {
      entry.verifiedAt = new Date(clock()).toISOString();
    }
    if (observed.length) {
      const mergedCatalog = explicitModels?.length
        ? normalizeModelsList([...observed, ...explicitModels])
        : observed;
      entry.models = mergedCatalog;
    } else if (explicitModels !== undefined) {
      entry.models = explicitModels;
    } else if (!entry.models.length && PROVIDERS[entry.id]?.seedModels?.length) {
      entry.models = [...PROVIDERS[entry.id].seedModels];
    }

    if (explicitSelected !== undefined) {
      entry.selectedModels = explicitSelected;
      if (Array.isArray(explicitSelected) && explicitSelected.length) {
        entry.models = normalizeModelsList([...entry.models, ...explicitSelected]);
      }
    } else if (observed.length) {
      if (Array.isArray(entry.selectedModels)) {
        // 保留用户已勾选的工作区模型，不让重同步自动把不需要的语音/全量模型重新塞回去。
        entry.selectedModels = entry.selectedModels.filter(m => entry.models.includes(m));
      } else {
        // 首次同步尚未手动筛选时，如存在 asr/tts 等非对话模型则默认自动排除，仅保留对话模型。
        entry.selectedModels = filterDefaultChatModels(entry.models);
      }
    } else if (explicitModels !== undefined && Array.isArray(entry.selectedModels)) {
      entry.selectedModels = entry.selectedModels.filter(m => entry.models.includes(m));
    }

    const visibleForEntry = resolveVisibleModels(entry);
    bundle.providerMap.set(entry.id, entry);
    bundle.deletedPresets?.delete(entry.id);
    if (!isDbMultiTenant) singleDeletedPresets.delete(entry.id);
    const curActive = bundle.providerMap.get(bundle.activeProviderId) || bundle.providerMap.values().next().value;
    let nextActiveProviderId = bundle.activeProviderId;
    let nextActiveModel = bundle.activeModel;
    if (!isEntryReady(curActive) || input.activate === true) {
      nextActiveProviderId = entry.id;
      nextActiveModel = visibleForEntry[0] || entry.models[0] || PROVIDERS[entry.id]?.defaultModel || 'default';
    } else if (bundle.activeProviderId === entry.id && visibleForEntry.length && !visibleForEntry.includes(bundle.activeModel)) {
      nextActiveModel = visibleForEntry[0];
    } else if (bundle.activeProviderId === entry.id && !entry.models.includes(bundle.activeModel) && entry.models.length) {
      nextActiveModel = entry.models[0];
    }

    if (isDbMultiTenant) {
      providerStore.saveUserProviderStateTx(userId, {
        activeProviderId: nextActiveProviderId,
        activeModel: nextActiveModel,
        entry,
        deletedPresets: [...(bundle.deletedPresets || [])],
      });
    } else {
      singleActiveProviderId = nextActiveProviderId;
      singleActiveModel = nextActiveModel;
      persistSingleProviders();
    }
    return { ...status(userId), savedProviderId: entry.id, verifiedBalance, observedModelIds: observed, syncWarning };
  }

  async function syncProviderModels(providerId, userId = 1) {
    const bundle = loadUserBundle(userId);
    const targetId = providerId || bundle.activeProviderId;
    const entry = bundle.providerMap.get(targetId);
    if (!entry) throw new InputError('供应商渠道不存在。');
    if (!entry.noKeyNeeded && !entry.encryptedKey) {
      throw new InputError(`渠道「${entry.name}」尚未配置密钥。`);
    }
    const apiKey = decryptKeyForUser(userId, entry);
    const observed = extractModelIds(await readOnly('/models', apiKey, entry.baseUrl));
    if (!observed.length) {
      throw new InputError(`未能从「${entry.name}」读取到模型列表，可在工作区下拉框或设置里手动添加模型 ID 使用。`);
    }
    entry.models = observed;
    if (Array.isArray(entry.selectedModels)) {
      entry.selectedModels = entry.selectedModels.filter(m => observed.includes(m));
    } else {
      entry.selectedModels = filterDefaultChatModels(observed);
    }
    entry.verifiedAt = entry.verifiedAt || new Date(clock()).toISOString();
    const visibleForEntry = resolveVisibleModels(entry);
    let nextActiveModel = bundle.activeModel;
    if (bundle.activeProviderId === entry.id && visibleForEntry.length && !visibleForEntry.includes(nextActiveModel)) {
      nextActiveModel = visibleForEntry[0];
    }

    if (isDbMultiTenant) {
      providerStore.saveUserProviderStateTx(userId, {
        activeProviderId: bundle.activeProviderId,
        activeModel: nextActiveModel,
        entry,
      });
    } else {
      singleActiveModel = nextActiveModel;
      persistSingleProviders();
    }
    return { ...status(userId), syncedProviderId: entry.id, observedModelIds: observed };
  }

  function clearProviderOrDelete({ id, action = 'clearKey' } = {}, userId = 1) {
    const bundle = loadUserBundle(userId);
    if (action === 'restore') {
      const conf = PROVIDERS[id];
      if (!conf || id === 'Custom' || (!allowLocalHttp && conf.noKeyNeeded)) {
        throw new InputError('所选预设供应商不存在或当前模式不可用。');
      }
      bundle.deletedPresets.delete(id);
      if (!isDbMultiTenant) {
        singleDeletedPresets.delete(id);
        if (!singleProviderMap.has(id)) {
          singleProviderMap.set(id, {
            id,
            name: conf.name,
            custom: false,
            noKeyNeeded: Boolean(conf.noKeyNeeded),
            baseUrl: conf.baseUrl,
            keyLink: conf.keyLink || '',
            encryptedKey: null,
            keyHint: '',
            verifiedAt: null,
            models: [...(conf.seedModels || [])],
            selectedModels: null,
          });
        }
        persistSingleProviders();
      } else {
        // 恢复为空渠道（无任何旧 API Key，需重新填写密钥）
        providerStore.setUserDeletedPresets(userId, [...bundle.deletedPresets]);
      }
      return status(userId);
    }

    const entry = bundle.providerMap.get(id);
    if (!entry) throw new InputError('所选供应商渠道不存在。');
    if (action === 'delete') {
      if (bundle.providerMap.size <= 1) {
        throw new InputError('至少保留 1 个供应商渠道。');
      }
      entry.encryptedKey = null;
      entry.keyHint = '';
      entry.verifiedAt = null;
      bundle.providerMap.delete(id);
      if (Object.hasOwn(PROVIDERS, id) && id !== 'Custom') {
        bundle.deletedPresets.add(id);
        if (!isDbMultiTenant) singleDeletedPresets.add(id);
      }
      if (!isDbMultiTenant) {
        keyCaches.delete(id);
        if ((id === 'DeepSeek' || id === legacyProviderId) && keyFile && existsSync(keyFile)) {
          try { unlinkSync(keyFile); } catch { /* ignore */ }
        }
      }
    } else {
      entry.encryptedKey = null;
      entry.keyHint = '';
      entry.verifiedAt = null;
      if (!isDbMultiTenant) {
        keyCaches.delete(id);
        if ((id === 'DeepSeek' || id === legacyProviderId) && keyFile && existsSync(keyFile)) {
          try { unlinkSync(keyFile); } catch { /* ignore */ }
        }
      }
    }
    let nextActiveProviderId = bundle.activeProviderId;
    let nextActiveModel = bundle.activeModel;
    if (!isEntryReady(bundle.providerMap.get(nextActiveProviderId))) {
      const nextReady = [...bundle.providerMap.values()].find(isEntryReady);
      if (nextReady) {
        nextActiveProviderId = nextReady.id;
        const nextReadyVisible = resolveVisibleModels(nextReady);
        nextActiveModel = nextReadyVisible[0] || nextReady.models[0] || PROVIDERS[nextReady.id]?.defaultModel || 'default';
      } else {
        const firstLeft = bundle.providerMap.values().next().value;
        nextActiveProviderId = firstLeft?.id || 'DeepSeek';
        nextActiveModel = firstLeft?.models?.[0] || MODEL;
      }
    }

    if (isDbMultiTenant) {
      if (action === 'delete') {
        providerStore.deleteUserProvider(userId, {
          id,
          activeProviderId: nextActiveProviderId,
          activeModel: nextActiveModel,
          deletedPresets: [...bundle.deletedPresets],
        });
      } else {
        providerStore.saveUserProviderStateTx(userId, {
          activeProviderId: nextActiveProviderId,
          activeModel: nextActiveModel,
          entry,
          deletedPresets: [...bundle.deletedPresets],
        });
      }
    } else {
      singleActiveProviderId = nextActiveProviderId;
      singleActiveModel = nextActiveModel;
      persistSingleProviders();
    }
    return status(userId);
  }

  function setActiveModel({ providerId, model } = {}, userId = 1) {
    const bundle = loadUserBundle(userId);
    const pid = typeof providerId === 'string' && providerId.trim() ? providerId.trim() : bundle.activeProviderId;
    const entry = bundle.providerMap.get(pid);
    if (!entry || !isEntryReady(entry)) {
      throw new InputError('所选模型所属的供应商渠道尚未配置或未就绪。');
    }
    const cleanModel = typeof model === 'string' ? model.trim() : '';
    if (!cleanModel || cleanModel.length > 120 || /[\0\r\n]/.test(cleanModel)) {
      throw new InputError('模型名称须为 1 到 120 个字符的有效标识。');
    }
    if (!entry.models.includes(cleanModel)) {
      entry.models.push(cleanModel);
    }
    if (Array.isArray(entry.selectedModels) && !entry.selectedModels.includes(cleanModel)) {
      entry.selectedModels.push(cleanModel);
    }

    if (isDbMultiTenant) {
      providerStore.setUserActiveModel(userId, {
        activeProviderId: entry.id,
        activeModel: cleanModel,
        providerId: entry.id,
        models: entry.models,
        selectedModels: entry.selectedModels,
      });
    } else {
      singleActiveProviderId = entry.id;
      singleActiveModel = cleanModel;
      persistSingleProviders();
    }
    return status(userId);
  }

  async function chat(messages, options = {}, userId = 1) {
    const bundle = loadUserBundle(userId);
    const entry = bundle.providerMap.get(bundle.activeProviderId) || bundle.providerMap.get('DeepSeek');
    if (!isEntryReady(entry)) throw new InputError('请先连接并验证模型密钥。');
    const cleanBaseUrl = normalizeProviderBaseUrl(entry.baseUrl, { allowLocalHttp });
    const requestTime = clock();
    const dayKey = beijingDayKey(requestTime);
    if (!dayKey) throw new InputError('本机系统时间不可读，已暂停模型调用。');

    let summary;
    try {
      summary = usageAdapter.getAiUsageSummary(dayKey, userId);
    } catch {
      throw new InputError('无法读取可靠的用量记录或防刷配置，模型调用已暂停。');
    }
    if (isDbMultiTenant ? activeUsers.has(userId) : busy) {
      throw new InputError('另一个模型请求正在执行，请稍后再试。', 409);
    }
    if (!summary.unlimited && typeof summary.dailyLimitCny === 'number' && summary.todaySpentCny >= summary.dailyLimitCny) {
      throw new InputError(`已达到每日防刷上限（¥${summary.dailyLimitCny.toFixed(2)}），明日北京时间 00:00 自动重置，也可在设置开启「不限制」。`);
    }
    if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(name => !['tools', 'tool_choice', 'response_format', 'taskLabel', 'onDelta'].includes(name))) {
      throw new InputError('模型请求超出已授权参数范围。');
    }
    const { taskLabel: rawTaskLabel = '', onDelta, ...apiOptions } = options;
    if (typeof rawTaskLabel !== 'string' || rawTaskLabel.length > 40) {
      throw new InputError('任务标签参数无效。');
    }
    if (onDelta !== undefined && typeof onDelta !== 'function') {
      throw new InputError('流式回调参数无效。');
    }
    const taskLabel = rawTaskLabel.trim() || null;
    const streamMode = typeof onDelta === 'function';

    const effectiveModel = bundle.activeModel || entry.models[0] || MODEL;
    const isDeepSeek = entry.id === 'DeepSeek';
    const isMiMo = entry.id === 'MiMo' || /(^|[^a-z])mimo([^a-z]|$)/i.test(effectiveModel);
    const isReasoner = /reasoner|r1|qwq|^o[134]/i.test(effectiveModel);
    const payload = {
      model: effectiveModel,
      messages,
      stream: streamMode,
      ...(streamMode ? { stream_options: { include_usage: true } } : {}),
      max_tokens: MAX_OUTPUT_TOKENS,
      ...apiOptions,
    };
    if ((isDeepSeek || isMiMo) && !isReasoner) {
      // 小米 MiMo 与 DeepSeek 非推理型号默认关闭长思考，防止把 1600 输出额度耗在思考链上造成 JSON 截断。
      payload.thinking = { type: 'disabled' };
    }

    if (payload.model !== effectiveModel || payload.stream !== streamMode || payload.max_tokens !== MAX_OUTPUT_TOKENS || ((isDeepSeek || isMiMo) && !isReasoner && payload.thinking?.type !== 'disabled')) {
      throw new InputError('模型请求超出已授权参数范围。');
    }
    if (payload.tools && (!Array.isArray(payload.tools) || payload.tools.length !== 1 || payload.tools[0]?.type !== 'function' || payload.tools[0]?.function?.name !== 'read_materials')) {
      throw new InputError('不允许调用未授权工具。');
    }
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_REQUEST_BYTES) {
      throw new InputError('本次资料过长，超过单次费用保护上限（12000 字节）。请缩短资料后重试。');
    }

    if (isDbMultiTenant) activeUsers.add(userId);
    else busy = true;
    activeTaskStartedAt.set(userId, new Date(clock()).toISOString());

    const requestId = randomUUID();
    let recordedStart = false;
    let lockHandle;
    try {
      if (!isDbMultiTenant && lockFile) {
        try {
          lockHandle = openSync(lockFile, 'wx', 0o600);
          try {
            writeSync(lockHandle, JSON.stringify({
              pid: process.pid,
              startedAt: activeTaskStartedAt.get(userId),
            }));
          } catch { /* 锁文件写入元信息失败不影响排他锁本身 */ }
        } catch (error) {
          if (error.code === 'EEXIST') throw new InputError('另一个本机实例正在调用模型，或上次退出遗留了保护锁。未继续花费，请稍后或核对解除残留锁。', 409);
          throw error;
        }
      }

      const freshSummary = usageAdapter.getAiUsageSummary(dayKey, userId);
      if (!freshSummary.unlimited && typeof freshSummary.dailyLimitCny === 'number' && freshSummary.todaySpentCny >= freshSummary.dailyLimitCny) {
        throw new InputError(`已达每日防刷上限 ¥${freshSummary.dailyLimitCny.toFixed(2)}，不能继续调用。`);
      }
      const apiKey = decryptKeyForUser(userId, entry);
      if (isDeepSeek) {
        verifyAccountBalance(await readOnly('/user/balance', apiKey, cleanBaseUrl));
      }

      usageAdapter.recordAiUsageStart({
        userId,
        id: requestId,
        dayKey,
        provider: entry.id,
        model: effectiveModel,
        taskLabel,
        createdAt: new Date(clock()).toISOString(),
      });
      recordedStart = true;

      const endpoint = `${cleanBaseUrl}/chat/completions`;
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: serialized,
        signal: AbortSignal.timeout(isReasoner ? 120000 : 65000),
        redirect: 'error',
      });
      if (!response.ok) {
        const detail = await extractRemoteErrorDetail(response);
        const suffix = detail ? ` · ${detail}` : '';
        throw new InputError(`模型生成未成功（HTTP ${response.status}${suffix}）。没有自动重试，也没有覆盖或替换原稿。`);
      }

      let choice;
      let usage;
      const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
      if (streamMode && response.body && contentType.includes('text/event-stream')) {
        let fullContent = '';
        let finishReason = null;
        let streamUsage = null;
        let buffer = '';
        const decoder = new TextDecoder('utf-8');
        const consumeLine = rawLine => {
          const line = rawLine.trim();
          if (!line || line.startsWith(':') || !line.startsWith('data:')) return;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') return;
          let parsed;
          try { parsed = JSON.parse(dataStr); } catch { return; }
          if (parsed?.usage && typeof parsed.usage === 'object') {
            streamUsage = parsed.usage;
          }
          const deltaChoice = parsed?.choices?.[0];
          if (!deltaChoice) return;
          if (typeof deltaChoice.finish_reason === 'string' && deltaChoice.finish_reason) {
            finishReason = deltaChoice.finish_reason;
          }
          const piece = deltaChoice.delta?.content;
          if (typeof piece === 'string' && piece.length > 0) {
            fullContent += piece;
            try { onDelta(piece, fullContent); } catch { /* 流式展示回调异常不影响主请求 */ }
          }
        };
        const reader = typeof response.body.getReader === 'function' ? response.body.getReader() : null;
        if (reader) {
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split(/\r?\n/);
              buffer = lines.pop() ?? '';
              for (const line of lines) consumeLine(line);
            }
          } finally {
            reader.releaseLock();
          }
        } else {
          for await (const chunk of response.body) {
            buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';
            for (const line of lines) consumeLine(line);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) consumeLine(buffer);

        choice = {
          finish_reason: finishReason || (fullContent.trim() ? 'stop' : null),
          message: { role: 'assistant', content: fullContent },
        };
        if (streamUsage && Number.isSafeInteger(streamUsage.prompt_tokens) && Number.isSafeInteger(streamUsage.completion_tokens)) {
          usage = streamUsage;
        } else if (fullContent.trim()) {
          // 部分兼容中转在流式模式下不返回 usage，按保守字节换算留档避免阻断流式结果
          const promptEst = Math.max(1, Math.ceil(Buffer.byteLength(serialized, 'utf8') / 3));
          const completionEst = Math.max(1, Math.ceil(Buffer.byteLength(fullContent, 'utf8') / 2));
          usage = { prompt_tokens: promptEst, completion_tokens: completionEst, total_tokens: promptEst + completionEst };
        }
      } else {
        const result = await response.json();
        choice = result?.choices?.[0];
        usage = result?.usage;
        if (streamMode && typeof choice?.message?.content === 'string' && choice.message.content) {
          try { onDelta(choice.message.content, choice.message.content); } catch { /* ignore */ }
        }
      }

      const responseShape = {
        finishReason: choice?.finish_reason ?? null,
        messageFields: Object.keys(choice?.message ?? {}).filter(field => field !== 'reasoning_content'),
        toolCalls: Array.isArray(choice?.message?.tool_calls)
          ? choice.message.tool_calls.map(call => ({ type: call.type, name: call.function?.name, hasId: typeof call.id === 'string' }))
          : null,
        contentPreview: typeof choice?.message?.content === 'string' ? choice.message.content.slice(0, 300) : null,
      };
      if (!choice?.message || !['stop', 'tool_calls'].includes(choice.finish_reason)) {
        throw new InputError('模型返回内容不完整或被截断，未保存为草稿。');
      }
      if (!usage || !Number.isSafeInteger(usage.prompt_tokens) || !Number.isSafeInteger(usage.completion_tokens) || usage.prompt_tokens < 0 || usage.completion_tokens < 0) {
        throw new InputError('模型没有返回可核对的用量信息，未保存生成结果。');
      }

      const totalTokens = Number.isSafeInteger(usage.total_tokens) && usage.total_tokens >= 0
        ? usage.total_tokens
        : (usage.prompt_tokens + usage.completion_tokens);
      const estimatedCny = estimateUsageCny(entry.id, effectiveModel, usage);

      usageAdapter.recordAiUsageFinish({
        userId,
        id: requestId,
        status: 'success',
        promptTokens: usage.prompt_tokens,
        completionTokens: usage.completion_tokens,
        totalTokens,
        estimatedCny,
        errorMessage: null,
        responseShape,
        completedAt: new Date(clock()).toISOString(),
      });

      return {
        message: choice.message,
        usage: {
          promptTokens: usage.prompt_tokens,
          completionTokens: usage.completion_tokens,
          totalTokens,
          estimatedCny,
        },
        model: effectiveModel,
        provider: entry.id,
        providerName: entry.name,
        requestId,
      };
    } catch (error) {
      if (recordedStart) {
        try {
          usageAdapter.recordAiUsageFinish({
            userId,
            id: requestId,
            status: 'failed',
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            estimatedCny: 0,
            errorMessage: error instanceof Error ? error.message.slice(0, 300) : '请求失败',
            responseShape: null,
            completedAt: new Date(clock()).toISOString(),
          });
        } catch { /* 保持主异常 */ }
      }
      if (error instanceof InputError) throw error;
      throw new InputError('模型请求超时或连接失败。已保留原稿，没有自动重试。');
    } finally {
      activeTaskStartedAt.delete(userId);
      if (isDbMultiTenant) activeUsers.delete(userId);
      else busy = false;
      if (lockHandle !== undefined) {
        closeSync(lockHandle);
        unlinkSync(lockFile);
      }
    }
  }

  async function probeBalance(userId = 1) {
    const bundle = loadUserBundle(userId);
    const entry = bundle.providerMap.get(bundle.activeProviderId) || bundle.providerMap.get('DeepSeek');
    if (!isEntryReady(entry)) {
      return { supported: entry?.id === 'DeepSeek', checked: false, message: '尚未配置可用密钥。' };
    }
    if (entry.id !== 'DeepSeek') {
      return { supported: false, checked: false, message: `${entry.name} 暂不支持自动查询账户余额。` };
    }
    const raw = await readOnly('/user/balance', decryptKeyForUser(userId, entry), entry.baseUrl);
    const infos = Array.isArray(raw?.balance_infos) ? raw.balance_infos : [];
    const info = infos.find(entryInfo => entryInfo?.currency === 'CNY') || infos[0] || null;
    const parseNum = value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
    const grantedCny = parseNum(info?.granted_balance);
    const toppedUpCny = parseNum(info?.topped_up_balance);
    const parsedTotal = parseNum(info?.total_balance);
    const totalCny = parsedTotal ?? ((grantedCny ?? 0) + (toppedUpCny ?? 0));
    return {
      supported: true,
      checked: true,
      available: raw?.is_available === true,
      currency: typeof info?.currency === 'string' ? info.currency : 'CNY',
      totalCny,
      grantedCny,
      toppedUpCny,
      checkedAt: new Date(clock()).toISOString(),
    };
  }

  function listUsageLogs({ limit = 50, status: filterStatus = 'all' } = {}, userId = 1) {
    const nowMs = clock();
    const summary = safeUsageSummary(nowMs, userId);
    const logs = typeof usageAdapter.listAiUsageLogs === 'function'
      ? usageAdapter.listAiUsageLogs({ userId, limit, status: filterStatus })
      : [];
    return { summary, logs };
  }

  function forUser(userId = 1) {
    return {
      status: () => status(userId),
      updateGuard: input => updateGuard(input, userId),
      installKey: (value, opts) => installKey(value, opts, userId),
      saveProvider: input => saveProvider(input, userId),
      syncProviderModels: providerId => syncProviderModels(providerId, userId),
      clearProviderOrDelete: input => clearProviderOrDelete(input, userId),
      setActiveModel: input => setActiveModel(input, userId),
      chat: (messages, options) => chat(messages, options, userId),
      probeBalance: () => probeBalance(userId),
      clearStaleLock: () => clearStaleLock(userId),
      listUsageLogs: opts => listUsageLogs(opts, userId),
    };
  }

  return {
    multiTenant: isDbMultiTenant,
    allowLocalHttp,
    status,
    updateGuard,
    installKey,
    saveProvider,
    syncProviderModels,
    clearProviderOrDelete,
    setActiveModel,
    chat,
    probeBalance,
    clearStaleLock,
    listUsageLogs,
    forUser,
  };
}
