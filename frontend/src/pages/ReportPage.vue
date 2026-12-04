<template>
  <section id="page-report" class="page-shell" aria-labelledby="report-title">
    <div class="ios-header-row">
      <n-tabs type="segment" :value="'report'" style="max-width:160px;">
        <n-tab name="report">数据复盘</n-tab>
      </n-tabs>
      <n-button id="refresh-report" secondary size="small" :disabled="wb.busy.value || wb.reportLoading.value" @click="wb.loadReport()">
        刷新数据
      </n-button>
    </div>

    <div class="ios-card">
      <h1 id="report-title" class="sr-only" tabindex="-1">数据复盘</h1>

      <div v-if="wb.reportLoading.value" id="report-loading" class="muted-label" role="status">正在读取数据…</div>
      <p v-if="wb.reportError.value" id="report-error" class="form-error" role="alert">{{ wb.reportError.value }}</p>

      <div id="report-stats" class="stat-row">
        <div class="stat-box"><span>已发布</span><strong>{{ rep ? formatNumber(rep.publishedCount) : '—' }}</strong></div>
        <div class="stat-box"><span>总浏览</span><strong>{{ rep ? formatNumber(rep.totals.views) : '—' }}</strong></div>
        <div class="stat-box"><span>总互动</span><strong>{{ rep ? formatNumber(totalInteractions) : '—' }}</strong></div>
        <div class="stat-box"><span>综合互动率</span><strong>{{ rep ? formatRate(rep.interactionRate) : '—' }}</strong></div>
      </div>

      <div class="report-split">
        <div style="display:flex;flex-direction:column;gap:12px;">
          <h2 style="font-size:15px;font-weight:600;">已发布内容</h2>
          <div id="publish-history-list" class="ios-list">
            <p v-if="!publishedItems.length" class="muted-label">暂无已发布记录。</p>
            <div
              v-for="item in publishedItems"
              :key="item.id"
              class="ios-row is-clickable publish-history-row"
              @click="onHistoryRowClick($event, item.id)"
            >
              <div class="ios-row-main">
                <div class="ios-row-title">{{ item.title }}</div>
                <div class="ios-row-meta" style="margin-top:4px;">
                  <span>{{ formatDate(item.publishedAt) }}</span>
                  <a
                    v-if="safeUrl(item.publishedUrl)"
                    :href="safeUrl(item.publishedUrl)"
                    class="muted-link"
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerpolicy="no-referrer"
                  >原文链接</a>
                  <span v-else class="muted-label">网址不可用</span>
                </div>
              </div>
              <div class="ios-row-meta">
                <n-button size="tiny" quaternary @click.stop="wb.openItem(item.id, { allowPublished: true })">查看原稿</n-button>
                <n-button size="tiny" secondary @click.stop="jumpToMetrics(item.id)">录入指标</n-button>
              </div>
            </div>
          </div>

          <div v-if="rep?.best" id="best-item" class="ios-inset-panel" style="gap:4px;">
            <strong>当前表现参考：{{ rep.best.title }}</strong>
            <p class="muted-label">
              浏览 {{ formatNumber(rep.best.views) }} · 互动 {{ formatNumber(rep.best.interactions) }} · 互动率 {{ formatRate(rep.best.rate) }}
            </p>
          </div>

          <ul id="recommendations" style="padding-left:18px;font-size:13.5px;color:#48484a;line-height:1.65;">
            <li v-for="(msg, idx) in rep?.recommendations || []" :key="idx">{{ msg }}</li>
          </ul>
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;">
          <h2 style="font-size:15px;font-weight:600;">录入真实数据</h2>
          <form v-if="publishedItems.length" id="metrics-form" style="display:flex;flex-direction:column;gap:12px;" @submit.prevent="submitMetrics">
            <div>
              <label for="metrics-item" style="display:block;font-size:13px;font-weight:500;margin-bottom:4px;">选择已发布内容</label>
              <n-select
                id="metrics-item"
                :value="selectedMetricsId"
                :options="publishedSelectOptions"
                :disabled="wb.busy.value"
                placeholder="请选择已发布内容"
                @update:value="onMetricsItemChange"
              />
            </div>

            <div class="metrics-grid">
              <div>
                <label for="m-views" style="display:block;font-size:12.5px;margin-bottom:3px;">浏览量</label>
                <input id="m-views" v-model="metricsForm.views" class="ios-num-input" name="views" type="number" min="0" max="1000000000" step="1" required inputmode="numeric" :disabled="wb.busy.value" />
              </div>
              <div>
                <label for="m-likes" style="display:block;font-size:12.5px;margin-bottom:3px;">点赞数</label>
                <input id="m-likes" v-model="metricsForm.likes" class="ios-num-input" name="likes" type="number" min="0" max="1000000000" step="1" required inputmode="numeric" :disabled="wb.busy.value" />
              </div>
              <div>
                <label for="m-comments" style="display:block;font-size:12.5px;margin-bottom:3px;">评论数</label>
                <input id="m-comments" v-model="metricsForm.comments" class="ios-num-input" name="comments" type="number" min="0" max="1000000000" step="1" required inputmode="numeric" :disabled="wb.busy.value" />
              </div>
              <div>
                <label for="m-saves" style="display:block;font-size:12.5px;margin-bottom:3px;">收藏数</label>
                <input id="m-saves" v-model="metricsForm.saves" class="ios-num-input" name="saves" type="number" min="0" max="1000000000" step="1" required inputmode="numeric" :disabled="wb.busy.value" />
              </div>
            </div>

            <p id="metrics-last-recorded" class="muted-label">{{ lastRecordedText }}</p>
            <p v-if="metricsError" id="metrics-error" class="form-error" role="alert">{{ metricsError }}</p>
            <div>
              <n-button id="save-metrics" attr-type="submit" type="primary" size="small" :disabled="wb.busy.value">保存数据</n-button>
            </div>
          </form>
          <p v-else id="metrics-empty" class="muted-label">暂无已登记发布的内容。</p>
        </div>
      </div>

      <div class="table-scroll" style="margin-top:8px;">
        <table class="ios-table">
          <thead>
            <tr>
              <th scope="col">内容</th>
              <th scope="col">浏览</th>
              <th scope="col">点赞</th>
              <th scope="col">评论</th>
              <th scope="col">收藏</th>
              <th scope="col">互动率</th>
            </tr>
          </thead>
          <tbody id="report-rows">
            <tr v-if="!rep || !rep.rows?.length">
              <td colspan="6" class="muted-label">{{ rep ? '尚未录入指标数据' : '暂无指标记录' }}</td>
            </tr>
            <tr v-for="row in rep?.rows || []" v-else :key="row.id">
              <td>
                <button type="button" class="table-link-btn" @click="wb.openItem(row.id, { allowPublished: true })">{{ row.title }}</button>
              </td>
              <td>{{ formatNumber(row.views) }}</td>
              <td>{{ formatNumber(row.likes) }}</td>
              <td>{{ formatNumber(row.comments) }}</td>
              <td>{{ formatNumber(row.saves) }}</td>
              <td>{{ formatRate(row.rate) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { NTabs, NTab, NButton, NSelect } from 'naive-ui';
import { formatDate, formatNumber, formatRate, safeUrl, sortNewest } from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const metricsError = ref('');
const metricsForm = reactive({ views: '', likes: '', comments: '', saves: '' });
const metricsBaseline = ref('');

const rep = computed(() => props.wb.report.value);
const totalInteractions = computed(() => {
  const t = rep.value?.totals;
  return t ? t.likes + t.comments + t.saves : 0;
});

const publishedItems = computed(() => {
  const items = (props.wb.state.value?.items || []).filter(item => item.status === 'published');
  return sortNewest(items, 'publishedAt');
});

const publishedSelectOptions = computed(() => publishedItems.value.map(item => ({
  label: item.title,
  value: item.id,
})));

const selectedMetricsId = computed(() => {
  const list = publishedItems.value;
  if (!list.length) return '';
  const cur = props.wb.metricsSelected.value;
  return list.some(i => i.id === cur) ? cur : list[0].id;
});

const lastRecordedText = computed(() => {
  const cur = publishedItems.value.find(i => i.id === selectedMetricsId.value);
  return cur?.metrics ? `上次录入：${formatDate(cur.metrics.recordedAt)}` : '尚未录入数据';
});

function fillMetrics(id) {
  const item = publishedItems.value.find(c => c.id === id);
  metricsForm.views = item?.metrics?.views !== undefined ? String(item.metrics.views) : '';
  metricsForm.likes = item?.metrics?.likes !== undefined ? String(item.metrics.likes) : '';
  metricsForm.comments = item?.metrics?.comments !== undefined ? String(item.metrics.comments) : '';
  metricsForm.saves = item?.metrics?.saves !== undefined ? String(item.metrics.saves) : '';
  metricsBaseline.value = JSON.stringify(metricsForm);
  props.wb.metricsDirty.value = false;
  props.wb.metricsSelected.value = id;
  metricsError.value = '';
}

watch(selectedMetricsId, id => {
  if (id) fillMetrics(id);
  else {
    metricsBaseline.value = '';
    props.wb.metricsDirty.value = false;
  }
}, { immediate: true });

watch(metricsForm, () => {
  props.wb.metricsDirty.value = Boolean(metricsBaseline.value) && JSON.stringify(metricsForm) !== metricsBaseline.value;
}, { deep: true });

async function onMetricsItemChange(nextId) {
  if (props.wb.busy.value || !nextId || nextId === selectedMetricsId.value) return;
  if (props.wb.metricsDirty.value) {
    const ok = await props.wb.confirmAction({
      title: '切换复盘内容',
      content: '当前指标有尚未保存的修改，切换将丢失输入，确定切换吗？',
      positiveText: '确认切换',
      type: 'warning',
    });
    if (!ok) return;
  }
  fillMetrics(nextId);
}

function onHistoryRowClick(event, id) {
  if (event.target.closest('a, button')) return;
  props.wb.openItem(id, { allowPublished: true });
}

async function jumpToMetrics(id) {
  if (props.wb.busy.value) return;
  if (!(await props.wb.navigate('report'))) return;
  fillMetrics(id);
  window.setTimeout(() => document.getElementById('m-views')?.focus(), 0);
}

function submitMetrics() {
  const id = selectedMetricsId.value;
  props.wb.runAction(metricsError, async () => {
    const payload = {};
    for (const key of ['views', 'likes', 'comments', 'saves']) {
      const raw = String(metricsForm[key] ?? '').trim();
      const val = Number(raw);
      if (!raw || !Number.isSafeInteger(val) || val < 0 || val > 1000000000) {
        throw new Error('请填写有效的非负整数指标。');
      }
      payload[key] = val;
    }
    const item = (props.wb.state.value?.items || []).find(c => c.id === id);
    if (!item || item.status !== 'published') throw new Error('请选择已发布内容。');
    await props.wb.writeState(`/api/items/${encodeURIComponent(id)}/metrics`, 'POST', payload, { metricsSelected: id });
    fillMetrics(id);
    props.wb.invalidateReport();
    await props.wb.loadReport();
    props.wb.showToast('数据已保存');
  });
}
</script>

<style scoped>
.ios-num-input {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #ffffff;
  font-size: 13.5px;
  color: #1d1d1f;
  outline: none;
}

.ios-num-input:focus {
  border-color: #ff2442;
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
</style>
