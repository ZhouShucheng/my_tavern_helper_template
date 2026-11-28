<script setup lang="ts">
import { computed } from 'vue';
import FloatingBall from './components/FloatingBall.vue';
import MainPanel from './components/MainPanel.vue';
import SummaryModal from './components/SummaryModal.vue';
import ResultModal from './components/ResultModal.vue';
import { useRuntimeStore } from './stores/runtime';
import { useSettingsStore } from './stores/settings';
import { getHostDocument } from './core/host';

const runtime = useRuntimeStore();
const settings = useSettingsStore();
/**
 * Teleport 的目标必须是「宿主文档」的 body。
 * 脚本运行在酒馆助手的 iframe 沙箱里，Vue 解析 to="body" 时会用 iframe 自己的 document，
 * 弹窗会被渲染进 iframe（结果就是完全看不到）。这里显式绑定宿主 document.body。
 */
const modalHostTarget = getHostDocument().body;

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
  'rfj-detail-on': runtime.isPanelOpen && runtime.activeTab === 'floor-detail',
  'rfj-preview-on': runtime.isPanelOpen && runtime.activeTab === 'summary-preview',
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
  </div>

  <!--
    弹窗必须脱离面板和 root：
    1) .rfj-panel 带 backdrop-filter，会把内部 position:fixed 的包含块锁死；
    2) 酒馆的 <html> 带 transform:matrix(...) 且高度为 0，会让 fixed 的包含块变成 0 高 ——
       这就是「总结弹窗错位、看不到完整页面」的真正原因（backdrop 只剩 padding 的 24px，
       modal 的 y 变成 -287 跑到屏幕外）。
    因此这里 teleport 到 body，并由 .rfj-modal-host 把 backdrop 改成 absolute
    （body 自身是 position:fixed 且尺寸等于视口，absolute 相对它才是正确的全屏）。
  -->
  <Teleport v-if="modalHostTarget" :to="modalHostTarget">
    <div class="rain-card-assistant-root rfj-modal-host">
      <SummaryModal />
      <ResultModal />
    </div>
  </Teleport>
</template>