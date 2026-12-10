<template>
          <div id="settings-pane-ai" style="display:flex;flex-direction:column;gap:16px;">
            <div class="ios-inset-panel" style="gap:8px;">
              <div class="ios-header-row">
                <strong id="connection-message" style="font-size:14px;">{{ headerStatusText }}</strong>
                <n-button id="refresh-ai-status" size="small" secondary :disabled="wb.busy.value || Boolean(wb.aiConnection.loading)" @click="refreshAllAi">
                  刷新状态
                </n-button>
              </div>
              <p v-if="wb.remoteBalanceText.value" id="connection-remote-balance" class="muted-label">{{ wb.remoteBalanceText.value }}</p>
              <p id="connection-budget" class="muted-label">{{ budgetLine }}</p>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;padding-top:10px;border-top:1px solid var(--divider);">
                <span style="font-size:12.5px;color:var(--text-secondary);font-weight:500;">每日防刷上限（元）</span>
                <n-input-number
                  id="daily-limit-input"
                  v-model:value="dailyLimitInput"
                  :min="0.5"
                  :max="1000"
                  :step="1"
                  size="small"
                  :placeholder="dailyUnlimited ? '不限制' : '输入上限'"
                  :disabled="wb.busy.value || dailyUnlimited"
                  style="width:118px;"
                  @focus="onGuardInputFocus"
                  @blur="onGuardInputBlur"
                  @keydown.enter.prevent="commitGuardInput()"
                />
                <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;color:var(--text-secondary);">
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
              <p v-if="guardFeedback && !guardError" id="guard-feedback" style="font-size:12px;color:var(--ok-text);margin:2px 0 0;">{{ guardFeedback }}</p>
              <p v-if="guardError" id="guard-error" class="form-error" role="alert">{{ guardError }}</p>
            </div>

            <form id="ai-key-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitProvider(true, false, 'save')">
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
                    placeholder="输入渠道名称"
                    :input-props="{ id: 'custom-provider-name', maxlength: 40 }"
                    :disabled="wb.busy.value"
                  />
                  <n-input
                    v-model:value="customForm.baseUrl"
                    placeholder="https://api.example.com/v1"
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

              <div>
                <div class="ios-header-row" style="margin-bottom:6px;">
                  <label for="model-visibility-trigger" style="font-size:13.5px;font-weight:500;">选择出现在工作区的模型</label>
                  <span style="font-size:12px;color:var(--text-muted);">{{ modelCountLabel }}</span>
                </div>
                <n-popover
                  v-model:show="modelPopoverOpen"
                  trigger="click"
                  placement="top-start"
                  :flip="true"
                  :width="440"
                  :show-arrow="false"
                  @update:show="onModelPopoverToggle"
                >
                  <template #trigger>
                    <button
                      id="model-visibility-trigger"
                      type="button"
                      class="model-picker-trigger"
                      :disabled="wb.busy.value"
                    >
                      <span class="model-picker-trigger-text">{{ modelTriggerSummary }}</span>
                      <span class="model-picker-caret" aria-hidden="true">▾</span>
                    </button>
                  </template>
                  <div id="model-visibility-panel" class="model-picker-panel">
                    <div class="model-picker-toolbar">
                      <n-input
                        v-if="catalogModelsDraft.length > 5"
                        v-model:value="modelSearchQuery"
                        size="small"
                        clearable
                        placeholder="搜索模型名称..."
                        :input-props="{ id: 'model-visibility-search' }"
                      />
                      <div class="model-picker-all-row">
                        <n-checkbox
                          id="model-select-all-checkbox"
                          :checked="allModelsChecked"
                          :indeterminate="someModelsChecked"
                          :disabled="!catalogModelsDraft.length"
                          @update:checked="toggleSelectAllModels"
                        >
                          全选
                        </n-checkbox>
                        <span class="muted-label" style="font-size:12px;">
                          已选 {{ checkedModelsList.length }} / {{ catalogModelsDraft.length }}
                        </span>
                      </div>
                    </div>

                    <div v-if="filteredCatalogModels.length" class="model-picker-list">
                      <div
                        v-for="modelId in filteredCatalogModels"
                        :key="modelId"
                        class="model-picker-item"
                      >
                        <n-checkbox
                          :checked="effectiveSelectedSet.has(modelId)"
                          style="flex:1;"
                          @update:checked="checked => toggleSingleModel(modelId, checked)"
                        >
                          <span class="model-picker-id">{{ modelId }}</span>
                        </n-checkbox>
                        <n-tag
                          v-if="isModelActiveInWorkspace(modelId)"
                          size="tiny"
                          type="info"
                          round
                          :bordered="false"
                        >
                          当前使用
                        </n-tag>
                        <n-tag
                          v-else-if="isNonChatModel(modelId)"
                          size="tiny"
                          :bordered="false"
                        >
                          非对话模型
                        </n-tag>
                      </div>
                    </div>
                    <p v-else class="muted-label" style="margin:8px 0;font-size:12.5px;">
                      {{ catalogModelsDraft.length ? '没有匹配的模型名称。' : '暂无拉取到的模型，可先点击「测试连通并同步模型」或在下方手动添加。' }}
                    </p>

                    <div class="model-picker-custom-add">
                      <n-input
                        v-model:value="customModelInput"
                        size="small"
                        placeholder="输入模型 ID"
                        :input-props="{ id: 'custom-model-add-input', maxlength: 120 }"
                        @keydown.enter.prevent="addCustomModelEntry"
                      />
                      <n-button
                        id="add-custom-model-btn"
                        size="small"
                        secondary
                        :disabled="!customModelInput.trim()"
                        @click="addCustomModelEntry"
                      >
                        添加
                      </n-button>
                    </div>
                  </div>
                </n-popover>
                <p class="muted-label" style="margin-top:4px;">
                  {{ modelSelectionHint || '勾选后将在工作区模型下拉框中显示。' }}
                </p>
              </div>

              <n-alert
                v-if="aiError"
                id="ai-key-feedback"
                type="error"
                role="alert"
                :title="aiFeedback?.title || '操作失败，未覆盖原有配置'"
                closable
                @close="clearAiFeedback"
              >
                {{ aiError }}
              </n-alert>
              <n-alert
                v-else-if="aiFeedback"
                id="ai-connect-feedback"
                :type="aiFeedback.type"
                :title="aiFeedback.title"
                closable
                @close="clearAiFeedback"
              >
                {{ aiFeedback.detail }}
              </n-alert>

              <div class="ios-header-row" style="justify-content:flex-end;gap:8px;flex-wrap:wrap;">
                <n-button id="cancel-ai-key-btn" quaternary @click="cancelAiKey">关闭</n-button>
                <n-button id="test-sync-provider-btn" secondary :loading="wb.busy.value && aiPendingAction === 'test'" :disabled="wb.busy.value" @click="testAndSyncProvider">
                  测试连通并同步模型
                </n-button>
                <n-button id="save-ai-key-btn" attr-type="submit" type="primary" :loading="wb.busy.value && aiPendingAction === 'save'" :disabled="wb.busy.value">
                  保存渠道设置
                </n-button>
              </div>
            </form>
          </div>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { NButton, NTag, NFormItem, NInput, NInputNumber, NSelect, NSwitch, NAlert, NCheckbox, NPopover } from 'naive-ui';
import AppIcon from '../AppIcon.vue';
import { PROVIDER_METAS } from '../../theme.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const isMultiTenant = computed(() => props.wb.auth?.mode === 'multi_tenant');
const statusView = computed(() => props.wb.connectionView.value || { reason: '', usageSummary: null });

const selectedProviderId = ref('DeepSeek');
const aiForm = reactive({
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
});
const addingCustom = ref(false);
const customForm = reactive({ name: '', baseUrl: '' });
const showApiKey = ref(false);
const aiError = ref('');
const aiFeedback = ref(null);
const aiPendingAction = ref('');
const dailyLimitInput = ref(null);
const lastKnownLimit = ref(5);
const dailyUnlimited = ref(false);
const guardError = ref('');
const guardFeedback = ref('');
const guardEditing = ref(false);
let blurGuardTimer = null;

const modelPopoverOpen = ref(false);
const modelSearchQuery = ref('');
const customModelInput = ref('');
const modelSelectionDirty = ref(false);
const savingModels = ref(false);
const modelSelectionHint = ref('');
const catalogModelsDraft = ref([]);
const selectedModelsDraft = ref(null);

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

const cleanProviderOptions = computed(() => providerList.value.map(p => {
  if (!p.hasKey) return { label: p.name, value: p.id };
  const visibleLen = Array.isArray(p.visibleModels)
    ? p.visibleModels.length
    : (Array.isArray(p.models) ? p.models.length : 0);
  const suffix = visibleLen > 0 ? `已配密钥 · 工作区显示 ${visibleLen} 个` : '已配密钥 · 已隐藏工作区展示';
  return { label: `${p.name}（${suffix}）`, value: p.id };
}));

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

const effectiveSelectedSet = computed(() => (
  selectedModelsDraft.value === null ? new Set(catalogModelsDraft.value) : new Set(selectedModelsDraft.value)
));

const checkedModelsList = computed(() => (
  catalogModelsDraft.value.filter(m => effectiveSelectedSet.value.has(m))
));

const allModelsChecked = computed(() => (
  catalogModelsDraft.value.length > 0 && checkedModelsList.value.length === catalogModelsDraft.value.length
));

const someModelsChecked = computed(() => (
  checkedModelsList.value.length > 0 && checkedModelsList.value.length < catalogModelsDraft.value.length
));

const filteredCatalogModels = computed(() => {
  const q = modelSearchQuery.value.trim().toLowerCase();
  if (!q) return catalogModelsDraft.value;
  return catalogModelsDraft.value.filter(m => m.toLowerCase().includes(q));
});

const modelCountLabel = computed(() => {
  if (!catalogModelsDraft.value.length) return '暂未拉取模型';
  if (savingModels.value) return '正在保存模型选择…';
  return `工作区显示 ${checkedModelsList.value.length} / ${catalogModelsDraft.value.length} 个`;
});

const modelTriggerSummary = computed(() => {
  if (!catalogModelsDraft.value.length) {
    return '暂未拉取模型（请先测试连通或手动添加）';
  }
  if (selectedModelsDraft.value === null || allModelsChecked.value) {
    return `全部 ${catalogModelsDraft.value.length} 个模型（点击勾选筛选）`;
  }
  if (!checkedModelsList.value.length) {
    return '未勾选模型（工作区下拉框暂隐藏此渠道）';
  }
  const preview = checkedModelsList.value.slice(0, 2).join('、');
  return checkedModelsList.value.length > 2
    ? `已选 ${checkedModelsList.value.length} 个：${preview}…`
    : `已选 ${checkedModelsList.value.length} 个：${preview}`;
});

const NON_CHAT_MODEL_RE = /(?:^|[-_.:/])(asr|tts|voiceclone|voicedesign|embedding|rerank|whisper|dall-e|moderation|realtime|audio|speech|video|image)(?:$|[-_.:/])/i;

function isNonChatModel(modelId) {
  return NON_CHAT_MODEL_RE.test(String(modelId || ''));
}

function isModelActiveInWorkspace(modelId) {
  const data = props.wb.connectionData.value;
  return Boolean(data?.configured && data.providerId === currentProvider.value.id && data.model === modelId);
}

function syncModelsDraftFromProvider(provider, { force = true } = {}) {
  if (!provider) return;
  if (!force && modelSelectionDirty.value) return;
  catalogModelsDraft.value = Array.isArray(provider.models) ? [...provider.models] : [];
  selectedModelsDraft.value = Array.isArray(provider.selectedModels) ? [...provider.selectedModels] : null;
  modelSelectionDirty.value = false;
  modelSelectionHint.value = '';
}

function syncGuardFromSummary(summary) {
  if (!summary) return;
  const rawLast = typeof summary.lastDailyLimitCny === 'number' && Number.isFinite(summary.lastDailyLimitCny) && summary.lastDailyLimitCny >= 0.5
    ? summary.lastDailyLimitCny
    : null;
  const currentLimit = typeof summary.dailyLimitCny === 'number' && Number.isFinite(summary.dailyLimitCny) && summary.dailyLimitCny >= 0.5
    ? summary.dailyLimitCny
    : null;
  if (rawLast !== null) {
    lastKnownLimit.value = rawLast;
  } else if (currentLimit !== null) {
    lastKnownLimit.value = currentLimit;
  }
  if (!guardEditing.value) {
    dailyUnlimited.value = Boolean(summary.unlimited);
    dailyLimitInput.value = summary.unlimited ? null : (currentLimit ?? lastKnownLimit.value);
  }
}

function syncAiFromStatus() {
  const data = props.wb.connectionData.value;
  const preferredId = data?.providerId || data?.provider || 'DeepSeek';
  const match = providerList.value.find(p => p.id === preferredId) || providerList.value[0];
  if (match) {
    selectedProviderId.value = match.id;
    aiForm.baseUrl = match.baseUrl || '';
    syncModelsDraftFromProvider(match);
  }
  syncGuardFromSummary(data?.usageSummary);
}

watch(() => props.wb.connectionData.value, data => {
  if (!data) return;
  syncGuardFromSummary(data.usageSummary);
  if (props.wb.settingsOpen.value && !modelSelectionDirty.value) {
    const match = providerList.value.find(p => p.id === selectedProviderId.value);
    if (match) syncModelsDraftFromProvider(match, { force: false });
  }
});

watch(() => props.wb.settingsOpen.value, open => {
  if (open) {
    syncAiFromStatus();
    aiError.value = '';
    aiFeedback.value = null;
    guardError.value = '';
    guardFeedback.value = '';
    guardEditing.value = false;
    modelPopoverOpen.value = false;
    modelSearchQuery.value = '';
    customModelInput.value = '';
    addingCustom.value = false;
  } else {
    if (blurGuardTimer) {
      window.clearTimeout(blurGuardTimer);
      blurGuardTimer = null;
    }
    if (isGuardInputDirty() && !props.wb.busy.value) {
      try {
        const nextLimit = parseValidDailyLimit(dailyUnlimited.value);
        void persistGuardRequest(nextLimit, { showToast: false }).catch(() => {});
      } catch {
        // 弹窗已关闭时忽略无效未提交草稿数字
      }
    }
    if (modelSelectionDirty.value && !props.wb.busy.value && (currentProvider.value.hasKey || currentProvider.value.noKeyNeeded)) {
      void persistModelVisibility({ silent: true });
    }
    modelPopoverOpen.value = false;
  }
});

watch(() => props.wb.settingsTab.value, tab => {
  if (props.wb.settingsOpen.value && tab === 'ai') {
    syncGuardFromSummary(props.wb.connectionData.value?.usageSummary);
    props.wb.loadRemoteBalance();
  }
});

function clearAiFeedback() {
  aiError.value = '';
  aiFeedback.value = null;
}

function onProviderChange(nextId) {
  selectedProviderId.value = nextId;
  const found = providerList.value.find(p => p.id === nextId);
  aiForm.baseUrl = found?.baseUrl || '';
  aiForm.apiKey = '';
  modelPopoverOpen.value = false;
  modelSearchQuery.value = '';
  customModelInput.value = '';
  syncModelsDraftFromProvider(found);
  clearAiFeedback();
}

function refreshAllAi() {
  if (props.wb.busy.value) return;
  props.wb.loadConnectionStatus();
  props.wb.loadRemoteBalance();
}

function parseValidDailyLimit(nextUnlimited) {
  if (nextUnlimited) return null;
  const numeric = Number(dailyLimitInput.value);
  if (dailyLimitInput.value === null || dailyLimitInput.value === '' || !Number.isFinite(numeric) || numeric < 0.5 || numeric > 1000) {
    throw new Error('每日防刷上限须为 0.5 到 1000 之间的数字。');
  }
  return Math.round(numeric * 100) / 100;
}

async function persistGuardRequest(nextLimit, { showToast = true } = {}) {
  guardError.value = '';
  await props.wb.request('/api/connection/guard', {
    method: 'POST',
    body: { dailyLimitCny: nextLimit },
  });
  await props.wb.loadConnectionStatus();
  if (nextLimit !== null) {
    lastKnownLimit.value = nextLimit;
    dailyLimitInput.value = nextLimit;
    guardFeedback.value = `已生效：每日上限 ¥${nextLimit.toFixed(2)}（重启后自动保留）`;
  } else {
    guardFeedback.value = '已生效：已关闭每日上限（仍保留单次防爆与并发锁）';
  }
  if (showToast) {
    props.wb.showToast(nextLimit === null ? '已关闭每日上限（仍保留单次防爆与并发锁）' : `已将每日防刷上限设为 ¥${nextLimit.toFixed(2)}`);
  }
}

function isGuardInputDirty() {
  if (dailyUnlimited.value) return false;
  const summary = props.wb.connectionData.value?.usageSummary;
  if (!summary || summary.unlimited) return true;
  if (dailyLimitInput.value === null || dailyLimitInput.value === '') return false;
  const rounded = Math.round(Number(dailyLimitInput.value) * 100) / 100;
  return Number.isFinite(rounded) && rounded !== Number(summary.dailyLimitCny);
}

function saveGuard(nextUnlimited = dailyUnlimited.value) {
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
  guardEditing.value = false;
  props.wb.runAction(guardError, async () => {
    const nextLimit = parseValidDailyLimit(nextUnlimited);
    await persistGuardRequest(nextLimit, { showToast: true });
  });
}

function commitGuardInput() {
  if (dailyUnlimited.value) return;
  saveGuard(false);
}

function onGuardInputFocus() {
  guardEditing.value = true;
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
}

function onGuardInputBlur() {
  guardEditing.value = false;
  if (blurGuardTimer) window.clearTimeout(blurGuardTimer);
  // 延迟片刻再保存，避免用户在改完数字后立刻点「保存渠道设置」或「应用」时因全局 busy 被吞点击。
  blurGuardTimer = window.setTimeout(async () => {
    blurGuardTimer = null;
    if (props.wb.busy.value || !isGuardInputDirty()) return;
    try {
      const nextLimit = parseValidDailyLimit(dailyUnlimited.value);
      await persistGuardRequest(nextLimit, { showToast: false });
    } catch (error) {
      guardError.value = error?.message || '保存每日防刷上限失败。';
    }
  }, 160);
}

function onToggleUnlimited(checked) {
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
  guardEditing.value = false;
  dailyUnlimited.value = checked;
  if (!checked) {
    const summary = props.wb.connectionData.value?.usageSummary;
    const restored = (typeof summary?.lastDailyLimitCny === 'number' && summary.lastDailyLimitCny >= 0.5)
      ? summary.lastDailyLimitCny
      : (lastKnownLimit.value >= 0.5 ? lastKnownLimit.value : 5);
    dailyLimitInput.value = restored;
  } else {
    dailyLimitInput.value = null;
  }
  saveGuard(checked);
}

function toggleSelectAllModels(checked) {
  if (!catalogModelsDraft.value.length) return;
  selectedModelsDraft.value = checked ? [...catalogModelsDraft.value] : [];
  modelSelectionDirty.value = true;
  modelSelectionHint.value = '';
}

function toggleSingleModel(modelId, checked) {
  const next = new Set(effectiveSelectedSet.value);
  if (checked) {
    next.add(modelId);
  } else {
    next.delete(modelId);
  }
  selectedModelsDraft.value = catalogModelsDraft.value.filter(m => next.has(m));
  modelSelectionDirty.value = true;
  modelSelectionHint.value = '';
}

function addCustomModelEntry() {
  const clean = customModelInput.value.trim();
  if (!clean) return;
  if (clean.length > 120 || /[\0\r\n]/.test(clean)) {
    aiError.value = '模型 ID 长度须在 1 到 120 个字符内，且不能包含换行。';
    return;
  }
  if (!catalogModelsDraft.value.includes(clean)) {
    catalogModelsDraft.value = [...catalogModelsDraft.value, clean];
  }
  if (Array.isArray(selectedModelsDraft.value) && !selectedModelsDraft.value.includes(clean)) {
    selectedModelsDraft.value = [...selectedModelsDraft.value, clean];
  }
  customModelInput.value = '';
  modelSelectionDirty.value = true;
  modelSelectionHint.value = '';
}

async function persistModelVisibility({ silent = false } = {}) {
  const cur = currentProvider.value;
  if (!cur.hasKey && !cur.noKeyNeeded) return;
  if (!modelSelectionDirty.value || savingModels.value) return;
  savingModels.value = true;
  try {
    const res = await props.wb.request('/api/connection/provider', {
      method: 'POST',
      body: {
        id: cur.id,
        name: cur.name,
        baseUrl: aiForm.baseUrl.trim() || cur.baseUrl,
        custom: cur.custom,
        noKeyNeeded: cur.noKeyNeeded,
        syncModels: false,
        models: catalogModelsDraft.value,
        selectedModels: selectedModelsDraft.value,
      },
    });
    await props.wb.loadConnectionStatus();
    const updatedProvider = res?.providers?.find(p => p.id === (res.savedProviderId || cur.id));
    if (updatedProvider) {
      syncModelsDraftFromProvider(updatedProvider, { force: true });
    } else {
      modelSelectionDirty.value = false;
    }
    const visibleCount = updatedProvider?.visibleModels?.length ?? checkedModelsList.value.length;
    modelSelectionHint.value = `已保存工作区可见模型（${visibleCount} / ${catalogModelsDraft.value.length} 个）`;
    if (!silent) props.wb.showToast(modelSelectionHint.value);
  } catch (error) {
    aiError.value = error?.message || '保存可见模型失败。';
  } finally {
    savingModels.value = false;
  }
}

function onModelPopoverToggle(show) {
  if (show) {
    modelSearchQuery.value = '';
    return;
  }
  if (modelSelectionDirty.value && !props.wb.busy.value && (currentProvider.value.hasKey || currentProvider.value.noKeyNeeded)) {
    void persistModelVisibility({ silent: true });
  }
}

function submitProvider(syncModels = true, activate = false, mode = syncModels ? 'test' : 'save') {
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
  guardEditing.value = false;
  aiPendingAction.value = mode;
  clearAiFeedback();
  props.wb.runAction(aiError, async () => {
    const startedAt = performance.now();
    try {
      if (isGuardInputDirty()) {
        const nextLimit = parseValidDailyLimit(dailyUnlimited.value);
        await persistGuardRequest(nextLimit, { showToast: false });
      }
      const cur = currentProvider.value;
      const apiKey = aiForm.apiKey.trim();
      const payload = {
        id: cur.id,
        name: cur.name,
        baseUrl: aiForm.baseUrl.trim(),
        apiKey,
        custom: cur.custom,
        noKeyNeeded: cur.noKeyNeeded,
        syncModels,
        activate,
      };
      if (catalogModelsDraft.value.length && (modelSelectionDirty.value || !syncModels)) {
        payload.models = catalogModelsDraft.value;
      }
      if (selectedModelsDraft.value !== null) {
        payload.selectedModels = selectedModelsDraft.value;
      }
      const res = await props.wb.request('/api/connection/provider', {
        method: 'POST',
        body: payload,
      });
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      aiForm.apiKey = '';
      await props.wb.loadConnectionStatus();
      props.wb.loadRemoteBalance();
      const updatedProvider = res?.providers?.find(p => p.id === (res.savedProviderId || cur.id));
      if (updatedProvider) syncModelsDraftFromProvider(updatedProvider, { force: true });

      const count = Array.isArray(res?.observedModelIds) ? res.observedModelIds.length : 0;
      const visibleCount = updatedProvider?.visibleModels?.length ?? updatedProvider?.models?.length ?? 0;
      const balanceNote = typeof res?.verifiedBalance === 'number'
        ? `（官网余额 ¥${Number(res.verifiedBalance).toFixed(2)}）`
        : '';

      if (res?.syncWarning) {
        aiFeedback.value = {
          type: 'warning',
          title: `渠道「${cur.name}」配置已保存（${elapsedMs}ms），但未拉取到模型列表`,
          detail: res.syncWarning,
        };
        props.wb.showToast(res.syncWarning);
      } else if (count > 0) {
        aiFeedback.value = {
          type: 'success',
          title: `连通测试成功（${elapsedMs}ms）· 「${cur.name}」已就绪`,
          detail: `已从接口同步 ${count} 个模型${balanceNote}；当前工作区可见 ${visibleCount} 个模型（可在上方复选框筛选）。`,
        };
        props.wb.showToast(`连通成功，已同步 ${count} 个模型`);
      } else {
        aiFeedback.value = {
          type: 'success',
          title: `「${cur.name}」配置已保存（${elapsedMs}ms）`,
          detail: `凭据与接口配置已生效${balanceNote}，当前工作区可见 ${visibleCount} 个模型。`,
        };
        props.wb.showToast(`已保存「${cur.name}」配置`);
      }
    } catch (error) {
      aiFeedback.value = {
        type: 'error',
        title: mode === 'test' ? '连通测试失败，未覆盖原有配置' : '保存渠道配置失败',
        detail: error?.message || '请检查接口地址与 API Key 后重试。',
      };
      throw error;
    } finally {
      aiPendingAction.value = '';
    }
  });
}

function testAndSyncProvider() {
  submitProvider(true, false, 'test');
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

function cancelAiKey() {
  if (modelSelectionDirty.value && (currentProvider.value.hasKey || currentProvider.value.noKeyNeeded)) {
    void persistModelVisibility({ silent: true });
  }
  modelPopoverOpen.value = false;
  aiForm.apiKey = '';
  clearAiFeedback();
  props.wb.closeSettings();
}
</script>

<style scoped>
.inline-text-btn {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12.5px;
  color: var(--accent);
  cursor: pointer;
}

.inline-text-btn:hover {
  text-decoration: underline;
}

.inline-text-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.model-picker-trigger {
  width: 100%;
  min-height: 36px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 13.5px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.model-picker-trigger:hover:not(:disabled) {
  border-color: var(--accent);
}

.model-picker-trigger:focus-visible {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-ring);
}

.model-picker-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.model-picker-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-picker-caret {
  color: var(--text-muted);
  flex-shrink: 0;
  font-size: 12px;
}

.model-picker-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: calc(100vw - 48px);
  max-height: min(320px, 60vh);
}

.model-picker-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--divider);
  flex-shrink: 0;
}

.model-picker-all-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px;
}

.model-picker-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 170px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

.model-picker-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
}

.model-picker-item:hover {
  background: var(--bg-hover-subtle);
}

.model-picker-id {
  font-size: 13px;
  color: var(--text-primary);
  word-break: break-all;
}

.model-picker-custom-add {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--divider);
  flex-shrink: 0;
}
</style>
