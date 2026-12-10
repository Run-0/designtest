<template>
  <aside id="sidebar" class="sidebar" :class="{ 'is-collapsed': collapsed }" aria-label="主导航">
    <div class="sidebar-top">
      <button
        id="toggle-sidebar-btn"
        class="icon-btn"
        type="button"
        title="收起/展开侧边栏"
        aria-label="收起或展开侧边栏"
        @click="$emit('toggle-collapse')"
      >
        <AppIcon name="sidebar" />
      </button>
    </div>

    <nav
      ref="navElRef"
      class="sidebar-nav"
      @pointermove="navPill.onPointerMove"
      @pointerdown="navPill.onPointerDown"
      @pointerleave="navPill.onPointerLeave"
    >
      <div
        v-if="liquidGlass"
        class="lg-glide-pill"
        :class="{ 'is-hovering': navPill.pill.hovering, 'is-pressed': navPill.pill.pressed }"
        :style="navPill.pillStyle()"
        aria-hidden="true"
      ></div>
      <div class="tree-group" :class="{ collapsed: planCollapsed }">
        <button
          class="tree-parent"
          type="button"
          :aria-expanded="!planCollapsed"
          @click="planCollapsed = !planCollapsed"
        >
          <AppIcon name="plan" />
          <span class="nav-label">选题策划</span>
          <AppIcon name="chevron" class="chevron-icon" />
        </button>
        <div class="tree-children">
          <button
            class="nav-link"
            :class="{ active: activePage === 'planning' }"
            :aria-current="activePage === 'planning' ? 'page' : undefined"
            data-page="planning"
            type="button"
            @click="$emit('navigate', 'planning')"
          >
            <span class="nav-label">待写选题</span>
          </button>
          <button
            class="nav-link"
            :class="{ active: activePage === 'idea' }"
            :aria-current="activePage === 'idea' ? 'page' : undefined"
            data-page="idea"
            type="button"
            @click="$emit('navigate', 'idea')"
          >
            <span class="nav-label">评估新想法</span>
          </button>
        </div>
      </div>

      <button
        class="nav-link top-link"
        :class="{ active: activePage === 'studio' }"
        :aria-current="activePage === 'studio' ? 'page' : undefined"
        data-page="studio"
        type="button"
        @click="$emit('navigate', 'studio')"
      >
        <AppIcon name="studio" />
        <span class="nav-label">创作空间</span>
      </button>

      <button
        class="nav-link top-link"
        :class="{ active: activePage === 'sources' }"
        :aria-current="activePage === 'sources' ? 'page' : undefined"
        data-page="sources"
        type="button"
        @click="$emit('navigate', 'sources')"
      >
        <AppIcon name="book" />
        <span class="nav-label">知识库</span>
      </button>

      <div class="tree-group" :class="{ collapsed: publishCollapsed }">
        <button
          class="tree-parent"
          type="button"
          :aria-expanded="!publishCollapsed"
          @click="publishCollapsed = !publishCollapsed"
        >
          <AppIcon name="publish" />
          <span class="nav-label">发布与复盘</span>
          <AppIcon name="chevron" class="chevron-icon" />
        </button>
        <div class="tree-children">
          <button
            class="nav-link"
            :class="{ active: activePage === 'publish' }"
            :aria-current="activePage === 'publish' ? 'page' : undefined"
            data-page="publish"
            type="button"
            @click="$emit('navigate', 'publish')"
          >
            <span class="nav-label">发布管理</span>
          </button>
          <button
            class="nav-link"
            :class="{ active: activePage === 'report' }"
            :aria-current="activePage === 'report' ? 'page' : undefined"
            data-page="report"
            type="button"
            @click="$emit('navigate', 'report')"
          >
            <span class="nav-label">数据复盘</span>
          </button>
          <button
            class="nav-link"
            :class="{ active: activePage === 'diagnose' }"
            :aria-current="activePage === 'diagnose' ? 'page' : undefined"
            data-page="diagnose"
            type="button"
            @click="$emit('navigate', 'diagnose')"
          >
            <span class="nav-label">AI 诊断</span>
          </button>
        </div>
      </div>
    </nav>

    <div class="sidebar-footer">
      <button id="open-settings-modal" class="nav-link top-link" :class="{ active: settingsActive }" type="button" @click="$emit('open-settings')">
        <AppIcon name="settings" />
        <span class="nav-label">设置</span>
      </button>
    </div>
  </aside>
</template>

<script setup>
import { ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import { useLiquidNavPill } from '../composables/useLiquidNavPill.js';

const props = defineProps({
  activePage: { type: String, required: true },
  settingsActive: { type: Boolean, default: false },
  collapsed: { type: Boolean, default: false },
  liquidGlass: { type: Boolean, default: false },
});

defineEmits(['navigate', 'toggle-collapse', 'open-settings']);

const navElRef = ref(null);
const planCollapsed = ref(false);
const publishCollapsed = ref(false);

const navPill = useLiquidNavPill(
  navElRef,
  '.nav-link, .tree-parent',
  () => props.liquidGlass,
  [() => props.activePage, () => props.settingsActive, () => props.collapsed, planCollapsed, publishCollapsed],
);

watch(() => props.activePage, page => {
  if (page === 'planning' || page === 'idea') planCollapsed.value = false;
  if (page === 'publish' || page === 'report' || page === 'diagnose') publishCollapsed.value = false;
});
</script>
