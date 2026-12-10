<template>
  <section id="page-diagnose" class="page-shell" aria-labelledby="diagnose-title">
    <div class="ios-header-row">
      <n-tabs type="segment" :value="'diagnose'" style="max-width:160px;">
        <n-tab name="diagnose">AI 诊断</n-tab>
      </n-tabs>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <n-button id="diag-open-playbook-btn" size="small" quaternary @click="wb.openSettings('profile')">
          经验卡 ({{ enabledPlaybookCount }}/10)
        </n-button>
        <n-button id="diag-go-report-btn" size="small" secondary @click="wb.navigate('report')">
          查看数据复盘
        </n-button>
      </div>
    </div>

    <div class="ios-card diag-card-guard">
      <h1 id="diagnose-title" class="sr-only" tabindex="-1">AI 诊断</h1>

      <div class="ios-header-row" style="margin-bottom:10px;">
        <div>
          <h2 style="font-size:15.5px;font-weight:600;margin:0;">AI 诊断</h2>
          <p class="muted-label" style="margin:4px 0 0;">
            按发布时间对比你表现最好和掉队的笔记（含正文开头），用大白话直接答疑、给可照改的方案，并把好经验存成账号经验卡。
          </p>
        </div>
        <ModelSelector id="diagnose-model-selector" :wb="wb" />
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;">
        <label for="diagnose-question-input" style="font-size:13px;font-weight:500;">
          想让 AI 重点帮你看什么？（选填）
        </label>
        <textarea
          id="diagnose-question-input"
          v-model="questionInput"
          class="ios-textarea"
          rows="2"
          maxlength="1200"
          placeholder="可以直接问你的困惑（例如：从周五开始曝光一直上不去，怎么调？），也可以贴一句对标爆款标题参考；留空则自动全面体检。"
          :disabled="wb.busy.value || diagnoseLoading"
        ></textarea>

        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <n-button
            id="run-ai-diagnose-btn"
            type="primary"
            size="small"
            :loading="diagnoseLoading"
            :disabled="wb.busy.value || wb.aiTask.active || !rep?.measuredCount || !aiReady"
            @click="runAiDiagnosis"
          >
            {{ diagnoseLoading ? `正在对比笔记分析（${wb.formatElapsed(wb.aiTask.elapsedSec)}）` : '开始 AI 诊断' }}
          </n-button>
          <span v-if="!rep?.measuredCount" class="muted-label" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>需先在「数据复盘」导入至少 1 条已发布数据</span>
            <n-button text size="tiny" type="primary" @click="wb.navigate('report')">去导入数据</n-button>
          </span>
          <span v-else-if="diagnoseLoading" class="muted-label" style="font-size:12.5px;">
            后台正在分析中，切去别的栏目或切换窗口不会中断。
          </span>
          <span v-else-if="wb.aiTask.active" class="muted-label" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>另一个「{{ wb.aiTask.label }}」正在运行（{{ wb.formatElapsed(wb.aiTask.elapsedSec) }}）</span>
            <n-button text size="tiny" type="primary" @click="wb.navigate(wb.aiTask.page)">查看进度</n-button>
          </span>
          <span v-else-if="!aiReady" id="ai-diagnose-status-hint" class="muted-label" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>{{ aiDisabledHint }}</span>
            <n-button
              v-if="wb.connectionView.value?.lockInfo?.kind === 'stale' && wb.connectionView.value?.lockInfo?.canClear"
              id="diag-unlock-stale-btn"
              text
              size="tiny"
              type="warning"
              :disabled="wb.busy.value"
              @click="wb.clearStaleLock(diagnoseError)"
            >
              解除残留锁
            </n-button>
            <n-button id="diag-open-ai-settings" text size="tiny" type="primary" :disabled="wb.busy.value" @click="wb.openSettings('ai')">AI 设置</n-button>
          </span>
        </div>
      </div>

      <p v-if="diagnoseError" id="ai-diagnose-error" class="form-error" role="alert" style="margin-top:10px;">{{ diagnoseError }}</p>

      <!-- 最近保存的诊断历史切换栏（最多 5 条，刷新不丢失） -->
      <div v-if="savedDiagnoses.length" id="diag-history-bar" class="diag-history-bar">
        <span class="muted-label" style="font-size:12px;">最近诊断：</span>
        <div class="diag-history-chips">
          <button
            v-for="entry in savedDiagnoses"
            :key="entry.id"
            type="button"
            class="diag-history-chip"
            :class="{ active: activeDiag?.id === entry.id }"
            @click="selectDiagnosis(entry.id)"
          >
            {{ formatDate(entry.createdAt) }} · {{ entry.measuredCount }}篇
            <template v-if="entry.question"> · {{ previewQuestion(entry.question) }}</template>
          </button>
        </div>
        <n-button
          v-if="activeDiag?.id"
          id="delete-diag-history-btn"
          size="tiny"
          quaternary
          type="error"
          :disabled="wb.busy.value"
          @click="deleteDiagnosisRecord(activeDiag.id)"
        >
          删除当前记录
        </n-button>
      </div>
    </div>

    <!-- AI 思考等待面板（流光动画 + 阶段进度 + 骨架屏） -->
    <AiThinkingCard
      v-if="diagnoseLoading"
      :label="wb.aiTask.label || 'AI 诊断'"
      :steps="wb.aiTask.steps"
      :elapsed-sec="wb.aiTask.elapsedSec"
      :recovered="wb.aiTask.recovered"
      :model-label="wb.activeModelLabel.value"
    />

    <!-- 诊断结果展示区（极简 3 段式：结论 → 行动落地 → 下篇选题） -->
    <div v-if="activeDiag && !diagnoseLoading" id="ai-diagnose-result" class="ios-card diag-card-guard" style="gap:20px;">
      <!-- 1. 一句话结论 + 简短答疑（长对比折叠不晃眼） -->
      <div class="diag-hero-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span class="diag-eyebrow">核心结论</span>
          <span class="muted-label" style="font-size:12px;">
            基于 {{ activeDiag.measuredCount }} 篇已发布数据 · 仅供优化参考
          </span>
        </div>
        <strong id="diag-core-conclusion" class="diag-conclusion-text">
          {{ activeDiag.coreConclusion }}
        </strong>
        <p id="diag-direct-answer" class="diag-answer-text">
          {{ activeDiag.directAnswer }}
        </p>

        <details v-if="activeDiag.comparisons?.length" id="diag-comparisons-details" class="diag-compare-details">
          <summary>查看数据对比依据（{{ activeDiag.comparisons.length }} 项）</summary>
          <div class="diag-compare-list">
            <div v-for="(cmp, idx) in activeDiag.comparisons" :key="idx" class="diag-compare-row">
              <strong>{{ cmp.label }}：</strong>
              <span>{{ cmp.detail }}</span>
            </div>
          </div>
        </details>
      </div>

      <!-- 2. 可直接落地的行动方案（合并改法与经验卡，每条都给明确去处） -->
      <div v-if="activeDiag.concreteFixes?.length || activeDiag.suggestedRules?.length || activeDiag.staleRuleHints?.length" style="display:flex;flex-direction:column;gap:12px;">
        <div class="ios-header-row">
          <div>
            <h3 class="diag-section-title">接下来怎么改（直接落到草稿或下次写作）</h3>
          </div>
          <n-button size="tiny" quaternary @click="wb.openSettings('profile')">管理经验卡 ({{ enabledPlaybookCount }}/10)</n-button>
        </div>

        <n-alert v-for="hint in activeDiag.staleRuleHints || []" :key="hint.ruleId" type="warning" :show-icon="true">
          <template #header>旧规则可能需要调整：{{ hint.ruleText }}</template>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <span>{{ hint.advice }}</span>
            <n-button size="tiny" secondary :disabled="wb.busy.value || !isRuleEnabled(hint.ruleId)" @click="disablePlaybookRule(hint.ruleId)">
              {{ isRuleEnabled(hint.ruleId) ? '停用旧规则' : '已停用' }}
            </n-button>
          </div>
        </n-alert>

        <div v-if="activeDiag.concreteFixes?.length" class="diag-action-list">
          <div v-for="(fix, idx) in activeDiag.concreteFixes" :key="`fix-${idx}`" class="diag-action-card">
            <div class="diag-action-head">
              <strong style="font-size:13.5px;color:#1d1d1f;">{{ fix.area }}</strong>
              <span v-if="fix.beforeOrIssue" class="diag-issue-hint">{{ fix.beforeOrIssue }}</span>
            </div>
            <p class="diag-action-body">{{ fix.suggestion }}</p>
            <div class="diag-action-bar">
              <n-button
                :id="`apply-fix-draft-${idx}`"
                size="tiny"
                type="primary"
                secondary
                :disabled="wb.busy.value"
                @click="applyFixToDraft(fix)"
              >
                拿去改草稿
              </n-button>
              <n-button
                :id="`save-fix-rule-${idx}`"
                size="tiny"
                secondary
                :disabled="wb.busy.value || isRuleAdopted(fixToRuleText(fix))"
                @click="saveFixAsRule(fix)"
              >
                {{ isRuleAdopted(fixToRuleText(fix)) ? '已记住，下次按这写' : '下次写作记住它' }}
              </n-button>
            </div>
          </div>
        </div>

        <div v-if="activeDiag.suggestedRules?.length" class="diag-rules-strip">
          <span class="muted-label" style="font-size:12px;">建议记住的账号长期规则（采纳后下次选题和起草自动生效）：</span>
          <div class="diag-rule-rows">
            <div v-for="(item, idx) in activeDiag.suggestedRules" :key="`rule-${idx}`" class="diag-rule-inline">
              <div style="flex:1;min-width:0;">
                <strong style="font-size:13px;color:#1d1d1f;">{{ item.rule }}</strong>
                <span v-if="item.evidence" class="muted-label" style="margin-left:8px;font-size:12px;">{{ item.evidence }}</span>
              </div>
              <n-button
                :id="`adopt-rule-${idx}`"
                size="tiny"
                type="primary"
                secondary
                style="flex-shrink:0;"
                :disabled="wb.busy.value || isRuleAdopted(item.rule)"
                @click="adoptSuggestedRule(item)"
              >
                {{ isRuleAdopted(item.rule) ? '已采纳到经验卡' : '记住这条规则' }}
              </n-button>
            </div>
          </div>
        </div>
      </div>

      <!-- 3. 下篇可直接写的选题建议 -->
      <div v-if="activeDiag.nextTopics?.length" style="display:flex;flex-direction:column;gap:10px;">
        <h3 class="diag-section-title">下篇可直接测试的新选题</h3>
        <div class="topics-grid">
          <div v-for="(topic, idx) in activeDiag.nextTopics" :key="idx" class="diag-topic-card">
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
              <strong style="font-size:14px;line-height:1.45;color:#1d1d1f;">{{ topic.title }}</strong>
              <n-tag size="tiny" :type="topic.needsMaterials ? 'warning' : 'success'" :bordered="false" style="flex-shrink:0;">
                {{ topic.needsMaterials ? '建议补资料' : `${topic.sourceIds.length} 份资料` }}
              </n-tag>
            </div>
            <p class="diag-topic-desc">{{ topic.angle }}</p>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:6px;">
              <n-button
                :id="`adopt-diag-topic-${idx}`"
                size="tiny"
                type="primary"
                secondary
                :disabled="wb.busy.value || isTopicAdopted(topic.title)"
                @click="adoptDiagnosedTopic(topic, idx)"
              >
                {{ isTopicAdopted(topic.title) ? '已加入待写选题' : '加入待写选题' }}
              </n-button>
              <n-button
                v-if="isTopicAdopted(topic.title)"
                size="tiny"
                quaternary
                @click="wb.navigate('planning')"
              >
                去待写选题
              </n-button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="!diagnoseLoading" class="ios-card diag-card-guard" style="padding:28px 20px;text-align:center;">
      <p class="muted-label" style="margin:0;">
        {{ rep?.measuredCount ? '点击上方「开始 AI 诊断」，AI 会结合你的数据和笔记正文开头，给出大白话分析和可直接照改的建议。' : '目前还没有已导入的笔记数据，请先去「数据复盘」上传小红书导出表格。' }}
      </p>
    </div>
  </section>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { NTabs, NTab, NButton, NTag, NAlert } from 'naive-ui';
import ModelSelector from '../components/ModelSelector.vue';
import AiThinkingCard from '../components/AiThinkingCard.vue';
import { formatDate } from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const questionInput = ref('');
const diagnoseLoading = computed(() => props.wb.aiTask.active && props.wb.aiTask.page === 'diagnose');
const diagnoseError = ref('');
const selectedDiagId = ref('');
const transientDiag = ref(null);
const adoptedTopicTitles = ref([]);

const rep = computed(() => props.wb.report.value);
const savedDiagnoses = computed(() => Array.isArray(props.wb.state.value?.diagnoses) ? props.wb.state.value.diagnoses : []);
const playbook = computed(() => Array.isArray(props.wb.state.value?.playbook) ? props.wb.state.value.playbook : []);
const enabledPlaybookCount = computed(() => playbook.value.filter(p => p.enabled).length);

const activeDiag = computed(() => {
  if (selectedDiagId.value) {
    const found = savedDiagnoses.value.find(d => d.id === selectedDiagId.value);
    if (found) return found;
  }
  return savedDiagnoses.value[0] || transientDiag.value || null;
});

watch(savedDiagnoses, list => {
  if (list.length && !list.some(d => d.id === selectedDiagId.value)) {
    selectedDiagId.value = list[0].id;
  } else if (!list.length) {
    selectedDiagId.value = '';
  }
}, { immediate: true });

const aiReady = computed(() => Boolean(props.wb.connectionView.value?.canGenerateDraft));
const aiDisabledHint = computed(() => props.wb.connectionView.value?.reason || '需先在设置中配置可用 AI 模型才可运行诊断。');

function previewQuestion(text) {
  const clean = String(text || '').trim();
  return clean.length > 14 ? `${clean.slice(0, 14)}…` : clean;
}

function selectDiagnosis(id) {
  selectedDiagId.value = id;
  transientDiag.value = null;
}

function isRuleAdopted(ruleText) {
  const clean = String(ruleText || '').trim();
  return playbook.value.some(p => p.rule === clean);
}

function isRuleEnabled(ruleId) {
  return Boolean(playbook.value.find(p => p.id === ruleId && p.enabled));
}

function isTopicAdopted(title) {
  const clean = String(title || '').trim();
  if (adoptedTopicTitles.value.includes(clean)) return true;
  return (props.wb.state.value?.items || []).some(item => item.title === clean);
}

function fixToRuleText(fix) {
  const area = String(fix?.area || '').trim();
  const suggestion = String(fix?.suggestion || '').trim();
  const combined = area ? `${area}：${suggestion}` : suggestion;
  return combined.slice(0, 118);
}

function applyFixToDraft(fix) {
  const area = String(fix?.area || '').trim();
  const suggestion = String(fix?.suggestion || '').trim();
  const instruction = area ? `按「${area}」优化：${suggestion}` : suggestion;
  void props.wb.openStudioWithRefine(instruction);
}

function saveFixAsRule(fix) {
  const rule = fixToRuleText(fix);
  if (!rule || props.wb.busy.value || isRuleAdopted(rule)) return;
  props.wb.runAction(diagnoseError, async () => {
    await props.wb.writeState('/api/playbook', 'POST', {
      rule,
      evidence: String(fix?.beforeOrIssue || '').trim().slice(0, 180),
    });
    props.wb.showToast('已记住这条改法，下次写作会自动参考');
  });
}

function runAiDiagnosis() {
  if (props.wb.aiTask.active || props.wb.busy.value) return;
  props.wb.runAiTask({
    page: 'diagnose',
    label: 'AI 诊断',
    steps: ['梳理发布时间线与各篇互动数据', '对照高赞与掉队笔记正文开头', '生成大白话改法建议与测试选题'],
    errorRef: diagnoseError,
    task: async () => {
      const res = await props.wb.request('/api/report/ai-diagnose', {
        method: 'POST',
        body: {
          question: questionInput.value,
        },
      });
      if (res?.state) {
        props.wb.applyServerState(res.state);
        selectedDiagId.value = res.savedRecord?.id || res.state.diagnoses?.[0]?.id || '';
        transientDiag.value = null;
      } else {
        transientDiag.value = res;
        selectedDiagId.value = '';
      }
      adoptedTopicTitles.value = [];
      props.wb.showToast('AI 诊断完成，结果已保存');
    },
  });
}

function adoptSuggestedRule(item) {
  if (props.wb.busy.value || isRuleAdopted(item.rule)) return;
  props.wb.runAction(diagnoseError, async () => {
    await props.wb.writeState('/api/playbook', 'POST', {
      rule: item.rule,
      evidence: item.evidence || '',
    });
    props.wb.showToast(`已记住经验卡：「${item.rule}」`);
  });
}

function disablePlaybookRule(ruleId) {
  if (props.wb.busy.value || !isRuleEnabled(ruleId)) return;
  props.wb.runAction(diagnoseError, async () => {
    await props.wb.writeState(`/api/playbook/${encodeURIComponent(ruleId)}`, 'PATCH', {
      enabled: false,
    });
    props.wb.showToast('已停用该条旧经验卡');
  });
}

function adoptDiagnosedTopic(topic) {
  if (props.wb.busy.value || isTopicAdopted(topic.title)) return;
  props.wb.runAction(diagnoseError, async () => {
    await props.wb.writeState('/api/plan', 'POST', {
      items: [{
        title: topic.title,
        angle: topic.angle,
        reason: topic.reason,
        estimatedMinutes: topic.estimatedMinutes,
        sourceIds: topic.sourceIds || [],
      }],
    });
    adoptedTopicTitles.value = [...adoptedTopicTitles.value, topic.title];
    props.wb.showToast(`已将「${topic.title}」加入待写选题`);
  });
}

function deleteDiagnosisRecord(id) {
  if (props.wb.busy.value || !id) return;
  props.wb.runAction(diagnoseError, async () => {
    await props.wb.writeState(`/api/report/diagnoses/${encodeURIComponent(id)}`, 'DELETE', {});
    props.wb.showToast('已删除该条诊断记录');
  });
}
</script>

<style scoped>
.diag-card-guard {
  min-width: 0;
  overflow-x: hidden;
}

.ios-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 9px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #ffffff;
  padding: 8px 10px;
  font-size: 13px;
  line-height: 1.5;
  color: #1d1d1f;
  resize: vertical;
  outline: none;
  font-family: inherit;
}

.ios-textarea:focus {
  border-color: #ff2442;
}

.diag-history-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgba(0, 0, 0, 0.06);
}

.diag-history-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex: 1;
  min-width: 0;
}

.diag-history-chip {
  border: 1px solid rgba(0, 0, 0, 0.1);
  background: #f5f5f7;
  color: #48484a;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diag-history-chip.active {
  background: rgba(255, 36, 66, 0.1);
  border-color: rgba(255, 36, 66, 0.35);
  color: #cc1832;
  font-weight: 500;
}

.diag-hero-box {
  background: #fafafa;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-left: 3px solid #ff2442;
  border-radius: 10px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.diag-eyebrow {
  font-size: 12px;
  font-weight: 600;
  color: #ff2442;
  letter-spacing: 0.02em;
}

.diag-conclusion-text {
  font-size: 15.5px;
  line-height: 1.55;
  color: #1d1d1f;
}

.diag-answer-text {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.75;
  color: #48484a;
  white-space: pre-line;
}

.diag-compare-details {
  margin-top: 4px;
  padding-top: 8px;
  border-top: 1px solid rgba(0, 0, 0, 0.06);
  font-size: 12.5px;
  color: #6e6e73;
}

.diag-compare-details summary {
  cursor: pointer;
  user-select: none;
  color: #48484a;
  font-weight: 500;
}

.diag-compare-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}

.diag-compare-row {
  font-size: 13px;
  line-height: 1.65;
  color: #3a3a3c;
}

.diag-section-title {
  font-size: 14px;
  font-weight: 600;
  margin: 0;
  color: #1d1d1f;
}

.diag-action-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.diag-action-card {
  background: #ffffff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 12px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.diag-action-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}

.diag-issue-hint {
  font-size: 12px;
  color: #8e8e93;
}

.diag-action-body {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.68;
  color: #2c2c2e;
  white-space: pre-line;
}

.diag-action-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 2px;
}

.diag-rules-strip {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 10px;
  background: rgba(118, 118, 128, 0.05);
}

.diag-rule-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.diag-rule-inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.topics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 12px;
}

.diag-topic-card {
  background: #ffffff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 12px;
  padding: 14px 16px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.diag-topic-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: #48484a;
}

@media (max-width: 560px) {
  .topics-grid {
    grid-template-columns: 1fr;
  }
}
</style>
