<template>
  <section id="page-studio" class="page-shell" aria-labelledby="studio-title">
    <div class="ios-header-row">
      <div class="ios-segmented" role="tablist">
        <button
          type="button"
          class="ios-seg-btn"
          :class="{ active: wb.studioTab.value === 'write' }"
          data-studio-tab="write"
          :disabled="wb.busy.value"
          @click="wb.studioTab.value = 'write'"
        >
          编辑正文
        </button>
        <button
          v-if="!isPublished"
          type="button"
          class="ios-seg-btn"
          :class="{ active: wb.studioTab.value === 'check' }"
          data-studio-tab="check"
          :disabled="wb.busy.value"
          @click="wb.studioTab.value = 'check'"
        >
          确认并送入待发布
        </button>
      </div>
      <span id="save-indicator" class="muted-label" role="status">{{ saveLabel }}</span>
    </div>

    <div class="ios-card">
      <h1 id="studio-title" class="sr-only" tabindex="-1">创作空间</h1>

      <div v-show="!item" id="editor-empty" style="padding:36px 16px;text-align:center;">
        <n-empty :description="resumeItem ? '创作空间已腾空（另有未完成选题可随时继续）' : '当前没有正在写作的草稿'">
          <template #extra>
            <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
              <n-button v-if="resumeItem" id="resume-draft-btn" size="small" type="primary" secondary @click="wb.openItem(resumeItem.id)">
                继续写「{{ shortTitle(resumeItem.title) }}」
              </n-button>
              <n-button size="small" secondary @click="wb.navigate('planning')">去挑选选题</n-button>
              <n-button v-if="approvedCount > 0" id="empty-go-publish-btn" size="small" quaternary @click="wb.navigate('publish')">
                查看待发布队列 ({{ approvedCount }})
              </n-button>
            </div>
          </template>
        </n-empty>
      </div>

      <div v-show="Boolean(item)" id="editor-content" style="display:flex;flex-direction:column;gap:16px;">
        <div v-if="isPublished" id="studio-readonly-banner" class="ios-inset-panel" style="flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <span>{{ item?.externalRecord ? '外部平台发布记录（由小红书数据表导入，仅作复盘归档）' : '正在查看已发布内容（只读历史记录）' }}</span>
          <n-button size="small" secondary @click="wb.navigate('report')">返回数据复盘</n-button>
        </div>

        <div v-if="isApproved" id="studio-approved-banner" class="ios-inset-panel" style="flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;background:rgba(4,120,87,0.06);border:1px solid rgba(4,120,87,0.2);">
          <span style="font-size:13px;color:#065f46;">这篇内容已在「待发布」队列中；若修改并保存，会自动退回草稿重新检查。</span>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <n-button id="exit-approved-studio-btn" size="small" secondary :disabled="wb.busy.value" @click="exitApprovedKeepStatus(false)">
              保留待发布并腾空
            </n-button>
            <n-button id="back-to-publish-btn" size="small" type="primary" secondary :disabled="wb.busy.value" @click="exitApprovedKeepStatus(true)">
              回待发布页
            </n-button>
          </div>
        </div>

        <!-- 页签 1：编辑正文 -->
        <div v-show="wb.studioTab.value === 'write'" id="studio-tab-write" style="display:flex;flex-direction:column;gap:16px;">
          <form id="editor-form" class="editor-canvas" @submit.prevent="saveManualDraft">
            <label class="sr-only" for="editor-title">内容标题</label>
            <input
              id="editor-title"
              v-model="wb.editorTitle.value"
              name="title"
              class="editor-title-input"
              required
              maxlength="200"
              placeholder="输入文章标题"
              :readonly="isPublished"
              :disabled="wb.busy.value"
            />

            <label class="sr-only" for="editor-body">正文草稿</label>
            <textarea
              id="editor-body"
              v-model="wb.editorBody.value"
              name="body"
              class="editor-body-textarea"
              required
              rows="16"
              maxlength="20000"
              :placeholder="item?.externalRecord ? '该记录从小红书数据表直接导入，未在本工作台起草正文。' : '在此编写正文，或点击下方「AI 资料起草」基于知识库生成初稿...'"
              :readonly="isPublished"
              :disabled="wb.busy.value"
            ></textarea>

            <p v-if="editorError" id="editor-error" class="form-error" role="alert">{{ editorError }}</p>

            <div class="editor-bar">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
                <n-button v-if="!isPublished" id="save-draft" attr-type="submit" type="primary" size="small" :disabled="wb.busy.value || !wb.editorDirty.value">
                  保存修改
                </n-button>
                <ModelSelector v-if="!isPublished" id="studio-model-selector" :wb="wb" />
                <n-button v-if="!isPublished" id="ai-draft" secondary size="small" :disabled="wb.busy.value || isPublished || !aiCanClick" @click="runAiDraft">
                  AI 资料起草
                </n-button>
                <n-button id="copy-draft-btn" secondary size="small" :disabled="wb.busy.value" @click="copyBody">
                  复制正文
                </n-button>
                <n-button id="export-draft" quaternary size="small" :disabled="wb.busy.value || !hasBody" @click="exportTxt">
                  导出 TXT
                </n-button>
                <n-button v-if="!isPublished" id="clear-body-btn" quaternary size="small" :disabled="wb.busy.value || !hasBody" @click="clearEditorBody">
                  清空正文
                </n-button>
                <n-button v-if="!isPublished" id="exit-studio-draft-btn" quaternary size="small" :disabled="wb.busy.value" @click="exitCurrentStudio">
                  腾空退出
                </n-button>
                <n-button v-if="!isPublished" id="archive-draft-btn" quaternary size="small" :disabled="wb.busy.value" @click="archiveItem">
                  移入归档
                </n-button>
              </div>
              <span id="body-count" class="muted-label">{{ bodyLen }} 字</span>
            </div>

            <div v-if="!isPublished && !aiCanClick" id="ai-draft-status-hint" class="ai-status-inline" role="status">
              <span class="muted-label">{{ aiUnavailableReason }}</span>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                <n-button
                  id="studio-refresh-ai-status"
                  quaternary
                  size="tiny"
                  :disabled="wb.busy.value || Boolean(wb.aiConnection.loading)"
                  @click="wb.loadConnectionStatus()"
                >
                  刷新状态
                </n-button>
                <n-button
                  id="studio-open-ai-settings"
                  quaternary
                  size="tiny"
                  :disabled="wb.busy.value"
                  @click="wb.openSettings('ai')"
                >
                  AI 设置
                </n-button>
              </div>
            </div>
          </form>

          <section v-if="item?.ai" id="editor-ai" class="ios-inset-panel" aria-label="AI 草稿来源">
            <template v-if="citations.length">
              <h3 style="font-size:14px;font-weight:600;">引用依据摘录</h3>
              <div class="citation-list">
                <div v-for="(c, idx) in citations" :key="idx" class="citation-card">
                  <div style="display:flex;align-items:center;gap:8px;">
                    <n-tag size="tiny" round type="info" :bordered="false">依据 {{ c.ref }}</n-tag>
                    <strong>{{ c.sourceTitle || '参考资料' }}</strong>
                  </div>
                  <p class="citation-quote">“{{ c.quote }}”</p>
                </div>
              </div>
            </template>

            <details v-if="retrievedChunks.length" style="margin-top:4px;">
              <summary style="cursor:pointer;font-size:13px;color:#48484a;">命中的知识切片（{{ retrievedChunks.length }} 个）</summary>
              <div class="citation-list">
                <div v-for="(chunk, idx) in retrievedChunks" :key="idx" class="citation-card">
                  <strong style="font-size:12.5px;color:#8e8e93;">{{ chunk.sourceTitle }}</strong>
                  <p class="citation-quote">{{ chunk.text }}</p>
                </div>
              </div>
            </details>
          </section>
        </div>

        <!-- 页签 2：确认并送入待发布 -->
        <div v-show="wb.studioTab.value === 'check'" id="studio-tab-check" style="display:flex;flex-direction:column;gap:16px;">
          <p class="muted-label" style="font-size:13.5px;color:#48484a;">
            写完正文后，点击「运行发布前检查」统一检查格式缺失与引用原句（可按需勾选 AI 对照核查），确认无误即可送去「发布管理」。
          </p>

          <div style="display:flex;flex-direction:column;gap:10px;">
            <strong style="font-size:14px;">关联知识库资料（<span id="reference-count">{{ linkedSources.length }}</span>）</strong>
            <div id="editor-sources" style="display:flex;flex-direction:column;gap:8px;">
              <p v-if="!linkedSources.length" class="muted-label">暂无关联资料，可前往「知识库」补充。</p>
              <div v-for="refEntry in linkedSources" :key="refEntry.id" class="ios-row" style="padding:10px 14px;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <AppIcon name="book" />
                  <a v-if="refEntry.url" :href="refEntry.url" class="muted-link" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">{{ refEntry.title }}</a>
                  <span v-else>{{ refEntry.title }}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="ios-inset-panel" style="gap:10px;">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
              <input
                id="ai-verify-toggle"
                v-model="aiVerifyChecked"
                type="checkbox"
                class="ios-checkbox"
                :disabled="wb.busy.value || isPublished || !validText || !aiCanClick"
              />
              <span style="font-size:13.5px;">同时用 AI 对照知识库核查事实与数字（需联网，按实际 Token 计入今日用量）</span>
            </label>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <n-button id="review-draft" secondary size="small" :disabled="wb.busy.value || isPublished || !validText" @click="runReview">
                运行发布前检查
              </n-button>
              <span class="muted-label" style="flex:1;">先过本地防错检查（有阻断项不花钱），再按需用 AI 比对资料真伪</span>
            </div>
          </div>

          <div id="review-results">
            <p v-if="!item?.review" class="muted-label">尚未运行检查。编辑完成后点击上方「运行发布前检查」。</p>
            <ul v-else class="check-list">
              <li v-for="(chk, idx) in (item.review?.checks || [])" :key="idx" class="check-item" :class="chk.level">
                {{ chk.message }}
              </li>
            </ul>
          </div>

          <form v-if="!isPublished" id="approve-form" class="ios-inset-panel" style="gap:12px;" @submit.prevent="submitApprove">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
              <input
                id="human-confirm"
                v-model="humanConfirmed"
                type="checkbox"
                class="ios-checkbox"
                :disabled="wb.busy.value || !reviewed || blocked || isPublished"
              />
              <span style="font-size:14px;">我已人工核对正文与引用内容无误，允许进入待发布</span>
            </label>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <n-button
                id="approve-draft"
                attr-type="submit"
                type="primary"
                size="small"
                :disabled="wb.busy.value || isPublished || wb.editorDirty.value || !reviewed || blocked || !humanConfirmed"
              >
                确认进入待发布
              </n-button>
              <n-button v-if="item?.status === 'approved'" id="go-publish-btn" secondary size="small" data-go="publish" @click="wb.navigate('publish')">
                前往发布管理
              </n-button>
            </div>
            <p v-if="approveError" id="approve-error" class="form-error" role="alert">{{ approveError }}</p>
            <p id="approve-hint" class="muted-label">{{ approveHint }}</p>
          </form>

          <div v-if="isPublished" id="published-info" class="ios-inset-panel" style="gap:6px;">
            <a v-if="safePublishedUrl" :href="safePublishedUrl" class="muted-link" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">打开已发布链接</a>
            <span v-else class="muted-label">网址不可用</span>
            <p class="muted-label">登记时间：{{ formatDate(item?.publishedAt) }}</p>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { NButton, NTag, NEmpty } from 'naive-ui';
import AppIcon from '../components/AppIcon.vue';
import ModelSelector from '../components/ModelSelector.vue';
import { formatDate, safeUrl } from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const editorError = ref('');
const approveError = ref('');
const aiVerifyChecked = ref(false);
const humanConfirmed = ref(false);

const item = computed(() => props.wb.currentItem.value);
const isPublished = computed(() => item.value?.status === 'published');
const isApproved = computed(() => item.value?.status === 'approved');
const approvedCount = computed(() => (props.wb.state.value?.items || []).filter(i => i.status === 'approved' && !i.archived).length);
const resumeItem = computed(() => {
  const active = (props.wb.state.value?.items || []).filter(i => !i.archived && !['published', 'approved'].includes(i.status));
  const last = active.find(i => i.id === props.wb.lastDismissedId.value);
  return last || active[0] || null;
});
const hasBody = computed(() => Boolean(props.wb.editorBody.value.trim()));
const validText = computed(() => hasBody.value && Boolean(props.wb.editorTitle.value.trim()));
const bodyLen = computed(() => [...(props.wb.editorBody.value || '')].length);
const aiReady = computed(() => Boolean(props.wb.connectionView.value?.canGenerateDraft));
const aiServerReady = computed(() => {
  const data = props.wb.connectionData.value;
  return Boolean(data?.configured === true && data?.availability?.canGenerateDraft === true);
});
const aiCanClick = computed(() => aiReady.value || aiServerReady.value);
const aiUnavailableReason = computed(() => props.wb.connectionView.value?.reason || 'AI 暂不可用，请检查配置或刷新状态。');

const checks = computed(() => item.value?.review?.checks || []);
const reviewed = computed(() => Boolean(item.value?.review && item.value.review.revision === item.value.revision && !props.wb.editorDirty.value));
const blocked = computed(() => checks.value.some(c => c.level === 'blocker'));

const saveLabel = computed(() => {
  if (!item.value) return '';
  if (isPublished.value) return '只读历史';
  return props.wb.editorDirty.value ? '有未保存修改' : '已保存';
});

const approveHint = computed(() => {
  if (isPublished.value) return '已发布';
  if (props.wb.editorDirty.value) return '正文有修改，请先回「编辑正文」保存再检查。';
  if (!reviewed.value) return '请先运行发布前检查。';
  if (blocked.value) return '存在待修复项，请修改正文后重新检查。';
  if (item.value?.status === 'approved') return '已确认，可前往发布管理。';
  return '勾选核实声明后即可确认进入待发布。';
});

const citations = computed(() => Array.isArray(item.value?.ai?.citations) ? item.value.ai.citations : []);
const retrievedChunks = computed(() => Array.isArray(item.value?.ai?.retrievedChunks) ? item.value.ai.retrievedChunks : []);
const safePublishedUrl = computed(() => safeUrl(item.value?.publishedUrl));

const linkedSources = computed(() => {
  const sids = Array.isArray(item.value?.sourceIds) ? item.value.sourceIds : [];
  const all = props.wb.state.value?.sources || [];
  return sids.map(sid => {
    const src = all.find(s => s.id === sid);
    if (!src) return { id: sid, title: `资料不可用：${sid}`, url: null };
    return { id: sid, title: src.title, url: safeUrl(src.url) };
  });
});

watch([() => item.value?.id, () => item.value?.revision], () => {
  humanConfirmed.value = false;
  editorError.value = '';
  approveError.value = '';
});

watch([aiCanClick, validText, isPublished], () => {
  if (isPublished.value || !validText.value || !aiCanClick.value) {
    aiVerifyChecked.value = false;
  }
});

function saveManualDraft() {
  props.wb.runAction(editorError, async () => {
    await props.wb.saveEditorIfDirty();
    props.wb.showToast('已保存');
  });
}

function runAiDraft() {
  const cur = item.value;
  if (!cur || props.wb.busy.value || cur.status === 'published') return;
  props.wb.runAction(editorError, async () => {
    const latest = await props.wb.loadConnectionStatus();
    if (!latest || !props.wb.connectionView.value?.canGenerateDraft) {
      throw new Error(`${props.wb.connectionView.value?.reason || 'AI 暂不可用'} 未发送请求。`);
    }
    const hasBound = Array.isArray(cur.sourceIds) && cur.sourceIds.length > 0;
    const data = props.wb.connectionData.value;
    const modelDesc = data?.providerName && data?.model ? `（${data.providerName} · ${data.model}）` : '';
    const notes = [`将向模型${modelDesc}发送定位与${hasBound ? '已绑定资料' : '相关资料'}生成初稿（受单次请求长度与安全护栏保护）。`];
    if (props.wb.editorDirty.value) notes.push('当前有未保存修改，起草成功后将覆盖标题与正文。');
    else if (cur.body) notes.push('起草成功后将替换现有正文并清除检查记录。');
    const confirmed = await props.wb.confirmAction({
      title: '确认发起 AI 起草',
      content: notes.join(' '),
      positiveText: '开始起草',
      type: props.wb.editorDirty.value || cur.body ? 'warning' : 'primary',
    });
    if (!confirmed) return;
    if (!props.wb.connectionView.value?.canGenerateDraft) throw new Error('状态已过期，请刷新后重试。');
    try {
      await props.wb.writeState(`/api/items/${encodeURIComponent(cur.id)}/ai-draft`, 'POST', {}, { editorRefresh: true });
    } finally {
      void props.wb.loadConnectionStatus();
    }
    const afterData = props.wb.connectionData.value;
    const modelLabel = afterData?.providerName && afterData?.model ? `（${afterData.providerName} · ${afterData.model}）` : '';
    props.wb.showToast(`AI 草稿已保存${modelLabel}`);
  });
}

async function copyBody() {
  const text = props.wb.editorBody.value;
  if (!text.trim()) return props.wb.showToast('正文为空', true);
  try {
    await navigator.clipboard.writeText(text);
    props.wb.showToast('正文已复制');
  } catch {
    props.wb.showToast('复制失败，请手动选中复制。', true);
  }
}

function downloadDraft(saved) {
  const sources = props.wb.state.value?.sources || [];
  const refs = (saved.sourceIds || []).map(id => sources.find(s => s.id === id)).filter(Boolean);
  const sourceText = refs.length
    ? '\n\n参考资料：\n' + refs.map((s, i) => `${i + 1}. ${s.title}${safeUrl(s.url) ? '\n' + safeUrl(s.url) : ''}`).join('\n')
    : '';
  const blob = new Blob([`\uFEFF${saved.title}\n\n${saved.body || ''}${sourceText}`], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(saved.title || '内容草稿').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 80)}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function exportTxt() {
  const cur = item.value;
  if (!cur) return;
  props.wb.runAction(editorError, async () => {
    await props.wb.saveEditorIfDirty();
    const saved = props.wb.currentItem.value;
    if (!saved?.body?.trim()) throw new Error('正文为空，无法导出。');
    downloadDraft(saved);
  });
}

function archiveItem() {
  const cur = item.value;
  if (!cur || cur.status === 'published') return;
  props.wb.runAction(editorError, async () => {
    await props.wb.saveEditorIfDirty();
    await props.wb.writeState(`/api/items/${encodeURIComponent(cur.id)}/archive`, 'POST', {}, { editorRefresh: true });
    props.wb.selectedId.value = null;
    props.wb.syncEditorFromCurrent(true);
    props.wb.showToast('已移入归档');
  });
}

function runReview() {
  const cur = item.value;
  if (!cur) return;
  const wantAi = Boolean(aiVerifyChecked.value && aiCanClick.value && validText.value);
  props.wb.runAction(approveError, async () => {
    await props.wb.saveEditorIfDirty();
    if (wantAi) {
      const latest = await props.wb.loadConnectionStatus();
      if (!latest || !props.wb.connectionView.value?.canGenerateDraft) {
        throw new Error(`${props.wb.connectionView.value?.reason || 'AI 暂不可用'} 未发起 AI 核查，请取消勾选或先解决连接问题。`);
      }
      const okVerify = await props.wb.confirmAction({
        title: '发起 AI 对照核查',
        content: '将把当前正文与知识库资料发给 AI 进行一致性对照核查（受单次请求长度与安全护栏保护），继续吗？',
        positiveText: '开始核查',
        type: 'primary',
      });
      if (!okVerify) return;
    }
    try {
      await props.wb.writeState(
        `/api/items/${encodeURIComponent(cur.id)}/review`,
        'POST',
        wantAi ? { aiVerify: true } : {},
        { editorRefresh: true },
      );
    } finally {
      if (wantAi) void props.wb.loadConnectionStatus();
    }
    props.wb.showToast(wantAi ? '本地检查与 AI 对照核查已完成' : '发布前检查已完成');
  });
}

function shortTitle(val) {
  const s = String(val || '').trim();
  return s.length > 16 ? `${s.slice(0, 16)}…` : s;
}

async function clearEditorBody() {
  if (!hasBody.value || isPublished.value || props.wb.busy.value) return;
  const ok = await props.wb.confirmAction({
    title: '清空当前正文',
    content: '仅清空编辑框中的正文文字以便重写，不会删除或归档当前选题；未点击「保存修改」前不会覆盖已保存版本。',
    positiveText: '清空文本框',
    type: 'warning',
  });
  if (!ok) return;
  props.wb.editorBody.value = '';
  editorError.value = '';
  props.wb.showToast('已清空文本框，可重新编写或使用 AI 资料起草');
}

async function exitCurrentStudio() {
  if (props.wb.busy.value || isPublished.value) return;
  if (!(await props.wb.confirmLeaveEditor())) return;
  props.wb.clearStudioView();
  props.wb.showToast('已退出当前编辑，创作空间已腾空');
}

async function exitApprovedKeepStatus(goPublish = false) {
  if (props.wb.busy.value) return;
  if (!(await props.wb.confirmLeaveEditor())) return;
  props.wb.clearStudioView();
  if (goPublish) {
    await props.wb.navigate('publish');
    return;
  }
  props.wb.showToast('已保留待发布状态并腾空创作空间');
}

function submitApprove() {
  const cur = item.value;
  if (!cur || props.wb.busy.value) return;
  props.wb.runAction(approveError, async () => {
    if (props.wb.editorDirty.value) throw new Error('正文有未保存修改，请先保存。');
    if (!humanConfirmed.value) throw new Error('请先勾选确认声明。');
    props.wb.allowApprovedView.value = true;
    await props.wb.writeState(`/api/items/${encodeURIComponent(cur.id)}/approve`, 'POST', {}, { editorRefresh: true });
    props.wb.showToast('已确认进入待发布');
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

.ios-checkbox {
  width: 17px;
  height: 17px;
  accent-color: #ff2442;
  cursor: pointer;
  flex-shrink: 0;
}

.ai-status-inline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(118, 118, 128, 0.08);
  font-size: 12.5px;
}
</style>
