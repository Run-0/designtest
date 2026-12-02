<template>
  <section id="page-planning" class="page-shell" aria-labelledby="planning-title">
    <div class="ios-header-row">
      <n-tabs type="segment" :value="'planning'" style="max-width:160px;">
        <n-tab name="planning">待写选题</n-tab>
      </n-tabs>
    </div>

    <div class="ios-card">
      <div class="ios-header-row">
        <h1 id="planning-title" class="ios-page-title" tabindex="-1">当前未发布队列</h1>
        <n-button id="manual-topic-btn" secondary size="small" :disabled="wb.busy.value" @click="toggleManualPanel">
          手动加一条
        </n-button>
      </div>

      <!-- AI 选题工具条 -->
      <div class="ai-suggest-toolbar">
        <div style="flex:1;min-width:240px;">
          <label class="sr-only" for="ai-plan-focus">本轮选题范围陈述（选填）</label>
          <n-input
            v-model:value="focusInput"
            placeholder="可选：想聚焦的专题方向（如：专升本；留空则按人设与全库自动挑）"
            :input-props="{ id: 'ai-plan-focus', maxlength: 200 }"
            :disabled="wb.busy.value"
          />
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
          <label class="sr-only" for="plan-count">生成数量</label>
          <select id="plan-count" v-model.number="planCount" name="count" class="ios-native-select" :disabled="wb.busy.value">
            <option :value="1">1 条</option>
            <option :value="2">2 条</option>
            <option :value="3">3 条</option>
            <option :value="4">4 条</option>
            <option :value="5">5 条</option>
          </select>
          <n-button id="ai-plan-btn" type="primary" size="small" :loading="wb.busy.value" :disabled="wb.busy.value" @click="triggerAiPlan">
            生成选题建议
          </n-button>
        </div>
      </div>

      <p v-if="planError" id="plan-error" class="form-error" role="alert">{{ planError }}</p>

      <!-- 手动加一条 -->
      <div v-if="manualOpen" id="manual-topic-panel" class="ios-inset-panel">
        <div class="ios-header-row">
          <strong>手动添加新选题</strong>
          <n-button id="manual-topic-close" quaternary size="small" @click="closeManualPanel">取消</n-button>
        </div>
        <form id="manual-topic-form" style="display:flex;flex-direction:column;gap:12px;" @submit.prevent="submitManualTopic">
          <div>
            <label for="manual-topic-title" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">选题标题</label>
            <n-input
              v-model:value="manualTitle"
              placeholder="输入你想写的具体标题"
              :input-props="{ id: 'manual-topic-title', required: true, maxlength: 200 }"
              :disabled="wb.busy.value"
            />
          </div>
          <div>
            <label for="manual-topic-angle" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">切入角度或备注（选填）</label>
            <n-input
              v-model:value="manualAngle"
              placeholder="例如：侧重讲清楚解题突破口与易错点"
              :input-props="{ id: 'manual-topic-angle', maxlength: 500 }"
              :disabled="wb.busy.value"
            />
          </div>
          <p v-if="manualError" id="manual-topic-error" class="form-error" role="alert">{{ manualError }}</p>
          <div>
            <n-button id="manual-topic-submit" attr-type="submit" type="primary" size="small" :disabled="wb.busy.value">
              加入待写队列
            </n-button>
          </div>
        </form>
      </div>

      <!-- AI 选题候选框 -->
      <div v-if="candidates.length" id="ai-plan-panel" class="ios-inset-panel">
        <div class="ios-header-row">
          <strong id="ai-plan-summary">{{ planSummary || '智能体推荐选题' }}</strong>
          <n-button id="ai-plan-close" quaternary size="small" @click="closeCandidates">收起</n-button>
        </div>

        <div id="ai-plan-candidates" class="ios-list">
          <div
            v-for="(cand, idx) in candidates"
            :key="idx"
            class="candidate-card"
            :class="{ selected: cand.checked }"
          >
            <div style="display:flex;align-items:center;gap:10px;font-size:15px;font-weight:600;">
              <input :id="'cand-' + idx" v-model="cand.checked" type="checkbox" class="ios-checkbox" />
              <label :for="'cand-' + idx" style="cursor:pointer;">{{ cand.title }}</label>
            </div>
            <p style="font-size:13.5px;color:#48484a;">{{ cand.angle }}</p>
            <p style="font-size:13px;color:#8e8e93;">{{ cand.reason }}</p>
            <div v-if="boundTitlesOf(cand).length" style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:2px;">
              <span class="muted-label">绑定资料：</span>
              <n-tag v-for="t in boundTitlesOf(cand)" :key="t" size="small" round :bordered="false">{{ t }}</n-tag>
            </div>
          </div>
        </div>

        <div class="ios-header-row">
          <span id="ai-plan-selected-count" class="muted-label">已选 {{ selectedCount }} 个选题</span>
          <n-button id="ai-plan-confirm" type="primary" size="small" :disabled="wb.busy.value || selectedCount === 0" @click="confirmAdopt">
            确认采纳
          </n-button>
        </div>
        <p v-if="adoptError" id="ai-plan-error" class="form-error" role="alert">{{ adoptError }}</p>
      </div>

      <!-- 知识库缺口引导卡片 -->
      <div v-if="gap" id="ai-plan-gap-panel" class="ios-inset-panel gap-card" role="region" aria-label="知识库资料缺口引导">
        <div class="ios-header-row">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <n-tag id="ai-plan-gap-badge" type="info" size="small" round>{{ gapBadgeText }}</n-tag>
            <strong id="ai-plan-gap-title">{{ gapTitleText }}</strong>
          </div>
          <n-button id="ai-plan-gap-close" quaternary size="small" @click="gap = null">收起</n-button>
        </div>

        <p id="ai-plan-gap-reason" style="font-size:14px;color:#1d1d1f;line-height:1.65;">{{ gap.reason || '请先在知识库补充相关资料后重试。' }}</p>

        <div v-if="gap.missing?.length" id="ai-plan-gap-missing" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
          <span class="muted-label" style="font-weight:500;">建议补充：</span>
          <n-tag v-for="m in gap.missing" :key="m" size="small" round>{{ m }}</n-tag>
        </div>

        <div v-if="themeTags.length" id="ai-plan-gap-themes" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
          <span class="muted-label" style="font-weight:500;">{{ gap.closestSources?.length ? '最接近的现有资料：' : '当前库内已有方向：' }}</span>
          <n-tag v-for="t in themeTags" :key="t" size="small" round :bordered="false">{{ t }}</n-tag>
        </div>

        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <n-button id="ai-plan-gap-add-source" type="primary" size="small" :disabled="wb.busy.value" @click="goAddSourceFromGap">
            + 去知识库补充资料
          </n-button>
          <n-button v-if="gap.focus" id="ai-plan-gap-clear-focus" secondary size="small" :disabled="wb.busy.value" @click="clearFocusAndRetry">
            清空方向，按现有全库出题
          </n-button>
        </div>
      </div>

      <!-- 状态筛选条 -->
      <div id="status-filters" style="display:flex;flex-wrap:wrap;gap:8px;" role="group" aria-label="按内容状态筛选">
        <button
          v-for="tab in filterTabs"
          :key="tab.value"
          type="button"
          class="filter-pill-btn"
          :class="{ active: filter === tab.value }"
          :disabled="wb.busy.value"
          @click="filter = tab.value"
        >
          <span>{{ tab.label }}</span>
          <span style="opacity:0.75;">{{ tab.count }}</span>
        </button>
      </div>

      <!-- 内容列表 -->
      <div id="content-list" class="ios-list" aria-label="内容任务队列">
        <div v-if="!visibleItems.length" style="padding:36px 16px;text-align:center;">
          <n-empty :description="pendingItems.length ? '当前筛选下没有选题' : '暂无待写选题'">
            <template #extra>
              <n-button size="small" secondary @click="pendingItems.length ? (filter = 'all') : wb.navigate('idea')">
                {{ pendingItems.length ? '查看全部' : '先评估一个新想法' }}
              </n-button>
            </template>
          </n-empty>
        </div>

        <div
          v-for="item in visibleItems"
          :key="item.id"
          class="ios-row list-row is-clickable"
          role="button"
          tabindex="0"
          @click="onRowClick($event, item.id)"
          @keydown.enter.prevent="wb.openItem(item.id)"
          @keydown.space.prevent="wb.openItem(item.id)"
        >
          <div class="ios-row-main">
            <div class="ios-row-title">{{ item.title }}</div>
            <div v-if="item.angle" class="ios-row-desc">{{ item.angle }}</div>
          </div>
          <div class="ios-row-meta">
            <span>第 {{ formatNumber(item.revision) }} 版</span>
            <n-tag size="small" round :type="statusType(item.status)" :bordered="false">{{ statusLabel(item.status) }}</n-tag>
            <button
              type="button"
              class="icon-btn delete-topic-btn"
              title="删除选题"
              :aria-label="'删除选题：' + item.title"
              :disabled="wb.busy.value"
              @click.stop="deleteTopic(item)"
            >
              <AppIcon name="trash" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, computed } from 'vue';
import { NTabs, NTab, NInput, NButton, NTag, NEmpty } from 'naive-ui';
import AppIcon from '../components/AppIcon.vue';
import { STATUS_META } from '../theme.js';
import { formatNumber, sortNewest } from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const focusInput = ref('');
const planCount = ref(3);
const planError = ref('');

const manualOpen = ref(false);
const manualTitle = ref('');
const manualAngle = ref('');
const manualError = ref('');

const candidates = ref([]);
const planSummary = ref('');
const adoptError = ref('');
const gap = ref(null);

const filter = ref('all');

const pendingItems = computed(() => {
  const items = props.wb.state.value?.items || [];
  return sortNewest(items).filter(item => !item.archived && item.status !== 'published');
});

const filterTabs = computed(() => {
  const defs = [
    ['all', '全部'],
    ['idea', '待起草'],
    ['draft', '草稿'],
    ['reviewed', '已检查'],
    ['approved', '待发布'],
  ];
  return defs.map(([value, label]) => ({
    value,
    label,
    count: value === 'all' ? pendingItems.value.length : pendingItems.value.filter(i => i.status === value).length,
  }));
});

const visibleItems = computed(() => pendingItems.value.filter(i => filter.value === 'all' || i.status === filter.value));
const selectedCount = computed(() => candidates.value.filter(c => c.checked).length);

const gapBadgeText = computed(() => {
  const g = gap.value;
  if (!g) return '';
  if (g.gapType === 'empty_library') return '知识库暂无资料';
  if (g.gapType === 'no_local_match') return `已查 ${formatNumber(g.searchedCount || 0)} 份资料 · 0 份命中 · 未消耗模型额度`;
  return `已查 ${formatNumber(g.searchedCount || 0)} 份资料 · 匹配 ${formatNumber(g.matchedCount || 0)} 份（依据不足）`;
});

const gapTitleText = computed(() => {
  const g = gap.value;
  if (!g) return '';
  if (!g.focus) return '当前知识库资料尚不足以规划新选题';
  return g.gapType === 'no_local_match'
    ? `当前知识库暂未收录与「${g.focus}」直接相关的内容`
    : `现有资料中与「${g.focus}」相关的依据不足以出题`;
});

const themeTags = computed(() => {
  const g = gap.value;
  if (!g) return [];
  if (Array.isArray(g.closestSources) && g.closestSources.length) {
    return g.closestSources.map(s => s?.title).filter(Boolean);
  }
  return Array.isArray(g.existingThemes) ? g.existingThemes.filter(Boolean) : [];
});

function statusLabel(status) {
  return (STATUS_META[status] || STATUS_META.idea).label;
}

function statusType(status) {
  return (STATUS_META[status] || STATUS_META.idea).type;
}

function boundTitlesOf(cand) {
  const sources = props.wb.state.value?.sources || [];
  return (cand.sourceIds || []).map(sid => sources.find(s => s.id === sid)?.title).filter(Boolean);
}

function toggleManualPanel() {
  if (props.wb.busy.value) return;
  manualOpen.value = !manualOpen.value;
  if (manualOpen.value) {
    manualError.value = '';
    window.setTimeout(() => document.getElementById('manual-topic-title')?.focus(), 0);
  }
}

function closeManualPanel() {
  manualOpen.value = false;
  manualError.value = '';
}

function submitManualTopic() {
  const title = manualTitle.value.trim();
  const angle = manualAngle.value.trim() || '围绕个人定位与知识库资料展开撰写。';
  const existing = new Set((props.wb.state.value?.items || []).map(i => i.id));
  props.wb.runAction(manualError, async () => {
    if (!title) throw new Error('请填写选题标题。');
    await props.wb.writeState('/api/plan', 'POST', {
      items: [{ title, angle, reason: '创作者手动添加的选题', estimatedMinutes: 40, sourceIds: [] }],
    }, { editorRefresh: true });
    manualTitle.value = '';
    manualAngle.value = '';
    manualOpen.value = false;
    const created = (props.wb.state.value?.items || []).filter(i => !existing.has(i.id));
    if (created.length) {
      props.wb.selectedId.value = created[0].id;
      filter.value = 'all';
      props.wb.syncEditorFromCurrent(true);
    }
    props.wb.showToast('已加入待写队列');
  });
}

function triggerAiPlan() {
  const count = Number(planCount.value) || 3;
  const focus = focusInput.value.trim();
  props.wb.runAction(planError, async () => {
    gap.value = null;
    try {
      const res = await props.wb.request('/api/plan/ai-suggest', { method: 'POST', body: { count, focus } });
      planSummary.value = res.reason || '智能体推荐选题';
      candidates.value = (res.candidates || []).map(c => ({ ...c, checked: true }));
      adoptError.value = '';
      props.wb.showToast(`已生成 ${candidates.value.length} 个建议选题`);
    } catch (error) {
      if (error?.code === 'needs_materials' && error.data?.gap) {
        candidates.value = [];
        gap.value = error.data.gap;
        return;
      }
      throw error;
    } finally {
      void props.wb.loadConnectionStatus();
    }
  });
}

function closeCandidates() {
  candidates.value = [];
  adoptError.value = '';
}

function confirmAdopt() {
  const chosen = candidates.value.filter(c => c.checked).map(({ checked, ...rest }) => rest);
  if (!chosen.length) return;
  const existing = new Set((props.wb.state.value?.items || []).map(i => i.id));
  props.wb.runAction(adoptError, async () => {
    await props.wb.writeState('/api/plan', 'POST', { items: chosen }, { editorRefresh: true });
    candidates.value = [];
    const created = (props.wb.state.value?.items || []).filter(i => !existing.has(i.id));
    if (created.length) {
      props.wb.selectedId.value = created[0].id;
      filter.value = 'all';
      props.wb.syncEditorFromCurrent(true);
    }
    props.wb.showToast(`已采纳 ${created.length} 个选题`);
  });
}

function goAddSourceFromGap() {
  if (props.wb.busy.value) return;
  const gFocus = gap.value?.focus || focusInput.value.trim();
  gap.value = null;
  props.wb.sourcePrefillTitle.value = gFocus ? gFocus.slice(0, 200) : '';
  props.wb.sourceTab.value = 'text';
  props.wb.navigate('sources', { focus: false });
}

function clearFocusAndRetry() {
  if (props.wb.busy.value) return;
  focusInput.value = '';
  gap.value = null;
  triggerAiPlan();
}

function onRowClick(event, id) {
  if (event.target.closest('button')) return;
  props.wb.openItem(id);
}

function deleteTopic(item) {
  if (props.wb.busy.value || item.status === 'published') return;
  if (!window.confirm(`确定删除选题「${item.title}」吗？删除后不可恢复。`)) return;
  props.wb.runAction(planError, async () => {
    await props.wb.writeState(`/api/items/${encodeURIComponent(item.id)}`, 'DELETE', {}, { editorRefresh: true });
    if (props.wb.selectedId.value === item.id) {
      props.wb.selectedId.value = null;
      props.wb.syncEditorFromCurrent(true);
    }
    props.wb.showToast('已删除选题');
  });
}
</script>

<style scoped>
.ai-suggest-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.ios-native-select {
  height: 30px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #ffffff;
  font-size: 13px;
  color: #1d1d1f;
  outline: none;
}

.ios-native-select:focus {
  border-color: #ff2442;
}

.ios-checkbox {
  width: 17px;
  height: 17px;
  accent-color: #ff2442;
  cursor: pointer;
}

.filter-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  background: #f5f5f7;
  color: #48484a;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.16s ease;
}

.filter-pill-btn:hover {
  background: #ebebef;
}

.filter-pill-btn.active {
  background: #1d1d1f;
  color: #ffffff;
  border-color: #1d1d1f;
}
</style>
