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
            <span>工作区与备份</span>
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
                <strong id="connection-message" style="font-size:14px;">{{ statusView.reason }}</strong>
                <n-button id="refresh-ai-status" size="small" secondary :disabled="wb.busy.value || Boolean(wb.aiConnection.loading)" @click="refreshAllAi">
                  刷新状态
                </n-button>
              </div>
              <p id="connection-remote-balance" class="muted-label">{{ wb.remoteBalanceText.value }}</p>
              <p id="connection-times" class="muted-label">{{ statusView.times }}</p>
              <p id="connection-budget" class="muted-label">{{ budgetLine }}</p>
            </div>

            <form id="ai-key-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitAiKey">
              <n-form-item label="供应商" :show-feedback="false">
                <n-select
                  id="ai-provider-select"
                  v-model:value="aiForm.provider"
                  :options="providerOptions"
                  :disabled="wb.busy.value"
                  @update:value="onProviderChange"
                />
              </n-form-item>

              <n-form-item label="模型" :show-feedback="false">
                <n-input
                  v-model:value="aiForm.model"
                  placeholder="选择或输入模型名称"
                  :input-props="{ id: 'ai-model-input', required: true, maxlength: 100 }"
                  :disabled="wb.busy.value"
                />
              </n-form-item>

              <n-form-item label="接口地址" :show-feedback="false">
                <n-input
                  v-model:value="aiForm.baseUrl"
                  placeholder="https://api.deepseek.com"
                  :input-props="{ id: 'ai-baseurl-input', required: true, maxlength: 250 }"
                  :disabled="wb.busy.value"
                />
              </n-form-item>

              <div>
                <div class="ios-header-row" style="margin-bottom:6px;">
                  <label for="ai-key-input" style="font-size:13.5px;font-weight:500;">API Key</label>
                  <a
                    v-if="currentMeta.keyLink"
                    id="ai-key-link"
                    class="muted-link"
                    :href="currentMeta.keyLink"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    获取 {{ currentMeta.name }} API Key
                  </a>
                </div>
                <n-input
                  v-model:value="aiForm.apiKey"
                  :type="showApiKey ? 'text' : 'password'"
                  placeholder="请输入 API Key（本机 DPAPI 加密保存）"
                  :input-props="{ id: 'ai-key-input', required: true, maxlength: 250, autocomplete: 'new-password' }"
                  :disabled="wb.busy.value"
                >
                  <template #suffix>
                    <button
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
              </div>

              <p v-if="aiError" id="ai-key-feedback" class="form-error" role="alert">{{ aiError }}</p>

              <div class="ios-header-row" style="justify-content:flex-end;">
                <n-button id="cancel-ai-key-btn" quaternary @click="cancelAiKey">取消</n-button>
                <n-button id="save-ai-key-btn" attr-type="submit" type="primary" :loading="wb.busy.value" :disabled="wb.busy.value">
                  校验并保存模型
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

          <!-- 4. 工作区与备份 -->
          <div v-show="activeTab === 'account'" id="settings-pane-account">
            <div class="ios-inset-panel" style="gap:8px;">
              <strong id="account-display-name" style="font-size:15px;">{{ wb.state.value?.profile?.name || '独立创作者' }}</strong>
              <span id="account-display-role" class="muted-label">本地单机模式 · 数据保存在本机 data/workspace.json</span>
              <div style="margin-top:8px;">
                <a href="/api/export" download style="text-decoration:none;">
                  <n-button size="small" secondary>下载完整备份 (.json)</n-button>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { NModal, NButton, NTag, NFormItem, NInput, NInputNumber, NSelect } from 'naive-ui';
import AppIcon from './AppIcon.vue';
import { PROVIDER_METAS } from '../theme.js';
import { formatMoney, formatNumber } from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const activeTab = computed(() => props.wb.settingsTab.value);
const statusView = computed(() => props.wb.connectionView.value || { reason: '', times: '', budget: null });
const archivedItems = computed(() => (props.wb.state.value?.items || []).filter(i => i.archived));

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

const aiForm = reactive({
  provider: 'DeepSeek',
  model: 'deepseek-flash',
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
});
const showApiKey = ref(false);
const aiError = ref('');

const providerOptions = Object.entries(PROVIDER_METAS).map(([value, meta]) => ({
  label: meta.name,
  value,
}));
const currentMeta = computed(() => PROVIDER_METAS[aiForm.provider] || PROVIDER_METAS.DeepSeek);

const budgetLine = computed(() => {
  const b = statusView.value.budget;
  if (!b) return props.wb.aiConnection.loading ? '测试预算读取中' : '测试预算暂不可读';
  return `测试预算剩余 ${formatMoney(b.remainingCny)} / 上限 ${formatMoney(b.limitCny)} · 已预留 ${formatMoney(b.reservedCny)} · 已尝试 ${formatNumber(b.attempts)} 次`;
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
  const prov = data?.provider || 'DeepSeek';
  aiForm.provider = prov;
  const meta = PROVIDER_METAS[prov] || PROVIDER_METAS.DeepSeek;
  aiForm.model = data?.model || meta.defaultModel;
  aiForm.baseUrl = data?.baseUrl || meta.baseUrl;
}

watch(() => props.wb.settingsOpen.value, open => {
  if (open) {
    syncProfileFromState();
    syncAiFromStatus();
    profileError.value = '';
    aiError.value = '';
  }
});

watch(profileForm, () => {
  props.wb.profileDirty.value = Boolean(profileBaseline.value) && JSON.stringify(profileForm) !== profileBaseline.value;
}, { deep: true });

function switchTab(tab) {
  props.wb.settingsTab.value = tab;
  if (tab === 'ai') props.wb.loadRemoteBalance();
}

function onProviderChange(val) {
  const meta = PROVIDER_METAS[val] || PROVIDER_METAS.DeepSeek;
  aiForm.model = meta.defaultModel;
  aiForm.baseUrl = meta.baseUrl;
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

function submitAiKey() {
  props.wb.runAction(aiError, async () => {
    const apiKey = aiForm.apiKey.trim();
    if (!apiKey) throw new Error('请输入 API Key。');
    await props.wb.request('/api/connection/key', {
      method: 'POST',
      body: {
        provider: aiForm.provider,
        model: aiForm.model.trim(),
        baseUrl: aiForm.baseUrl.trim(),
        apiKey,
        overwrite: true,
      },
    });
    aiForm.apiKey = '';
    await props.wb.loadConnectionStatus();
    props.wb.loadRemoteBalance();
    props.wb.showToast(`已保存 ${aiForm.provider} 凭据`);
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

function deleteArchivedItem(item) {
  if (item.status === 'published' || !window.confirm(`彻底删除「${item.title}」？不可恢复。`)) return;
  props.wb.runAction(null, async () => {
    await props.wb.writeState(`/api/items/${encodeURIComponent(item.id)}`, 'DELETE', {}, { editorRefresh: true });
    props.wb.showToast('已彻底删除');
  });
}
</script>

<style scoped>
.settings-modal-card {
  width: min(860px, 92vw);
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
</style>
