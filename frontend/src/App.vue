<template>
  <n-config-provider :theme-overrides="iosThemeOverrides" :locale="zhCN" :date-locale="dateZhCN">
    <a class="skip-link" href="#main-content">跳到主要内容</a>

    <div class="app-layout">
      <SidebarNav
        :active-page="wb.page.value"
        :collapsed="wb.sidebarCollapsed.value"
        @navigate="wb.navigate($event)"
        @toggle-collapse="wb.sidebarCollapsed.value = !wb.sidebarCollapsed.value"
        @open-settings="wb.openSettings('profile')"
      />

      <main id="main-content" class="main-content" tabindex="-1" :aria-busy="wb.busy.value ? 'true' : undefined">
        <div v-if="wb.bootLoading.value" id="boot-state" class="ios-card" style="max-width:440px;margin:60px auto;text-align:center;" role="status">
          <n-spin size="medium" />
          <p class="muted-label">正在读取本机内容工作台…</p>
        </div>

        <div v-else-if="wb.bootError.value" id="boot-error" class="ios-card" style="max-width:520px;margin:48px auto;">
          <strong style="font-size:16px;">无法读取工作台数据</strong>
          <p id="boot-error-message" class="muted-label" style="color:#48484a;">{{ wb.bootError.value }}</p>
          <div>
            <n-button id="retry-state" secondary size="small" :disabled="wb.busy.value" @click="wb.boot()">重试读取</n-button>
          </div>
        </div>

        <div v-else id="pages">
          <PlanningPage v-show="wb.page.value === 'planning'" :wb="wb" />
          <IdeaPage v-show="wb.page.value === 'idea'" :wb="wb" />
          <StudioPage v-show="wb.page.value === 'studio'" :wb="wb" />
          <SourcesPage v-show="wb.page.value === 'sources'" :wb="wb" />
          <PublishPage v-show="wb.page.value === 'publish'" :wb="wb" />
          <ReportPage v-show="wb.page.value === 'report'" :wb="wb" />
        </div>
      </main>
    </div>

    <SettingsModal :wb="wb" />

    <div id="toast-region" class="toast-region" role="status" aria-live="polite" aria-atomic="true">
      <div v-if="wb.toast.message" :key="wb.toast.key" class="ios-toast" :class="{ error: wb.toast.error }">
        {{ wb.toast.message }}
      </div>
    </div>
  </n-config-provider>
</template>

<script setup>
import { onMounted, onBeforeUnmount } from 'vue';
import { NConfigProvider, NSpin, NButton, zhCN, dateZhCN } from 'naive-ui';
import { iosThemeOverrides } from './theme.js';
import { useWorkbench } from './composables/useWorkbench.js';
import SidebarNav from './components/SidebarNav.vue';
import SettingsModal from './components/SettingsModal.vue';
import PlanningPage from './pages/PlanningPage.vue';
import IdeaPage from './pages/IdeaPage.vue';
import StudioPage from './pages/StudioPage.vue';
import SourcesPage from './pages/SourcesPage.vue';
import PublishPage from './pages/PublishPage.vue';
import ReportPage from './pages/ReportPage.vue';

const wb = useWorkbench();

function onHashChange() {
  if (!wb.navigate(wb.pageFromHash(), { updateHistory: false })) {
    window.history.replaceState(null, '', `#${wb.page.value}`);
  }
}

function onWindowFocus() {
  if (!wb.busy.value) wb.loadConnectionStatus();
}

function onVisibilityChange() {
  if (document.hidden) wb.aiConnection.invalidate();
}

function onBeforeUnload(event) {
  if (wb.busy.value || wb.editorDirty.value || wb.metricsDirty.value || wb.profileDirty.value) {
    event.preventDefault();
    event.returnValue = '';
  }
}

function onKeyDown(event) {
  if (event.key === 'Escape' && wb.settingsOpen.value) {
    wb.closeSettings();
  }
}

onMounted(() => {
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('keydown', onKeyDown);
  wb.boot();
});

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange);
  window.removeEventListener('focus', onWindowFocus);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('beforeunload', onBeforeUnload);
  window.removeEventListener('keydown', onKeyDown);
});
</script>

<style scoped>
.toast-region {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 3000;
  pointer-events: none;
}

.ios-toast {
  background: rgba(29, 29, 31, 0.9);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  color: #ffffff;
  padding: 10px 18px;
  border-radius: 12px;
  font-size: 13.5px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16);
}

.ios-toast.error {
  background: rgba(255, 36, 66, 0.95);
}
</style>
