<template>
  <section id="page-idea" class="page-shell" aria-labelledby="idea-title">
    <div class="ios-header-row">
      <n-tabs type="segment" :value="'idea'" style="max-width:160px;">
        <n-tab name="idea">评估新想法</n-tab>
      </n-tabs>
    </div>

    <div class="ios-card">
      <h1 id="idea-title" class="sr-only" tabindex="-1">评估新想法</h1>

      <div style="display:flex;flex-direction:column;gap:8px;">
        <label for="idea-input" style="font-size:14px;font-weight:600;">写下一句突发想法</label>
        <n-input
          v-model:value="ideaText"
          type="textarea"
          :rows="5"
          placeholder="例如：想聊聊为什么周计划模板越做越复杂反而用不下去"
          :input-props="{ id: 'idea-input', maxlength: 300 }"
          :disabled="wb.busy.value"
        />
      </div>

      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <ModelSelector id="idea-model-selector" :wb="wb" size="medium" />
        <n-button id="diagnose-idea-btn" type="primary" :loading="wb.aiTask.active && wb.aiTask.page === 'idea'" :disabled="wb.busy.value || wb.aiTask.active" @click="diagnose">
          {{ (wb.aiTask.active && wb.aiTask.page === 'idea') ? `正在评估 (${wb.formatElapsed(wb.aiTask.elapsedSec)})` : 'AI 诊断与评估' }}
        </n-button>
      </div>

      <p v-if="ideaError" id="idea-error" class="form-error" role="alert">{{ ideaError }}</p>

      <AiThinkingCard
        v-if="wb.aiTask.active && wb.aiTask.page === 'idea'"
        :label="wb.aiTask.label"
        :steps="wb.aiTask.steps"
        :elapsed-sec="wb.aiTask.elapsedSec"
        :recovered="wb.aiTask.recovered"
        :model-label="wb.activeModelLabel.value"
        compact
      />

      <div v-if="diagnosis" id="idea-diagnosis-result" class="ios-inset-panel">
        <div class="ios-header-row">
          <strong style="font-size:15px;">诊断建议</strong>
          <n-tag id="idea-fit-badge" :type="fitBadge.type" size="small" round>{{ fitBadge.label }}</n-tag>
        </div>
        <p id="idea-fit-reason" style="font-size:14px;color:#1d1d1f;line-height:1.65;">{{ diagnosis.fitReason }}</p>
        <p id="idea-evidence-eval" style="font-size:13.5px;color:#48484a;">{{ diagnosis.evidenceEvaluation }}</p>

        <div class="ios-row-col" style="background:#ffffff;">
          <strong id="idea-rec-title" style="font-size:15px;">{{ diagnosis.recommendedTitle }}</strong>
          <p id="idea-rec-angle" style="font-size:13.5px;color:#48484a;">{{ diagnosis.recommendedAngle }}</p>
        </div>

        <div>
          <n-button id="adopt-diagnosed-idea-btn" type="primary" size="small" :disabled="wb.busy.value" @click="adoptIdea">
            采纳加入待写选题
          </n-button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, computed } from 'vue';
import { NTabs, NTab, NInput, NButton, NTag } from 'naive-ui';
import ModelSelector from '../components/ModelSelector.vue';
import AiThinkingCard from '../components/AiThinkingCard.vue';

const props = defineProps({
  wb: { type: Object, required: true },
});

const ideaText = ref('');
const ideaError = ref('');
const diagnosis = ref(null);

const fitBadge = computed(() => {
  const map = {
    recommended: { label: '契合推荐', type: 'success' },
    needs_materials: { label: '缺少资料', type: 'warning' },
    off_topic: { label: '偏离定位', type: 'error' },
  };
  return map[diagnosis.value?.fit] || map.recommended;
});

function diagnose() {
  const text = ideaText.value.trim();
  if (text.length < 3) {
    props.wb.showToast('请输入至少 3 个字的想法', true);
    return;
  }
  props.wb.runAiTask({
    page: 'idea',
    label: '评估新想法',
    steps: ['对照账号定位与现有知识库匹配度', '评估读者痛点与支撑依据是否足够', '给出可直接落地的标题与切入角度'],
    errorRef: ideaError,
    task: async () => {
      diagnosis.value = await props.wb.request('/api/plan/evaluate-idea', { method: 'POST', body: { idea: text } });
    },
  });
}

function adoptIdea() {
  if (!diagnosis.value) return;
  const existing = new Set((props.wb.state.value?.items || []).map(i => i.id));
  props.wb.runAction(ideaError, async () => {
    await props.wb.writeState('/api/plan', 'POST', {
      items: [{
        title: diagnosis.value.recommendedTitle,
        angle: diagnosis.value.recommendedAngle,
        reason: diagnosis.value.fitReason,
        estimatedMinutes: diagnosis.value.estimatedMinutes,
        sourceIds: diagnosis.value.matchedSourceIds,
      }],
    }, { editorRefresh: true });
    diagnosis.value = null;
    ideaText.value = '';
    const created = (props.wb.state.value?.items || []).filter(i => !existing.has(i.id));
    if (created.length) {
      props.wb.selectedId.value = created[0].id;
      props.wb.syncEditorFromCurrent(true);
    }
    props.wb.showToast('已加入待写选题');
    props.wb.navigate('planning');
  });
}
</script>
