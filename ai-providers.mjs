import { isIP } from 'node:net';
import { InputError } from './domain.mjs';

export const API = 'https://api.deepseek.com';
export const MODEL = 'deepseek-flash';

export const DEFAULT_DAILY_LIMIT_CNY = 5;
export const MAX_DAILY_LIMIT_CNY = 1000;
export const MIN_DAILY_LIMIT_CNY = 0.5;
export const MAX_OUTPUT_TOKENS = 1600;
export const MAX_REQUEST_BYTES = 12000;
export const MIN_ACCOUNT_BALANCE_CNY = 0.01;
export const DEFAULT_TIMEZONE = 'Asia/Shanghai';

export const PROVIDERS = {
  DeepSeek: {
    id: 'DeepSeek',
    name: 'DeepSeek',
    defaultModel: 'deepseek-flash',
    seedModels: ['deepseek-chat', 'deepseek-reasoner'],
    baseUrl: 'https://api.deepseek.com',
    probePath: '/models',
    keyLink: 'https://platform.deepseek.com/api_keys',
    noKeyNeeded: false,
  },
  Qwen: {
    id: 'Qwen',
    name: '通义千问 Qwen',
    defaultModel: 'qwen-plus',
    seedModels: ['qwen-plus', 'qwen-max', 'qwen-turbo'],
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    probePath: '/models',
    keyLink: 'https://bailian.console.aliyun.com/',
    noKeyNeeded: false,
  },
  Kimi: {
    id: 'Kimi',
    name: 'Kimi / 月之暗面',
    defaultModel: 'kimi-latest',
    seedModels: ['moonshot-v1-8k', 'kimi-latest'],
    baseUrl: 'https://api.moonshot.cn/v1',
    probePath: '/models',
    keyLink: 'https://platform.moonshot.cn/console/api-keys',
    noKeyNeeded: false,
  },
  Zhipu: {
    id: 'Zhipu',
    name: '智谱 GLM',
    defaultModel: 'glm-4-plus',
    seedModels: ['glm-4-plus', 'glm-4-air'],
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    probePath: '/models',
    keyLink: 'https://open.bigmodel.cn/',
    noKeyNeeded: false,
  },
  MiMo: {
    id: 'MiMo',
    name: '小米 MiMo',
    defaultModel: 'mimo-v2.6-flash',
    seedModels: ['mimo-v2.6-flash', 'mimo-v2.6-pro'],
    baseUrl: 'https://api.xiaomimimo.com/v1',
    probePath: '/models',
    keyLink: 'https://platform.xiaomimimo.com',
    noKeyNeeded: false,
  },
  SiliconFlow: {
    id: 'SiliconFlow',
    name: '硅基流动 SiliconFlow',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    seedModels: ['Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1'],
    baseUrl: 'https://api.siliconflow.cn/v1',
    probePath: '/models',
    keyLink: 'https://cloud.siliconflow.cn/',
    noKeyNeeded: false,
  },
  OpenAI: {
    id: 'OpenAI',
    name: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    seedModels: ['gpt-4o-mini', 'gpt-4o'],
    baseUrl: 'https://api.openai.com/v1',
    probePath: '/models',
    keyLink: 'https://platform.openai.com/api-keys',
    noKeyNeeded: false,
  },
  Gemini: {
    id: 'Gemini',
    name: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    seedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    probePath: '/models',
    keyLink: 'https://aistudio.google.com/app/apikey',
    noKeyNeeded: false,
  },
  Ollama: {
    id: 'Ollama',
    name: '本地 Ollama',
    defaultModel: 'qwen2.5:14b',
    seedModels: ['qwen2.5:14b', 'deepseek-r1:14b'],
    baseUrl: 'http://127.0.0.1:11434/v1',
    probePath: '/models',
    keyLink: '',
    noKeyNeeded: true,
  },
  Custom: {
    id: 'Custom',
    name: '自定义 OpenAI 兼容接口',
    defaultModel: 'default',
    seedModels: [],
    baseUrl: '',
    probePath: '/models',
    keyLink: '',
    noKeyNeeded: false,
    hiddenInPresets: true,
  },
};

export function isPrivateOrLocalHostname(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localdomain')) {
    return true;
  }
  // 拒绝纯数字十进制或十六进制混淆 IPv4 字面量（例如 2130706433 / 0x7f000001）。
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) return true;
  const ipKind = isIP(host);
  if (ipKind === 4) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // 云元数据服务 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / 阿里云元网段 100.100.100.200
    if (a >= 224) return true;
    return false;
  }
  if (ipKind === 6) {
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      return isPrivateOrLocalHostname(mapped);
    }
    return false;
  }
  return false;
}

export function normalizeProviderBaseUrl(rawUrl, { allowLocalHttp = true } = {}) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  if (!trimmed) throw new InputError('请填写有效的接口地址（Base URL）。');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InputError('接口地址格式无效，请填写完整的 http(s):// 地址。');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new InputError('接口地址不能包含账号密码、查询参数或锚点。');
  }
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname.toLowerCase());
  if (allowLocalHttp) {
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
      throw new InputError('远程接口必须使用 https://，仅本机（localhost / 127.0.0.1）允许 http://。');
    }
  } else {
    if (parsed.protocol !== 'https:') {
      throw new InputError('公网多租户模式要求模型接口必须使用 https://，不允许 http:// 本地或内网地址。');
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      throw new InputError('公网多租户模式禁止访问本机或内网私有地址，请填写公网模型服务地址。');
    }
  }
  return trimmed;
}

export function maskKeyHint(rawKey) {
  const keyStr = String(rawKey || '').trim();
  if (!keyStr) return '';
  if (keyStr.length <= 10) return '••••••••';
  return `${keyStr.slice(0, 5)}••••••${keyStr.slice(-4)}`;
}

export function beijingDayKey(timestampMs = Date.now()) {
  if (!Number.isFinite(timestampMs)) return null;
  const shifted = new Date(timestampMs + 8 * 3600_000);
  return shifted.toISOString().slice(0, 10);
}

export function estimateUsageCny(provider, _model, usage) {
  if (!usage || typeof usage !== 'object') return 0;
  const promptTokens = Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens >= 0 ? usage.prompt_tokens : 0;
  const completionTokens = Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens >= 0 ? usage.completion_tokens : 0;
  let raw = 0;
  if (provider === 'DeepSeek' && Number.isSafeInteger(usage.prompt_cache_hit_tokens) && usage.prompt_cache_hit_tokens >= 0) {
    const hit = Math.min(promptTokens, usage.prompt_cache_hit_tokens);
    const miss = promptTokens - hit;
    raw = (miss * 2 + hit * 0.04 + completionTokens * 8) / 1_000_000;
  } else {
    raw = (promptTokens * 2 + completionTokens * 8) / 1_000_000;
  }
  return Math.round(raw * 1_000_000) / 1_000_000;
}

const NON_CHAT_MODEL_RE = /(?:^|[-_.:/])(asr|tts|voiceclone|voicedesign|embedding|rerank|whisper|dall-e|moderation|realtime|audio|speech|video|image)(?:$|[-_.:/])/i;

export function normalizeModelsList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 120 || /[\0\r\n]/.test(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= 200) break;
  }
  return out;
}

export function filterDefaultChatModels(catalog) {
  const list = normalizeModelsList(catalog);
  const chatOnly = list.filter(id => !NON_CHAT_MODEL_RE.test(id));
  return chatOnly.length > 0 && chatOnly.length < list.length ? chatOnly : null;
}

export function validateModelArrayInput(rawList, label) {
  if (!Array.isArray(rawList) || rawList.length > 200) {
    throw new InputError(`${label}须为不超过 200 项的数组。`);
  }
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (typeof item !== 'string') {
      throw new InputError(`${label}中每一项都必须是有效模型名称。`);
    }
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 120 || /[\0\r\n]/.test(trimmed)) {
      throw new InputError(`${label}中的模型名称长度须为 1 到 120 个字符。`);
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

export function resolveVisibleModels(entry) {
  const catalog = Array.isArray(entry?.models) ? entry.models : [];
  if (Array.isArray(entry?.selectedModels)) return [...entry.selectedModels];
  return [...catalog];
}

export function buildPresetProvidersList({ excludeLocalOnly = false } = {}) {
  return Object.values(PROVIDERS)
    .filter(p => !p.hiddenInPresets && (!excludeLocalOnly || !p.noKeyNeeded))
    .map(p => ({
      id: p.id,
      name: p.name,
      custom: false,
      noKeyNeeded: Boolean(p.noKeyNeeded),
      hasKey: false,
      keyHint: '',
      baseUrl: p.baseUrl,
      keyLink: p.keyLink || '',
      models: [...(p.seedModels || [])],
      selectedModels: null,
      visibleModels: [...(p.seedModels || [])],
    }));
}

export function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

// 仅描述本机保护与当日用量护栏状态，不探活远端接口，也不修改任何数据。
export function describeAiAvailability({ configured, usageSummary, locked = false, lockInfo = null, now = Date.now() }) {
  const checkedAt = Number.isFinite(now) ? new Date(now).toISOString() : null;
  let code = 'ready';
  let message = '本机安全护栏已就绪，可尝试 AI 请求。';

  if (usageSummary === null || !Number.isFinite(now)) {
    code = 'usage_unreadable';
    message = !Number.isFinite(now)
      ? '本机系统时间不可读，已暂停模型调用；已有草稿仍可查看和编辑。'
      : '无法读取可靠的用量记录或防刷配置，已暂停 AI 调用；请核对本地数据库，已有草稿仍可查看和编辑。';
  } else if (!configured) {
    code = 'not_configured';
    message = '尚未配置可用的模型渠道。请在设置「AI 模型与连接」填写密钥；手动创作与已有草稿仍可使用。';
  } else if (locked) {
    code = 'request_locked';
    if (lockInfo?.kind === 'active') {
      const elapsedSec = lockInfo.startedAt && Number.isFinite(Date.parse(lockInfo.startedAt))
        ? Math.max(0, Math.round((now - Date.parse(lockInfo.startedAt)) / 1000))
        : 0;
      const taskName = lockInfo.taskLabel || 'AI 任务';
      message = `模型请求正在执行「${taskName}」（已等待 ${elapsedSec} 秒），切换页面不会中断，完成后将自动刷新结果。`;
    } else if (lockInfo?.kind === 'external') {
      message = `检测到另一个工作台进程（PID ${lockInfo.pid}）正在调用模型，请稍后刷新查看。`;
    } else if (lockInfo?.kind === 'stale') {
      message = '检测到上次异常退出遗留的保护锁（当前无运行中任务），确认无其他任务后可点击「解除残留锁」恢复。';
    } else {
      message = '模型请求正在执行，或上次退出遗留了保护锁。请稍后刷新；若持续锁定，可在页面核对并解除残留锁。';
    }
  } else if (!usageSummary.unlimited && typeof usageSummary.dailyLimitCny === 'number' && usageSummary.todaySpentCny >= usageSummary.dailyLimitCny) {
    code = 'daily_limit_reached';
    message = `已达到每日防刷上限（¥${usageSummary.dailyLimitCny.toFixed(2)}），明日北京时间 00:00 自动重置，也可在设置中开启「不限制」。`;
  }

  return {
    code,
    canGenerateDraft: code === 'ready',
    message,
    checkedAt,
    remoteChecked: false,
    ...(code === 'request_locked' && lockInfo ? { lockInfo } : {}),
  };
}

export function buildSeedProviderMap({ excludeLocalOnly = false } = {}) {
  const map = new Map();
  for (const meta of Object.values(PROVIDERS)) {
    if (meta.hiddenInPresets) continue;
    if (excludeLocalOnly && meta.noKeyNeeded) continue;
    map.set(meta.id, {
      id: meta.id,
      name: meta.name,
      custom: false,
      noKeyNeeded: Boolean(meta.noKeyNeeded),
      baseUrl: meta.baseUrl,
      keyLink: meta.keyLink || '',
      encryptedKey: null,
      keyHint: '',
      verifiedAt: null,
      models: [...(meta.seedModels || [])],
      selectedModels: null,
    });
  }
  return map;
}

export function sanitizeRemoteErrorText(raw) {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export async function extractRemoteErrorDetail(response) {
  let parsed = null;
  let fallbackText = '';
  try {
    if (typeof response?.text === 'function') {
      const raw = (await response.text()).slice(0, 2000);
      try { parsed = JSON.parse(raw); } catch { fallbackText = raw; }
    } else if (typeof response?.json === 'function') {
      parsed = await response.json();
    }
  } catch {
    return '';
  }
  const errObj = parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
  const code = errObj?.code ?? parsed?.code ?? '';
  const msg = errObj?.message ?? errObj?.msg ?? parsed?.message ?? parsed?.msg ?? fallbackText;
  const cleanCode = sanitizeRemoteErrorText(code);
  const cleanMsg = sanitizeRemoteErrorText(msg);
  if (cleanCode && cleanMsg) return `[${cleanCode}] ${cleanMsg}`;
  return cleanMsg || (cleanCode ? `[${cleanCode}]` : '');
}
