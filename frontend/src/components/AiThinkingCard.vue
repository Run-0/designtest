<template>
  <div id="ai-thinking-card" class="ai-thinking-card" role="status" aria-live="polite">
    <div class="ai-thinking-head">
      <div class="ai-thinking-title-wrap">
        <span class="ai-pulse-dot" aria-hidden="true"></span>
        <span class="ai-shimmer-text">{{ label }}进行中：{{ currentStepText }}…</span>
      </div>
      <div class="ai-thinking-badges">
        <span v-if="modelLabel" class="ai-thinking-chip">{{ modelLabel }}</span>
        <span class="ai-thinking-chip ai-thinking-timer">已等待 {{ formattedElapsed }}</span>
        <span class="ai-thinking-chip ai-thinking-safe">
          {{ recovered ? '后台任务自动同步中' : '切页或切窗不会中断' }}
        </span>
      </div>
    </div>

    <div v-if="safeSteps.length" class="ai-thought-chain" aria-label="执行阶段">
      <div
        v-for="(stepText, idx) in safeSteps"
        :key="idx"
        class="ai-thought-step"
        :class="{ done: idx < activeStepIndex, active: idx === activeStepIndex }"
      >
        <span class="ai-step-marker" aria-hidden="true">
          <template v-if="idx < activeStepIndex">✓</template>
          <span v-else-if="idx === activeStepIndex" class="ai-step-dot-pulse"></span>
          <span v-else class="ai-step-dot-idle"></span>
        </span>
        <span class="ai-step-text">{{ stepText }}</span>
      </div>
    </div>

    <div v-if="!compact" class="ai-skel-grid" aria-hidden="true">
      <div class="ai-skel-card">
        <div class="ai-skel-line" style="width:36%;height:14px;"></div>
        <div class="ai-skel-line" style="width:92%;"></div>
        <div class="ai-skel-line" style="width:78%;"></div>
      </div>
      <div class="ai-skel-card">
        <div class="ai-skel-line" style="width:44%;height:14px;"></div>
        <div class="ai-skel-line" style="width:86%;"></div>
        <div class="ai-skel-line" style="width:66%;"></div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  label: { type: String, default: 'AI 处理' },
  steps: { type: Array, default: () => [] },
  elapsedSec: { type: Number, default: 0 },
  recovered: { type: Boolean, default: false },
  modelLabel: { type: String, default: '' },
  compact: { type: Boolean, default: false },
});

const safeSteps = computed(() => (
  Array.isArray(props.steps) && props.steps.length
    ? props.steps
    : ['读取本地上下文与约束', '模型推理组织内容', '校验格式并准备保存结果']
));

const activeStepIndex = computed(() => {
  const count = safeSteps.value.length;
  if (count <= 1) return 0;
  if (props.elapsedSec < 4) return 0;
  if (props.elapsedSec < 11) return Math.min(1, count - 1);
  return count - 1;
});

const currentStepText = computed(() => safeSteps.value[activeStepIndex.value] || safeSteps.value[0]);

const formattedElapsed = computed(() => {
  const sec = Math.max(0, Math.floor(Number(props.elapsedSec) || 0));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
});
</script>

<style scoped>
.ai-thinking-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border-radius: 14px;
  border: 1px solid rgba(255, 36, 66, 0.16);
  background: linear-gradient(135deg, rgba(255, 245, 247, 0.72), rgba(255, 255, 255, 0.96));
  box-shadow: 0 6px 20px rgba(255, 36, 66, 0.05);
}

.ai-thinking-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.ai-thinking-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.ai-pulse-dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: #ff2442;
  flex-shrink: 0;
  box-shadow: 0 0 0 0 rgba(255, 36, 66, 0.45);
  animation: ai-dot-ring 1.6s ease-out infinite;
}

@keyframes ai-dot-ring {
  0% { box-shadow: 0 0 0 0 rgba(255, 36, 66, 0.45); }
  70% { box-shadow: 0 0 0 8px rgba(255, 36, 66, 0); }
  100% { box-shadow: 0 0 0 0 rgba(255, 36, 66, 0); }
}

.ai-shimmer-text {
  font-size: 14px;
  font-weight: 650;
  background: linear-gradient(90deg, #1d1d1f 20%, #ff2442 50%, #1d1d1f 80%);
  background-size: 200% auto;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: ai-shimmer-sweep 2.1s linear infinite;
}

@keyframes ai-shimmer-sweep {
  0% { background-position: 200% center; }
  100% { background-position: -200% center; }
}

.ai-thinking-badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ai-thinking-chip {
  font-size: 12px;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.05);
  color: #48484a;
}

.ai-thinking-timer {
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #d91c38;
  background: rgba(255, 36, 66, 0.09);
  font-weight: 600;
}

.ai-thinking-safe {
  color: #18a058;
  background: rgba(24, 160, 88, 0.1);
}

.ai-thought-chain {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.8);
  border: 1px solid rgba(0, 0, 0, 0.05);
}

.ai-thought-step {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: #8e8e93;
  transition: color 0.2s ease;
}

.ai-thought-step.done {
  color: #18a058;
}

.ai-thought-step.active {
  color: #1d1d1f;
  font-weight: 600;
}

.ai-step-marker {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  flex-shrink: 0;
}

.ai-thought-step.done .ai-step-marker {
  background: rgba(24, 160, 88, 0.14);
  color: #18a058;
}

.ai-step-dot-pulse {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #ff2442;
  animation: ai-dot-ring 1.4s ease-out infinite;
}

.ai-step-dot-idle {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.18);
}

.ai-skel-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.ai-skel-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid rgba(0, 0, 0, 0.05);
}

.ai-skel-line {
  height: 10px;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(0, 0, 0, 0.05) 25%, rgba(0, 0, 0, 0.1) 50%, rgba(0, 0, 0, 0.05) 75%);
  background-size: 200% 100%;
  animation: ai-shimmer-sweep 1.6s linear infinite;
}

@media (max-width: 720px) {
  .ai-skel-grid {
    grid-template-columns: 1fr;
  }
}
</style>
