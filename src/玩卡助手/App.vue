<script setup lang="ts">
import { computed } from 'vue';
import FloatingBall from './components/FloatingBall.vue';
import MainPanel from './components/MainPanel.vue';
import SummaryModal from './components/SummaryModal.vue';
import ResultModal from './components/ResultModal.vue';
import { useRuntimeStore } from './stores/runtime';
import { useSettingsStore } from './stores/settings';

const runtime = useRuntimeStore();
const settings = useSettingsStore();

/**
 * 根节点的类名沿用原版脚本的状态类：
 *   rfj-open        面板展开
 *   rfj-search-on   当前是搜索页
 *   rfj-settings-on 当前是设置页
 *   rfj-hide-ball   隐藏悬浮球
 * 这样 panel.css 里原版的 CSS 规则可以原封不动生效。
 */
const rootClasses = computed(() => ({
  'rfj-open': runtime.isPanelOpen,
  'rfj-search-on': runtime.isPanelOpen && runtime.activeTab === 'search',
  'rfj-settings-on': runtime.isPanelOpen && runtime.activeTab === 'settings',
  'rfj-hide-ball': !!settings.data.hideFloatingBall,
  'rfj-range-active': !!runtime.activeRange,
}));

/** 根节点就是原版的 #ID 容器：固定在悬浮球位置，尺寸由 --rfj-ball 控制 */
const rootStyle = computed(() => {
  const hide = !!settings.data.hideFloatingBall;
  const size = settings.data.ballSize || 46;
  return {
    left: hide ? '0px' : `${settings.data.ballPosition.x}px`,
    top: hide ? '0px' : `${settings.data.ballPosition.y}px`,
    '--rfj-ball': `${size}px`,
    '--rfj-panel': `${settings.data.panelWidth || 278}px`,
  } as Record<string, string>;
});
</script>

<template>
  <div class="rain-card-assistant-root" :class="rootClasses" :style="rootStyle">
    <FloatingBall />
    <MainPanel />
    <SummaryModal />
    <ResultModal />
  </div>
</template>