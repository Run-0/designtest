<template>
  <section id="page-sources" class="page-shell" aria-labelledby="sources-title">
    <div class="ios-header-row">
      <div class="ios-segmented" role="tablist">
        <button
          type="button"
          class="ios-seg-btn"
          :class="{ active: wb.sourceTab.value === 'all' }"
          data-source-tab="all"
          :disabled="wb.busy.value"
          @click="wb.sourceTab.value = 'all'"
        >
          全部资料
        </button>
        <button
          type="button"
          class="ios-seg-btn"
          :class="{ active: wb.sourceTab.value === 'text' }"
          data-source-tab="text"
          :disabled="wb.busy.value"
          @click="wb.sourceTab.value = 'text'"
        >
          新建文字资料
        </button>
        <button
          type="button"
          class="ios-seg-btn"
          :class="{ active: wb.sourceTab.value === 'subtitle' }"
          data-source-tab="subtitle"
          :disabled="wb.busy.value"
          @click="wb.sourceTab.value = 'subtitle'"
        >
          导入视频字幕
        </button>
      </div>
      <span id="source-total" class="muted-label">{{ allSources.length }} 份资料</span>
    </div>

    <div class="ios-card">
      <h1 id="sources-title" class="sr-only" tabindex="-1">知识库</h1>

      <!-- 页签 1：全部资料 -->
      <div v-show="wb.sourceTab.value === 'all'" id="source-tab-all" style="display:flex;flex-direction:column;gap:14px;">
        <div id="source-filter-pills" style="display:flex;flex-wrap:wrap;gap:8px;">
          <button
            v-for="pill in sourceFilterDefs"
            :key="pill.value"
            type="button"
            class="filter-pill-btn"
            :class="{ active: sourceFilter === pill.value }"
            :data-source-filter="pill.value"
            @click="sourceFilter = pill.value"
          >
            {{ pill.label }}
          </button>
        </div>

        <p v-if="sourceListError" id="source-list-error" class="form-error" role="alert">{{ sourceListError }}</p>

        <div id="source-list" class="ios-list">
          <div v-if="!filteredSources.length" style="padding:36px 16px;text-align:center;">
            <n-empty description="当前分类暂无资料">
              <template #extra>
                <n-button size="small" secondary @click="wb.sourceTab.value = 'text'">新建文字资料</n-button>
              </template>
            </n-empty>
          </div>

          <article v-for="source in filteredSources" :key="source.id" class="ios-row-col source-card">
            <div class="ios-header-row">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
                <n-tag size="small" round :type="badgeOf(source).tagType" :class="badgeOf(source).extraClass" :bordered="false">
                  {{ badgeOf(source).label }}
                </n-tag>
                <strong class="ios-row-title">{{ source.title }}</strong>
              </div>
              <button
                type="button"
                class="icon-btn"
                :aria-label="'删除资料：' + source.title"
                :title="usedCountOf(source.id) ? '已被内容引用，不能删除' : '删除资料'"
                :disabled="wb.busy.value || usedCountOf(source.id) > 0"
                @click="deleteSource(source)"
              >
                <AppIcon name="trash" />
              </button>
            </div>

            <p class="ios-row-desc">{{ previewContent(source.content) }}</p>

            <details v-if="String(source.content || '').length > 220" class="source-expand">
              <summary style="cursor:pointer;font-size:12.5px;color:#ff2442;">展开全文</summary>
              <p style="margin-top:8px;font-size:13.5px;color:#48484a;white-space:pre-wrap;line-height:1.7;">{{ source.content }}</p>
            </details>

            <div class="ios-row-meta">
              <a
                v-if="safeUrl(source.url)"
                :href="safeUrl(source.url)"
                class="muted-link"
                target="_blank"
                rel="noopener noreferrer"
                referrerpolicy="no-referrer"
              >来源链接</a>
              <span>{{ usedCountOf(source.id) ? `被引用 ${usedCountOf(source.id)} 次` : '未被引用' }}</span>
              <span>{{ formatDate(source.createdAt) }}</span>
            </div>
          </article>
        </div>
      </div>

      <!-- 页签 2：新建文字资料 -->
      <div v-show="wb.sourceTab.value === 'text'" id="source-tab-text" style="display:flex;flex-direction:column;gap:14px;">
        <div
          id="source-upload-box"
          class="dropzone"
          :class="{ 'drag-over': textDragOver }"
          @click="triggerDocPick"
          @dragover.prevent="textDragOver = true"
          @dragleave="textDragOver = false"
          @drop.prevent="onDocDrop"
        >
          <input ref="docFileInput" id="source-file-input" type="file" accept=".txt,.md,.markdown,.docx,.pdf,.png,.jpg,.jpeg,.webp" class="sr-only" @change="onDocPicked" />
          <strong>点击或拖入 .txt / .md / .docx / .pdf 文档，或拍照题图（.png / .jpg）</strong>
          <span>电子文档与纯文字 PDF 免费本地秒抽；扫描件、数学公式卷或拍照题图支持 AI 识图提取</span>
        </div>

        <!-- PDF 导入配置条（拖入 .pdf 后展开） -->
        <div v-if="pdfSession" id="pdf-import-panel" class="ios-inset-panel pdf-import-panel">
          <div class="ios-header-row" style="gap:8px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:13.5px;color:#1d1d1f;">{{ pdfSession.fileName }}</strong>
              <span class="muted-label" style="font-size:12px;">共 {{ pdfSession.totalPages }} 页</span>
              <n-tag size="tiny" round :bordered="false" :type="pdfSession.likelyScanned ? 'warning' : 'success'">
                {{ pdfSession.likelyScanned ? '检测到疑似扫描件/公式图，建议用 AI 识图' : '文字层完整，可直接免费抽字' }}
              </n-tag>
            </div>
            <n-button id="cancel-pdf-import-btn" quaternary size="tiny" :disabled="pdfBusy" @click="clearPdfSession">取消</n-button>
          </div>

          <div class="pdf-controls-row">
            <div class="ios-segmented" role="group" aria-label="PDF 提取模式">
              <button
                id="pdf-mode-text"
                type="button"
                class="ios-seg-btn"
                :class="{ active: pdfMode === 'text' }"
                :disabled="pdfBusy"
                @click="pdfMode = 'text'"
              >
                免费提取文字
              </button>
              <button
                id="pdf-mode-ocr"
                type="button"
                class="ios-seg-btn"
                :class="{ active: pdfMode === 'ocr' }"
                :disabled="pdfBusy"
                @click="pdfMode = 'ocr'"
              >
                AI 识图（保留公式/扫描件）
              </button>
            </div>

            <div style="display:flex;align-items:center;gap:6px;">
              <label for="pdf-page-range" class="muted-label" style="font-size:12.5px;white-space:nowrap;">页码范围</label>
              <n-input
                v-model:value="pdfPageRange"
                size="small"
                style="width:110px;"
                placeholder="例如 1-5"
                :input-props="{ id: 'pdf-page-range' }"
                :disabled="pdfBusy"
              />
            </div>

            <ModelSelector v-if="pdfMode === 'ocr'" id="sources-pdf-model-selector" :wb="wb" />

            <n-button
              id="run-pdf-import-btn"
              type="primary"
              size="small"
              :loading="pdfBusy"
              :disabled="pdfBusy || wb.busy.value || (pdfMode === 'ocr' && (!aiReady || wb.aiTask.active))"
              @click="runPdfExtraction"
            >
              {{ pdfMode === 'ocr' ? '开始 AI 识图' : '免费提取文字' }}
            </n-button>
          </div>

          <p class="muted-label" style="margin:0;font-size:12px;">
            {{ pdfMode === 'ocr'
              ? 'AI 识图单次最多 5 页（单图 ≤ 1.5 MB，走每日防刷护栏）；请选用支持看图的模型（如智谱 GLM-4V、通义千问 VL、硅基流动视觉模型或 Gemini）。'
              : '纯本地 0 费用解析（单次最多 50 页），如提取出数学公式乱码，可切到「AI 识图」重新识别对应页码。' }}
          </p>
        </div>

        <!-- 单张拍照题图识图确认条（拖入 .png/.jpg/.webp 后展开） -->
        <div v-if="pendingImage" id="image-ocr-panel" class="ios-inset-panel pdf-import-panel">
          <div class="ios-header-row" style="gap:10px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <img :src="pendingImage.previewUrl" alt="待识图预览" class="ocr-thumb" />
              <div style="min-width:0;">
                <strong style="display:block;font-size:13.5px;color:#1d1d1f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  {{ pendingImage.fileName }}
                </strong>
                <span class="muted-label" style="font-size:12px;">选择支持看图的模型后点击识别，结果将回填下方供核对</span>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <ModelSelector id="sources-image-model-selector" :wb="wb" />
              <n-button
                id="run-image-ocr-btn"
                type="primary"
                size="small"
                :loading="pdfBusy"
                :disabled="pdfBusy || wb.busy.value || !aiReady || wb.aiTask.active"
                @click="runSingleImageOcr"
              >
                开始 AI 识图
              </n-button>
              <n-button id="cancel-image-ocr-btn" quaternary size="tiny" :disabled="pdfBusy" @click="clearPendingImage">取消</n-button>
            </div>
          </div>
        </div>

        <AiThinkingCard
          v-if="(wb.aiTask.active && wb.aiTask.page === 'sources') || (pdfBusy && ocrProgressText)"
          label="图片/PDF 识图"
          :status-text="ocrProgressText"
          :elapsed-sec="wb.aiTask.active && wb.aiTask.page === 'sources' ? wb.aiTask.elapsedSec : 0"
          compact
        />

        <n-alert v-if="importWarning" id="source-import-warning" type="warning" :bordered="false" role="status">
          {{ importWarning }}
        </n-alert>

        <form id="source-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitTextSource">
          <div>
            <label for="source-text-title" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">资料标题</label>
            <n-input
              v-model:value="textTitle"
              placeholder="例如：某款工具的官方功能说明"
              :input-props="{ id: 'source-text-title', name: 'title', required: true, maxlength: 200 }"
              :disabled="wb.busy.value"
            />
          </div>

          <div>
            <div class="ios-header-row" style="margin-bottom:4px;">
              <label for="source-text-content" style="font-size:13px;font-weight:500;">资料正文</label>
              <span id="source-text-count" class="muted-label" :style="{ color: textContentLen > 20000 ? '#ff2442' : '' }">
                {{ formatNumber(textContentLen) }} / 20,000 字
              </span>
            </div>
            <n-input
              v-model:value="textContent"
              type="textarea"
              :rows="9"
              placeholder="粘贴可核实的信息、官方文档或从上方导入文本/Word"
              :input-props="{ id: 'source-text-content', name: 'content', required: true }"
              :disabled="wb.busy.value"
            />
          </div>

          <div>
            <label for="source-text-type" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">分类</label>
            <n-select
              id="source-text-type"
              v-model:value="textType"
              :options="sourceTypeOptions"
              :disabled="wb.busy.value"
              style="max-width:240px;"
            />
          </div>

          <div>
            <label for="source-text-url" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">来源网址（选填）</label>
            <n-input
              v-model:value="textUrl"
              placeholder="https://…"
              :input-props="{ id: 'source-text-url', name: 'url', type: 'url', autocomplete: 'off' }"
              :disabled="wb.busy.value"
            />
          </div>

          <p v-if="sourceError" id="source-error" class="form-error" role="alert">{{ sourceError }}</p>

          <div>
            <n-button id="save-source-btn" attr-type="submit" type="primary" size="small" :disabled="wb.busy.value">
              保存到知识库
            </n-button>
          </div>
        </form>
      </div>

      <!-- 页签 3：导入视频字幕 -->
      <div v-show="wb.sourceTab.value === 'subtitle'" id="source-tab-subtitle" style="display:flex;flex-direction:column;gap:14px;">
        <div
          id="subtitle-upload-box"
          class="dropzone"
          :class="{ 'drag-over': subDragOver }"
          @click="triggerSubPick"
          @dragover.prevent="subDragOver = true"
          @dragleave="subDragOver = false"
          @drop.prevent="onSubDrop"
        >
          <input ref="subFileInput" id="subtitle-file-input" type="file" accept=".srt,.vtt,.txt" class="sr-only" @change="onSubPicked" />
          <div id="subtitle-drop-trigger">
            <strong>点击或拖入 .srt / .vtt / .txt 字幕文件</strong>
            <span>自动去除时间码并拼成完整口播稿</span>
          </div>
        </div>

        <form id="subtitle-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitSubtitleSource">
          <div>
            <label for="subtitle-title" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">视频标题</label>
            <n-input
              v-model:value="subTitle"
              placeholder="自动从首句提取或手动输入"
              :input-props="{ id: 'subtitle-title', name: 'title', required: true, maxlength: 200 }"
              :disabled="wb.busy.value"
            />
          </div>
          <div>
            <label for="subtitle-content" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">口播正文</label>
            <n-input
              v-model:value="subContent"
              type="textarea"
              :rows="7"
              placeholder="拖入字幕后自动填充，也可直接粘贴口播台词"
              :input-props="{ id: 'subtitle-content', name: 'content', required: true, maxlength: 20000 }"
              :disabled="wb.busy.value"
            />
          </div>
          <p v-if="subtitleError" id="subtitle-error" class="form-error" role="alert">{{ subtitleError }}</p>
          <div>
            <n-button id="save-subtitle-btn" attr-type="submit" type="primary" size="small" :disabled="wb.busy.value">
              保存字幕资料
            </n-button>
          </div>
        </form>
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { NTag, NButton, NEmpty, NInput, NAlert, NSelect } from 'naive-ui';
import AppIcon from '../components/AppIcon.vue';
import ModelSelector from '../components/ModelSelector.vue';
import AiThinkingCard from '../components/AiThinkingCard.vue';
import { formatDate, formatNumber, safeUrl, sortNewest, arrayBufferToBase64 } from '../composables/useWorkbench.js';
import {
  parsePageRanges,
  inspectPdfFile,
  extractPdfTextPages,
  renderPdfPageToDataUrl,
  prepareImageFileToDataUrl,
} from '../utils/pdfImport.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const sourceTypeOptions = [
  { label: '参考文本', value: 'text' },
  { label: '历史笔记 / 对标', value: 'manual_post' },
  { label: '图片 / PDF 识图', value: 'image_ocr' },
];

const sourceFilterDefs = [
  { value: 'all', label: '全部' },
  { value: 'video_transcript', label: '视频字幕' },
  { value: 'manual_post', label: '历史笔记' },
  { value: 'image_ocr', label: '识图资料' },
  { value: 'text', label: '参考文本' },
];

const sourceFilter = ref('all');
const sourceListError = ref('');

const textDragOver = ref(false);
const textTitle = ref('');
const textContent = ref('');
const textType = ref('text');
const textUrl = ref('');
const sourceError = ref('');
const docFileInput = ref(null);

const pdfSession = ref(null);
let activePdfDoc = null;
let activePdfTask = null;
const pdfMode = ref('text');
const pdfPageRange = ref('1-5');
const pendingImage = ref(null);
const pdfBusy = ref(false);
const ocrProgressText = ref('');

const aiReady = computed(() => Boolean(props.wb.connectionView.value?.canGenerateDraft));

const subDragOver = ref(false);
const subTitle = ref('');
const subContent = ref('');
const subtitleError = ref('');
const subFileInput = ref(null);

const allSources = computed(() => props.wb.state.value?.sources || []);
const filteredSources = computed(() => {
  return sortNewest(allSources.value).filter(s => {
    if (sourceFilter.value === 'all') return true;
    return (s.sourceType || 'text') === sourceFilter.value;
  });
});

const textContentLen = computed(() => [...(textContent.value || '')].length);
const importWarning = computed(() => {
  if (textContentLen.value <= 20000) return '';
  return `当前正文共 ${formatNumber(textContentLen.value)} 字，超出单条资料 20,000 字上限。未作静默截断，请在下方正文框删减或分段后再保存。`;
});

watch(() => props.wb.sourcePrefillTitle.value, val => {
  if (val && !textTitle.value.trim()) {
    textTitle.value = val;
    props.wb.sourcePrefillTitle.value = '';
  }
}, { immediate: true });

function usedCountOf(sourceId) {
  return (props.wb.state.value?.items || []).filter(item => (item.sourceIds || []).includes(sourceId)).length;
}

function badgeOf(source) {
  if (source.kind === 'builtin') return { label: '内置示例', tagType: 'default', extraClass: 'pill' };
  if (source.sourceType === 'video_transcript') return { label: '视频字幕', tagType: 'info', extraClass: 'pill-video' };
  if (source.sourceType === 'manual_post') return { label: '历史笔记', tagType: 'warning', extraClass: 'pill-post' };
  if (source.sourceType === 'image_ocr') return { label: '识图资料', tagType: 'success', extraClass: 'pill-ocr' };
  return { label: '参考文本', tagType: 'default', extraClass: 'pill' };
}

function clearPdfSession() {
  pdfSession.value = null;
  const task = activePdfTask;
  const doc = activePdfDoc;
  activePdfTask = null;
  activePdfDoc = null;
  if (task && typeof task.destroy === 'function') {
    try { void task.destroy(); } catch { /* ignore */ }
  } else if (doc && typeof doc.destroy === 'function') {
    try { void doc.destroy(); } catch { /* ignore */ }
  }
}

function clearPendingImage() {
  const cur = pendingImage.value;
  pendingImage.value = null;
  if (cur?.previewUrl) {
    try { URL.revokeObjectURL(cur.previewUrl); } catch { /* ignore */ }
  }
}

onBeforeUnmount(() => {
  clearPdfSession();
  clearPendingImage();
});

function previewContent(val) {
  const s = String(val || '');
  return s.length > 220 ? `${s.slice(0, 220)}…` : s;
}

async function deleteSource(source) {
  if (props.wb.busy.value) return;
  const ok = await props.wb.confirmAction({
    title: '删除知识库资料',
    content: `确定删除「${source.title}」吗？删除后无法恢复。`,
    positiveText: '确认删除',
    type: 'error',
  });
  if (!ok) return;
  props.wb.runAction(sourceListError, async () => {
    await props.wb.writeState(`/api/sources/${encodeURIComponent(source.id)}`, 'DELETE', {});
    props.wb.showToast('已删除资料。');
  });
}

function triggerDocPick() {
  if (!props.wb.busy.value) docFileInput.value?.click();
}

function onDocPicked(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) handleDocumentImport(file);
}

function onDocDrop(e) {
  textDragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) handleDocumentImport(file);
}

async function handleDocumentImport(file) {
  if (!file || props.wb.busy.value || pdfBusy.value) return;
  sourceError.value = '';
  const ext = (file.name.split('.').pop() || '').toLowerCase();

  // 1) PDF：浏览器本地读取页数并自动检测文字层/扫描件
  if (ext === 'pdf') {
    if (file.size > 30 * 1024 * 1024) {
      const msg = 'PDF 文件超过 30 MB 上限，请拆分后再导入。';
      sourceError.value = msg;
      props.wb.showToast(msg, true);
      return;
    }
    clearPdfSession();
    clearPendingImage();
    pdfBusy.value = true;
    ocrProgressText.value = '正在本地分析 PDF 页数与文字层…';
    try {
      const info = await inspectPdfFile(file);
      activePdfDoc = info.doc;
      activePdfTask = info.loadingTask;
      pdfSession.value = {
        totalPages: info.totalPages,
        sampledCount: info.sampledCount,
        lowTextPages: info.lowTextPages,
        avgChars: info.avgChars,
        likelyScanned: info.likelyScanned,
        fileName: info.fileName,
        defaultRange: info.defaultRange,
      };
      pdfMode.value = info.likelyScanned ? 'ocr' : 'text';
      pdfPageRange.value = info.defaultRange;
      if (!textTitle.value.trim()) {
        textTitle.value = info.fileName.replace(/\.pdf$/i, '').slice(0, 200);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '读取 PDF 失败，文件可能已加密或损坏。';
      sourceError.value = msg;
      props.wb.showToast(msg, true);
    } finally {
      pdfBusy.value = false;
      ocrProgressText.value = '';
    }
    return;
  }

  // 2) 单张拍照题图/截图：展示缩略图与模型选择器，由用户点按钮发起受控识图
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    if (file.size > 15 * 1024 * 1024) {
      const msg = '图片超过 15 MB 上限，请压缩后再导入。';
      sourceError.value = msg;
      props.wb.showToast(msg, true);
      return;
    }
    clearPdfSession();
    clearPendingImage();
    pendingImage.value = {
      file,
      fileName: file.name,
      previewUrl: URL.createObjectURL(file),
    };
    if (!textTitle.value.trim()) {
      textTitle.value = file.name.replace(/\.(png|jpe?g|webp)$/i, '').slice(0, 200);
    }
    return;
  }

  // 3) 纯文本文档 / .docx：走原有服务端无依赖提取
  if (file.size > 2 * 1024 * 1024) {
    const msg = '文档超过 2 MB 上限，请拆分或精简后再导入。';
    sourceError.value = msg;
    props.wb.showToast(msg, true);
    return;
  }
  if (!['txt', 'md', 'markdown', 'docx'].includes(ext)) {
    const msg = '仅支持 .txt、.md、.docx、.pdf 或图片（.png / .jpg / .webp）；暂不支持旧版 .doc。';
    sourceError.value = msg;
    props.wb.showToast(msg, true);
    return;
  }
  clearPdfSession();
  clearPendingImage();
  try {
    const base64 = arrayBufferToBase64(await file.arrayBuffer());
    const res = await props.wb.request('/api/sources/import-file', {
      method: 'POST',
      body: { fileName: file.name, base64 },
    });
    if (!textTitle.value.trim()) textTitle.value = res.title || '';
    textContent.value = res.content || '';
    props.wb.showToast(res.exceedsLimit
      ? `已提取 ${formatNumber(res.charCount)} 字，请删减至 20,000 字内再保存`
      : `已提取 ${formatNumber(res.charCount)} 字，请核对后保存`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '读取文档失败。';
    sourceError.value = msg;
    props.wb.showToast(msg, true);
  }
}

async function runPdfExtraction() {
  const session = pdfSession.value;
  const pdfDoc = activePdfDoc;
  if (!session || !pdfDoc || pdfBusy.value || props.wb.busy.value) return;
  sourceError.value = '';
  const maxPages = pdfMode.value === 'ocr' ? 5 : 50;
  let pages;
  try {
    pages = parsePageRanges(pdfPageRange.value, session.totalPages, maxPages);
  } catch (err) {
    sourceError.value = err instanceof Error ? err.message : '页码范围无效。';
    return;
  }

  if (pdfMode.value === 'text') {
    pdfBusy.value = true;
    ocrProgressText.value = `正在免费提取第 ${pages[0]}～${pages[pages.length - 1]} 页文字…`;
    try {
      const { text, emptyPages } = await extractPdfTextPages(pdfDoc, pages);
      if (!text) {
        pdfMode.value = 'ocr';
        throw new Error('所选页码未检测到可复制文字（很可能是扫描图片），已为你切到「AI 识图」模式。');
      }
      if (!textTitle.value.trim()) textTitle.value = session.fileName.replace(/\.pdf$/i, '').slice(0, 200);
      textContent.value = text;
      textType.value = 'text';
      clearPdfSession();
      const emptyHint = emptyPages.length ? `（其中第 ${emptyPages.join(',')} 页无文字层）` : '';
      props.wb.showToast(`已免费提取 ${formatNumber([...text].length)} 字${emptyHint}，请核对后保存`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF 提取失败。';
      sourceError.value = msg;
      props.wb.showToast(msg, true);
    } finally {
      pdfBusy.value = false;
      ocrProgressText.value = '';
    }
    return;
  }

  // AI 识图模式（逐页本地转图后串行调用受控 /api/sources/ocr-image）
  if (props.wb.aiTask.active) return;
  try {
    const latest = await props.wb.loadConnectionStatus();
    if (!latest || !props.wb.connectionView.value?.canGenerateDraft) {
      throw new Error(`${props.wb.connectionView.value?.reason || 'AI 暂不可用'} 未发送识图请求。`);
    }
    await props.wb.runAiTask({
      page: 'sources',
      label: 'PDF 识图提取',
      steps: ['渲染 PDF 页面为清晰图片', '调用视觉模型提取文字与公式', '合并回填正文框供核对'],
      errorRef: sourceError,
      task: async () => {
        pdfBusy.value = true;
        const collected = [];
        try {
          for (let i = 0; i < pages.length; i += 1) {
            const pageNo = pages[i];
            if (i > 0) {
              ocrProgressText.value = `防限流稍候，准备识别第 ${i + 1} / ${pages.length} 页（PDF 第 ${pageNo} 页）…`;
              await new Promise(resolve => window.setTimeout(resolve, 1200));
            }
            ocrProgressText.value = `正在识别第 ${i + 1} / ${pages.length} 页（PDF 第 ${pageNo} 页）…`;
            const imageDataUrl = await renderPdfPageToDataUrl(pdfDoc, pageNo);
            try {
              const res = await props.wb.request('/api/sources/ocr-image', {
                method: 'POST',
                body: { imageDataUrl, fileName: session.fileName, pageNumber: pageNo },
              });
              collected.push(pages.length > 1 ? `【第 ${pageNo} 页】\n${res.text}` : res.text);
            } catch (pageErr) {
              if (collected.length > 0) {
                const partial = collected.join('\n\n').trim();
                if (!textTitle.value.trim()) textTitle.value = session.fileName.replace(/\.pdf$/i, '').slice(0, 200);
                textContent.value = partial;
                textType.value = 'image_ocr';
                const errMsg = pageErr instanceof Error ? pageErr.message : '识图失败';
                throw new Error(`已为你保留前 ${collected.length} 页识别结果；第 ${pageNo} 页失败：${errMsg}`);
              }
              throw pageErr;
            }
          }
          const merged = collected.join('\n\n').trim();
          if (!textTitle.value.trim()) textTitle.value = session.fileName.replace(/\.pdf$/i, '').slice(0, 200);
          textContent.value = merged;
          textType.value = 'image_ocr';
          clearPdfSession();
          props.wb.showToast(`AI 识图完成（共 ${pages.length} 页，${formatNumber([...merged].length)} 字），请核对公式后保存`);
        } finally {
          pdfBusy.value = false;
          ocrProgressText.value = '';
        }
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'PDF 识图未完成。';
    sourceError.value = msg;
    props.wb.showToast(msg, true);
  }
}

async function runSingleImageOcr() {
  const img = pendingImage.value;
  if (!img || pdfBusy.value || props.wb.busy.value || props.wb.aiTask.active) return;
  sourceError.value = '';
  try {
    const latest = await props.wb.loadConnectionStatus();
    if (!latest || !props.wb.connectionView.value?.canGenerateDraft) {
      throw new Error(`${props.wb.connectionView.value?.reason || 'AI 暂不可用'} 未发送识图请求。`);
    }
    await props.wb.runAiTask({
      page: 'sources',
      label: '图片识图提取',
      steps: ['本地压缩图片至安全尺寸', '调用视觉模型提取文字与公式', '回填正文框供核对'],
      errorRef: sourceError,
      task: async () => {
        pdfBusy.value = true;
        ocrProgressText.value = `正在识别「${img.fileName}」中的文字与公式…`;
        try {
          const imageDataUrl = await prepareImageFileToDataUrl(img.file);
          const res = await props.wb.request('/api/sources/ocr-image', {
            method: 'POST',
            body: { imageDataUrl, fileName: img.fileName },
          });
          textContent.value = res.text || '';
          textType.value = 'image_ocr';
          clearPendingImage();
          props.wb.showToast(`识图完成（${formatNumber([...(res.text || '')].length)} 字），请核对后保存`);
        } finally {
          pdfBusy.value = false;
          ocrProgressText.value = '';
        }
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '图片识图失败。';
    sourceError.value = msg;
    props.wb.showToast(msg, true);
  }
}

function submitTextSource() {
  const title = textTitle.value.trim();
  const content = textContent.value.trim();
  const rawUrl = textUrl.value.trim();
  props.wb.runAction(sourceError, async () => {
    if (!title || !content) throw new Error('请填写资料标题和正文。');
    if ([...content].length > 20000) throw new Error('资料正文超出 20,000 字上限，请先删减后再保存。');
    const payload = { title, content, sourceType: textType.value || 'text' };
    if (rawUrl) {
      const url = safeUrl(rawUrl);
      if (!url) throw new Error('来源网址请以 https:// 开头。');
      payload.url = url;
    }
    await props.wb.writeState('/api/sources', 'POST', payload);
    textTitle.value = '';
    textContent.value = '';
    textUrl.value = '';
    textType.value = 'text';
    props.wb.sourceTab.value = 'all';
    props.wb.showToast('已保存到知识库');
  });
}

function cleanSubtitleToTranscript(raw) {
  if (!raw || typeof raw !== 'string') return { title: '', content: '' };
  const t = raw.replace(/^WEBVTT[^\n]*\n+/i, '')
    .replace(/^\d+[\r\n]+(?=\d{1,2}:\d{2})/gm, '')
    .replace(/^\d{1,2}:\d{2}:\d{2}[,\.]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,\.]\d{3}[^\r\n]*$/gm, '')
    .replace(/^\d{1,2}:\d{2}[,\.]\d{3}\s*-->\s*\d{1,2}:\d{2}[,\.]\d{3}[^\r\n]*$/gm, '')
    .replace(/^\s*\d+\s*$/gm, '')
    .replace(/<\/?\d{2}:\d{2}[^>]*>/g, '');
  const cleaned = t.split(/\r?\n/).map(l => l.trim()).filter(Boolean).join(' ');
  const first = (cleaned.split(/[。！？!?]/)[0] || '').trim();
  const title = first.length >= 3 ? (first.length > 35 ? `${first.slice(0, 34)}…` : first) : '短视频口播文案';
  return { title, content: cleaned };
}

function triggerSubPick() {
  if (!props.wb.busy.value) subFileInput.value?.click();
}

function onSubPicked(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) handleSubtitleFile(file);
}

function onSubDrop(e) {
  subDragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) handleSubtitleFile(file);
}

async function handleSubtitleFile(file) {
  try {
    const { title, content } = cleanSubtitleToTranscript(await file.text());
    if (!content) return props.wb.showToast('未提取到有效字幕文本', true);
    subTitle.value = title;
    subContent.value = content;
    props.wb.showToast(`已提取 ${content.length} 字口播台词`);
  } catch (err) {
    props.wb.showToast(`读取字幕失败：${err.message}`, true);
  }
}

function submitSubtitleSource() {
  const title = subTitle.value.trim();
  const content = subContent.value.trim();
  if (!title || !content) {
    subtitleError.value = '请填写标题和口播正文。';
    return;
  }
  props.wb.runAction(subtitleError, async () => {
    await props.wb.writeState('/api/sources', 'POST', { title, content, sourceType: 'video_transcript' });
    subTitle.value = '';
    subContent.value = '';
    props.wb.sourceTab.value = 'all';
    props.wb.showToast('已保存到知识库');
  });
}
</script>

<style scoped>
.ios-segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: 11px;
  background: rgba(118, 118, 128, 0.12);
  gap: 2px;
  flex-wrap: wrap;
}

.ios-seg-btn {
  border: none;
  background: transparent;
  padding: 6px 14px;
  border-radius: 9px;
  font-size: 13.5px;
  font-weight: 500;
  color: #6e6e73;
  cursor: pointer;
  transition: all 0.18s cubic-bezier(0.25, 0.1, 0.25, 1);
}

.ios-seg-btn.active {
  background: #ffffff;
  color: #1d1d1f;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.filter-pill-btn {
  display: inline-flex;
  align-items: center;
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

.filter-pill-btn.active {
  background: #1d1d1f;
  color: #ffffff;
  border-color: #1d1d1f;
}

.pdf-import-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
}

.pdf-controls-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.ocr-thumb {
  width: 48px;
  height: 48px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  flex-shrink: 0;
}
</style>
