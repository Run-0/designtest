// Shared read-only connection status, freshness (30s) and price-window guard used by the workbench and connect page.
export class AiConnectionStatus {
  constructor(onChange) {
    this.onChange = onChange;
    this.data = null;
    this.loading = false;
    this.pending = null;
    this.error = 'AI 状态尚未确认，请刷新。';
    this.freshUntil = 0;
    this.priceUntil = 0;
    this.timer = null;
  }

  static labels = {
    ready: 'AI可尝试 · 未实时验证远端',
    not_configured: 'AI未配置',
    price_expired: 'AI暂停 · 价格核验已到期',
    budget_exhausted: 'AI暂停 · 测试额度已耗尽',
    budget_insufficient: 'AI暂停 · 额度不足一轮起草',
    usage_paused: 'AI暂停 · 用量保护',
    request_locked: 'AI暂停 · 请求锁定',
    budget_unreadable: 'AI暂停 · 预算不可读'
  };

  static timestamp(value) {
    return typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
  }

  static time(value) {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).format(new Date(value));
  }

  view() {
    const data = this.data;
    const availability = data?.availability;
    const now = performance.now();
    const fresh = Boolean(data && !this.loading && now < this.freshUntil);
    const priceExpired = Boolean(data && now >= this.priceUntil);
    const canGenerateDraft = fresh && !priceExpired && data.configured === true && availability.canGenerateDraft === true;
    let label = availability ? AiConnectionStatus.labels[availability.code] : 'AI状态未知 · 已禁用';
    let reason = availability?.message || this.error;
    if (this.loading) {
      label = 'AI状态读取中 · 已禁用';
      reason = '正在只读检查本机保护状态，不调用外部模型。';
    } else if (availability?.code === 'ready' && priceExpired) {
      label = AiConnectionStatus.labels.price_expired;
      reason = '本次价格核验窗口已到期，已暂停起草；请刷新状态并核对价格。上次检查：' + availability.message;
    } else if (data && !fresh) {
      label = 'AI状态需刷新 · 已暂停起草';
      reason = '状态超过 30 秒或页面已离开，不能据此调用。上次检查：' + availability.message;
    }
    return {
      fresh, canGenerateDraft, label, reason,
      times: availability
        ? '本机检查：' + AiConnectionStatus.time(availability.checkedAt) + '；价格核验到期：' + AiConnectionStatus.time(availability.priceCheckedUntil) + '（北京时间 UTC+8）'
        : '价格核验到期时间暂不可读。',
      budget: data?.budget || null
    };
  }

  invalidate() {
    this.freshUntil = 0;
    window.clearTimeout(this.timer);
    this.onChange();
  }

  scheduleExpiry() {
    window.clearTimeout(this.timer);
    const now = performance.now();
    if (!this.data || now >= this.freshUntil) return;
    const deadline = this.priceUntil > now ? Math.min(this.priceUntil, this.freshUntil) : this.freshUntil;
    this.timer = window.setTimeout(() => {
      this.onChange();
      this.scheduleExpiry();
    }, Math.max(1, Math.ceil(deadline - now)));
  }

  refresh() {
    if (this.pending) return this.pending;
    this.loading = true;
    this.freshUntil = 0;
    window.clearTimeout(this.timer);
    this.onChange();
    const startedAt = performance.now();
    this.pending = (async () => {
      try {
        const response = await fetch('/api/connection/status', {
          credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(20000)
        });
        if (!response.ok) throw new Error('无法读取 AI 状态，请确认本机服务正常后刷新。');
        const data = await response.json();
        const availability = data?.availability;
        const budget = data?.budget;
        if (typeof data?.configured !== 'boolean' || data.provider !== 'DeepSeek' || data.model !== 'deepseek-flash'
          || (budget !== null && (!budget || !['limitCny', 'reservedCny', 'remainingCny', 'attempts'].every(key => typeof budget[key] === 'number' && Number.isFinite(budget[key]) && budget[key] >= 0)))
          || !availability || !Object.hasOwn(AiConnectionStatus.labels, availability.code)
          || typeof availability.message !== 'string' || !availability.message.trim()
          || availability.canGenerateDraft !== (availability.code === 'ready') || availability.remoteChecked !== false
          || !Number.isFinite(AiConnectionStatus.timestamp(availability.checkedAt))
          || !Number.isFinite(AiConnectionStatus.timestamp(availability.priceCheckedUntil))
          || (availability.code === 'ready' && (!data.configured || !budget))) {
          throw new Error('AI 状态格式不完整（需要 availability），请检查本地服务版本后刷新。');
        }
        this.data = data;
        this.freshUntil = startedAt + 30000;
        this.priceUntil = startedAt + Math.max(0, AiConnectionStatus.timestamp(availability.priceCheckedUntil) - AiConnectionStatus.timestamp(availability.checkedAt));
        this.error = '';
        return data;
      } catch (error) {
        this.data = null;
        this.error = error.name === 'TimeoutError' ? 'AI 状态读取超时，请刷新后再操作。'
          : error instanceof TypeError || error instanceof SyntaxError ? 'AI 状态读取失败，请确认本机服务正常后刷新。' : error.message;
        return null;
      } finally {
        this.loading = false;
        this.pending = null;
        this.onChange();
        this.scheduleExpiry();
      }
    })();
    return this.pending;
  }
}
