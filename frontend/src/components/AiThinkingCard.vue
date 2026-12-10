<template>
  <div id="ai-thinking-card" class="ai-thinking-shell" role="status" aria-live="polite">
    <div class="ai-thinking-bar">
      <span class="ai-spinner-ring" aria-hidden="true"></span>
      <span class="ai-shimmer-text">{{ displayText }}</span>
      <span class="ai-thinking-timer">{{ formattedElapsed }}</span>
    </div>

    <div v-if="!compact" class="ai-skel-grid" aria-hidden="true">
      <div class="ai-skel-line" style="width:42%;"></div>
      <div class="ai-skel-line" style="width:88%;"></div>
      <div class="ai-skel-line" style="width:68%;"></div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  label: { type: String, default: 'AI 处理' },
  steps: { type: Array, default: () => [] },
  statusText: { type: String, default: '' },
  elapsedSec: { type: Number, default: 0 },
  recovered: { type: Boolean, default: false },
  modelLabel: { type: String, default: '' },
  compact: { type: Boolean, default: false },
});

const safeSteps = computed(() => (
  Array.isArray(props.steps) && props.steps.length
    ? props.steps
    : ['正在处理内容']
));

const activeStepIndex = computed(() => {
  const count = safeSteps.value.length;
  if (count <= 1) return 0;
  if (props.elapsedSec < 4) return 0;
  if (props.elapsedSec < 11) return Math.min(1, count - 1);
  return count - 1;
});

const displayText = computed(() => {
  if (props.statusText && props.statusText.trim()) return props.statusText.trim();
  const step = safeSteps.value[activeStepIndex.value] || safeSteps.value[0];
  return step ? `${props.label} · ${step}…` : `${props.label}中…`;
});

const formattedElapsed = computed(() => {
  const sec = Math.max(0, Math.floor(Number(props.elapsedSec) || 0));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
});
</script>

<style scoped>
.ai-thinking-shell {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-thinking-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(118, 118, 128, 0.06);
}

.ai-spinner-ring {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 2px solid rgba(0, 0, 0, 0.1);
  border-top-color: #ff2442;
  flex-shrink: 0;
  animation: ai-spin 0.85s linear infinite;
}

@keyframes ai-spin {
  to { transform: rotate(360deg); }
}

.ai-shimmer-text {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: #3a3a3c;
  background: linear-gradient(90deg, #3a3a3c 25%, #8e8e93 50%, #3a3a3c 75%);
  background-size: 200% auto;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: ai-shimmer-sweep 2.2s linear infinite;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@keyframes ai-shimmer-sweep {
  0% { background-position: 200% center; }
  100% { background-position: -200% center; }
}

.ai-thinking-timer {
  flex-shrink: 0;
  font-size: 12px;
  color: #8e8e93;
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.ai-skel-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 14px 6px;
}

.ai-skel-line {
  height: 9px;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(0, 0, 0, 0.04) 25%, rgba(0, 0, 0, 0.08) 50%, rgba(0, 0, 0, 0.04) 75%);
  background-size: 200% 100%;
  animation: ai-shimmer-sweep 1.8s linear infinite;
}
</style>
