'use strict';

// Both pages share the same read-only status, freshness and price-window checks.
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

(() => {
  // connect.js imports only the shared status reader; do not boot the workbench there.
  if (!document.querySelector('#main-content')) return;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const pageNames = {
    planning: '待写选题',
    idea: '评估新想法',
    studio: '创作空间',
    sources: '知识库',
    publish: '待发布登记',
    report: '数据复盘',
  };
  const statusNames = { idea: '待起草', draft: '草稿', reviewed: '已检查', approved: '待发布', published: '已发布' };
  const PROVIDER_METAS = {
    DeepSeek: { name: 'DeepSeek', defaultModel: 'deepseek-flash', baseUrl: 'https://api.deepseek.com', keyLink: 'https://platform.deepseek.com/api_keys' },
    OpenAI: { name: 'OpenAI', defaultModel: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', keyLink: 'https://platform.openai.com/api-keys' },
    Gemini: { name: 'Google Gemini', defaultModel: 'gemini-1.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyLink: 'https://aistudio.google.com/app/apikey' },
    Custom: { name: '自定义接口', defaultModel: 'default', baseUrl: '', keyLink: '' },
  };
  const SOURCE_BADGES = {
    video_transcript: ['pill pill-video', '视频字幕'],
    manual_post: ['pill pill-post', '历史笔记'],
  };

  const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const formBaselines = new WeakMap();
  const aiConnection = new AiConnectionStatus(renderConnectionStatus);

  let state = null;
  let busy = false;
  let report = null;
  let reportLoading = false;
  let reportSequence = 0;
  let toastTimer = null;
  let stateChanged = false;
  let aiPlanSuggestions = [];
  let currentPlanGap = null;
  let currentDiagnosed = null;

  const ui = {
    page: pageFromHash(),
    filter: 'all',
    sourceFilter: 'all',
    studioTab: 'write',
    sourceTab: 'all',
    selectedId: null,
    renderedId: null,
    allowPublishedView: false,
    editorBaseline: { title: '', body: '' },
    editorRefresh: false,
    profileRefresh: true,
    metricsRefresh: true,
    metricsSelected: '',
  };

  function el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined && textContent !== null) node.textContent = String(textContent);
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }

  function button(label, className, onClick) {
    const btn = el('button', className, label);
    btn.type = 'button';
    if (onClick) btn.addEventListener('click', onClick);
    return btn;
  }

  function text(selector, value) {
    const node = $(selector);
    if (node) node.textContent = String(value ?? '');
  }

  function number(value) {
    return typeof value === 'number' && Number.isFinite(value) ? numberFormat.format(value) : '—';
  }

  function rate(value) {
    return typeof value === 'number' && Number.isFinite(value) ? number(value * 100) + '%' : '—';
  }

  function date(value) {
    if (!value) return '时间未记录';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? '时间未记录' : dateFormat.format(parsed);
  }

  function newest(items, key = 'createdAt') {
    return [...items].sort((a, b) => (Date.parse(b[key]) || 0) - (Date.parse(a[key]) || 0));
  }

  function safeUrl(value) {
    if (!value) return null;
    try {
      const url = new URL(String(value));
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }

  function externalLink(value, label) {
    const url = safeUrl(value);
    if (!url) return el('span', 'muted-label', label || '网址不可用');
    const link = el('a', 'muted-link', label || url);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.referrerPolicy = 'no-referrer';
    return link;
  }

  function statusPill(status) {
    const known = Object.hasOwn(statusNames, status) ? status : 'idea';
    return el('span', 'status-pill status-' + known, statusNames[known]);
  }

  function cleanEmpty(message, actionLabel, action) {
    const wrap = el('div', 'empty-center');
    wrap.append(icon('empty'));
    const p = el('p', '', message);
    if (actionLabel && action) {
      p.append(button(actionLabel, 'empty-link', action));
    }
    wrap.append(p);
    return wrap;
  }

  function showToast(message, isError = false) {
    window.clearTimeout(toastTimer);
    const toast = el('div', 'toast' + (isError ? ' error' : ''), message);
    $('#toast-region').replaceChildren(toast);
    toastTimer = window.setTimeout(() => $('#toast-region').replaceChildren(), isError ? 9000 : 4500);
  }

  function setError(selector, message) {
    const target = typeof selector === 'string' ? $(selector) : selector;
    if (!target) return;
    target.textContent = message || '';
    target.hidden = !message;
  }

  async function copyToClipboard(content, successMessage) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        const ta = document.createElement('textarea');
        ta.value = content;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(successMessage || '已复制到剪贴板');
    } catch {
      showToast('复制失败，请手动选中复制。', true);
    }
  }

  async function request(path, options = {}) {
    const controller = new AbortController();
    const method = options.method || 'GET';
    const requestBody = options.body === undefined && ['POST', 'PATCH', 'DELETE'].includes(method) ? {} : options.body;
    const isAiDraft = method === 'POST' && /^\/api\/items\/[^/]+\/ai-draft$/.test(path);
    const timeout = window.setTimeout(() => controller.abort(), isAiDraft ? 150000 : 20000);
    try {
      const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        headers: requestBody === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: requestBody === undefined ? undefined : JSON.stringify(requestBody)
      });
      let data;
      try { data = await response.json(); }
      catch { throw new Error(method === 'GET' ? '本地服务没有返回有效数据。' : '服务返回格式异常，请刷新确认。'); }
      if (!response.ok) {
        const failure = new Error(typeof data?.error === 'string' ? data.error : '操作未完成，请稍后重试。');
        if (typeof data?.code === 'string') failure.code = data.code;
        if (data && typeof data === 'object') failure.data = data;
        throw failure;
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('请求超时，请检查状态后重试。');
      if (error instanceof TypeError) throw new Error('无法连接本地服务，请确认服务已启动。');
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function money(value) {
    return typeof value === 'number' && Number.isFinite(value) ? '¥' + value.toFixed(2) : '—';
  }

  function remainingBudget() {
    const budget = aiConnection.data?.budget;
    return budget ? '测试预算剩余 ' + money(budget.remainingCny) : '测试预算暂不可读';
  }

  function renderConnectionStatus() {
    const status = aiConnection.view();
    text('#connection-message', status.reason);
    text('#connection-times', status.times);
    const budget = status.budget;
    text('#connection-budget', budget
      ? `${remainingBudget()} / 上限 ${money(budget.limitCny)} · 已预留 ${money(budget.reservedCny)} · 已尝试 ${number(budget.attempts)} 次`
      : aiConnection.loading ? '测试预算读取中' : '测试预算暂不可读');
    if ($('#refresh-ai-status')) $('#refresh-ai-status').disabled = busy || aiConnection.loading;
    syncEditorActions();
  }

  function loadConnectionStatus() {
    return aiConnection.refresh();
  }

  let remoteBalanceSeq = 0;
  async function loadRemoteBalance() {
    if (!$('#connection-remote-balance')) return;
    const seq = ++remoteBalanceSeq;
    text('#connection-remote-balance', '正在查询账户实时余额…');
    try {
      const data = await request('/api/connection/balance');
      if (seq !== remoteBalanceSeq) return;
      if (data?.checked && typeof data.totalCny === 'number') {
        const provider = aiConnection.data?.provider || 'DeepSeek';
        text('#connection-remote-balance', `${provider} 账户实时余额：${money(data.totalCny)}（${data.available ? '状态正常' : '暂不可用'}）`);
      } else {
        text('#connection-remote-balance', data?.message || '当前暂不支持自动查询账户实时余额。');
      }
    } catch {
      if (seq !== remoteBalanceSeq) return;
      text('#connection-remote-balance', '账户实时余额查询失败（不影响本地预算与编辑）。');
    }
  }

  function validateState(data) {
    if (!data || data.schemaVersion !== 1 || !data.profile || !Array.isArray(data.items) || !Array.isArray(data.sources) || !Array.isArray(data.events)) {
      throw new Error('本地服务返回的数据结构不完整。');
    }
    return data;
  }

  async function writeState(path, method, body, refresh = {}) {
    state = validateState(await request(path, { method, body }));
    stateChanged = true;
    Object.assign(ui, refresh);
    return state;
  }

  async function runAction(trigger, errorSelector, task) {
    if (busy) return;
    busy = true;
    stateChanged = false;
    setError(errorSelector, '');
    const disabledBefore = new Map();
    $$('button, input, textarea, select').forEach(control => {
      disabledBefore.set(control, control.disabled);
      control.disabled = true;
    });
    $('#main-content').setAttribute('aria-busy', 'true');
    try {
      await task();
    } catch (error) {
      const message = error instanceof Error ? error.message : '操作没有完成，输入已保留。';
      setError(errorSelector, message);
      showToast(message, true);
    } finally {
      disabledBefore.forEach((wasDisabled, control) => { control.disabled = wasDisabled; });
      busy = false;
      $('#main-content').removeAttribute('aria-busy');
      if (stateChanged) renderState();
      renderConnectionStatus();
      updateAiPlanCount();
      stateChanged = false;
    }
  }

  function formSnapshot(form) {
    return JSON.stringify(Array.from(form.elements)
      .filter(control => control.name && !['submit', 'button'].includes(control.type))
      .map(control => [control.name, control.type === 'checkbox' ? control.checked : control.value]));
  }
  function stampForm(form) { if (form) formBaselines.set(form, formSnapshot(form)); }
  function formDirty(form) { return Boolean(form && formBaselines.has(form) && formBaselines.get(form) !== formSnapshot(form)); }

  function currentItem() {
    return state?.items.find(item => item.id === ui.selectedId) || null;
  }

  function editorDirty() {
    const item = currentItem();
    if (!ui.renderedId || !item || item.status === 'published') return false;
    return $('#editor-title').value !== ui.editorBaseline.title || $('#editor-body').value !== ui.editorBaseline.body;
  }

  function confirmLeaveEditor() {
    if (!editorDirty()) return true;
    if (!window.confirm('当前内容有尚未保存的修改，离开会丢失输入，确定离开吗？')) return false;
    renderEditor();
    return true;
  }

  function pageFromHash() {
    const candidate = window.location.hash.slice(1);
    if (candidate === 'settings') {
      setTimeout(() => openSettings('profile'), 0);
      return 'planning';
    }
    if (candidate === 'overview') return 'planning';
    return Object.hasOwn(pageNames, candidate) ? candidate : 'planning';
  }

  function navigate(page, options = {}) {
    if (page === 'settings') {
      openSettings('profile');
      return false;
    }
    if (!Object.hasOwn(pageNames, page) || busy) return false;
    if (ui.page === 'studio' && page !== 'studio' && !confirmLeaveEditor()) return false;
    if (page === 'studio' && options.allowPublished !== true) {
      ui.allowPublishedView = false;
    }
    ui.page = page;
    if (options.updateHistory !== false && window.location.hash !== '#' + page) {
      window.history.pushState(null, '', '#' + page);
    }
    renderNavigation();
    if (options.focus !== false && state) {
      const heading = $('#' + page + '-title');
      heading?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    if (page === 'planning' && state) renderPlanning();
    if (page === 'studio' && state) renderStudio();
    if (page === 'sources' && state) renderSources();
    if (page === 'publish' && state) renderPublish();
    if (page === 'report' && state && !report && !reportLoading) loadReport();
    return true;
  }

  function renderNavigation() {
    $$('.page').forEach(section => { section.hidden = section.id !== 'page-' + ui.page; });
    $$('.nav-link').forEach(link => {
      const active = link.dataset.page === ui.page;
      link.classList.toggle('active', active);
      if (active) {
        link.setAttribute('aria-current', 'page');
        const group = link.closest('.tree-group');
        if (group) {
          group.classList.remove('collapsed');
          group.querySelector('.tree-parent')?.setAttribute('aria-expanded', 'true');
        }
      } else {
        link.removeAttribute('aria-current');
      }
    });
    document.title = pageNames[ui.page] + ' · 内容运营工作台';
  }

  function openItem(id, { allowPublished = false } = {}) {
    if (busy || !state.items.some(item => item.id === id)) return;
    const changed = id !== ui.selectedId;
    if (changed && !confirmLeaveEditor()) return;
    ui.allowPublishedView = allowPublished;
    ui.selectedId = id;
    if (!navigate('studio', { focus: false, allowPublished })) return;
    switchStudioTab('write');
    if (changed || ui.renderedId !== id) renderEditor();
    else syncEditorActions();
    setError('#editor-error', '');
  }

  function switchStudioTab(tab) {
    const valid = ['write', 'check'].includes(tab) ? tab : 'write';
    ui.studioTab = valid;
    $$('[data-studio-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.studioTab === valid));
    ['write', 'check'].forEach(id => {
      const pane = $('#studio-tab-' + id);
      if (pane) pane.hidden = id !== valid;
    });
  }

  function switchSourceTab(tab) {
    const valid = ['all', 'text', 'subtitle'].includes(tab) ? tab : 'all';
    ui.sourceTab = valid;
    $$('[data-source-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.sourceTab === valid));
    ['all', 'text', 'subtitle'].forEach(id => {
      const pane = $('#source-tab-' + id);
      if (pane) pane.hidden = id !== valid;
    });
  }

  // 1. 待写选题：严格只显示未发布且未归档，完全不展示预计耗时
  function renderPlanning() {
    const filters = $('#status-filters');
    filters.replaceChildren();
    const pendingItems = newest(state.items).filter(item => !item.archived && item.status !== 'published');
    const filterMap = { all: '全部', idea: '待起草', draft: '草稿', reviewed: '已检查', approved: '待发布' };

    Object.entries(filterMap).forEach(([value, label]) => {
      const count = value === 'all' ? pendingItems.length : pendingItems.filter(item => item.status === value).length;
      const btn = button('', 'filter-button' + (ui.filter === value ? ' active' : ''), () => {
        if (busy) return;
        ui.filter = value;
        renderPlanning();
      });
      btn.append(el('span', '', label), el('span', 'filter-count', count));
      filters.append(btn);
    });

    const list = $('#content-list');
    list.replaceChildren();
    const visible = pendingItems.filter(item => ui.filter === 'all' || item.status === ui.filter);

    if (!visible.length) {
      const msg = pendingItems.length ? '当前筛选下没有选题' : '暂无待写选题';
      const actLabel = pendingItems.length ? '查看全部' : '先评估一个新想法';
      list.append(cleanEmpty(msg, actLabel, () => {
        if (pendingItems.length) { ui.filter = 'all'; renderPlanning(); }
        else navigate('idea');
      }));
      return;
    }

    visible.forEach(item => {
      const row = el('div', 'list-row is-clickable');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.addEventListener('click', e => {
        if (e.target.closest('button')) return;
        openItem(item.id);
      });
      row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(item.id); } });

      const main = el('div', 'list-row-main');
      main.append(el('div', 'list-row-title', item.title));
      if (item.angle) main.append(el('div', 'list-row-desc', item.angle));

      const meta = el('div', 'list-row-meta');
      const delBtn = button('', 'icon-button delete-topic-btn', e => {
        e.stopPropagation();
        deletePlanningItem(item, delBtn);
      });
      delBtn.append(icon('trash'));
      delBtn.setAttribute('aria-label', '删除选题：' + item.title);
      delBtn.title = '删除选题';
      delBtn.dataset.itemId = item.id;

      meta.append(el('span', '', '第 ' + number(item.revision) + ' 版'), statusPill(item.status), delBtn);

      row.append(main, meta);
      list.append(row);
    });
  }

  async function deletePlanningItem(item, trigger) {
    if (busy || item.status === 'published' || !window.confirm(`确定删除选题「${item.title}」吗？删除后不可恢复。`)) return;
    await runAction(trigger, '#plan-error', async () => {
      await writeState('/api/items/' + encodeURIComponent(item.id), 'DELETE', {}, { editorRefresh: true });
      if (ui.selectedId === item.id) {
        ui.selectedId = null;
        ui.renderedId = null;
      }
      showToast('已删除选题');
    });
  }

  // 2. 创作空间：核心修复！不主动点已发布文章时，绝不在创作空间显示已发布文章
  function renderStudio() {
    const current = currentItem();
    const validCurrent = current && !current.archived && (current.status !== 'published' || ui.allowPublishedView);
    if (validCurrent) {
      renderEditor();
      return;
    }
    const active = newest(state.items).filter(item => !item.archived && item.status !== 'published');
    if (active.length) {
      ui.allowPublishedView = false;
      ui.selectedId = active[0].id;
      renderEditor();
    } else {
      ui.selectedId = null;
      ui.renderedId = null;
      $('#editor-empty').hidden = false;
      $('#editor-content').hidden = true;
      text('#save-indicator', '');
    }
  }

  function renderEditor() {
    const item = currentItem();
    if (!item) {
      $('#editor-empty').hidden = false;
      $('#editor-content').hidden = true;
      return;
    }
    $('#editor-empty').hidden = true;
    $('#editor-content').hidden = false;

    const published = item.status === 'published';
    $('#studio-readonly-banner').hidden = !published;
    $$('[data-studio-tab="check"]').forEach(btn => {
      btn.hidden = published;
    });
    if (published && ui.studioTab !== 'write') {
      switchStudioTab('write');
    }

    ui.renderedId = item.id;
    ui.editorRefresh = false;
    ui.editorBaseline = { title: item.title || '', body: item.body || '' };

    $('#editor-title').value = ui.editorBaseline.title;
    $('#editor-body').value = ui.editorBaseline.body;
    $('#editor-title').readOnly = published;
    $('#editor-body').readOnly = published;

    // 核验页签数据
    const refs = $('#editor-sources');
    refs.replaceChildren();
    const sourceIds = Array.isArray(item.sourceIds) ? item.sourceIds : [];
    text('#reference-count', sourceIds.length);
    if (!sourceIds.length) {
      refs.append(el('p', 'muted-label', '暂无关联资料，可前往「知识库」补充。'));
    } else {
      sourceIds.forEach(sid => {
        const source = state.sources.find(s => s.id === sid);
        const row = el('div', 'reference-item');
        row.append(icon('book'));
        if (!source) row.append(el('span', '', '资料不可用：' + sid));
        else if (source.url) row.append(externalLink(source.url, source.title));
        else row.append(el('span', '', source.title));
        refs.append(row);
      });
    }

    renderAiDetails(item);
    renderReview(item);
    $('#human-confirm').checked = false;
    $('#approve-form').hidden = published;
    if ($('#go-publish-btn')) $('#go-publish-btn').hidden = item.status !== 'approved';

    if (published) {
      const box = $('#published-info');
      box.hidden = false;
      box.replaceChildren(
        externalLink(item.publishedUrl, '打开已发布链接'),
        el('p', 'muted-label', '登记时间：' + date(item.publishedAt))
      );
    } else {
      $('#published-info').hidden = true;
      $('#published-info').replaceChildren();
    }

    syncEditorActions();
  }

  function renderAiDetails(item) {
    const target = $('#editor-ai');
    target.replaceChildren();
    const ai = item.ai;
    target.hidden = !ai;
    if (!ai) return;

    const citations = Array.isArray(ai.citations) ? ai.citations : [];
    if (citations.length) {
      target.append(el('h3', '', '引用依据摘录'));
      const list = el('div', 'citation-list');
      citations.forEach(c => {
        const card = el('div', 'citation-card');
        card.append(
          el('span', 'citation-badge', `依据 ${c.ref}`),
          el('strong', 'citation-title', c.sourceTitle || '参考资料'),
          el('p', 'citation-quote', `“${c.quote}”`)
        );
        list.append(card);
      });
      target.append(list);
    }

    const chunks = Array.isArray(ai.retrievedChunks) ? ai.retrievedChunks : [];
    if (chunks.length) {
      const details = el('details', 'rag-chunks-details');
      details.append(el('summary', '', `命中的知识切片（${chunks.length} 个）`));
      const list = el('div', 'chunks-list');
      chunks.forEach(chunk => {
        const cEl = el('div', 'rag-chunk-item');
        cEl.append(el('div', 'rag-chunk-meta', chunk.sourceTitle), el('div', '', chunk.text));
        list.append(cEl);
      });
      details.append(list);
      target.append(details);
    }
  }

  function renderReview(item) {
    const target = $('#review-results');
    target.replaceChildren();
    if (!item.review) {
      target.append(el('p', 'muted-label', '尚未运行检查。编辑完成后点击下方「运行发布前检查」。'));
      return;
    }
    const list = el('ul', 'check-list');
    item.review.checks.forEach(check => {
      list.append(el('li', 'check-item ' + check.level, check.message));
    });
    target.append(list);
  }

  function syncEditorActions() {
    const item = currentItem();
    if (!item) return;
    const dirty = editorDirty();
    const published = item.status === 'published';
    const hasBody = Boolean($('#editor-body').value.trim());
    const validText = hasBody && Boolean($('#editor-title').value.trim());
    const checks = item.review?.checks || [];
    const reviewed = Boolean(item.review && item.review.revision === item.revision && !dirty);
    const blocked = checks.some(c => c.level === 'blocker');

    text('#save-indicator', published ? '只读历史' : dirty ? '有未保存修改' : '已保存');
    $('#save-indicator')?.classList.toggle('dirty', dirty);

    const bodyLen = [...($('#editor-body').value || '')].length;
    text('#body-count', `${bodyLen} 字`);

    $('#save-draft').hidden = published;
    $('#save-draft').disabled = !dirty;
    const aiReady = aiConnection.view().canGenerateDraft;
    $('#ai-draft').hidden = published;
    $('#ai-draft').disabled = published || !aiReady;
    $('#export-draft').disabled = !hasBody;
    $('#archive-draft-btn').hidden = published;

    const aiVerifyToggle = $('#ai-verify-toggle');
    if (aiVerifyToggle) {
      aiVerifyToggle.disabled = published || !validText || !aiReady;
      if (aiVerifyToggle.disabled) aiVerifyToggle.checked = false;
    }
    $('#review-draft').disabled = published || !validText;
    $('#human-confirm').disabled = !reviewed || blocked || published;
    $('#approve-draft').disabled = published || dirty || !reviewed || blocked || !$('#human-confirm').checked;

    text('#approve-hint', published ? '已发布'
      : dirty ? '正文有修改，请先回「编辑正文」保存再检查。'
      : !reviewed ? '请先运行发布前检查。'
      : blocked ? '存在待修复项，请修改正文后重新检查。'
      : item.status === 'approved' ? '已确认，可前往待发布登记。'
      : '勾选核实声明后即可确认进入待发布。');
  }

  // 3. 知识库：筛选与宽屏列表
  function renderSources() {
    const target = $('#source-list');
    if (!target) return;
    target.replaceChildren();
    text('#source-total', state.sources.length + ' 份资料');

    const filtered = newest(state.sources).filter(s => {
      if (ui.sourceFilter === 'all') return true;
      const type = s.sourceType || 'text';
      return type === ui.sourceFilter;
    });

    if (!filtered.length) {
      target.append(cleanEmpty('当前分类暂无资料', '新建文字资料', () => switchSourceTab('text')));
      return;
    }

    filtered.forEach(source => {
      const row = el('article', 'list-row-col source-card');
      const head = el('div', 'list-row-head');
      const left = el('div', 'list-row-actions');
      const [badgeClass, badgeLabel] = source.kind === 'builtin'
        ? ['pill', '内置示例']
        : (SOURCE_BADGES[source.sourceType] || ['pill', '参考文本']);
      left.append(el('span', badgeClass, badgeLabel), el('strong', 'list-row-title', source.title));

      const usedCount = state.items.filter(item => (item.sourceIds || []).includes(source.id)).length;
      const remove = button('', 'icon-button', () => deleteSource(source));
      remove.append(icon('trash'));
      remove.setAttribute('aria-label', '删除资料：' + source.title);
      remove.disabled = usedCount > 0;
      remove.title = usedCount ? '已被内容引用，不能删除' : '删除资料';
      remove.dataset.sourceId = source.id;
      head.append(left, remove);

      const content = String(source.content || '');
      const preview = el('p', 'list-row-desc', content.length > 220 ? content.slice(0, 220) + '…' : content);
      row.append(head, preview);

      if (content.length > 220) {
        const details = el('details', 'source-expand');
        details.append(el('summary', '', '展开全文'), el('p', '', content));
        row.append(details);
      }

      const foot = el('div', 'list-row-meta');
      if (source.url) foot.append(externalLink(source.url, '来源链接'));
      foot.append(el('span', '', usedCount ? `被引用 ${usedCount} 次` : '未被引用'), el('span', '', date(source.createdAt)));
      row.append(foot);
      target.append(row);
    });
  }

  async function deleteSource(source) {
    if (busy || !window.confirm(`确定删除「${source.title}」吗？`)) return;
    const trigger = $$(`[data-source-id="${source.id}"]`)[0];
    await runAction(trigger, '#source-list-error', async () => {
      await writeState('/api/sources/' + encodeURIComponent(source.id), 'DELETE', {});
      showToast('已删除资料。');
    });
  }

  // 4. 待发布与数据复盘
  function renderPublish() {
    const pendingTarget = $('#publish-pending-list');
    if (!pendingTarget) return;
    pendingTarget.replaceChildren();

    const approved = state.items.filter(item => item.status === 'approved' && !item.archived);
    text('#publish-count-chip', number(approved.length) + ' 篇待发布');

    if (!approved.length) {
      pendingTarget.append(cleanEmpty('暂无待发布内容', '前往创作空间', () => navigate('studio')));
    } else {
      approved.forEach(item => {
        const row = el('div', 'list-row-col publish-task-card');
        const head = el('div', 'list-row-head');
        head.append(el('strong', 'list-row-title', item.title), statusPill(item.status));

        const bodyPreview = (item.body || '').trim();
        const desc = el('p', 'list-row-desc', bodyPreview.length > 160 ? bodyPreview.slice(0, 160) + '…' : bodyPreview);

        const actions = el('div', 'btn-group');
        actions.append(
          button('复制正文', 'btn btn-secondary btn-sm', () => copyToClipboard((item.title ? item.title + '\n\n' : '') + (item.body || ''), '标题与正文已复制')),
          button('修改草稿', 'btn btn-ghost btn-sm', () => openItem(item.id))
        );

        const form = el('form', 'publish-register-bar');
        const input = el('input', 'input');
        input.type = 'url';
        input.placeholder = '发布后粘贴链接 https://...';
        input.required = true;
        input.autocomplete = 'off';
        const submitBtn = button('登记已发布', 'btn btn-primary btn-sm', () => {});
        submitBtn.type = 'submit';
        const err = el('p', 'form-error');
        err.hidden = true;
        err.setAttribute('role', 'alert');

        form.append(input, submitBtn, err);
        form.addEventListener('submit', e => {
          e.preventDefault();
          publishItemById(item.id, input.value.trim(), submitBtn, err);
        });

        row.append(head, desc, actions, form);
        pendingTarget.append(row);
      });
    }

    renderPublishedHistory();
  }

  function renderPublishedHistory() {
    const target = $('#publish-history-list');
    if (!target) return;
    target.replaceChildren();
    const publishedItems = newest(state.items.filter(item => item.status === 'published'), 'publishedAt');

    if (!publishedItems.length) {
      target.append(el('p', 'muted-label', '暂无已发布记录。'));
      return;
    }

    publishedItems.forEach(item => {
      const row = el('div', 'list-row is-clickable publish-history-row');
      row.addEventListener('click', e => {
        if (e.target.closest('a, button')) return;
        openItem(item.id, { allowPublished: true });
      });

      const main = el('div', 'list-row-main');
      main.append(el('div', 'list-row-title', item.title));
      const metaLine = el('div', 'list-row-meta');
      metaLine.append(el('span', '', date(item.publishedAt)), externalLink(item.publishedUrl, '原文链接'));
      main.append(metaLine);

      const right = el('div', 'list-row-actions');
      right.append(
        button('查看原稿', 'btn btn-ghost btn-sm', () => openItem(item.id, { allowPublished: true })),
        button('录入指标', 'btn btn-secondary btn-sm', () => goToMetrics(item.id))
      );

      row.append(main, right);
      target.append(row);
    });
  }

  async function publishItemById(itemId, urlString, triggerBtn, errEl) {
    if (!urlString) return;
    await runAction(triggerBtn, errEl, async () => {
      const url = safeUrl(urlString);
      if (!url) throw new Error('请输入合法的 https:// 网址。');
      await writeState('/api/items/' + encodeURIComponent(itemId) + '/publish', 'POST', { url }, { editorRefresh: true, metricsRefresh: true });
      report = null;
      reportSequence += 1;
      reportLoading = false;
      showToast('已登记发布，进入数据复盘。');
    });
  }

  function renderMetricsOptions() {
    const form = $('#metrics-form');
    const select = $('#metrics-item');
    if (!form || !select) return;
    const previous = select.value || ui.metricsSelected;
    const published = newest(state.items.filter(item => item.status === 'published'), 'publishedAt');
    select.replaceChildren();
    form.hidden = !published.length;
    $('#metrics-empty').hidden = Boolean(published.length);
    $('#save-metrics').disabled = !published.length;
    if (!published.length) {
      select.append(new Option('暂无已发布内容', ''));
      ui.metricsSelected = '';
      stampForm(form);
      return;
    }
    published.forEach(item => select.append(new Option(item.title, item.id)));
    const desired = ui.metricsRefresh && ui.metricsSelected ? ui.metricsSelected : previous;
    select.value = published.some(item => item.id === desired) ? desired : published[0].id;
    if (ui.metricsRefresh || previous !== select.value || !formBaselines.has(form)) fillMetrics(select.value);
    ui.metricsSelected = select.value;
    ui.metricsRefresh = false;
  }

  function fillMetrics(id) {
    const item = state.items.find(c => c.id === id);
    const form = $('#metrics-form');
    ['views', 'likes', 'comments', 'saves'].forEach(name => {
      form.elements.namedItem(name).value = item?.metrics?.[name] ?? '';
    });
    text('#metrics-last-recorded', item?.metrics ? '上次录入：' + date(item.metrics.recordedAt) : '尚未录入数据');
    ui.metricsSelected = id;
    stampForm(form);
    setError('#metrics-error', '');
  }

  function goToMetrics(id) {
    if (busy) return;
    if (!navigate('report')) return;
    $('#metrics-item').value = id;
    fillMetrics(id);
    $('#metrics-form [name="views"]').focus();
  }

  function renderReport() {
    const stats = $('#report-stats');
    const recs = $('#recommendations');
    const best = $('#best-item');
    const rows = $('#report-rows');
    if (!stats || !rows) return;
    recs.replaceChildren();
    best.replaceChildren();
    best.hidden = true;
    rows.replaceChildren();

    const makeBox = (label, val) => {
      const box = el('div', 'stat-box');
      box.append(el('span', '', label), el('strong', '', val));
      return box;
    };

    if (!report) {
      stats.replaceChildren(makeBox('已发布', '—'), makeBox('总浏览', '—'), makeBox('总互动', '—'), makeBox('综合互动率', '—'));
      const r = el('tr');
      const td = el('td', 'table-empty', '暂无指标记录');
      td.colSpan = 6;
      r.append(td);
      rows.append(r);
      return;
    }

    const t = report.totals;
    const totalInt = t.likes + t.comments + t.saves;
    stats.replaceChildren(
      makeBox('已发布', number(report.publishedCount)),
      makeBox('总浏览', number(t.views)),
      makeBox('总互动', number(totalInt)),
      makeBox('综合互动率', rate(report.interactionRate))
    );

    report.recommendations.forEach(msg => recs.append(el('li', '', msg)));
    if (report.best) {
      best.hidden = false;
      best.append(
        el('strong', '', '当前表现参考：' + report.best.title),
        el('p', 'muted-label', `浏览 ${number(report.best.views)} · 互动 ${number(report.best.interactions)} · 互动率 ${rate(report.best.rate)}`)
      );
    }

    if (!report.rows.length) {
      const r = el('tr');
      const td = el('td', 'table-empty', '尚未录入指标数据');
      td.colSpan = 6;
      r.append(td);
      rows.append(r);
    } else {
      report.rows.forEach(item => {
        const r = el('tr');
        const titleTd = el('td');
        titleTd.append(button(item.title, 'table-title-button', () => openItem(item.id, { allowPublished: true })));
        r.append(titleTd, el('td', '', number(item.views)), el('td', '', number(item.likes)), el('td', '', number(item.comments)), el('td', '', number(item.saves)), el('td', '', rate(item.rate)));
        rows.append(r);
      });
    }
  }

  async function loadReport() {
    const seq = ++reportSequence;
    reportLoading = true;
    $('#report-loading').hidden = false;
    $('#refresh-report').disabled = true;
    setError('#report-error', '');
    try {
      const next = await request('/api/report');
      if (seq !== reportSequence) return false;
      report = next;
      renderReport();
      return true;
    } catch (error) {
      if (seq === reportSequence) setError('#report-error', error.message);
      return false;
    } finally {
      if (seq === reportSequence) {
        reportLoading = false;
        $('#report-loading').hidden = true;
        $('#refresh-report').disabled = busy;
      }
    }
  }

  function renderState() {
    if (!state) return;
    if (ui.profileRefresh) {
      fillModalProfile();
      ui.profileRefresh = false;
    }
    renderPlanning();
    renderSources();
    renderPublish();
    if (ui.page === 'studio') {
      if (ui.editorRefresh || !editorDirty()) renderStudio();
      else syncEditorActions();
    } else if (ui.editorRefresh || !editorDirty()) {
      renderEditor();
    }
    renderMetricsOptions();
    renderReport();
    renderArchivedList();
    renderNavigation();
  }

  async function saveEditorIfDirty() {
    const item = currentItem();
    if (!item || !editorDirty()) return;
    const title = $('#editor-title').value.trim();
    const body = $('#editor-body').value;
    if (!title || !body.trim()) throw new Error('请填写标题和正文后再保存。');
    if (item.status === 'published') throw new Error('已发布内容不能修改。');
    await writeState('/api/items/' + encodeURIComponent(item.id), 'PATCH', { title, body, expectedRevision: item.revision }, { editorRefresh: true });
    const saved = currentItem();
    ui.editorBaseline = { title: saved.title || '', body: saved.body || '' };
  }

  function downloadDraft(item) {
    const references = (item.sourceIds || []).map(id => state.sources.find(s => s.id === id)).filter(Boolean);
    const sourceText = references.length ? '\n\n参考资料：\n' + references.map((s, i) => `${i + 1}. ${s.title}${safeUrl(s.url) ? '\n' + safeUrl(s.url) : ''}`).join('\n') : '';
    const blob = new Blob(['\uFEFF' + item.title + '\n\n' + (item.body || '') + sourceText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a');
    a.href = url;
    a.download = (item.title || '内容草稿').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 80) + '.txt';
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function runAiDraftWithConfirmation(trigger, item, confirmMessage = null) {
    if (!item || busy || item.status === 'published') return;
    await runAction(trigger, '#editor-error', async () => {
      const latest = await loadConnectionStatus();
      if (!latest || !aiConnection.view().canGenerateDraft) {
        throw new Error(aiConnection.view().reason + ' 未发送请求。');
      }
      if (editorDirty() && !window.confirm('当前有未保存修改，AI 起草成功后将替换标题和正文，继续吗？')) return;
      if (item.body && !window.confirm('AI 起草将替换现有正文并清除检查记录，继续吗？')) return;
      if (!window.confirm(confirmMessage || '将向 DeepSeek 发送定位与相关资料，最多预留 ¥0.10 测试预算。继续吗？')) return;
      if (!aiConnection.view().canGenerateDraft) throw new Error('状态已过期，请刷新后重试。');
      try {
        await writeState('/api/items/' + encodeURIComponent(item.id) + '/ai-draft', 'POST', {}, { editorRefresh: true });
      } finally {
        await loadConnectionStatus();
      }
      showToast('AI 草稿已保存；' + remainingBudget());
    });
  }

  function cleanSubtitleToTranscript(raw) {
    if (!raw || typeof raw !== 'string') return { title: '', content: '' };
    let t = raw.replace(/^WEBVTT[^\n]*\n+/i, '')
      .replace(/^\d+[\r\n]+(?=\d{1,2}:\d{2})/gm, '')
      .replace(/^\d{1,2}:\d{2}:\d{2}[,\.]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,\.]\d{3}[^\r\n]*$/gm, '')
      .replace(/^\d{1,2}:\d{2}[,\.]\d{3}\s*-->\s*\d{1,2}:\d{2}[,\.]\d{3}[^\r\n]*$/gm, '')
      .replace(/^\s*\d+\s*$/gm, '')
      .replace(/<\/?\d{2}:\d{2}[^>]*>/g, '');
    const cleaned = t.split(/\r?\n/).map(l => l.trim()).filter(Boolean).join(' ');
    const first = (cleaned.split(/[。！？!?]/)[0] || '').trim();
    const title = first.length >= 3 ? (first.length > 35 ? first.slice(0, 34) + '…' : first) : '短视频口播文案';
    return { title, content: cleaned };
  }

  async function boot() {
    if (busy) return;
    $('#boot-state').hidden = false;
    $('#boot-error').hidden = true;
    $('#retry-state').disabled = true;
    loadConnectionStatus();
    try {
      state = validateState(await request('/api/state'));
      ui.profileRefresh = true;
      ui.metricsRefresh = true;
      renderState();
      $('#pages').hidden = false;
      $('#boot-state').hidden = true;
      if (ui.page === 'report') loadReport();
    } catch (error) {
      $('#boot-state').hidden = true;
      $('#boot-error').hidden = false;
      text('#boot-error-message', error.message);
    } finally {
      $('#retry-state').disabled = false;
    }
  }

  // 左侧树形折叠与收起侧边栏
  $$('.tree-parent').forEach(btn => {
    btn.addEventListener('click', () => {
      const group = btn.closest('.tree-group');
      if (!group) return;
      const collapsed = group.classList.toggle('collapsed');
      btn.setAttribute('aria-expanded', String(!collapsed));
    });
  });

  $('#toggle-sidebar-btn')?.addEventListener('click', () => {
    const sidebar = $('#sidebar');
    if (!sidebar) return;
    const collapsed = sidebar.classList.toggle('is-collapsed');
    document.body.classList.toggle('sidebar-collapsed', collapsed);
  });

  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-page], [data-go]');
    if (!trigger) return;
    event.preventDefault();
    navigate(trigger.dataset.page || trigger.dataset.go);
  });

  window.addEventListener('hashchange', () => {
    if (!navigate(pageFromHash(), { updateHistory: false })) {
      window.history.replaceState(null, '', '#' + ui.page);
    }
  });

  window.addEventListener('beforeunload', event => {
    if (busy || editorDirty() || $$('form[data-track]').some(formDirty)) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  $('#retry-state').addEventListener('click', boot);

  // 规划、手动加选题与灵感评估
  $('#manual-topic-btn')?.addEventListener('click', () => {
    const panel = $('#manual-topic-panel');
    if (!panel || busy) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      setError('#manual-topic-error', '');
      $('#manual-topic-title')?.focus();
    }
  });
  $('#manual-topic-close')?.addEventListener('click', () => {
    const panel = $('#manual-topic-panel');
    if (panel) panel.hidden = true;
    setError('#manual-topic-error', '');
  });
  $('#manual-topic-form')?.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const title = $('#manual-topic-title')?.value.trim() || '';
    const angle = $('#manual-topic-angle')?.value.trim() || '围绕个人定位与知识库资料展开撰写。';
    const existing = new Set(state.items.map(i => i.id));
    runAction(event.submitter, '#manual-topic-error', async () => {
      if (!title) throw new Error('请填写选题标题。');
      await writeState('/api/plan', 'POST', {
        items: [{
          title,
          angle,
          reason: '创作者手动添加的选题',
          estimatedMinutes: 40,
          sourceIds: [],
        }],
      });
      form.reset();
      $('#manual-topic-panel').hidden = true;
      const created = state.items.filter(i => !existing.has(i.id));
      if (created.length) {
        ui.selectedId = created[0].id;
        ui.filter = 'all';
        ui.editorRefresh = true;
      }
      showToast('已加入待写队列');
    });
  });

  function renderGapChips(container, labelText, items) {
    if (!container) return;
    container.replaceChildren();
    if (!Array.isArray(items) || !items.length) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    container.append(el('span', 'gap-block-label', labelText));
    items.forEach(textValue => container.append(el('span', 'pill', textValue)));
  }

  function renderAiPlanGap(gap) {
    currentPlanGap = gap || null;
    const panel = $('#ai-plan-gap-panel');
    if (!panel) return;
    if (!gap) {
      panel.hidden = true;
      $('#ai-plan-gap-missing')?.replaceChildren();
      $('#ai-plan-gap-themes')?.replaceChildren();
      return;
    }
    $('#ai-plan-panel').hidden = true;
    aiPlanSuggestions = [];
    panel.hidden = false;

    const searched = number(gap.searchedCount || 0);
    const matched = number(gap.matchedCount || 0);
    const badgeText = gap.gapType === 'empty_library'
      ? '知识库暂无资料'
      : gap.gapType === 'no_local_match'
        ? `已查 ${searched} 份资料 · 0 份命中 · 未消耗模型额度`
        : `已查 ${searched} 份资料 · 匹配 ${matched} 份（依据不足）`;
    text('#ai-plan-gap-badge', badgeText);

    const titleText = gap.focus
      ? (gap.gapType === 'no_local_match'
          ? `当前知识库暂未收录与「${gap.focus}」直接相关的内容`
          : `现有资料中与「${gap.focus}」相关的依据不足以出题`)
      : '当前知识库资料尚不足以规划新选题';
    text('#ai-plan-gap-title', titleText);
    text('#ai-plan-gap-reason', gap.reason || '请先在知识库补充相关资料后重试。');

    renderGapChips($('#ai-plan-gap-missing'), '建议补充：', gap.missing);
    const closestTitles = Array.isArray(gap.closestSources) ? gap.closestSources.map(s => s?.title).filter(Boolean) : [];
    if (closestTitles.length) {
      renderGapChips($('#ai-plan-gap-themes'), '最接近的现有资料：', closestTitles);
    } else {
      renderGapChips($('#ai-plan-gap-themes'), '当前库内已有方向：', gap.existingThemes);
    }

    const clearBtn = $('#ai-plan-gap-clear-focus');
    if (clearBtn) clearBtn.hidden = !gap.focus;
  }

  function renderAiPlanPanel(data) {
    renderAiPlanGap(null);
    aiPlanSuggestions = data?.candidates || [];
    const panel = $('#ai-plan-panel');
    const container = $('#ai-plan-candidates');
    container.replaceChildren();
    if (!aiPlanSuggestions.length) { panel.hidden = true; return; }
    panel.hidden = false;
    text('#ai-plan-summary', data.reason || '智能体推荐选题');
    aiPlanSuggestions.forEach((c, index) => {
      const card = el('div', 'candidate-card selected');
      const header = el('div', 'candidate-header');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.id = 'cand-' + index;
      cb.checked = true;
      const lbl = el('label', '', c.title);
      lbl.htmlFor = cb.id;
      header.append(cb, lbl);
      card.append(header, el('p', 'candidate-angle', c.angle), el('p', 'candidate-reason', c.reason));
      const boundTitles = (c.sourceIds || [])
        .map(sid => state.sources.find(s => s.id === sid)?.title)
        .filter(Boolean);
      if (boundTitles.length) {
        const refRow = el('div', 'candidate-sources');
        refRow.append(el('span', '', '绑定资料：'));
        boundTitles.forEach(t => refRow.append(el('span', 'pill', t)));
        card.append(refRow);
      }
      cb.addEventListener('change', () => {
        card.classList.toggle('selected', cb.checked);
        updateAiPlanCount();
      });
      container.append(card);
    });
    updateAiPlanCount();
  }

  function updateAiPlanCount() {
    const count = $$('#ai-plan-candidates input[type="checkbox"]').filter(cb => cb.checked).length;
    text('#ai-plan-selected-count', `已选 ${count} 个选题`);
    $('#ai-plan-confirm').disabled = count === 0;
  }

  $('#ai-plan-btn')?.addEventListener('click', event => {
    if (busy) return;
    const count = Number($('#plan-count')?.value) || 3;
    const focus = $('#ai-plan-focus')?.value.trim() || '';
    runAction(event.currentTarget, '#plan-error', async () => {
      renderAiPlanGap(null);
      try {
        const res = await request('/api/plan/ai-suggest', { method: 'POST', body: { count, focus } });
        renderAiPlanPanel(res);
        showToast(`已生成 ${res.candidates.length} 个建议选题`);
      } catch (error) {
        if (error?.code === 'needs_materials' && error.data?.gap) {
          renderAiPlanGap(error.data.gap);
          return;
        }
        throw error;
      } finally {
        await loadConnectionStatus();
      }
    });
  });
  $('#ai-plan-close')?.addEventListener('click', () => { $('#ai-plan-panel').hidden = true; aiPlanSuggestions = []; });
  $('#ai-plan-gap-close')?.addEventListener('click', () => renderAiPlanGap(null));
  $('#ai-plan-gap-add-source')?.addEventListener('click', () => {
    if (busy) return;
    const gapFocus = currentPlanGap?.focus || $('#ai-plan-focus')?.value.trim() || '';
    renderAiPlanGap(null);
    navigate('sources', { focus: false });
    switchSourceTab('text');
    const titleInput = $('#source-text-title');
    if (titleInput && !titleInput.value.trim() && gapFocus) {
      titleInput.value = gapFocus.slice(0, 200);
    }
    $('#source-text-content')?.focus();
  });
  $('#ai-plan-gap-clear-focus')?.addEventListener('click', () => {
    if (busy) return;
    const focusInput = $('#ai-plan-focus');
    if (focusInput) focusInput.value = '';
    renderAiPlanGap(null);
    $('#ai-plan-btn')?.click();
  });
  $('#ai-plan-confirm')?.addEventListener('click', event => {
    if (busy) return;
    const selected = $$('#ai-plan-candidates input[type="checkbox"]')
      .map((cb, idx) => (cb.checked ? aiPlanSuggestions[idx] : null))
      .filter(Boolean);
    if (!selected.length) return;
    const existing = new Set(state.items.map(i => i.id));
    runAction(event.currentTarget, '#ai-plan-error', async () => {
      await writeState('/api/plan', 'POST', { items: selected });
      $('#ai-plan-panel').hidden = true;
      aiPlanSuggestions = [];
      const created = state.items.filter(i => !existing.has(i.id));
      if (created.length) {
        ui.selectedId = created[0].id;
        ui.filter = 'all';
        ui.editorRefresh = true;
      }
      showToast(`已采纳 ${created.length} 个选题`);
    });
  });

  $('#diagnose-idea-btn')?.addEventListener('click', event => {
    const idea = $('#idea-input')?.value.trim() || '';
    if (idea.length < 3) { showToast('请输入至少 3 个字的想法', true); return; }
    runAction(event.currentTarget, '#idea-error', async () => {
      const res = await request('/api/plan/evaluate-idea', { method: 'POST', body: { idea } });
      currentDiagnosed = res;
      $('#idea-diagnosis-result').hidden = false;
      const fits = { recommended: ['契合推荐', 'pill pill-real'], needs_materials: ['缺少资料', 'pill status-reviewed'], off_topic: ['偏离定位', 'pill status-draft'] };
      const [label, cls] = fits[res.fit] || fits.recommended;
      const badge = $('#idea-fit-badge');
      badge.textContent = label;
      badge.className = cls;
      text('#idea-fit-reason', res.fitReason);
      text('#idea-evidence-eval', res.evidenceEvaluation);
      text('#idea-rec-title', res.recommendedTitle);
      text('#idea-rec-angle', res.recommendedAngle);
    });
  });

  $('#adopt-diagnosed-idea-btn')?.addEventListener('click', event => {
    if (!currentDiagnosed) return;
    const existing = new Set(state.items.map(i => i.id));
    runAction(event.currentTarget, '#idea-error', async () => {
      await writeState('/api/plan', 'POST', {
        items: [{
          title: currentDiagnosed.recommendedTitle,
          angle: currentDiagnosed.recommendedAngle,
          reason: currentDiagnosed.fitReason,
          estimatedMinutes: currentDiagnosed.estimatedMinutes,
          sourceIds: currentDiagnosed.matchedSourceIds,
        }],
      });
      $('#idea-diagnosis-result').hidden = true;
      $('#idea-input').value = '';
      currentDiagnosed = null;
      const created = state.items.filter(i => !existing.has(i.id));
      if (created.length) ui.selectedId = created[0].id;
      showToast('已加入待写选题');
      navigate('planning');
    });
  });

  // 创作空间页签与编辑器交互
  $$('[data-studio-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!busy) switchStudioTab(btn.dataset.studioTab);
    });
  });

  $('#editor-title').addEventListener('input', syncEditorActions);
  $('#editor-body').addEventListener('input', syncEditorActions);
  $('#human-confirm').addEventListener('change', syncEditorActions);

  $('#editor-form').addEventListener('submit', event => {
    event.preventDefault();
    runAction(event.submitter, '#editor-error', async () => {
      await saveEditorIfDirty();
      showToast('已保存');
    });
  });

  $('#ai-draft').addEventListener('click', event => runAiDraftWithConfirmation(event.currentTarget, currentItem()));

  $('#copy-draft-btn')?.addEventListener('click', () => {
    const body = $('#editor-body').value;
    if (!body.trim()) return showToast('正文为空', true);
    copyToClipboard(body, '正文已复制');
  });

  $('#export-draft').addEventListener('click', event => {
    const item = currentItem();
    if (!item) return;
    runAction(event.currentTarget, '#editor-error', async () => {
      await saveEditorIfDirty();
      const saved = currentItem();
      if (!saved.body?.trim()) throw new Error('正文为空，无法导出。');
      downloadDraft(saved);
    });
  });

  $('#archive-draft-btn')?.addEventListener('click', event => {
    const item = currentItem();
    if (!item || item.status === 'published') return;
    runAction(event.currentTarget, '#editor-error', async () => {
      await saveEditorIfDirty();
      await writeState('/api/items/' + encodeURIComponent(item.id) + '/archive', 'POST', {}, { editorRefresh: true });
      ui.selectedId = null;
      showToast('已移入归档');
    });
  });

  $('#review-draft').addEventListener('click', event => {
    const item = currentItem();
    if (!item) return;
    const toggle = $('#ai-verify-toggle');
    const wantAiVerify = Boolean(toggle?.checked && !toggle.disabled);
    runAction(event.currentTarget, '#approve-error', async () => {
      await saveEditorIfDirty();
      let aiVerify = wantAiVerify;
      if (aiVerify) {
        const latest = await loadConnectionStatus();
        if (!latest || !aiConnection.view().canGenerateDraft) {
          throw new Error(aiConnection.view().reason + ' 未发起 AI 核查，请取消勾选或先解决连接问题。');
        }
        if (!window.confirm('将把当前正文与知识库资料发给 AI 进行一致性对照核查，最多预留 ¥0.05 测试预算。继续吗？')) {
          return;
        }
      }
      try {
        await writeState('/api/items/' + encodeURIComponent(item.id) + '/review', 'POST', aiVerify ? { aiVerify: true } : {}, { editorRefresh: true });
      } finally {
        if (aiVerify) await loadConnectionStatus();
      }
      showToast(aiVerify ? '本地检查与 AI 对照核查已完成' : '发布前检查已完成');
    });
  });

  $('#approve-form').addEventListener('submit', event => {
    event.preventDefault();
    const item = currentItem();
    if (!item || busy) return;
    runAction(event.submitter, '#approve-error', async () => {
      if (editorDirty()) throw new Error('正文有未保存修改，请先保存。');
      if (!$('#human-confirm').checked) throw new Error('请先勾选确认声明。');
      await writeState('/api/items/' + encodeURIComponent(item.id) + '/approve', 'POST', {}, { editorRefresh: true });
      showToast('已确认进入待发布');
    });
  });

  // 知识库页签、筛选与表单
  $$('[data-source-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!busy) switchSourceTab(btn.dataset.sourceTab);
    });
  });

  $$('[data-source-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.sourceFilter = btn.dataset.sourceFilter;
      $$('[data-source-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderSources();
    });
  });

  async function saveSourceAndReset(trigger, errorSelector, payload, formToReset) {
    await runAction(trigger, errorSelector, async () => {
      await writeState('/api/sources', 'POST', payload);
      if (formToReset) {
        formToReset.reset();
        stampForm(formToReset);
      }
      switchSourceTab('all');
      showToast('已保存到知识库');
    });
  }

  function syncSourceTextMeta(notice = '') {
    const content = $('#source-text-content')?.value || '';
    const count = [...content].length;
    const countEl = $('#source-text-count');
    if (countEl) {
      countEl.textContent = `${numberFormat.format(count)} / 20,000 字`;
      countEl.style.color = count > 20000 ? 'var(--accent)' : '';
    }
    const warnEl = $('#source-import-warning');
    if (warnEl) {
      const autoWarn = count > 20000
        ? `当前正文共 ${numberFormat.format(count)} 字，超出单条资料 20,000 字上限。未作静默截断，请在下方正文框删减或分段后再保存。`
        : '';
      const msg = notice || autoWarn;
      warnEl.hidden = !msg;
      warnEl.textContent = msg;
    }
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunk = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function bindDropzone(boxSel, inputSel, onFile) {
    const box = $(boxSel);
    const input = $(inputSel);
    if (!box || !input) return;
    box.addEventListener('click', () => { if (!busy) input.click(); });
    input.addEventListener('change', e => {
      const file = e.target.files?.[0];
      input.value = '';
      if (file) onFile(file);
    });
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drag-over'); });
    box.addEventListener('dragleave', () => box.classList.remove('drag-over'));
    box.addEventListener('drop', e => {
      e.preventDefault();
      box.classList.remove('drag-over');
      const file = e.dataTransfer.files?.[0];
      if (file) onFile(file);
    });
  }

  async function handleDocumentImport(file) {
    if (!file || busy) return;
    setError('#source-error', '');
    if (file.size > 2 * 1024 * 1024) {
      const msg = '文件超过 2 MB 上限，请拆分或精简后再导入。';
      setError('#source-error', msg);
      showToast(msg, true);
      return;
    }
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['txt', 'md', 'markdown', 'docx'].includes(ext)) {
      const msg = '仅支持导入 .txt、.md 或 .docx 文件；暂不支持 PDF 或旧版 .doc。';
      setError('#source-error', msg);
      showToast(msg, true);
      return;
    }
    try {
      const base64 = arrayBufferToBase64(await file.arrayBuffer());
      const res = await request('/api/sources/import-file', {
        method: 'POST',
        body: { fileName: file.name, base64 },
      });
      if (!$('#source-text-title').value.trim()) {
        $('#source-text-title').value = res.title || '';
      }
      $('#source-text-content').value = res.content || '';
      syncSourceTextMeta();
      showToast(res.exceedsLimit ? `已提取 ${numberFormat.format(res.charCount)} 字，请删减至 20,000 字内再保存` : `已提取 ${numberFormat.format(res.charCount)} 字，请核对后保存`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '读取文档失败。';
      setError('#source-error', msg);
      showToast(msg, true);
    }
  }

  $('#source-text-content')?.addEventListener('input', () => syncSourceTextMeta());

  bindDropzone('#source-upload-box', '#source-file-input', handleDocumentImport);

  $('#source-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    const title = $('#source-text-title').value.trim();
    const content = $('#source-text-content').value.trim();
    const sourceType = $('#source-text-type').value || 'text';
    const rawUrl = $('#source-text-url').value.trim();
    runAction(event.submitter, '#source-error', async () => {
      if (!title || !content) throw new Error('请填写资料标题和正文。');
      if ([...content].length > 20000) throw new Error('资料正文超出 20,000 字上限，请先删减后再保存。');
      const payload = { title, content, sourceType };
      if (rawUrl) {
        const url = safeUrl(rawUrl);
        if (!url) throw new Error('来源网址请以 https:// 开头。');
        payload.url = url;
      }
      await writeState('/api/sources', 'POST', payload);
      form.reset();
      syncSourceTextMeta();
      stampForm(form);
      switchSourceTab('all');
      showToast('已保存到知识库');
    });
  });

  async function handleSubtitleFile(file) {
    if (!file) return;
    try {
      const { title, content } = cleanSubtitleToTranscript(await file.text());
      if (!content) return showToast('未提取到有效字幕文本', true);
      $('#subtitle-title').value = title;
      $('#subtitle-content').value = content;
      showToast(`已提取 ${content.length} 字口播台词`);
    } catch (err) {
      showToast('读取字幕失败：' + err.message, true);
    }
  }

  bindDropzone('#subtitle-upload-box', '#subtitle-file-input', handleSubtitleFile);

  $('#subtitle-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    const title = $('#subtitle-title').value.trim();
    const content = $('#subtitle-content').value.trim();
    if (!title || !content) return setError('#subtitle-error', '请填写标题和口播正文。');
    saveSourceAndReset(event.submitter, '#subtitle-error', { title, content, sourceType: 'video_transcript' }, form);
  });

  // 指标录入
  $('#metrics-item')?.addEventListener('change', event => {
    if (busy) return;
    const select = event.currentTarget;
    const targetId = select.value;
    select.value = ui.metricsSelected;
    if (formDirty($('#metrics-form')) && !window.confirm('当前指标未保存，确定切换？')) return;
    select.value = targetId;
    fillMetrics(targetId);
  });

  $('#metrics-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    runAction(event.submitter, '#metrics-error', async () => {
      const payload = {};
      for (const name of ['views', 'likes', 'comments', 'saves']) {
        const val = Number(values[name]);
        if (!values[name]?.trim() || !Number.isSafeInteger(val) || val < 0 || val > 1000000000) {
          throw new Error('请填写有效的非负整数指标。');
        }
        payload[name] = val;
      }
      const item = state.items.find(c => c.id === values.itemId);
      if (!item || item.status !== 'published') throw new Error('请选择已发布内容。');
      await writeState('/api/items/' + encodeURIComponent(item.id) + '/metrics', 'POST', payload, { metricsRefresh: true, metricsSelected: item.id });
      report = null;
      await loadReport();
      showToast('数据已保存');
    });
  });

  $('#refresh-report')?.addEventListener('click', () => { if (!busy && !reportLoading) loadReport(); });
  $('#refresh-ai-status')?.addEventListener('click', () => {
    if (busy) return;
    loadConnectionStatus();
    loadRemoteBalance();
  });
  window.addEventListener('focus', () => { if (!busy) loadConnectionStatus(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) aiConnection.invalidate(); });

  // 设置弹窗
  function openSettings(tab = 'profile') {
    const modal = $('#settings-modal');
    if (!modal) return;
    modal.hidden = false;
    switchSettingsTab(tab);
    fillModalProfile();
    fillAiSettings();
    renderArchivedList();
    renderAccountSettings();
  }
  function closeSettings() {
    const modal = $('#settings-modal');
    if (modal) modal.hidden = true;
  }
  function switchSettingsTab(tab) {
    const valid = ['profile', 'ai', 'archived', 'account'];
    const active = valid.includes(tab) ? tab : 'profile';
    valid.forEach(t => {
      $('#settings-tab-' + t)?.classList.toggle('active', t === active);
      const pane = $('#settings-pane-' + t);
      if (pane) pane.hidden = t !== active;
    });
    if (active === 'ai') loadRemoteBalance();
    if (active === 'archived') renderArchivedList();
    if (active === 'account') renderAccountSettings();
  }
  function fillModalProfile() {
    const form = $('#modal-profile-form');
    if (!form || !state?.profile) return;
    ['name', 'audience', 'positioning', 'platform', 'tone', 'weeklyHours', 'goal'].forEach(name => {
      if (form.elements.namedItem(name)) form.elements.namedItem(name).value = state.profile[name] ?? '';
    });
    stampForm(form);
  }
  function fillAiSettings() {
    const prov = aiConnection.data?.provider || 'DeepSeek';
    const select = $('#ai-provider-select');
    if (!select) return;
    select.value = prov;
    const meta = PROVIDER_METAS[prov] || PROVIDER_METAS.DeepSeek;
    $('#ai-model-input').value = aiConnection.data?.model || meta.defaultModel;
    $('#ai-baseurl-input').value = aiConnection.data?.baseUrl || meta.baseUrl;
    const link = $('#ai-key-link');
    if (link) {
      link.hidden = !meta.keyLink;
      if (meta.keyLink) { link.href = meta.keyLink; link.textContent = `获取 ${meta.name} API Key`; }
    }
  }
  function renderArchivedList() {
    const container = $('#archived-list');
    if (!container || !state?.items) return;
    container.replaceChildren();
    const archived = state.items.filter(item => item.archived);
    text('#archived-tasks-badge', String(archived.length));
    if (!archived.length) {
      container.append(el('p', 'muted-label', '暂无归档选题'));
      return;
    }
    archived.forEach(item => {
      const row = el('div', 'list-row');
      const main = el('div', 'list-row-main');
      main.append(el('div', 'list-row-title', item.title));
      if (item.angle) main.append(el('div', 'list-row-desc', item.angle));
      const actions = el('div', 'list-row-actions');
      actions.append(
        button('恢复', 'btn btn-secondary btn-sm', async () => {
          await writeState('/api/items/' + encodeURIComponent(item.id) + '/unarchive', 'POST', {}, { editorRefresh: true });
          showToast('已恢复到待写选题');
        }),
        button('删除', 'btn btn-ghost btn-danger-text btn-sm', async () => {
          if (item.status === 'published' || !window.confirm(`彻底删除「${item.title}」？不可恢复。`)) return;
          await writeState('/api/items/' + encodeURIComponent(item.id), 'DELETE', {}, { editorRefresh: true });
          showToast('已彻底删除');
        })
      );
      row.append(main, actions);
      container.append(row);
    });
  }
  function renderAccountSettings() {
    text('#account-display-name', state?.profile?.name || '独立创作者');
  }

  $('#open-settings-modal')?.addEventListener('click', () => openSettings('profile'));
  $('#close-settings-modal')?.addEventListener('click', closeSettings);
  $('#settings-modal')?.addEventListener('click', e => { if (e.target === $('#settings-modal')) closeSettings(); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#settings-modal')?.hidden) closeSettings(); });
  ['profile', 'ai', 'archived', 'account'].forEach(t => {
    $('#settings-tab-' + t)?.addEventListener('click', () => switchSettingsTab(t));
  });

  $('#modal-profile-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    values.weeklyHours = Number(values.weeklyHours);
    runAction(event.submitter, '#modal-profile-error', async () => {
      if (!Number.isInteger(values.weeklyHours) || values.weeklyHours < 1 || values.weeklyHours > 40) {
        throw new Error('每周可用小时数应为 1 到 40 的整数。');
      }
      await writeState('/api/profile', 'POST', values, { profileRefresh: true });
      showToast('人设底稿已保存');
    });
  });

  $('#ai-provider-select')?.addEventListener('change', () => {
    const meta = PROVIDER_METAS[$('#ai-provider-select').value] || PROVIDER_METAS.DeepSeek;
    $('#ai-model-input').value = meta.defaultModel;
    $('#ai-baseurl-input').value = meta.baseUrl;
    const link = $('#ai-key-link');
    if (link) {
      link.hidden = !meta.keyLink;
      if (meta.keyLink) { link.href = meta.keyLink; link.textContent = `获取 ${meta.name} API Key`; }
    }
  });

  $('#toggle-ai-key-visibility')?.addEventListener('click', () => {
    const input = $('#ai-key-input');
    const useEl = $('#toggle-ai-key-visibility use');
    if (!input) return;
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    if (useEl) useEl.setAttribute('href', hidden ? '#i-eye-off' : '#i-eye');
  });

  $('#cancel-ai-key-btn')?.addEventListener('click', () => {
    if ($('#ai-key-input')) $('#ai-key-input').value = '';
    setError('#ai-key-feedback', '');
    closeSettings();
  });

  $('#ai-key-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const provider = $('#ai-provider-select').value;
    const model = $('#ai-model-input').value.trim();
    const baseUrl = $('#ai-baseurl-input').value.trim();
    const apiKey = $('#ai-key-input').value.trim();
    runAction(event.submitter, '#ai-key-feedback', async () => {
      if (!apiKey) throw new Error('请输入 API Key。');
      await request('/api/connection/key', { method: 'POST', body: { provider, model, baseUrl, apiKey, overwrite: true } });
      $('#ai-key-input').value = '';
      await loadConnectionStatus();
      loadRemoteBalance();
      showToast(`已保存 ${provider} 凭据`);
    });
  });

  $$('form[data-track]').forEach(stampForm);
  renderNavigation();
  boot();
})();
