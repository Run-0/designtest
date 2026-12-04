<template>
  <n-modal
    v-model:show="wb.settingsOpen.value"
    :mask-closable="true"
    :close-on-esc="true"
    transform-origin="center"
  >
    <div id="settings-modal" class="settings-modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
      <div class="settings-modal-header">
        <h2 id="settings-modal-title" style="font-size:17px;font-weight:650;">设置</h2>
        <n-button id="close-settings-modal" quaternary size="small" aria-label="关闭设置" @click="wb.closeSettings()">
          关闭
        </n-button>
      </div>

      <div class="settings-modal-shell">
        <aside class="settings-modal-nav" aria-label="设置导航">
          <button
            id="settings-tab-profile"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'profile' }"
            @click="switchTab('profile')"
          >
            <span>账号人设底稿</span>
          </button>
          <button
            id="settings-tab-ai"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'ai' }"
            @click="switchTab('ai')"
          >
            <span>AI 模型与连接</span>
          </button>
          <button
            id="settings-tab-archived"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'archived' }"
            @click="switchTab('archived')"
          >
            <span>归档管理</span>
            <n-tag id="archived-tasks-badge" size="small" round :bordered="false">{{ archivedItems.length }}</n-tag>
          </button>
          <button
            id="settings-tab-account"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'account' }"
            @click="switchTab('account')"
          >
            <span>{{ isMultiTenant ? '账号与安全' : '工作区与备份' }}</span>
          </button>
        </aside>

        <div class="settings-modal-content">
          <!-- 1. 人设底稿 -->
          <div v-show="activeTab === 'profile'" id="settings-pane-profile">
            <form id="modal-profile-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitProfile">
              <div class="form-two-col">
                <n-form-item label="工作空间名称" :show-feedback="false">
                  <n-input v-model:value="profileForm.name" :input-props="{ name: 'name', required: true, maxlength: 80 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="内容平台" :show-feedback="false">
                  <n-input v-model:value="profileForm.platform" :input-props="{ name: 'platform', required: true, maxlength: 100 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="目标受众" :show-feedback="false">
                  <n-input v-model:value="profileForm.audience" :input-props="{ name: 'audience', required: true, maxlength: 300 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="表达语气" :show-feedback="false">
                  <n-input v-model:value="profileForm.tone" :input-props="{ name: 'tone', required: true, maxlength: 300 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item class="span-2" label="内容定位" :show-feedback="false">
                  <n-input v-model:value="profileForm.positioning" type="textarea" :rows="2" :input-props="{ name: 'positioning', required: true, maxlength: 600 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="每周可用小时数" :show-feedback="false">
                  <n-input-number v-model:value="profileForm.weeklyHours" :min="1" :max="40" :step="1" style="width:100%" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="当前目标" :show-feedback="false">
                  <n-input v-model:value="profileForm.goal" :input-props="{ name: 'goal', required: true, maxlength: 600 }" :disabled="wb.busy.value" />
                </n-form-item>
              </div>
              <p v-if="profileError" id="modal-profile-error" class="form-error" role="alert">{{ profileError }}</p>
              <div>
                <n-button attr-type="submit" type="primary" :loading="wb.busy.value" :disabled="wb.busy.value">
                  保存人设底稿
                </n-button>
              </div>
            </form>
          </div>

          <!-- 2. AI 模型与连接 -->
          <div v-show="activeTab === 'ai'" id="settings-pane-ai" style="display:flex;flex-direction:column;gap:16px;">
            <div class="ios-inset-panel" style="gap:8px;">
              <div class="ios-header-row">
                <strong id="connection-message" style="font-size:14px;">{{ headerStatusText }}</strong>
                <n-button id="refresh-ai-status" size="small" secondary :disabled="wb.busy.value || Boolean(wb.aiConnection.loading)" @click="refreshAllAi">
                  刷新状态
                </n-button>
              </div>
              <p v-if="wb.remoteBalanceText.value" id="connection-remote-balance" class="muted-label">{{ wb.remoteBalanceText.value }}</p>
              <p id="connection-budget" class="muted-label">{{ budgetLine }}</p>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;padding-top:10px;border-top:1px solid rgba(0,0,0,0.06);">
                <span style="font-size:12.5px;color:#48484a;font-weight:500;">每日防刷上限（元）</span>
                <n-input-number
                  id="daily-limit-input"
                  v-model:value="dailyLimitInput"
                  :min="0.5"
                  :max="1000"
                  :step="1"
                  size="small"
                  :disabled="wb.busy.value || dailyUnlimited"
                  style="width:118px;"
                />
                <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;color:#48484a;">
                  <n-switch
                    id="daily-unlimited-switch"
                    v-model:value="dailyUnlimited"
                    size="small"
                    :disabled="wb.busy.value"
                    @update:value="onToggleUnlimited"
                  />
                  <span>不限制</span>
                </label>
                <n-button
                  v-show="!dailyUnlimited"
                  id="save-guard-btn"
                  size="small"
                  secondary
                  :disabled="wb.busy.value"
                  @click="saveGuard()"
                >
                  应用
                </n-button>
              </div>
              <p v-if="guardError" id="guard-error" class="form-error" role="alert">{{ guardError }}</p>
            </div>

            <form id="ai-key-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitProvider(true)">
              <div>
                <div class="ios-header-row" style="margin-bottom:6px;">
                  <label for="ai-provider-select" style="font-size:13.5px;font-weight:500;">供应商渠道</label>
                  <button
                    id="add-custom-provider-btn"
                    type="button"
                    class="inline-text-btn"
                    :disabled="wb.busy.value"
                    @click="addingCustom = !addingCustom"
                  >
                    {{ addingCustom ? '取消添加' : '+ 添加自定义渠道' }}
                  </button>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <n-select
                    id="ai-provider-select"
                    v-model:value="selectedProviderId"
                    :options="cleanProviderOptions"
                    :disabled="wb.busy.value"
                    style="flex:1;min-width:200px;"
                    @update:value="onProviderChange"
                  />
                  <n-button
                    v-if="currentProvider.custom"
                    id="delete-custom-provider-btn"
                    size="small"
                    quaternary
                    type="error"
                    :disabled="wb.busy.value"
                    @click="removeCurrentProvider('delete')"
                  >
                    删除渠道
                  </n-button>
                </div>
              </div>

              <div v-if="addingCustom" id="new-custom-provider-panel" class="ios-inset-panel" style="gap:10px;">
                <strong style="font-size:13px;">新建自定义 OpenAI 兼容渠道</strong>
                <div class="form-two-col">
                  <n-input
                    v-model:value="customForm.name"
                    placeholder="渠道名称，如：我的中转站 / OpenRouter"
                    :input-props="{ id: 'custom-provider-name', maxlength: 40 }"
                    :disabled="wb.busy.value"
                  />
                  <n-input
                    v-model:value="customForm.baseUrl"
                    placeholder="接口地址，如：https://api.example.com/v1"
                    :input-props="{ id: 'custom-provider-url', maxlength: 250 }"
                    :disabled="wb.busy.value"
                  />
                </div>
                <div style="display:flex;justify-content:flex-end;gap:8px;">
                  <n-button size="small" quaternary @click="addingCustom = false">取消</n-button>
                  <n-button id="confirm-custom-provider-btn" size="small" type="primary" :disabled="wb.busy.value" @click="createCustomProvider">
                    创建并选中
                  </n-button>
                </div>
              </div>

              <div>
                <label for="ai-baseurl-input" style="display:block;font-size:13.5px;font-weight:500;margin-bottom:6px;">接口地址（Base URL）</label>
                <n-input
                  v-model:value="aiForm.baseUrl"
                  placeholder="https://api.deepseek.com"
                  :input-props="{ id: 'ai-baseurl-input', maxlength: 250 }"
                  :disabled="wb.busy.value"
                />
                <p class="muted-label" style="margin-top:4px;font-family:monospace;font-size:12px;">{{ normalizedUrlPreview }}</p>
              </div>

              <div>
                <div class="ios-header-row" style="margin-bottom:6px;">
                  <label for="ai-key-input" style="font-size:13.5px;font-weight:500;">API Key</label>
                  <button
                    v-if="currentProvider.hasKey && !currentProvider.noKeyNeeded"
                    id="clear-provider-key-btn"
                    type="button"
                    class="inline-text-btn"
                    :disabled="wb.busy.value"
                    @click="removeCurrentProvider('clearKey')"
                  >
                    清除此渠道密钥
                  </button>
                  <a
                    v-else-if="currentProvider.keyLink"
                    id="ai-key-link"
                    class="muted-link"
                    :href="currentProvider.keyLink"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    获取 {{ currentProvider.name }} API Key
                  </a>
                </div>
                <n-input
                  v-model:value="aiForm.apiKey"
                  :type="showApiKey ? 'text' : 'password'"
                  :placeholder="apiKeyPlaceholder"
                  :input-props="{ id: 'ai-key-input', maxlength: 250, autocomplete: 'new-password' }"
                  :disabled="wb.busy.value || Boolean(currentProvider.noKeyNeeded)"
                >
                  <template #suffix>
                    <button
                      v-if="!currentProvider.noKeyNeeded"
                      id="toggle-ai-key-visibility"
                      class="icon-btn"
                      type="button"
                      style="width:26px;height:26px;"
                      aria-label="显示或隐藏 API Key"
                      @click="showApiKey = !showApiKey"
                    >
                      <AppIcon :name="showApiKey ? 'eye-off' : 'eye'" />
                    </button>
                  </template>
                </n-input>
                <p class="muted-label" style="margin-top:4px;">{{ apiKeyHelperText }}</p>
              </div>

              <p v-if="aiError" id="ai-key-feedback" class="form-error" role="alert">{{ aiError }}</p>

              <div class="ios-header-row" style="justify-content:flex-end;gap:8px;flex-wrap:wrap;">
                <n-button id="cancel-ai-key-btn" quaternary @click="cancelAiKey">关闭</n-button>
                <n-button id="test-sync-provider-btn" secondary :loading="wb.busy.value" :disabled="wb.busy.value" @click="testAndSyncProvider">
                  测试连通并同步模型
                </n-button>
                <n-button id="save-ai-key-btn" attr-type="submit" type="primary" :loading="wb.busy.value" :disabled="wb.busy.value">
                  保存渠道设置
                </n-button>
              </div>
            </form>
          </div>

          <!-- 3. 归档管理 -->
          <div v-show="activeTab === 'archived'" id="settings-pane-archived">
            <div id="archived-list" class="ios-list">
              <p v-if="!archivedItems.length" class="muted-label">暂无归档选题</p>
              <div v-for="item in archivedItems" :key="item.id" class="ios-row">
                <div class="ios-row-main">
                  <div class="ios-row-title">{{ item.title }}</div>
                  <div v-if="item.angle" class="ios-row-desc">{{ item.angle }}</div>
                </div>
                <div class="ios-row-meta">
                  <n-button size="small" secondary :disabled="wb.busy.value" @click="unarchiveItem(item)">恢复</n-button>
                  <n-button size="small" quaternary type="error" :disabled="wb.busy.value || item.status === 'published'" @click="deleteArchivedItem(item)">删除</n-button>
                </div>
              </div>
            </div>
          </div>

          <!-- 4. 账号、安全与备份 -->
          <div v-show="activeTab === 'account'" id="settings-pane-account" style="display:flex;flex-direction:column;gap:14px;">
            <div class="ios-inset-panel" style="gap:8px;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong id="account-display-name" style="font-size:15px;">
                  {{ isMultiTenant ? (wb.auth.user?.displayName || wb.auth.user?.email || '创作者') : (wb.state.value?.profile?.name || '独立创作者') }}
                </strong>
                <n-tag v-if="isMultiTenant" id="account-role-tag" size="small" :type="wb.auth.user?.role === 'admin' ? 'warning' : 'default'" :bordered="false">
                  {{ wb.auth.user?.role === 'admin' ? '管理员（含继承资产）' : '创作者' }}
                </n-tag>
              </div>
              <span id="account-display-role" class="muted-label">
                {{ isMultiTenant ? `当前登录邮箱：${wb.auth.user?.email || ''} · 数据与模型密钥按个人账号强隔离` : '本地单机模式 · 支持本地数据库与 JSON 备份' }}
              </span>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                <n-button id="download-backup-btn" size="small" secondary :disabled="wb.busy.value" @click="triggerBackupDownload">
                  下载个人备份 (.json)
                </n-button>
                <n-button v-if="isMultiTenant" id="logout-btn" size="small" secondary :disabled="wb.busy.value" @click="wb.logoutAccount(false)">
                  退出登录
                </n-button>
                <n-button v-if="isMultiTenant" id="logout-all-btn" size="small" quaternary type="error" :disabled="wb.busy.value" @click="confirmLogoutAll">
                  退出所有设备
                </n-button>
              </div>
            </div>

            <form v-if="isMultiTenant" id="change-password-form" class="ios-inset-panel" style="gap:12px;" @submit.prevent="submitPasswordChange">
              <strong style="font-size:14px;">修改登录密码</strong>
              <div class="form-two-col">
                <n-form-item label="当前密码" :show-feedback="false" class="span-2">
                  <n-input
                    v-model:value="passwordForm.currentPassword"
                    type="password"
                    show-password-on="click"
                    placeholder="填写当前使用的密码"
                    :input-props="{ id: 'current-password-input', autocomplete: 'current-password', maxlength: 128 }"
                    :disabled="wb.busy.value"
                  />
                </n-form-item>
                <n-form-item label="新密码（至少 8 位）" :show-feedback="false">
                  <n-input
                    v-model:value="passwordForm.newPassword"
                    type="password"
                    show-password-on="click"
                    placeholder="至少 8 位字符"
                    :input-props="{ id: 'new-password-input', autocomplete: 'new-password', maxlength: 128 }"
                    :disabled="wb.busy.value"
                  />
                </n-form-item>
                <n-form-item label="确认新密码" :show-feedback="false">
                  <n-input
                    v-model:value="passwordForm.confirmPassword"
                    type="password"
                    show-password-on="click"
                    placeholder="再次输入新密码"
                    :input-props="{ id: 'confirm-password-input', autocomplete: 'new-password', maxlength: 128 }"
                    :disabled="wb.busy.value"
                  />
                </n-form-item>
              </div>
              <p v-if="passwordError" id="password-change-error" class="form-error" role="alert">{{ passwordError }}</p>
              <div>
                <n-button id="submit-change-password-btn" attr-type="submit" size="small" type="primary" :loading="wb.busy.value" :disabled="wb.busy.value">
                  更新密码并踢出其他设备
                </n-button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { NModal, NButton, NTag, NFormItem, NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui';
import AppIcon from './AppIcon.vue';
import { PROVIDER_METAS } from '../theme.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const isMultiTenant = computed(() => props.wb.auth?.mode === 'multi_tenant');
const activeTab = computed(() => props.wb.settingsTab.value);
const statusView = computed(() => props.wb.connectionView.value || { reason: '', usageSummary: null });
const archivedItems = computed(() => (props.wb.state.value?.items || []).filter(i => i.archived));

const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
});
const passwordError = ref('');

const profileForm = reactive({
  name: '',
  platform: '',
  audience: '',
  tone: '',
  positioning: '',
  weeklyHours: 3,
  goal: '',
});
const profileBaseline = ref('');
const profileError = ref('');

const selectedProviderId = ref('DeepSeek');
const aiForm = reactive({
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
});
const addingCustom = ref(false);
const customForm = reactive({ name: '', baseUrl: '' });
const showApiKey = ref(false);
const aiError = ref('');
const dailyLimitInput = ref(5);
const dailyUnlimited = ref(false);
const guardError = ref('');

const fallbackProviders = Object.entries(PROVIDER_METAS).map(([id, meta]) => ({
  id,
  name: meta.name,
  custom: false,
  noKeyNeeded: Boolean(meta.noKeyNeeded),
  hasKey: false,
  keyHint: '',
  baseUrl: meta.baseUrl,
  keyLink: meta.keyLink || '',
  models: [],
}));

const providerList = computed(() => {
  const fromServer = props.wb.connectionData.value?.providers;
  return Array.isArray(fromServer) && fromServer.length ? fromServer : fallbackProviders;
});

const cleanProviderOptions = computed(() => providerList.value.map(p => ({
  label: p.name,
  value: p.id,
})));

const currentProvider = computed(() => (
  providerList.value.find(p => p.id === selectedProviderId.value)
  || providerList.value[0]
  || fallbackProviders[0]
));

const headerStatusText = computed(() => {
  const data = props.wb.connectionData.value;
  if (data?.configured) {
    return `当前使用：${data.providerName || data.provider} · ${data.model}`;
  }
  return statusView.value.reason;
});

const normalizedUrlPreview = computed(() => {
  const clean = (aiForm.baseUrl || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  return clean ? `实际请求：${clean}/chat/completions` : '请填写完整接口地址，如 https://api.deepseek.com';
});

const apiKeyPlaceholder = computed(() => {
  if (currentProvider.value.noKeyNeeded) return '本地 Ollama 默认无需 API Key';
  const defaultSavedLabel = isMultiTenant.value ? '已服务端加密托管' : '已本机 DPAPI 加密保存';
  const inputLabel = isMultiTenant.value ? '服务端 HKDF + AES-256-GCM 加密托管' : '本机 DPAPI 加密保存';
  if (currentProvider.value.hasKey) {
    const hint = currentProvider.value.keyHint || defaultSavedLabel;
    return `${hint}（仅更换密钥时再填）`;
  }
  return `请输入 API Key（${inputLabel}）`;
});

const apiKeyHelperText = computed(() => {
  if (currentProvider.value.noKeyNeeded) return '直接点击保存即可启用本机 Ollama 并同步模型到工作区。';
  if (currentProvider.value.hasKey) {
    return isMultiTenant.value
      ? '已按你的账号加密托管在服务端；修改地址、拉取模型或开关防刷护栏均无需重填。'
      : '已加密保存在本机；修改地址、拉取模型或开关防刷护栏均无需重填。';
  }
  return '按渠道单独加密保存，互不覆盖；保存后模型将自动出现在工作区下拉列表。';
});

const budgetLine = computed(() => {
  const s = statusView.value.usageSummary;
  if (!s) return props.wb.aiConnection.loading ? '护栏状态读取中' : '护栏配置暂不可读';
  return s.unlimited
    ? '每日防刷上限：已关闭每日上限（仍保留单次防爆与并发锁）'
    : `每日防刷上限：日上限 ¥${Number(s.dailyLimitCny).toFixed(2)}（北京时间 00:00 自动重置）`;
});

function syncProfileFromState() {
  const p = props.wb.state.value?.profile;
  if (!p) return;
  profileForm.name = p.name || '';
  profileForm.platform = p.platform || '';
  profileForm.audience = p.audience || '';
  profileForm.tone = p.tone || '';
  profileForm.positioning = p.positioning || '';
  profileForm.weeklyHours = Number(p.weeklyHours) || 3;
  profileForm.goal = p.goal || '';
  profileBaseline.value = JSON.stringify(profileForm);
  props.wb.profileDirty.value = false;
}

function syncAiFromStatus() {
  const data = props.wb.connectionData.value;
  const preferredId = data?.providerId || data?.provider || 'DeepSeek';
  const match = providerList.value.find(p => p.id === preferredId) || providerList.value[0];
  if (match) {
    selectedProviderId.value = match.id;
    aiForm.baseUrl = match.baseUrl || '';
  }
  const summary = data?.usageSummary;
  if (summary) {
    dailyUnlimited.value = Boolean(summary.unlimited);
    if (typeof summary.dailyLimitCny === 'number') dailyLimitInput.value = summary.dailyLimitCny;
  }
}

watch(() => props.wb.settingsOpen.value, open => {
  if (open) {
    syncProfileFromState();
    syncAiFromStatus();
    profileError.value = '';
    aiError.value = '';
    guardError.value = '';
    passwordError.value = '';
    passwordForm.currentPassword = '';
    passwordForm.newPassword = '';
    passwordForm.confirmPassword = '';
    addingCustom.value = false;
  }
});

watch(profileForm, () => {
  props.wb.profileDirty.value = Boolean(profileBaseline.value) && JSON.stringify(profileForm) !== profileBaseline.value;
}, { deep: true });

function switchTab(tab) {
  props.wb.settingsTab.value = tab;
  if (tab === 'ai') props.wb.loadRemoteBalance();
}

function onProviderChange(nextId) {
  selectedProviderId.value = nextId;
  const found = providerList.value.find(p => p.id === nextId);
  aiForm.baseUrl = found?.baseUrl || '';
  aiForm.apiKey = '';
  aiError.value = '';
}

function refreshAllAi() {
  if (props.wb.busy.value) return;
  props.wb.loadConnectionStatus();
  props.wb.loadRemoteBalance();
}

function submitProfile() {
  props.wb.runAction(profileError, async () => {
    const hours = Number(profileForm.weeklyHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 40) {
      throw new Error('每周可用小时数应为 1 到 40 的整数。');
    }
    await props.wb.writeState('/api/profile', 'POST', {
      name: profileForm.name.trim(),
      platform: profileForm.platform.trim(),
      audience: profileForm.audience.trim(),
      tone: profileForm.tone.trim(),
      positioning: profileForm.positioning.trim(),
      weeklyHours: hours,
      goal: profileForm.goal.trim(),
    });
    syncProfileFromState();
    props.wb.showToast('人设底稿已保存');
  });
}

function saveGuard(nextUnlimited = dailyUnlimited.value) {
  props.wb.runAction(guardError, async () => {
    const nextLimit = nextUnlimited ? null : Number(dailyLimitInput.value);
    if (nextLimit !== null && (!Number.isFinite(nextLimit) || nextLimit < 0.5 || nextLimit > 1000)) {
      throw new Error('每日防刷上限须为 0.5 到 1000 之间的数字。');
    }
    await props.wb.request('/api/connection/guard', {
      method: 'POST',
      body: { dailyLimitCny: nextLimit },
    });
    await props.wb.loadConnectionStatus();
    props.wb.showToast(nextLimit === null ? '已关闭每日上限（仍保留单次防爆与并发锁）' : `已将每日防刷上限设为 ¥${nextLimit.toFixed(2)}`);
  });
}

function onToggleUnlimited(checked) {
  dailyUnlimited.value = checked;
  saveGuard(checked);
}

function submitProvider(syncModels = true, activate = false) {
  props.wb.runAction(aiError, async () => {
    const cur = currentProvider.value;
    const apiKey = aiForm.apiKey.trim();
    const res = await props.wb.request('/api/connection/provider', {
      method: 'POST',
      body: {
        id: cur.id,
        name: cur.name,
        baseUrl: aiForm.baseUrl.trim(),
        apiKey,
        custom: cur.custom,
        noKeyNeeded: cur.noKeyNeeded,
        syncModels,
        activate,
      },
    });
    aiForm.apiKey = '';
    await props.wb.loadConnectionStatus();
    props.wb.loadRemoteBalance();
    const count = Array.isArray(res?.observedModelIds) ? res.observedModelIds.length : 0;
    if (res?.syncWarning) {
      props.wb.showToast(res.syncWarning);
    } else if (count) {
      props.wb.showToast(`已保存「${cur.name}」，并同步 ${count} 个可用模型`);
    } else {
      props.wb.showToast(`已保存「${cur.name}」配置`);
    }
  });
}

function testAndSyncProvider() {
  submitProvider(true, false);
}

function createCustomProvider() {
  props.wb.runAction(aiError, async () => {
    const name = customForm.name.trim();
    const baseUrl = customForm.baseUrl.trim();
    if (!name || !baseUrl) throw new Error('请填写自定义渠道名称和接口地址。');
    const res = await props.wb.request('/api/connection/provider', {
      method: 'POST',
      body: { name, baseUrl, custom: true, noKeyNeeded: false, syncModels: false },
    }).catch(async err => {
      // 首次新建自定义渠道时如无密钥先提示创建后再在下方填 Key
      throw err;
    });
    addingCustom.value = false;
    customForm.name = '';
    customForm.baseUrl = '';
    await props.wb.loadConnectionStatus();
    if (res?.savedProviderId) onProviderChange(res.savedProviderId);
    props.wb.showToast(`已新建渠道「${name}」`);
  });
}

async function removeCurrentProvider(action) {
  const cur = currentProvider.value;
  const ok = await props.wb.confirmAction(
    action === 'delete'
      ? {
          title: '删除自定义渠道',
          content: `确定删除自定义渠道「${cur.name}」吗？删除后该渠道配置与密钥将一并移除。`,
          positiveText: '确认删除',
          type: 'error',
        }
      : {
          title: '清除渠道密钥',
          content: `确定清除「${cur.name}」保存的 API Key 吗？清除后可随时重新填写。`,
          positiveText: '确认清除',
          type: 'error',
        },
  );
  if (!ok) return;
  props.wb.runAction(aiError, async () => {
    await props.wb.request('/api/connection/provider/delete', {
      method: 'POST',
      body: { id: cur.id, action },
    });
    aiForm.apiKey = '';
    await props.wb.loadConnectionStatus();
    props.wb.loadRemoteBalance();
    syncAiFromStatus();
    props.wb.showToast(action === 'delete' ? `已删除渠道「${cur.name}」` : `已清除「${cur.name}」密钥`);
  });
}

function triggerBackupDownload() {
  props.wb.runAction(null, async () => {
    await props.wb.downloadWorkspaceBackup();
  });
}

async function confirmLogoutAll() {
  const ok = await props.wb.confirmAction({
    title: '退出所有设备？',
    content: '确认注销并吊销当前账号在所有浏览器和设备上的历史会话吗？下次登录需要重新验证密码。',
    positiveText: '全部退出',
    type: 'warning',
  });
  if (!ok) return;
  await props.wb.logoutAccount(true);
}

function submitPasswordChange() {
  props.wb.runAction(passwordError, async () => {
    if (!passwordForm.currentPassword) throw new Error('请填写当前密码。');
    if (passwordForm.newPassword.length < 8) throw new Error('新密码长度至少需要 8 个字符。');
    if (passwordForm.newPassword !== passwordForm.confirmPassword) throw new Error('两次输入的新密码不一致。');
    await props.wb.changePasswordAccount({
      currentPassword: passwordForm.currentPassword,
      newPassword: passwordForm.newPassword,
    });
    passwordForm.currentPassword = '';
    passwordForm.newPassword = '';
    passwordForm.confirmPassword = '';
  });
}

function cancelAiKey() {
  aiForm.apiKey = '';
  aiError.value = '';
  props.wb.closeSettings();
}

function unarchiveItem(item) {
  props.wb.runAction(null, async () => {
    await props.wb.writeState(`/api/items/${encodeURIComponent(item.id)}/unarchive`, 'POST', {}, { editorRefresh: true });
    props.wb.showToast('已恢复到待写选题');
  });
}

async function deleteArchivedItem(item) {
  if (item.status === 'published') return;
  const ok = await props.wb.confirmAction({
    title: '彻底删除已归档内容',
    content: `确定彻底删除「${item.title}」吗？删除后无法恢复。`,
    positiveText: '彻底删除',
    type: 'error',
  });
  if (!ok) return;
  props.wb.runAction(null, async () => {
    await props.wb.writeState(`/api/items/${encodeURIComponent(item.id)}`, 'DELETE', {}, { editorRefresh: true });
    props.wb.showToast('已彻底删除');
  });
}
</script>

<style scoped>
.settings-modal-card {
  width: min(1040px, 94vw);
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 18px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.14);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.settings-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 22px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.07);
}

.inline-text-btn {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12.5px;
  color: #007aff;
  cursor: pointer;
}

.inline-text-btn:hover {
  text-decoration: underline;
}

.inline-text-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
