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

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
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
  const allowApprovedView = ref(false);
  const studioDismissed = ref(false);
  const lastDismissedId = ref(null);
  const editorTitle = ref('');
  const editorBody = ref('');
  const editorBaseline = reactive({ title: '', body: '' });

  const metricsDirty = ref(false);
  const profileDirty = ref(false);
  const metricsSelected = ref('');

  const toast = reactive({ message: '', error: false, key: 0 });
  let toastTimer = null;

  const confirmModal = reactive({
    show: false,
    title: '确认操作',
    content: '',
    positiveText: '确定',
    negativeText: '取消',
    type: 'primary',
  });
  let pendingConfirmResolver = null;

  function confirmAction({
    title = '确认操作',
    content = '',
    positiveText = '确定',
    negativeText = '取消',
    type = 'primary',
  } = {}) {
    if (pendingConfirmResolver) {
      pendingConfirmResolver(false);
      pendingConfirmResolver = null;
    }
    return new Promise(resolve => {
      pendingConfirmResolver = resolve;
      confirmModal.title = title;
      confirmModal.content = content;
      confirmModal.positiveText = positiveText;
      confirmModal.negativeText = negativeText;
      confirmModal.type = type;
      confirmModal.show = true;
    });
  }

  function resolveConfirm(accepted) {
    confirmModal.show = false;
    const done = pendingConfirmResolver;
    pendingConfirmResolver = null;
    if (done) done(Boolean(accepted));
  }

  const connectionView = ref(null);
  const connectionData = ref(null);
  const remoteBalanceText = ref('');
  let remoteBalanceSeq = 0;

  let reportSequence = 0;

  const auth = reactive({
    mode: 'local',
    mailMode: 'console',
    user: null,
    ready: false,
  });
  let accessToken = '';
  let refreshPromise = null;

  const authRequired = computed(() => auth.mode === 'multi_tenant' && !auth.user);

  function setSession(data) {
    accessToken = typeof data?.accessToken === 'string' ? data.accessToken : '';
    auth.user = data?.user && typeof data.user === 'object' ? data.user : null;
  }

  function clearSession() {
    accessToken = '';
    auth.user = null;
  }

  function authHeaders() {
    return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
  }

  async function tryRefreshSession() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) {
          clearSession();
          return false;
        }
        const data = await res.json();
        if (!data?.accessToken || !data?.user) {
          clearSession();
          return false;
        }
        setSession(data);
        return true;
      } catch {
        clearSession();
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  const aiConnection = new AiConnectionStatus(
    () => {
      connectionView.value = aiConnection.view();
      connectionData.value = aiConnection.data;
    },
    {
      getHeaders: authHeaders,
      onUnauthorized: () => (auth.mode === 'multi_tenant' ? tryRefreshSession() : Promise.resolve(false)),
    },
  );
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

  function shouldSkipAutoRefresh(path) {
    return [
      '/api/auth/login',
      '/api/auth/register',
      '/api/auth/refresh',
      '/api/auth/send-code',
      '/api/auth/reset-password',
      '/api/auth/logout',
    ].includes(path);
  }

  async function rawFetch(path, options = {}) {
    const controller = new AbortController();
    const method = options.method || 'GET';
    const requestBody = options.body === undefined && ['POST', 'PATCH', 'DELETE'].includes(method) ? {} : options.body;
    const isLongAiCall = method === 'POST' && (
      /^\/api\/items\/[^/]+\/(?:ai-draft|review)$/.test(path)
      || path === '/api/plan/ai-suggest'
      || path === '/api/plan/evaluate-idea'
      || path === '/api/report/ai-diagnose'
    );
    const timeout = window.setTimeout(() => controller.abort(), isLongAiCall ? 150000 : 20000);
    const perform = () => {
      const headers = {
        Accept: 'application/json',
        ...authHeaders(),
        ...(requestBody === undefined ? {} : { 'Content-Type': 'application/json' }),
      };
      return fetch(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        headers,
        body: requestBody === undefined ? undefined : JSON.stringify(requestBody),
      });
    };
    try {
      let response = await perform();
      if (response.status === 401 && auth.mode === 'multi_tenant' && !shouldSkipAutoRefresh(path)) {
        const refreshed = await tryRefreshSession();
        if (refreshed) {
          response = await perform();
        } else {
          clearSession();
        }
      }
      return response;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('请求超时，请检查状态后重试。');
      if (error instanceof TypeError) throw new Error('无法连接本地服务，请确认服务已启动。');
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function request(path, options = {}) {
    const method = options.method || 'GET';
    const response = await rawFetch(path, options);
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
  }

  function syncEditorFromCurrent(force = false) {
    let target = currentItem.value;
    const validCurrent = Boolean(
      target
      && !target.archived
      && (target.status !== 'published' || allowPublishedView.value)
      && (target.status !== 'approved' || allowApprovedView.value),
    );
    if (!validCurrent) {
      const active = studioDismissed.value
        ? []
        : sortNewest((state.value?.items || []).filter(item => !item.archived && !['published', 'approved'].includes(item.status)));
      if (active.length) {
        allowPublishedView.value = false;
        allowApprovedView.value = false;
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

  function clearStudioView() {
    if (selectedId.value) lastDismissedId.value = selectedId.value;
    studioDismissed.value = true;
    allowApprovedView.value = false;
    allowPublishedView.value = false;
    selectedId.value = null;
    editorTitle.value = '';
    editorBody.value = '';
    editorBaseline.title = '';
    editorBaseline.body = '';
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
        const provider = aiConnection.data?.providerName || aiConnection.data?.provider || 'DeepSeek';
        remoteBalanceText.value = `${provider} 账户实时余额：${formatMoney(data.totalCny)}（${data.available ? '状态正常' : '暂不可用'}）`;
      } else {
        remoteBalanceText.value = data?.message || '';
      }
    } catch {
      if (seq !== remoteBalanceSeq) return;
      remoteBalanceText.value = '账户实时余额查询失败（不影响本地编辑）。';
    }
  }

  function loadConnectionStatus() {
    if (auth.mode === 'multi_tenant' && !auth.user) return Promise.resolve(null);
    return aiConnection.refresh();
  }

  function selectActiveModel(providerId, model) {
    return runAction(null, async () => {
      const updated = await request('/api/connection/active-model', {
        method: 'POST',
        body: { providerId, model },
      });
      await loadConnectionStatus();
      const label = updated?.providerName ? `${updated.providerName} · ${updated.model}` : model;
      showToast(`已切换模型：${label}`);
    });
  }

  function syncProviderModels(providerId) {
    return runAction(null, async () => {
      const res = await request('/api/connection/provider/sync', {
        method: 'POST',
        body: { providerId },
      });
      await loadConnectionStatus();
      const count = Array.isArray(res?.observedModelIds) ? res.observedModelIds.length : 0;
      showToast(count ? `已同步 ${count} 个可用模型` : '模型列表已刷新');
    });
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

  async function confirmLeaveEditor() {
    if (!editorDirty.value) return true;
    const ok = await confirmAction({
      title: '离开当前编辑？',
      content: '当前内容有尚未保存的修改，离开会丢失输入，确定继续吗？',
      positiveText: '离开并丢弃',
      negativeText: '留在当前页',
      type: 'warning',
    });
    if (!ok) return false;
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

  async function navigate(targetPage, options = {}) {
    if (targetPage === 'settings') {
      openSettings('profile');
      return false;
    }
    if (!Object.hasOwn(PAGE_NAMES, targetPage) || busy.value) return false;
    if (page.value === 'studio' && targetPage !== 'studio' && !(await confirmLeaveEditor())) return false;
    if (page.value === 'studio' && targetPage !== 'studio') {
      if (options.keepApproved !== true) allowApprovedView.value = false;
    }
    if (targetPage === 'studio' && options.allowPublished !== true) {
      allowPublishedView.value = false;
    }
    if (targetPage === 'studio' && options.allowApproved === false) {
      allowApprovedView.value = false;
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
    if (targetPage === 'studio' && state.value) {
      syncEditorFromCurrent();
      if (!busy.value && !connectionView.value?.fresh) void loadConnectionStatus();
    }
    if (targetPage === 'report' && state.value) {
      if (!report.value && !reportLoading.value) loadReport();
      if (!busy.value && !connectionView.value?.fresh) void loadConnectionStatus();
    }
    return true;
  }

  async function openItem(id, { allowPublished = false, allowApproved } = {}) {
    const target = state.value?.items?.find(item => item.id === id);
    if (busy.value || !target) return;
    const changed = id !== selectedId.value;
    if (changed && !(await confirmLeaveEditor())) return;
    studioDismissed.value = false;
    allowPublishedView.value = allowPublished;
    allowApprovedView.value = allowApproved !== undefined ? Boolean(allowApproved) : target.status === 'approved';
    selectedId.value = id;
    if (!(await navigate('studio', { focus: false, allowPublished, allowApproved: allowApprovedView.value }))) return;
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

  async function enterWorkspace() {
    loadConnectionStatus();
    state.value = validateState(await request('/api/state'));
    document.title = `${PAGE_NAMES[page.value]} · 内容运营工作台`;
    syncEditorFromCurrent(true);
    if (page.value === 'report') loadReport();
  }

  async function boot() {
    if (busy.value && !bootLoading.value) return;
    bootLoading.value = true;
    bootError.value = '';
    try {
      const healthRes = await fetch('/api/health', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
      });
      if (healthRes.ok) {
        const health = await healthRes.json();
        auth.mode = health?.authMode === 'multi_tenant' ? 'multi_tenant' : 'local';
        auth.mailMode = typeof health?.mailMode === 'string' ? health.mailMode : 'console';
      }
      if (auth.mode === 'multi_tenant') {
        const resumed = await tryRefreshSession();
        auth.ready = true;
        if (!resumed) return;
      } else {
        auth.user = { id: 1, email: 'local@workbench.invalid', displayName: '本地用户', role: 'admin' };
        auth.ready = true;
      }
      await enterWorkspace();
    } catch (error) {
      bootError.value = error instanceof Error ? error.message : '读取状态失败';
    } finally {
      bootLoading.value = false;
    }
  }

  async function sendAuthCode({ email, purpose }) {
    return request('/api/auth/send-code', { method: 'POST', body: { email, purpose } });
  }

  async function registerAccount({ email, code, password, displayName }) {
    const res = await request('/api/auth/register', {
      method: 'POST',
      body: { email, code, password, displayName },
    });
    setSession(res);
    await enterWorkspace();
    if (res?.claimedLegacy) {
      showToast('注册成功：已绑定管理员并继承原有本地创作资料');
    } else {
      showToast('欢迎加入内容运营工作台');
    }
    return res;
  }

  async function loginAccount({ email, password }) {
    const res = await request('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setSession(res);
    await enterWorkspace();
    showToast(`欢迎回来，${res?.user?.displayName || res?.user?.email || ''}`);
    return res;
  }

  function resetPasswordAccount({ email, code, newPassword }) {
    return request('/api/auth/reset-password', {
      method: 'POST',
      body: { email, code, newPassword },
    });
  }

  async function changePasswordAccount({ currentPassword, newPassword }) {
    const res = await request('/api/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    setSession(res);
    showToast('密码已更新，其余设备已强制退出');
    return res;
  }

  async function logoutAccount(allDevices = false) {
    if (editorDirty.value || metricsDirty.value || profileDirty.value) {
      const ok = await confirmAction({
        title: '有未保存的编辑内容',
        content: '退出登录会清空当前未保存的页面编辑，确定继续退出吗？',
        positiveText: '放弃修改并退出',
        negativeText: '返回保存',
        type: 'warning',
      });
      if (!ok) return false;
    }
    try {
      await request('/api/auth/logout', { method: 'POST', body: { allDevices } });
    } catch { /* 即使网络波动仍清理本地登录态 */ }
    clearSession();
    state.value = null;
    report.value = null;
    selectedId.value = null;
    editorTitle.value = '';
    editorBody.value = '';
    editorBaseline.title = '';
    editorBaseline.body = '';
    metricsDirty.value = false;
    profileDirty.value = false;
    settingsOpen.value = false;
    aiConnection.invalidate();
    remoteBalanceText.value = '';
    showToast(allDevices ? '已退出当前账号及所有关联设备' : '已安全退出登录');
    return true;
  }

  async function downloadWorkspaceBackup() {
    const response = await rawFetch('/api/export', { method: 'GET' });
    if (!response.ok) {
      let msg = '备份下载失败，请刷新确认登录状态后重试。';
      try {
        const err = await response.json();
        if (typeof err?.error === 'string') msg = err.error;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    const text = await response.text();
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `solo-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('已导出个人完整备份 (.json)');
  }

  function invalidateReport() {
    report.value = null;
    reportSequence += 1;
    reportLoading.value = false;
  }

  return {
    auth,
    authRequired,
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
    allowApprovedView,
    studioDismissed,
    lastDismissedId,
    clearStudioView,
    editorTitle,
    editorBody,
    editorBaseline,
    editorDirty,
    currentItem,
    metricsDirty,
    profileDirty,
    metricsSelected,
    toast,
    confirmModal,
    confirmAction,
    resolveConfirm,
    aiConnection,
    connectionView,
    connectionData,
    remoteBalanceText,
    showToast,
    request,
    writeState,
    runAction,
    loadConnectionStatus,
    selectActiveModel,
    syncProviderModels,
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
    sendAuthCode,
    registerAccount,
    loginAccount,
    resetPasswordAccount,
    changePasswordAccount,
    logoutAccount,
    downloadWorkspaceBackup,
  };
}
