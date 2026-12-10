<template>
  <div id="settings-pane-prefs" class="pref-pane">
    <section class="pref-section">
      <h3>外观</h3>
      <div class="pref-card">
        <div class="pref-row">
          <div class="pref-text">
            <b>主题模式</b>
            <span>全站语义色彩变量，浅色与深色即时切换</span>
          </div>
          <div class="pref-seg" role="radiogroup" aria-label="主题模式">
            <button
              v-for="opt in themeOptions"
              :key="opt.value"
              type="button"
              role="radio"
              :aria-checked="wb.prefs.themeMode === opt.value"
              :data-theme-mode="opt.value"
              class="pref-seg-btn"
              :class="{ on: wb.prefs.themeMode === opt.value }"
              @click="wb.prefs.themeMode = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div class="pref-row">
          <div class="pref-text">
            <b>主色调</b>
            <span>下拉选择强调色</span>
          </div>
          <n-select
            id="pref-accent-select"
            v-model:value="wb.prefs.accentColor"
            :options="accentOptions"
            :render-label="renderAccentLabel"
            size="small"
            class="pref-accent-select"
            aria-label="主色调"
          />
        </div>

        <div class="pref-row">
          <div class="pref-text">
            <b>液态玻璃风格（Liquid Glass）</b>
            <span>划过导航按键、页签与操作按钮时启用液态玻璃滑行胶囊、光学折射与弹性回弹</span>
          </div>
          <n-switch id="pref-liquid-glass" v-model:value="wb.prefs.liquidGlass" />
        </div>

        <div class="pref-row">
          <div class="pref-text">
            <b>字体与界面密度</b>
            <span>联动调整全站字号、侧边栏宽度与卡片间距</span>
          </div>
          <div class="pref-seg" role="radiogroup" aria-label="字体与界面密度">
            <button
              v-for="opt in fontOptions"
              :key="opt.value"
              type="button"
              role="radio"
              :aria-checked="wb.prefs.fontSize === opt.value"
              :data-font-size="opt.value"
              class="pref-seg-btn"
              :class="{ on: wb.prefs.fontSize === opt.value }"
              @click="wb.prefs.fontSize = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div class="pref-row">
          <div class="pref-text">
            <b>侧边栏默认状态</b>
            <span>下次打开工作台时的初始样子</span>
          </div>
          <div class="pref-seg" role="radiogroup" aria-label="侧边栏默认状态">
            <button
              v-for="opt in sidebarOptions"
              :key="opt.value"
              type="button"
              role="radio"
              :aria-checked="wb.prefs.sidebarDefault === opt.value"
              :data-sidebar-default="opt.value"
              class="pref-seg-btn"
              :class="{ on: wb.prefs.sidebarDefault === opt.value }"
              @click="wb.prefs.sidebarDefault = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <section class="pref-section">
      <h3>写作</h3>
      <div class="pref-card">
        <div class="pref-row">
          <div class="pref-text">
            <b>发布前检查默认附加 AI 核查</b>
            <span>开启后每次检查会同步对照知识库核查，产生少量模型费用</span>
          </div>
          <n-switch id="pref-default-ai-verify" v-model:value="wb.prefs.defaultAiVerify" />
        </div>
        <div class="pref-row">
          <div class="pref-text">
            <b>关闭页面前提醒未保存修改</b>
            <span>模型请求进行中始终提醒</span>
          </div>
          <n-switch id="pref-ask-before-leave" v-model:value="wb.prefs.askBeforeLeave" />
        </div>
      </div>
    </section>

    <section class="pref-section">
      <h3>快捷键与关于</h3>
      <div class="pref-card">
        <div class="pref-row">
          <div class="pref-text">
            <b>快捷键</b>
            <span><kbd>Esc</kbd> 关闭设置页或对话框</span>
          </div>
        </div>
        <div class="pref-row">
          <div class="pref-text">
            <b>运行模式</b>
            <span>{{ isMultiTenant ? '多用户云端模式 · 数据与密钥按账号隔离' : '本地单机模式 · 数据保存在本机' }}</span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, h } from 'vue';
import { NSelect, NSwitch } from 'naive-ui';
import { ACCENT_PRESETS } from '../../theme.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const isMultiTenant = computed(() => props.wb.auth?.mode === 'multi_tenant');

const themeOptions = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
];

const accentOptions = Object.values(ACCENT_PRESETS).map(preset => ({
  label: preset.label,
  value: preset.id,
  swatch: preset.swatch,
}));

function renderAccentLabel(option) {
  return h(
    'span',
    { style: 'display:inline-flex;align-items:center;gap:8px;' },
    [
      h('span', {
        class: 'accent-dot',
        style: `background:${option.swatch || 'var(--accent)'};`,
      }),
      h('span', null, option.label),
    ],
  );
}

const fontOptions = [
  { value: 's', label: '小 · 紧凑' },
  { value: 'm', label: '标准' },
  { value: 'l', label: '大 · 舒展' },
];

const sidebarOptions = [
  { value: 'expanded', label: '展开' },
  { value: 'collapsed', label: '折叠' },
  { value: 'remember', label: '记住上次' },
];
</script>

<style scoped>
.pref-accent-select {
  width: 156px;
  flex-shrink: 0;
}
</style>
