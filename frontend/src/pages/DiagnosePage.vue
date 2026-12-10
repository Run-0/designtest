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

    <!-- 诊断结果展示区 -->
    <div v-if="activeDiag && !diagnoseLoading" id="ai-diagnose-result" class="ios-card diag-card-guard" style="gap:14px;">
      <!-- 1. 直接答疑与一句话核心结论 -->
      <div class="diag-hero-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <n-tag size="tiny" type="primary" :bordered="false">核心结论</n-tag>
          <span class="muted-label" style="font-size:12px;">
            基于你自己的 {{ activeDiag.measuredCount }} 篇已发布数据（{{ activeDiag.model || 'AI' }} · 仅供优化参考，不承诺必火）
          </span>
        </div>
        <strong id="diag-core-conclusion" style="font-size:15px;line-height:1.5;color:#1d1d1f;">
          {{ activeDiag.coreConclusion }}
        </strong>
        <p v-if="activeDiag.question" class="muted-label" style="margin:0;font-size:12.5px;">
          你的提问：{{ activeDiag.question }}
        </p>
        <p id="diag-direct-answer" style="margin:2px 0 0;font-size:13.5px;line-height:1.68;color:#3a3a3c;white-space:pre-line;">
          {{ activeDiag.directAnswer }}
        </p>
      </div>

      <!-- 2. 好坏笔记对比（为什么好、为什么掉） -->
      <div v-if="activeDiag.comparisons?.length" style="display:flex;flex-direction:column;gap:8px;">
        <h3 class="diag-section-title">高表现 vs 最近掉队对比</h3>
        <div class="diag-two-col-grid">
          <div v-for="(cmp, idx) in activeDiag.comparisons" :key="idx" class="diag-sub-card">
            <strong style="font-size:13.5px;color:#1d1d1f;">{{ cmp.label }}</strong>
            <p class="muted-label" style="margin:6px 0 0;color:#3a3a3c;line-height:1.6;">{{ cmp.detail }}</p>
          </div>
        </div>
      </div>

      <!-- 3. 马上能照改的具体方案 -->
      <div v-if="activeDiag.concreteFixes?.length" style="display:flex;flex-direction:column;gap:8px;">
        <h3 class="diag-section-title">马上能照改的具体方案</h3>
        <div class="diag-fixes-list">
          <div v-for="(fix, idx) in activeDiag.concreteFixes" :key="idx" class="diag-sub-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <n-tag size="tiny" type="warning" :bordered="false">{{ fix.area }}</n-tag>
              <n-button size="tiny" quaternary @click="copyFixText(fix.suggestion)">复制改法</n-button>
            </div>
            <p v-if="fix.beforeOrIssue" class="muted-label" style="margin:0 0 4px;font-size:12.5px;">
              目前问题：{{ fix.beforeOrIssue }}
            </p>
            <p style="margin:0;font-size:13.5px;line-height:1.6;color:#1d1d1f;white-space:pre-line;">
              {{ fix.suggestion }}
            </p>
          </div>
        </div>
      </div>

      <!-- 4. 可沉淀的经验卡 & 旧经验更新提醒 -->
      <div v-if="activeDiag.suggestedRules?.length || activeDiag.staleRuleHints?.length" style="display:flex;flex-direction:column;gap:8px;">
        <div class="ios-header-row">
          <h3 class="diag-section-title" style="margin:0;">可沉淀的账号经验卡（点采纳才会记住，下次选题和写稿自动参考）</h3>
          <n-button size="tiny" quaternary @click="wb.openSettings('profile')">管理全部经验卡</n-button>
        </div>

        <n-alert v-for="hint in activeDiag.staleRuleHints || []" :key="hint.ruleId" type="warning" :show-icon="true">
          <template #header>旧经验可能需要调整：{{ hint.ruleText }}</template>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <span>{{ hint.advice }}</span>
            <n-button size="tiny" secondary :disabled="wb.busy.value || !isRuleEnabled(hint.ruleId)" @click="disablePlaybookRule(hint.ruleId)">
              {{ isRuleEnabled(hint.ruleId) ? '先停用这条旧经验' : '已停用' }}
            </n-button>
          </div>
        </n-alert>

        <div class="diag-two-col-grid">
          <div v-for="(item, idx) in activeDiag.suggestedRules || []" :key="idx" class="diag-sub-card diag-rule-card">
            <strong style="font-size:13.5px;color:#1d1d1f;">{{ item.rule }}</strong>
            <p v-if="item.evidence" class="muted-label" style="margin:6px 0 2px;font-size:12px;">依据：{{ item.evidence }}</p>
            <p v-if="item.reason" class="muted-label" style="margin:0 0 10px;font-size:12.5px;color:#3a3a3c;">作用：{{ item.reason }}</p>
            <div style="margin-top:auto;">
              <n-button
                :id="`adopt-rule-${idx}`"
                size="tiny"
                type="primary"
                secondary
                :disabled="wb.busy.value || isRuleAdopted(item.rule)"
                @click="adoptSuggestedRule(item)"
              >
                {{ isRuleAdopted(item.rule) ? '已采纳到经验卡' : '采纳为经验' }}
              </n-button>
            </div>
          </div>
        </div>
      </div>

      <!-- 5. 下篇可直接写的选题建议 -->
      <div v-if="activeDiag.nextTopics?.length" style="display:flex;flex-direction:column;gap:8px;">
        <h3 class="diag-section-title">下篇可直接测试的新选题</h3>
        <div class="topics-grid">
          <div v-for="(topic, idx) in activeDiag.nextTopics" :key="idx" class="diag-sub-card">
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
              <strong style="font-size:14px;line-height:1.4;">{{ topic.title }}</strong>
              <n-tag size="tiny" :type="topic.needsMaterials ? 'warning' : 'success'" :bordered="false" style="flex-shrink:0;">
                {{ topic.needsMaterials ? '建议先补资料' : `关联 ${topic.sourceIds.length} 份资料` }}
              </n-tag>
            </div>
            <p class="muted-label" style="margin:6px 0 4px;color:#1d1d1f;">写法建议：{{ topic.angle }}</p>
            <p class="muted-label" style="margin:0 0 10px;">测试理由：{{ topic.reason }}（预计 {{ topic.estimatedMinutes }} 分钟）</p>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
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
                去待写选题查看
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

async function copyFixText(content) {
  try {
    await navigator.clipboard.writeText(String(content || ''));
    props.wb.showToast('已复制改写建议');
  } catch {
    props.wb.showToast('复制失败，请手动选中复制。', true);
  }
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
  background: rgba(255, 36, 66, 0.035);
  border: 1px solid rgba(255, 36, 66, 0.14);
  border-radius: 12px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.diag-section-title {
  font-size: 14px;
  font-weight: 600;
  margin: 0;
  color: #1d1d1f;
}

.diag-two-col-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: 10px;
}

.diag-fixes-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.topics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: 12px;
}

.diag-sub-card {
  background: #fafafa;
  border: 1px solid rgba(0, 0, 0, 0.07);
  border-radius: 12px;
  padding: 12px 14px;
  min-width: 0;
}

.diag-rule-card {
  display: flex;
  flex-direction: column;
}

@media (max-width: 560px) {
  .diag-two-col-grid,
  .topics-grid {
    grid-template-columns: 1fr;
  }
}
</style>
