<template>
  <section id="page-publish" class="page-shell" aria-labelledby="publish-page-title">
    <div class="ios-header-row">
      <n-tabs type="segment" :value="'publish'" style="max-width:160px;">
        <n-tab name="publish">待发布队列</n-tab>
      </n-tabs>
      <span id="publish-count-chip" class="muted-label">{{ formatNumber(approvedItems.length) }} 篇待发布</span>
    </div>

    <div class="ios-card">
      <h1 id="publish-page-title" class="sr-only" tabindex="-1">待发布登记</h1>

      <div id="publish-pending-list" class="ios-list" aria-label="待发布内容队列">
        <div v-if="!approvedItems.length" style="padding:36px 16px;text-align:center;">
          <n-empty description="暂无待发布内容">
            <template #extra>
              <n-button size="small" secondary @click="wb.navigate('studio')">前往创作空间</n-button>
            </template>
          </n-empty>
        </div>

        <div v-for="item in approvedItems" :key="item.id" class="ios-row-col publish-task-card">
          <div class="ios-header-row">
            <strong class="ios-row-title">{{ item.title }}</strong>
            <n-tag size="small" round type="success" :bordered="false">待发布</n-tag>
          </div>
          <p class="ios-row-desc">{{ previewOf(item.body) }}</p>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <n-button size="small" secondary @click="copyFull(item)">复制正文</n-button>
            <n-button class="edit-approved-draft-btn" size="small" quaternary @click="wb.openItem(item.id, { allowApproved: true })">修改草稿</n-button>
          </div>

          <form class="publish-register-bar" @submit.prevent="submitPublish(item.id)">
            <input
              v-model="urlInputs[item.id]"
              type="url"
              class="ios-url-input publish-url-input"
              placeholder="发布后粘贴链接 https://..."
              required
              autocomplete="off"
              :disabled="wb.busy.value"
            />
            <n-button attr-type="submit" type="primary" size="small" :disabled="wb.busy.value">登记已发布</n-button>
          </form>
          <p v-if="errors[item.id]" class="form-error" role="alert">{{ errors[item.id] }}</p>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { reactive, computed } from 'vue';
import { NTabs, NTab, NTag, NButton, NEmpty } from 'naive-ui';
import { formatNumber, safeUrl } from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const urlInputs = reactive({});
const errors = reactive({});

const approvedItems = computed(() => {
  return (props.wb.state.value?.items || []).filter(item => item.status === 'approved' && !item.archived);
});

function previewOf(body) {
  const clean = String(body || '').trim();
  return clean.length > 160 ? `${clean.slice(0, 160)}…` : clean;
}

async function copyFull(item) {
  const text = (item.title ? `${item.title}\n\n` : '') + (item.body || '');
  try {
    await navigator.clipboard.writeText(text);
    props.wb.showToast('标题与正文已复制');
  } catch {
    props.wb.showToast('复制失败，请手动选中复制。', true);
  }
}

function submitPublish(itemId) {
  const raw = (urlInputs[itemId] || '').trim();
  if (!raw) return;
  const errRef = {
    get value() { return errors[itemId] || ''; },
    set value(v) { errors[itemId] = v; },
  };
  props.wb.runAction(errRef, async () => {
    const url = safeUrl(raw);
    if (!url) throw new Error('请输入合法的 https:// 网址。');
    await props.wb.writeState(
      `/api/items/${encodeURIComponent(itemId)}/publish`,
      'POST',
      { url },
      { editorRefresh: true, metricsSelected: itemId },
    );
    urlInputs[itemId] = '';
    props.wb.invalidateReport();
    props.wb.showToast('已登记发布，进入数据复盘。');
  });
}
</script>

<style scoped>
.ios-url-input {
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #ffffff;
  font-size: 13.5px;
  color: #1d1d1f;
  outline: none;
}

.ios-url-input:focus {
  border-color: #ff2442;
}
</style>
