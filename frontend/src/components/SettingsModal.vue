<template>
  <section
    v-show="wb.settingsOpen.value"
    id="settings-modal"
    class="settings-page"
    aria-labelledby="settings-modal-title"
  >
    <div class="settings-page-header">
      <h1 id="settings-modal-title" class="ios-page-title" tabindex="-1">设置</h1>
      <n-button id="close-settings-modal" quaternary size="small" aria-label="关闭设置" @click="wb.closeSettings()">
        返回工作台
      </n-button>
    </div>

    <div class="settings-modal-shell">
      <nav
        ref="settingsNavRef"
        class="settings-modal-nav"
        aria-label="设置导航"
        @pointermove="settingsPill.onPointerMove"
        @pointerdown="settingsPill.onPointerDown"
        @pointerleave="settingsPill.onPointerLeave"
      >
        <div
          v-if="wb.prefs.liquidGlass"
          class="lg-glide-pill"
          :class="{ 'is-hovering': settingsPill.pill.hovering, 'is-pressed': settingsPill.pill.pressed }"
          :style="settingsPill.pillStyle()"
          aria-hidden="true"
        ></div>
        <template v-for="group in navGroups" :key="group.title">
          <div class="settings-nav-group">{{ group.title }}</div>
          <button
            v-for="entry in group.items"
            :id="`settings-tab-${entry.key}`"
            :key="entry.key"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === entry.key }"
            :aria-current="activeTab === entry.key ? 'page' : undefined"
            @click="switchTab(entry.key)"
          >
            <span>{{ entry.label }}</span>
            <n-tag v-if="entry.key === 'archived'" id="archived-tasks-badge" size="small" round :bordered="false">
              {{ archivedItems.length }}
            </n-tag>
          </button>
        </template>
      </nav>

      <div class="settings-modal-content">
        <header class="settings-pane-head">
          <h2>{{ currentMeta.label }}</h2>
          <p>{{ currentMeta.desc }}</p>
        </header>
        <SettingsPrefsPane v-show="activeTab === 'prefs'" :wb="wb" />
        <SettingsProfilePane v-show="activeTab === 'profile'" :wb="wb" />
        <SettingsAiPane v-show="activeTab === 'ai'" :wb="wb" />
        <SettingsLogsPane v-show="activeTab === 'logs'" :wb="wb" />
        <SettingsArchivedPane v-show="activeTab === 'archived'" :wb="wb" />
        <SettingsAccountPane v-show="activeTab === 'account'" :wb="wb" />
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, computed } from 'vue';
import { NButton, NTag } from 'naive-ui';
import { useLiquidNavPill } from '../composables/useLiquidNavPill.js';
import SettingsPrefsPane from './settings/SettingsPrefsPane.vue';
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
const settingsNavRef = ref(null);
const settingsPill = useLiquidNavPill(
  settingsNavRef,
  '.settings-nav-btn',
  () => props.wb.prefs.liquidGlass && props.wb.settingsOpen.value,
  [activeTab, () => props.wb.settingsOpen.value, () => props.wb.prefs.fontSize],
);
const archivedItems = computed(() => (props.wb.state.value?.items || []).filter(i => i.archived));

const accountLabel = computed(() => (isMultiTenant.value ? '账号与安全' : '工作区与备份'));

const tabMeta = computed(() => ({
  prefs: { label: '外观与偏好', desc: '主题、主色调与界面风格，立即生效。' },
  profile: { label: '账号人设底稿', desc: 'AI 选题与起草参考，改完保存生效。' },
  ai: { label: '模型与连接', desc: '配置模型渠道、密钥与每日费用上限。' },
  logs: { label: '运行记录', desc: '模型调用用量与估算费用记录。' },
  archived: { label: '归档管理', desc: '已归档内容，可恢复或彻底删除。' },
  account: {
    label: accountLabel.value,
    desc: isMultiTenant.value ? '账号安全与个人数据备份。' : '数据备份与恢复。',
  },
}));

const currentMeta = computed(() => tabMeta.value[activeTab.value] || tabMeta.value.prefs);

const navGroups = computed(() => [
  { title: '通用', items: [{ key: 'prefs', label: '外观与偏好' }, { key: 'profile', label: '账号人设底稿' }] },
  { title: 'AI', items: [{ key: 'ai', label: '模型与连接' }, { key: 'logs', label: '运行记录' }] },
  { title: '数据', items: [{ key: 'archived', label: '归档管理' }, { key: 'account', label: accountLabel.value }] },
]);

function switchTab(tab) {
  props.wb.settingsTab.value = tab;
}
</script>
