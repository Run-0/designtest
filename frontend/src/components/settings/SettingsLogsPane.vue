<template>
          <div id="settings-pane-logs" style="display:flex;flex-direction:column;gap:14px;">
            <div class="usage-summary-grid">
              <div class="usage-stat-card">
                <span class="usage-stat-label">今日估算消费</span>
                <strong id="logs-today-spent" class="usage-stat-value">{{ formatUsageCost(logsSummary?.todaySpentCny) }}</strong>
              </div>
              <div class="usage-stat-card">
                <span class="usage-stat-label">今日调用次数</span>
                <strong id="logs-today-attempts" class="usage-stat-value">{{ formatNumber(logsSummary?.todayAttempts || 0) }} 次</strong>
              </div>
              <div class="usage-stat-card">
                <span class="usage-stat-label">累计估算消费</span>
                <strong id="logs-total-spent" class="usage-stat-value">{{ formatUsageCost(logsSummary?.totalSpentCny) }}</strong>
              </div>
              <div class="usage-stat-card">
                <span class="usage-stat-label">累计 Token 消耗</span>
                <strong id="logs-total-tokens" class="usage-stat-value">{{ formatNumber(logsSummary?.totalTokens || 0) }}</strong>
              </div>
            </div>

            <div class="ios-header-row" style="gap:8px;flex-wrap:wrap;">
              <div class="logs-filter-group" role="group" aria-label="按状态筛选运行记录">
                <button
                  id="logs-filter-all"
                  type="button"
                  class="logs-filter-btn"
                  :class="{ active: wb.usageLogsFilter.value === 'all' }"
                  :disabled="wb.usageLogsLoading.value"
                  @click="wb.loadUsageLogs('all')"
                >
                  全部
                </button>
                <button
                  id="logs-filter-success"
                  type="button"
                  class="logs-filter-btn"
                  :class="{ active: wb.usageLogsFilter.value === 'success' }"
                  :disabled="wb.usageLogsLoading.value"
                  @click="wb.loadUsageLogs('success')"
                >
                  仅成功
                </button>
                <button
                  id="logs-filter-failed"
                  type="button"
                  class="logs-filter-btn"
                  :class="{ active: wb.usageLogsFilter.value === 'failed' }"
                  :disabled="wb.usageLogsLoading.value"
                  @click="wb.loadUsageLogs('failed')"
                >
                  仅失败
                </button>
              </div>
              <n-button
                id="refresh-ai-logs-btn"
                size="small"
                secondary
                :loading="wb.usageLogsLoading.value"
                @click="wb.loadUsageLogs(wb.usageLogsFilter.value)"
              >
                刷新记录
              </n-button>
            </div>

            <p class="muted-label" style="font-size:12px;line-height:1.5;">
              仅显示最近 50 条调用记录（不含 API Key），估算金额仅供参考。
            </p>

            <n-alert v-if="wb.usageLogsError.value" type="error" :bordered="false">
              {{ wb.usageLogsError.value }}
            </n-alert>

            <div id="ai-usage-logs-list" class="usage-logs-list">
              <p v-if="wb.usageLogsLoading.value && !wb.usageLogs.value.length" class="muted-label" style="padding:12px 0;">
                正在加载运行记录…
              </p>
              <p v-else-if="!wb.usageLogs.value.length" class="muted-label" style="padding:12px 0;">
                暂无符合条件的 AI 调用记录。
              </p>
              <article v-for="log in wb.usageLogs.value" :key="log.id" class="usage-log-card">
                <div class="usage-log-head">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <n-tag size="small" round :type="logStatusTagType(log.status)" :bordered="false">
                      {{ logStatusLabel(log.status) }}
                    </n-tag>
                    <strong style="font-size:13.5px;color:var(--text-primary);">{{ log.taskLabel || 'AI 调用' }}</strong>
                    <span class="usage-log-model">{{ log.provider }} · {{ log.model }}</span>
                  </div>
                  <span class="muted-label" style="font-size:12px;">{{ formatDate(log.createdAt) }}</span>
                </div>

                <div class="usage-log-metrics">
                  <span>耗时：{{ formatDuration(log.durationMs) }}</span>
                  <span>Token：输入 {{ formatNumber(log.promptTokens) }} / 输出 {{ formatNumber(log.completionTokens) }}（共 {{ formatNumber(log.totalTokens) }}）</span>
                  <span>估算：{{ formatUsageCost(log.estimatedCny) }}</span>
                </div>

                <div v-if="log.errorMessage" class="usage-log-error">
                  失败原因：{{ log.errorMessage }}
                </div>

                <details v-if="log.responseShape && (log.responseShape.contentPreview || log.responseShape.finishReason)" class="usage-log-details">
                  <summary>查看脱敏响应摘要</summary>
                  <div class="usage-log-shape-meta">
                    <span v-if="log.responseShape.finishReason">结束状态：{{ log.responseShape.finishReason }}</span>
                    <span v-if="log.responseShape.toolCalls">工具调用：{{ log.responseShape.toolCalls }} 次</span>
                  </div>
                  <pre v-if="log.responseShape.contentPreview" class="usage-log-preview">{{ log.responseShape.contentPreview }}</pre>
                </details>
              </article>
            </div>
          </div>
</template>

<script setup>
import { computed, watch } from 'vue';
import { NButton, NTag, NAlert } from 'naive-ui';
import { formatDate, formatNumber } from '../../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const statusView = computed(() => props.wb.connectionView.value || { reason: '', usageSummary: null });
const logsSummary = computed(() => props.wb.usageLogsSummary.value || statusView.value.usageSummary || null);

watch(
  [() => props.wb.settingsOpen.value, () => props.wb.settingsTab.value],
  ([open, tab]) => {
    if (open && tab === 'logs') void props.wb.loadUsageLogs();
  },
);

function logStatusLabel(status) {
  if (status === 'success') return '成功';
  if (status === 'failed') return '失败';
  return '进行中';
}

function logStatusTagType(status) {
  if (status === 'success') return 'success';
  if (status === 'failed') return 'error';
  return 'warning';
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatUsageCost(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num <= 0) return '¥0.00';
  if (num < 0.01) return `¥${num.toFixed(4)}`;
  return `¥${num.toFixed(2)}`;
}
</script>

<style scoped>
.usage-summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.usage-stat-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--bg-inset);
  border: 1px solid var(--border-subtle);
}

.usage-stat-label {
  font-size: 12px;
  color: var(--text-muted);
}

.usage-stat-value {
  font-size: 17px;
  font-weight: 650;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.logs-filter-group {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg-inset);
  border: 1px solid var(--border-subtle);
  gap: 2px;
}

.logs-filter-btn {
  border: none;
  background: transparent;
  padding: 5px 12px;
  border-radius: 8px;
  font-size: 12.5px;
  color: var(--text-muted);
  cursor: pointer;
}

.logs-filter-btn.active {
  background: var(--bg-surface);
  color: var(--text-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

.usage-logs-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 440px;
  overflow-y: auto;
  padding-right: 4px;
}

.usage-log-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
}

.usage-log-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.usage-log-model {
  font-size: 12px;
  color: var(--text-muted);
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-hover-subtle);
}

.usage-log-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12.5px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.usage-log-error {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--err-bg);
  color: var(--err-text);
  font-size: 12.5px;
  line-height: 1.5;
  word-break: break-word;
}

.usage-log-details {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.usage-log-details summary {
  cursor: pointer;
  color: var(--accent);
  user-select: none;
}

.usage-log-shape-meta {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-muted);
}

.usage-log-preview {
  margin: 6px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-inset);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 160px;
  overflow-y: auto;
}
</style>
