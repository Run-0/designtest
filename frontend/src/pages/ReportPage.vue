<template>
  <section id="page-report" class="page-shell" aria-labelledby="report-title">
    <div class="ios-header-row">
      <n-tabs type="segment" :value="'report'" style="max-width:160px;">
        <n-tab name="report">数据复盘</n-tab>
      </n-tabs>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <n-button size="small" quaternary @click="wb.navigate('publish')">查看已发布记录</n-button>
        <n-button id="refresh-report" secondary size="small" :disabled="wb.busy.value || wb.reportLoading.value" @click="wb.loadReport()">
          刷新数据
        </n-button>
      </div>
    </div>

    <!-- 1. 核心统计与全漏斗概览 -->
    <div class="ios-card report-card-guard">
      <h1 id="report-title" class="sr-only" tabindex="-1">数据复盘</h1>

      <div v-if="wb.reportLoading.value" id="report-loading" class="muted-label" role="status">正在读取数据…</div>
      <p v-if="wb.reportError.value" id="report-error" class="form-error" role="alert">{{ wb.reportError.value }}</p>

      <div id="report-stats" class="stat-row">
        <div class="stat-box"><span>已发布</span><strong>{{ rep ? formatNumber(rep.publishedCount) : '—' }}</strong></div>
        <div class="stat-box"><span>总浏览</span><strong>{{ rep ? formatNumber(rep.totals.views) : '—' }}</strong></div>
        <div class="stat-box"><span>总互动</span><strong>{{ rep ? formatNumber(totalInteractions) : '—' }}</strong></div>
        <div class="stat-box"><span>综合互动率</span><strong>{{ rep ? formatRate(rep.interactionRate) : '—' }}</strong></div>
      </div>

      <div id="report-funnel-stats" class="funnel-stat-row">
        <div class="funnel-box">
          <span>累计曝光</span>
          <strong>{{ rep?.funnelTotals?.impressionsCount ? formatNumber(rep.funnelTotals.impressions) : '—' }}</strong>
        </div>
        <div class="funnel-box">
          <span>平均封面点击率</span>
          <strong>{{ rep?.funnelTotals?.ctrMeasuredCount ? formatRate(rep.funnelTotals.avgCoverCtr) : '—' }}</strong>
        </div>
        <div class="funnel-box">
          <span>累计涨粉 / 分享</span>
          <strong>{{ rep?.measuredCount ? `${formatNumber(rep.funnelTotals?.newFollowers ?? 0)} / ${formatNumber(rep.funnelTotals?.shares ?? 0)}` : '—' }}</strong>
        </div>
        <div class="funnel-box">
          <span>平均观看时长</span>
          <strong>{{ rep?.funnelTotals?.watchMeasuredCount ? `${rep.funnelTotals.avgWatchSeconds}s` : '—' }}</strong>
        </div>
      </div>
    </div>

    <!-- 2. 一键文件导入小红书后台数据 -->
    <div id="xhs-import-card" class="ios-card report-card-guard">
      <div class="ios-header-row" style="margin-bottom:8px;">
        <div>
          <h2 style="font-size:15.5px;font-weight:600;margin:0;">导入小红书导出文件</h2>
          <p class="muted-label" style="margin:4px 0 0;">
            上传小红书创作服务平台「导出数据」生成的 .xlsx / .csv 表格文件。支持在预览窗口把改过标题的小红书笔记手动对齐到工作台已发布内容（下次自动识别），仅本机解析，不保存平台 Cookie。
          </p>
        </div>
      </div>

      <div
        id="xhs-import-dropzone"
        class="import-drop-zone"
        :class="{ 'is-dragover': importDragOver }"
        @dragover.prevent="importDragOver = true"
        @dragleave.prevent="importDragOver = false"
        @drop.prevent="onImportDrop"
      >
        <input
          id="xhs-import-file-input"
          ref="metricsFileInput"
          type="file"
          accept=".xlsx,.csv,.tsv,.txt"
          style="display:none;"
          @change="onMetricsFilePicked"
        />
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;flex-wrap:wrap;">
          <div>
            <p style="margin:0 0 4px;font-size:13.5px;font-weight:500;">拖放文件到此区域，或点击选择导出表格</p>
            <p class="muted-label" style="margin:0;">支持 2 MB 以内的 .xlsx / .csv 文件；解析后先弹窗核对与对齐再保存</p>
          </div>
          <n-button id="xhs-import-file-btn" type="primary" secondary size="small" :disabled="wb.busy.value || previewLoading" @click="triggerMetricsFile">
            {{ previewLoading ? '正在解析…' : '上传导出文件 (.xlsx / .csv)' }}
          </n-button>
        </div>
      </div>

      <p v-if="importError" id="xhs-import-error" class="form-error" role="alert" style="margin-top:10px;">{{ importError }}</p>
    </div>

    <!-- 3. 全漏斗表现明细与统计提示 -->
    <div class="ios-card report-card-guard">
      <div class="ios-header-row" style="margin-bottom:8px;">
        <h2 style="font-size:15.5px;font-weight:600;margin:0;">内容表现明细</h2>
        <span class="muted-label">已录入 {{ rep ? formatNumber(rep.measuredCount) : 0 }} / {{ rep ? formatNumber(rep.publishedCount) : 0 }} 篇</span>
      </div>

      <div v-if="rep?.best" id="best-item" class="ios-inset-panel" style="gap:4px;margin-bottom:10px;">
        <strong>当前表现参考：{{ rep.best.title }}</strong>
        <p class="muted-label" style="margin:0;">
          浏览 {{ formatNumber(rep.best.views) }} · 互动 {{ formatNumber(rep.best.interactions) }} · 互动率 {{ formatRate(rep.best.rate) }}
        </p>
      </div>

      <ul v-if="rep?.recommendations?.length" id="recommendations" style="padding-left:18px;font-size:13.5px;color:#48484a;line-height:1.65;margin:0 0 12px;">
        <li v-for="(msg, idx) in rep.recommendations" :key="idx">{{ msg }}</li>
      </ul>

      <div class="table-scroll">
        <table class="ios-table funnel-table">
          <thead>
            <tr>
              <th scope="col">内容（点击查看原稿）</th>
              <th scope="col">体裁/来源</th>
              <th scope="col">曝光</th>
              <th scope="col">浏览</th>
              <th scope="col">封面点击率</th>
              <th scope="col">点赞</th>
              <th scope="col">评论</th>
              <th scope="col">收藏</th>
              <th scope="col">涨粉/分享</th>
              <th scope="col">时长</th>
              <th scope="col">互动率</th>
            </tr>
          </thead>
          <tbody id="report-rows">
            <tr v-if="!rep || !rep.rows?.length">
              <td colspan="11" class="muted-label">{{ rep ? '尚未导入小红书数据，请先上传 .xlsx / .csv 导出文件' : '暂无指标记录' }}</td>
            </tr>
            <tr v-for="row in rep?.rows || []" v-else :key="row.id">
              <td>
                <button type="button" class="table-link-btn" @click="wb.openItem(row.id, { allowPublished: true })">
                  {{ row.publishedTitle || row.title }}
                </button>
                <div v-if="row.publishedTitle && row.publishedTitle !== row.title" class="muted-label" style="font-size:11.5px;">
                  原草稿：{{ row.title }}
                </div>
              </td>
              <td class="muted-label" style="white-space:nowrap;">
                {{ [row.noteFormat, row.externalRecord ? '外部导入' : '工作台'].filter(Boolean).join(' · ') }}
              </td>
              <td>{{ row.impressions !== null ? formatNumber(row.impressions) : '—' }}</td>
              <td>{{ formatNumber(row.views) }}</td>
              <td>{{ row.coverCtr !== null ? formatRate(row.coverCtr) : '—' }}</td>
              <td>{{ formatNumber(row.likes) }}</td>
              <td>{{ formatNumber(row.comments) }}</td>
              <td>{{ formatNumber(row.saves) }}</td>
              <td>{{ formatNumber(row.newFollowers ?? 0) }} / {{ formatNumber(row.shares ?? 0) }}</td>
              <td>{{ row.avgWatchSeconds !== null ? `${row.avgWatchSeconds}s` : '—' }}</td>
              <td>{{ formatRate(row.rate) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 4. AI 漏斗复盘诊断与下篇实验选题 -->
    <div id="ai-diagnose-card" class="ios-card report-card-guard">
      <div class="ios-header-row" style="margin-bottom:10px;">
        <div>
          <h2 style="font-size:15.5px;font-weight:600;margin:0;">AI 漏斗复盘诊断与下篇选题建议</h2>
          <p class="muted-label" style="margin:4px 0 0;">
            结合真实曝光、封面点击率、观看时长、互动转化与知识库素材，分析当前卡点并生成 2–3 个可加入计划的测试选题。
          </p>
        </div>
        <ModelSelector id="diagnose-model-selector" :wb="wb" />
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;">
        <label for="xhs-trend-hint" style="font-size:13px;font-weight:500;">
          外部热点 / 爆款标题钩子参考（选填）
        </label>
        <textarea
          id="xhs-trend-hint"
          v-model="trendHint"
          class="ios-textarea"
          rows="2"
          maxlength="1200"
          placeholder="例如粘贴同类高赞标题句式或热点话题方向（选填，最多 1200 字）；不填则完全基于你自己的历史数据和知识库诊断。"
          :disabled="wb.busy.value || diagnoseLoading"
        ></textarea>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <n-button
            id="run-ai-diagnose-btn"
            type="primary"
            size="small"
            :disabled="wb.busy.value || diagnoseLoading || !rep?.measuredCount || !aiReady"
            @click="runAiDiagnosis"
          >
            {{ diagnoseLoading ? 'AI 正在复盘诊断…' : '运行 AI 漏斗诊断' }}
          </n-button>
          <span v-if="!rep?.measuredCount" class="muted-label">需先导入至少 1 条已发布数据</span>
          <span v-else-if="!aiReady" id="ai-diagnose-status-hint" class="muted-label" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>{{ aiDisabledHint }}</span>
            <n-button id="report-refresh-ai-status" text size="tiny" type="primary" :disabled="wb.busy.value" @click="wb.loadConnectionStatus()">刷新状态</n-button>
          </span>
        </div>
      </div>

      <p v-if="diagnoseError" id="ai-diagnose-error" class="form-error" role="alert" style="margin-top:10px;">{{ diagnoseError }}</p>

      <div v-if="diagnoseResult" id="ai-diagnose-result" style="display:flex;flex-direction:column;gap:12px;margin-top:14px;">
        <n-alert type="info" :show-icon="true" title="样本与统计边界说明">
          {{ diagnoseResult.sampleCaveat }}
        </n-alert>

        <div class="ios-inset-panel" style="gap:6px;">
          <strong style="font-size:14px;">诊断总评：{{ diagnoseResult.headlineDiagnosis }}</strong>
          <p v-if="diagnoseResult.trendHookNotes" class="muted-label" style="margin:0;">
            热点参考改写建议：{{ diagnoseResult.trendHookNotes }}
          </p>
        </div>

        <div class="findings-grid">
          <div v-for="(finding, idx) in diagnoseResult.funnelFindings" :key="idx" class="finding-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <strong style="font-size:13.5px;">{{ finding.stage }}</strong>
              <n-tag size="tiny" :type="findingTagType(finding.level)" :bordered="false">
                {{ findingLabel(finding.level) }}
              </n-tag>
            </div>
            <p class="muted-label" style="margin:0;color:#3a3a3c;">{{ finding.message }}</p>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <h3 style="font-size:14px;font-weight:600;margin:4px 0 0;">下篇测试选题建议（可直接加入「待写选题」）</h3>
          <div class="topics-grid">
            <div v-for="(topic, idx) in diagnoseResult.nextTopics" :key="idx" class="topic-card">
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
                <strong style="font-size:14px;line-height:1.4;">{{ topic.title }}</strong>
                <n-tag size="tiny" :type="topic.needsMaterials ? 'warning' : 'success'" :bordered="false" style="flex-shrink:0;">
                  {{ topic.needsMaterials ? '建议先补资料' : `关联 ${topic.sourceIds.length} 份资料` }}
                </n-tag>
              </div>
              <p class="muted-label" style="margin:6px 0 4px;color:#1d1d1f;">切入角度：{{ topic.angle }}</p>
              <p class="muted-label" style="margin:0 0 10px;">试验依据：{{ topic.reason }}（预计 {{ topic.estimatedMinutes }} 分钟）</p>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <n-button
                  :id="`adopt-diag-topic-${idx}`"
                  size="tiny"
                  type="primary"
                  secondary
                  :disabled="wb.busy.value || adoptedTopicIndexes.includes(idx)"
                  @click="adoptDiagnosedTopic(topic, idx)"
                >
                  {{ adoptedTopicIndexes.includes(idx) ? '已加入待写选题' : '加入待写选题' }}
                </n-button>
                <n-button
                  v-if="adoptedTopicIndexes.includes(idx)"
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
    </div>

    <!-- 5. 文件导入预览与手动对齐弹窗 -->
    <n-modal
      v-model:show="importPreviewOpen"
      preset="card"
      title="核对并对齐小红书导出数据"
      style="width:min(980px, 95vw);"
      :mask-closable="!wb.busy.value"
    >
      <div id="xhs-import-preview-body" style="display:flex;flex-direction:column;gap:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span class="muted-label">
            共解析 {{ previewSummary.total }} 条 · 对齐已有已发布 {{ previewSummary.matchedPublished }} 条 · 新增外部记录 {{ previewSummary.selectedExternal }} 条
          </span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <n-button size="tiny" secondary @click="toggleAllExternal(true)">全选未匹配外部记录</n-button>
            <n-button size="tiny" quaternary @click="toggleAllExternal(false)">取消外部新增</n-button>
          </div>
        </div>

        <div class="table-scroll" style="max-height:54vh;overflow-y:auto;">
          <table class="ios-table">
            <thead>
              <tr>
                <th scope="col" style="width:54px;">行/选</th>
                <th scope="col">小红书标题与发布时间</th>
                <th scope="col">曝光 / 观看 / 互动</th>
                <th scope="col" style="min-width:270px;">关联工作台笔记（含已发布 / 待发布）</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(row, idx) in previewRows"
                :key="idx"
                :class="{ 'preview-row-conflict': conflictRowPeers(idx).length > 0 }"
              >
                <td style="white-space:nowrap;">
                  <div style="display:flex;align-items:center;gap:6px;">
                    <n-checkbox v-model:checked="row.checked" />
                    <span class="muted-label" style="font-size:12px;">#{{ idx + 1 }}</span>
                  </div>
                </td>
                <td>
                  <div style="font-weight:500;">{{ row.title }}</div>
                  <div class="muted-label" style="font-size:12px;">
                    {{ row.publishedAt ? formatDate(row.publishedAt) : '时间未标明' }}
                    <span v-if="row.noteFormat"> · {{ row.noteFormat }}</span>
                  </div>
                </td>
                <td style="white-space:nowrap;">
                  <div>曝光 {{ row.impressions !== null ? formatNumber(row.impressions) : '—' }} · 观看 {{ formatNumber(row.views) }} · 点击 {{ row.coverCtr !== null ? formatRate(row.coverCtr) : '—' }}</div>
                  <div class="muted-label" style="font-size:12px;">
                    赞{{ row.likes }} · 评{{ row.comments }} · 藏{{ row.saves }} · 粉{{ row.newFollowers ?? 0 }} · {{ row.avgWatchSeconds !== null ? `${row.avgWatchSeconds}s` : '—' }}
                  </div>
                </td>
                <td>
                  <n-select
                    size="small"
                    filterable
                    :status="conflictRowPeers(idx).length > 0 ? 'error' : undefined"
                    :value="row.selectedTargetId"
                    :options="alignmentOptionsForRow(idx)"
                    :consistent-menu-width="false"
                    :disabled="wb.busy.value"
                    @update:value="val => onAlignmentChange(row, val)"
                  />
                  <div class="muted-label" style="font-size:11.5px;margin-top:4px;display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                    <n-tag v-if="conflictRowPeers(idx).length > 0" size="tiny" type="error" :bordered="false">
                      与第 {{ conflictRowPeers(idx).join('、') }} 行选重，请改选或取消勾选
                    </n-tag>
                    <template v-else-if="row.selectedTargetId !== '__external__'">
                      <n-tag size="tiny" type="success" :bordered="false">
                        {{ autoMatchLabel(row) }}
                      </n-tag>
                      <span v-if="willRememberAlias(row)">保存时记住此小红书标题别名</span>
                    </template>
                    <template v-else-if="row.matchedItemId && !['published', 'approved'].includes(row.matchedItemStatus)">
                      <span>命中未审核确认草稿「{{ row.matchedItemTitle }}」，需先确认入待发布，当前按外部记录处理</span>
                    </template>
                    <template v-else>
                      <span>未匹配工作台已发布或待发布记录，可直接存为外部历史</span>
                    </template>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:4px;">
          <div style="flex:1;min-width:200px;">
            <p v-if="duplicateTargetWarning" class="form-error" role="alert" style="margin:0;padding:6px 10px;font-size:12.5px;">
              {{ duplicateTargetWarning }}
            </p>
          </div>
          <div style="display:flex;gap:10px;">
            <n-button size="small" secondary :disabled="wb.busy.value" @click="importPreviewOpen = false">取消</n-button>
            <n-button
              id="confirm-import-apply-btn"
              size="small"
              type="primary"
              :disabled="wb.busy.value || previewSelectedCount === 0 || Boolean(duplicateTargetWarning)"
              @click="confirmApplyImport"
            >
              确认导入 ({{ previewSelectedCount }} 条)
            </n-button>
          </div>
        </div>
      </div>
    </n-modal>
  </section>
</template>

<script setup>
import { ref, computed } from 'vue';
import { NTabs, NTab, NButton, NSelect, NTag, NModal, NCheckbox, NAlert } from 'naive-ui';
import ModelSelector from '../components/ModelSelector.vue';
import {
  formatDate,
  formatNumber,
  formatRate,
  arrayBufferToBase64,
} from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

// 文件批量导入状态
const metricsFileInput = ref(null);
const importDragOver = ref(false);
const previewLoading = ref(false);
const importError = ref('');
const importPreviewOpen = ref(false);
const previewSourceKind = ref('xiaohongshu_export');
const previewRows = ref([]);

// AI 漏斗复盘诊断状态
const trendHint = ref('');
const diagnoseLoading = ref(false);
const diagnoseError = ref('');
const diagnoseResult = ref(null);
const adoptedTopicIndexes = ref([]);

const rep = computed(() => props.wb.report.value);
const totalInteractions = computed(() => {
  const t = rep.value?.totals;
  return t ? t.likes + t.comments + t.saves : 0;
});

const aiReady = computed(() => Boolean(props.wb.connectionView.value?.canGenerateDraft));
const aiDisabledHint = computed(() => {
  const msg = props.wb.connectionView.value?.reason;
  return msg || '需先在设置中配置可用 AI 模型才可运行复盘诊断。';
});

const alignableWorkbenchItems = computed(() => {
  return (props.wb.state.value?.items || []).filter(item => ['published', 'approved'].includes(item.status) && !item.archived);
});

function alignmentOptionsForRow(rowIdx) {
  const occupiedBy = new Map();
  previewRows.value.forEach((other, idx) => {
    if (idx !== rowIdx && other.checked && other.selectedTargetId !== '__external__') {
      if (!occupiedBy.has(other.selectedTargetId)) {
        occupiedBy.set(other.selectedTargetId, idx + 1);
      }
    }
  });

  return [
    { label: '➕ 新增为外部复盘记录（仅数据表）', value: '__external__' },
    ...alignableWorkbenchItems.value.map(item => {
      const hasAlias = Boolean(item.publishedTitle && item.publishedTitle !== item.title);
      const baseLabel = hasAlias
        ? `${item.publishedTitle}（原草稿：${item.title}）`
        : item.title;
      let cleanLabel = baseLabel;
      if (item.externalRecord) cleanLabel = `${baseLabel} [外部导入]`;
      else if (item.status === 'approved') cleanLabel = `${baseLabel} [待发布]`;
      const holderRow = occupiedBy.get(item.id);
      return {
        label: holderRow ? `${cleanLabel}（第 ${holderRow} 行已选）` : cleanLabel,
        value: item.id,
        disabled: Boolean(holderRow),
      };
    }),
  ];
}

const previewSummary = computed(() => {
  const rows = previewRows.value;
  return {
    total: rows.length,
    matchedPublished: rows.filter(r => r.checked && r.selectedTargetId !== '__external__').length,
    selectedExternal: rows.filter(r => r.checked && r.selectedTargetId === '__external__').length,
  };
});

const previewSelectedCount = computed(() => previewRows.value.filter(r => r.checked).length);

const targetRowGroups = computed(() => {
  const groups = new Map();
  previewRows.value.forEach((r, idx) => {
    if (!r.checked || r.selectedTargetId === '__external__') return;
    if (!groups.has(r.selectedTargetId)) groups.set(r.selectedTargetId, []);
    groups.get(r.selectedTargetId).push(idx);
  });
  return groups;
});

function conflictRowPeers(rowIdx) {
  const row = previewRows.value[rowIdx];
  if (!row || !row.checked || row.selectedTargetId === '__external__') return [];
  const group = targetRowGroups.value.get(row.selectedTargetId) || [];
  if (group.length <= 1) return [];
  return group.filter(i => i !== rowIdx).map(i => i + 1);
}

const duplicateTargetWarning = computed(() => {
  for (const [targetId, group] of targetRowGroups.value.entries()) {
    if (group.length > 1) {
      const target = alignableWorkbenchItems.value.find(i => i.id === targetId);
      const rowLabels = group.map(i => `第 ${i + 1} 行`).join('与');
      return `${rowLabels}选择了同一篇笔记「${target?.publishedTitle || target?.title || targetId}」，请修改其中一行。`;
    }
  }
  return '';
});

function autoMatchLabel(row) {
  const target = alignableWorkbenchItems.value.find(i => i.id === row.selectedTargetId);
  if (target?.status === 'approved') {
    return '待发布 · 导入将自动标为已发布';
  }
  if (row.selectedTargetId === row.matchedItemId && row.matchedItemStatus === 'published') {
    if (row.matchType === 'exact') {
      return row.matchedVia === 'publishedTitle' ? '按发布标题精确匹配' : '精确匹配';
    }
    return `模糊匹配 ${row.similarity}%`;
  }
  return '手动对齐';
}

function willRememberAlias(row) {
  if (row.selectedTargetId === '__external__') return false;
  const target = alignableWorkbenchItems.value.find(i => i.id === row.selectedTargetId);
  if (!target || target.externalRecord) return false;
  return row.title !== target.title && row.title !== target.publishedTitle;
}

function onAlignmentChange(row, val) {
  row.selectedTargetId = val;
  row.checked = true;
}

function triggerMetricsFile() {
  if (!props.wb.busy.value && !previewLoading.value) {
    metricsFileInput.value?.click();
  }
}

function onMetricsFilePicked(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) runFilePreviewRequest(file);
}

function onImportDrop(e) {
  importDragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) runFilePreviewRequest(file);
}

async function runFilePreviewRequest(file) {
  if (!file || previewLoading.value || props.wb.busy.value) return;
  importError.value = '';
  previewLoading.value = true;
  try {
    if (file.size > 2 * 1024 * 1024) {
      throw new Error('表格文件超过 2 MB 上限，请拆分后再导入。');
    }
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['xlsx', 'csv', 'tsv', 'txt'].includes(ext)) {
      throw new Error('仅支持 .xlsx、.csv（或 .tsv/.txt）导出表格文件。');
    }
    const base64 = arrayBufferToBase64(await file.arrayBuffer());
    const res = await props.wb.request('/api/report/import-preview', {
      method: 'POST',
      body: { fileName: file.name, base64 },
    });
    previewSourceKind.value = res.sourceKind || 'xiaohongshu_export';
    previewRows.value = (res.rows || []).map(row => {
      const autoMatched = Boolean(row.matchedItemId && ['published', 'approved'].includes(row.matchedItemStatus));
      return {
        ...row,
        selectedTargetId: autoMatched ? row.matchedItemId : '__external__',
        checked: true,
      };
    });
    importPreviewOpen.value = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '解析小红书表格失败。';
    importError.value = msg;
    props.wb.showToast(msg, true);
  } finally {
    previewLoading.value = false;
  }
}

function toggleAllExternal(checked) {
  for (const row of previewRows.value) {
    if (row.selectedTargetId === '__external__') {
      row.checked = checked;
    }
  }
}

function confirmApplyImport() {
  if (duplicateTargetWarning.value) return;
  const selected = previewRows.value.filter(r => r.checked);
  if (!selected.length) return;
  props.wb.runAction(importError, async () => {
    const updates = [];
    const createExternal = [];
    for (const row of selected) {
      const metricsFields = {
        views: row.views,
        likes: row.likes,
        comments: row.comments,
        saves: row.saves,
        impressions: row.impressions,
        coverCtr: row.coverCtr,
        shares: row.shares,
        newFollowers: row.newFollowers,
        avgWatchSeconds: row.avgWatchSeconds,
        danmaku: row.danmaku,
        noteFormat: row.noteFormat || '',
      };
      if (row.selectedTargetId && row.selectedTargetId !== '__external__') {
        updates.push({
          itemId: row.selectedTargetId,
          title: row.title,
          publishedAt: row.publishedAt,
          bindPublishedTitle: willRememberAlias(row),
          ...metricsFields,
        });
      } else {
        createExternal.push({
          title: row.title,
          publishedAt: row.publishedAt,
          ...metricsFields,
        });
      }
    }

    await props.wb.writeState('/api/report/import-apply', 'POST', {
      sourceKind: previewSourceKind.value,
      updates,
      createExternal,
    });
    importPreviewOpen.value = false;
    props.wb.invalidateReport();
    await props.wb.loadReport();
    props.wb.showToast(`已导入：对齐更新 ${updates.length} 条，新增外部复盘记录 ${createExternal.length} 条`);
  });
}

function findingTagType(level) {
  if (level === 'strength') return 'success';
  if (level === 'bottleneck') return 'warning';
  return 'default';
}

function findingLabel(level) {
  if (level === 'strength') return '优势环节';
  if (level === 'bottleneck') return '优化卡点';
  return '样本/字段缺失';
}

async function runAiDiagnosis() {
  if (diagnoseLoading.value || props.wb.busy.value) return;
  diagnoseError.value = '';
  diagnoseLoading.value = true;
  try {
    const res = await props.wb.request('/api/report/ai-diagnose', {
      method: 'POST',
      body: {
        trendHint: trendHint.value,
      },
    });
    diagnoseResult.value = res;
    adoptedTopicIndexes.value = [];
    props.wb.loadConnectionStatus();
    props.wb.showToast('AI 漏斗复盘诊断已完成');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI 复盘诊断未能完成。';
    diagnoseError.value = msg;
    props.wb.showToast(msg, true);
  } finally {
    diagnoseLoading.value = false;
  }
}

function adoptDiagnosedTopic(topic, idx) {
  if (props.wb.busy.value || adoptedTopicIndexes.value.includes(idx)) return;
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
    adoptedTopicIndexes.value = [...adoptedTopicIndexes.value, idx];
    props.wb.showToast(`已将「${topic.title}」加入待写选题`);
  });
}
</script>

<style scoped>
.report-card-guard {
  min-width: 0;
  overflow-x: hidden;
}

.funnel-stat-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}

.funnel-box {
  background: rgba(255, 36, 66, 0.035);
  border: 1px solid rgba(255, 36, 66, 0.1);
  border-radius: 12px;
  padding: 10px 14px;
}

.funnel-box span {
  display: block;
  font-size: 12px;
  color: #6e6e73;
  margin-bottom: 2px;
}

.funnel-box strong {
  font-size: 17px;
  font-weight: 600;
  color: #1d1d1f;
}

.import-drop-zone {
  border: 1.5px dashed rgba(0, 0, 0, 0.16);
  border-radius: 12px;
  padding: 16px;
  background: #fafafa;
  display: flex;
  align-items: center;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.import-drop-zone.is-dragover {
  border-color: #ff2442;
  background: rgba(255, 36, 66, 0.05);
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

.findings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}

.finding-card,
.topic-card {
  background: #fafafa;
  border: 1px solid rgba(0, 0, 0, 0.07);
  border-radius: 12px;
  padding: 12px 14px;
}

.topics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 12px;
}

.funnel-table {
  min-width: 780px;
}

.table-link-btn {
  border: none;
  background: transparent;
  padding: 0;
  color: #ff2442;
  font-weight: 500;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

.table-link-btn:hover {
  text-decoration: underline;
}

.preview-row-conflict td {
  background: rgba(255, 36, 66, 0.045);
}

@media (max-width: 820px) {
  .funnel-stat-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 560px) {
  .funnel-stat-row,
  .findings-grid,
  .topics-grid {
    grid-template-columns: 1fr;
  }
}
</style>
