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
            id="settings-tab-logs"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'logs' }"
            @click="switchTab('logs')"
          >
            <span>AI 运行记录</span>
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
          <SettingsProfilePane v-show="activeTab === 'profile'" :wb="wb" />
          <SettingsAiPane v-show="activeTab === 'ai'" :wb="wb" />
          <SettingsLogsPane v-show="activeTab === 'logs'" :wb="wb" />
          <SettingsArchivedPane v-show="activeTab === 'archived'" :wb="wb" />
          <SettingsAccountPane v-show="activeTab === 'account'" :wb="wb" />
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { computed } from 'vue';
import { NModal, NButton, NTag } from 'naive-ui';
import SettingsProfilePane from './settings/SettingsProfilePane.vue';
import SettingsAiPane from './settings/SettingsAiPane.vue';
import SettingsLogsPane from './settings/SettingsLogsPane.vue';
import SettingsArchivedPane from './settings/SettingsArchivedPane.vue';
import SettingsAccountPane from './settings/SettingsAccountPane.vue';

const props = defineProps({
  wb: { type: Object, required: true },
});

const isMultiTenant = computed(() => props.wb.auth?.mode === 'multi_tenant');
const activeTab = computed(() => props.wb.settingsTab.value);
const archivedItems = computed(() => (props.wb.state.value?.items || []).filter(i => i.archived));

function switchTab(tab) {
  props.wb.settingsTab.value = tab;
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
</style>
