import { reactive, ref, computed } from 'vue';
import { AiConnectionStatus } from '../../../public/ai-connection.js';
import { PAGE_NAMES } from '../theme.js';

const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

export function formatNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? numberFormat.format(value) : '—';
}

export function formatRate(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${formatNumber(value * 100)}%` : '—';
}

export function formatMoney(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `¥${value.toFixed(2)}` : '—';
}

export function formatDate(value) {
  if (!value) return '时间未记录';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '时间未记录' : dateFormat.format(parsed);
}

export function safeUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function sortNewest(items, key = 'createdAt') {
  return [...items].sort((a, b) => (Date.parse(b[key]) || 0) - (Date.parse(a[key]) || 0));
}

export function useWorkbench() {
  const state = ref(null);
  const report = ref(null);
  const reportLoading = ref(false);
  const reportError = ref('');
  const busy = ref(false);
  const bootLoading = ref(true);
  const bootError = ref('');

  const sidebarCollapsed = ref(false);
  const settingsOpen = ref(false);
  const settingsTab = ref('profile');

  const sourcePrefillTitle = ref('');
  const sourceTab = ref('all');
  const studioTab = ref('write');

  const selectedId = ref(null);
  const allowPublishedView = ref(false);
  const editorTitle = ref('');
  const editorBody = ref('');
  const editorBaseline = reactive({ title: '', body: '' });

  const metricsDirty = ref(false);
  const profileDirty = ref(false);
  const metricsSelected = ref('');

  const toast = reactive({ message: '', error: false, key: 0 });
  let toastTimer = null;

  const connectionView = ref(null);
  const connectionData = ref(null);
  const remoteBalanceText = ref('');
  let remoteBalanceSeq = 0;

  let reportSequence = 0;

  const aiConnection = new AiConnectionStatus(() => {
    connectionView.value = aiConnection.view();
    connectionData.value = aiConnection.data;
  });
  connectionView.value = aiConnection.view();

  const currentItem = computed(() => state.value?.items?.find(item => item.id === selectedId.value) || null);

  const editorDirty = computed(() => {
    const item = currentItem.value;
    if (!item || item.status === 'published') return false;
    return editorTitle.value !== editorBaseline.title || editorBody.value !== editorBaseline.body;
  });

  function showToast(message, isError = false) {
    window.clearTimeout(toastTimer);
    toast.message = message || '';
    toast.error = Boolean(isError);
    toast.key += 1;
    toastTimer = window.setTimeout(() => {
      toast.message = '';
    }, isError ? 9000 : 4500);
  }

  function validateState(data) {
    if (!data || data.schemaVersion !== 1 || !data.profile || !Array.isArray(data.items) || !Array.isArray(data.sources) || !Array.isArray(data.events)) {
      throw new Error('本地服务返回的数据结构不完整。');
    }
    return data;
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
        body: requestBody === undefined ? undefined : JSON.stringify(requestBody),
      });
      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error(method === 'GET' ? '本地服务没有返回有效数据。' : '服务返回格式异常，请刷新确认。');
      }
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

  function syncEditorFromCurrent(force = false) {
    let target = currentItem.value;
    const validCurrent = target && !target.archived && (target.status !== 'published' || allowPublishedView.value);
    if (!validCurrent) {
      const active = sortNewest((state.value?.items || []).filter(item => !item.archived && item.status !== 'published'));
      if (active.length) {
        allowPublishedView.value = false;
        selectedId.value = active[0].id;
        target = active[0];
        force = true;
      } else {
        selectedId.value = null;
        editorTitle.value = '';
        editorBody.value = '';
        editorBaseline.title = '';
        editorBaseline.body = '';
        return;
      }
    }
    if (force || !editorDirty.value) {
      editorTitle.value = target.title || '';
      editorBody.value = target.body || '';
      editorBaseline.title = target.title || '';
      editorBaseline.body = target.body || '';
      if (target.status === 'published') studioTab.value = 'write';
    }
  }

  async function writeState(path, method, body, options = {}) {
    state.value = validateState(await request(path, { method, body }));
    if (options.metricsSelected !== undefined) metricsSelected.value = options.metricsSelected;
    syncEditorFromCurrent(Boolean(options.editorRefresh));
    return state.value;
  }

  async function runAction(errorRef, task) {
    if (busy.value) return;
    busy.value = true;
    if (errorRef) errorRef.value = '';
    try {
      await task();
    } catch (error) {
      const message = error instanceof Error ? error.message : '操作没有完成，输入已保留。';
      if (errorRef) errorRef.value = message;
      showToast(message, true);
    } finally {
      busy.value = false;
    }
  }

  async function loadRemoteBalance() {
    const seq = ++remoteBalanceSeq;
    remoteBalanceText.value = '正在查询账户实时余额…';
    try {
      const data = await request('/api/connection/balance');
      if (seq !== remoteBalanceSeq) return;
      if (data?.checked && typeof data.totalCny === 'number') {
        const provider = aiConnection.data?.provider || 'DeepSeek';
        remoteBalanceText.value = `${provider} 账户实时余额：${formatMoney(data.totalCny)}（${data.available ? '状态正常' : '暂不可用'}）`;
      } else {
        remoteBalanceText.value = data?.message || '当前暂不支持自动查询账户实时余额。';
      }
    } catch {
      if (seq !== remoteBalanceSeq) return;
      remoteBalanceText.value = '账户实时余额查询失败（不影响本地预算与编辑）。';
    }
  }

  function loadConnectionStatus() {
    return aiConnection.refresh();
  }

  async function loadReport() {
    const seq = ++reportSequence;
    reportLoading.value = true;
    reportError.value = '';
    try {
      const next = await request('/api/report');
      if (seq !== reportSequence) return false;
      report.value = next;
      return true;
    } catch (error) {
      if (seq === reportSequence) reportError.value = error.message;
      return false;
    } finally {
      if (seq === reportSequence) reportLoading.value = false;
    }
  }

  function pageFromHash() {
    const candidate = window.location.hash.slice(1);
    if (candidate === 'settings') {
      window.setTimeout(() => openSettings('profile'), 0);
      return 'planning';
    }
    if (candidate === 'overview') return 'planning';
    return Object.hasOwn(PAGE_NAMES, candidate) ? candidate : 'planning';
  }

  const page = ref(pageFromHash());

  function confirmLeaveEditor() {
    if (!editorDirty.value) return true;
    if (!window.confirm('当前内容有尚未保存的修改，离开会丢失输入，确定离开吗？')) return false;
    syncEditorFromCurrent(true);
    return true;
  }

  function openSettings(tab = 'profile') {
    settingsOpen.value = true;
    settingsTab.value = ['profile', 'ai', 'archived', 'account'].includes(tab) ? tab : 'profile';
    if (settingsTab.value === 'ai') loadRemoteBalance();
  }

  function closeSettings() {
    settingsOpen.value = false;
  }

  function navigate(targetPage, options = {}) {
    if (targetPage === 'settings') {
      openSettings('profile');
      return false;
    }
    if (!Object.hasOwn(PAGE_NAMES, targetPage) || busy.value) return false;
    if (page.value === 'studio' && targetPage !== 'studio' && !confirmLeaveEditor()) return false;
    if (targetPage === 'studio' && options.allowPublished !== true) {
      allowPublishedView.value = false;
    }
    page.value = targetPage;
    document.title = `${PAGE_NAMES[targetPage]} · 内容运营工作台`;
    if (options.updateHistory !== false && window.location.hash !== `#${targetPage}`) {
      window.history.pushState(null, '', `#${targetPage}`);
    }
    if (options.focus !== false && state.value) {
      window.setTimeout(() => {
        document.getElementById(`${targetPage}-title`)?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: 'instant' });
      }, 0);
    }
    if (targetPage === 'studio' && state.value) syncEditorFromCurrent();
    if (targetPage === 'report' && state.value && !report.value && !reportLoading.value) loadReport();
    return true;
  }

  function openItem(id, { allowPublished = false } = {}) {
    if (busy.value || !state.value?.items?.some(item => item.id === id)) return;
    const changed = id !== selectedId.value;
    if (changed && !confirmLeaveEditor()) return;
    allowPublishedView.value = allowPublished;
    selectedId.value = id;
    if (!navigate('studio', { focus: false, allowPublished })) return;
    studioTab.value = 'write';
    syncEditorFromCurrent(true);
  }

  async function saveEditorIfDirty() {
    const item = currentItem.value;
    if (!item || !editorDirty.value) return;
    const title = editorTitle.value.trim();
    const body = editorBody.value;
    if (!title || !body.trim()) throw new Error('请填写标题和正文后再保存。');
    if (item.status === 'published') throw new Error('已发布内容不能修改。');
    await writeState(
      `/api/items/${encodeURIComponent(item.id)}`,
      'PATCH',
      { title, body, expectedRevision: item.revision },
      { editorRefresh: true },
    );
  }

  async function boot() {
    if (busy.value && !bootLoading.value) return;
    bootLoading.value = true;
    bootError.value = '';
    loadConnectionStatus();
    try {
      state.value = validateState(await request('/api/state'));
      document.title = `${PAGE_NAMES[page.value]} · 内容运营工作台`;
      syncEditorFromCurrent(true);
      if (page.value === 'report') loadReport();
    } catch (error) {
      bootError.value = error instanceof Error ? error.message : '读取状态失败';
    } finally {
      bootLoading.value = false;
    }
  }

  function invalidateReport() {
    report.value = null;
    reportSequence += 1;
    reportLoading.value = false;
  }

  return {
    state,
    report,
    reportLoading,
    reportError,
    busy,
    bootLoading,
    bootError,
    page,
    sidebarCollapsed,
    settingsOpen,
    settingsTab,
    sourcePrefillTitle,
    sourceTab,
    studioTab,
    selectedId,
    allowPublishedView,
    editorTitle,
    editorBody,
    editorBaseline,
    editorDirty,
    currentItem,
    metricsDirty,
    profileDirty,
    metricsSelected,
    toast,
    aiConnection,
    connectionView,
    connectionData,
    remoteBalanceText,
    showToast,
    request,
    writeState,
    runAction,
    loadConnectionStatus,
    loadRemoteBalance,
    loadReport,
    invalidateReport,
    navigate,
    openItem,
    openSettings,
    closeSettings,
    confirmLeaveEditor,
    saveEditorIfDirty,
    syncEditorFromCurrent,
    pageFromHash,
    boot,
  };
}
