<template>
  <n-config-provider :theme-overrides="iosThemeOverrides" :locale="zhCN" :date-locale="dateZhCN">
    <a class="skip-link" href="#main-content">跳到主要内容</a>

    <div v-if="wb.bootLoading.value" id="boot-state" class="ios-card" style="max-width:440px;margin:60px auto;text-align:center;" role="status">
      <n-spin size="medium" />
      <p class="muted-label">正在读取工作台环境…</p>
    </div>

    <AuthPage v-else-if="wb.authRequired.value" :wb="wb" />

    <div v-else class="app-layout">
      <SidebarNav
        :active-page="wb.page.value"
        :collapsed="wb.sidebarCollapsed.value"
        @navigate="wb.navigate($event)"
        @toggle-collapse="wb.sidebarCollapsed.value = !wb.sidebarCollapsed.value"
        @open-settings="wb.openSettings('profile')"
      />

      <main id="main-content" class="main-content" tabindex="-1" :aria-busy="(wb.busy.value || wb.aiTask.active) ? 'true' : undefined">
        <div v-if="wb.bootError.value" id="boot-error" class="ios-card" style="max-width:520px;margin:48px auto;">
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
          <DiagnosePage v-show="wb.page.value === 'diagnose'" :wb="wb" />
        </div>
      </main>
    </div>

    <SettingsModal v-if="!wb.authRequired.value" :wb="wb" />

    <n-modal
      :show="wb.confirmModal.show"
      :mask-closable="true"
      :close-on-esc="true"
      transform-origin="center"
      @update:show="show => { if (!show) wb.resolveConfirm(false); }"
    >
      <div
        id="confirm-dialog"
        class="confirm-dialog-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
      >
        <h3 id="confirm-dialog-title" style="font-size:16px;font-weight:650;color:#1d1d1f;margin:0;">
          {{ wb.confirmModal.title }}
        </h3>
        <p id="confirm-dialog-desc" style="font-size:13.5px;color:#48484a;line-height:1.6;margin:0;">
          {{ wb.confirmModal.content }}
        </p>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
          <n-button id="confirm-dialog-cancel" size="small" quaternary @click="wb.resolveConfirm(false)">
            {{ wb.confirmModal.negativeText }}
          </n-button>
          <n-button
            id="confirm-dialog-ok"
            size="small"
            :type="wb.confirmModal.type === 'error' ? 'error' : wb.confirmModal.type === 'warning' ? 'warning' : 'primary'"
            @click="wb.resolveConfirm(true)"
          >
            {{ wb.confirmModal.positiveText }}
          </n-button>
        </div>
      </div>
    </n-modal>

    <div
      v-if="wb.aiTask.active && wb.page.value !== wb.aiTask.page"
      id="ai-background-pill"
      class="ai-bg-pill"
      role="status"
      aria-live="polite"
    >
      <span class="ai-bg-dot" aria-hidden="true"></span>
      <span>{{ wb.aiTask.label }}后台运行中（{{ wb.formatElapsed(wb.aiTask.elapsedSec) }}）</span>
      <n-button size="tiny" type="primary" secondary @click="wb.navigate(wb.aiTask.page)">
        回到查看
      </n-button>
    </div>

    <div id="toast-region" class="toast-region" role="status" aria-live="polite" aria-atomic="true">
      <div v-if="wb.toast.message" :key="wb.toast.key" class="ios-toast" :class="{ error: wb.toast.error }">
        {{ wb.toast.message }}
      </div>
    </div>
  </n-config-provider>
</template>

<script setup>
import { onMounted, onBeforeUnmount } from 'vue';
import { NConfigProvider, NSpin, NButton, NModal, zhCN, dateZhCN } from 'naive-ui';
import { iosThemeOverrides } from './theme.js';
import { useWorkbench } from './composables/useWorkbench.js';
import SidebarNav from './components/SidebarNav.vue';
import AuthPage from './components/AuthPage.vue';
import SettingsModal from './components/SettingsModal.vue';
import PlanningPage from './pages/PlanningPage.vue';
import IdeaPage from './pages/IdeaPage.vue';
import StudioPage from './pages/StudioPage.vue';
import SourcesPage from './pages/SourcesPage.vue';
import PublishPage from './pages/PublishPage.vue';
import ReportPage from './pages/ReportPage.vue';
import DiagnosePage from './pages/DiagnosePage.vue';

const wb = useWorkbench();

async function onHashChange() {
  if (!(await wb.navigate(wb.pageFromHash(), { updateHistory: false }))) {
    window.history.replaceState(null, '', `#${wb.page.value}`);
  }
}

function onWindowFocus() {
  if (!wb.busy.value && !wb.aiTask.active) wb.loadConnectionStatus();
}

function onVisibilityChange() {
  if (!document.hidden && !wb.busy.value && !wb.aiTask.active) void wb.loadConnectionStatus();
}

function onBeforeUnload(event) {
  if (wb.busy.value || wb.aiTask.active || wb.editorDirty.value || wb.metricsDirty.value || wb.profileDirty.value) {
    event.preventDefault();
    event.returnValue = '';
  }
}

function onKeyDown(event) {
  if (event.key === 'Escape' && wb.settingsOpen.value && !wb.confirmModal.show) {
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

.ai-bg-pill {
  position: fixed;
  left: 24px;
  bottom: 24px;
  z-index: 2990;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px 8px 14px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1px solid rgba(255, 36, 66, 0.22);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
  font-size: 13px;
  color: #1d1d1f;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.ai-bg-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #ff2442;
  animation: ai-bg-pulse 1.5s ease-out infinite;
}

@keyframes ai-bg-pulse {
  0% { box-shadow: 0 0 0 0 rgba(255, 36, 66, 0.45); }
  75% { box-shadow: 0 0 0 7px rgba(255, 36, 66, 0); }
  100% { box-shadow: 0 0 0 0 rgba(255, 36, 66, 0); }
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

.confirm-dialog-card {
  width: min(440px, 90vw);
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 16px;
  padding: 20px 22px;
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.16);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
</style>
