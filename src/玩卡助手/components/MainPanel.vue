<script setup lang="ts">
import { computed } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import TabFloor from './TabFloor.vue';
import TabSearch from './TabSearch.vue';
import TabSummary from './TabSummary.vue';
import ResultModal from './ResultModal.vue';
import SettingsModal from './SettingsModal.vue';

const runtime = useRuntimeStore();

const activeTabTitle = computed(() => {
  switch (runtime.activeTab) {
    case 'floor': return '极速直达';
    case 'search': return '语义检索';
    case 'summary': return '智能总结';
    default: return '玩卡助手';
  }
});

/**
 * 面板容器的兜底内联样式。
 * 酒馆页面层级复杂，且 Tailwind 样式一旦没生效，面板就会“透明 + 被盖住”，
 * 所以这里把定位、层级、背景色都用内联样式写死，保证任何情况下都看得见。
 */
const panelFallbackStyle = {
  position: 'fixed' as const,
  zIndex: 2147482000,
  right: '16px',
  top: '64px',
  width: 'min(336px, calc(100vw - 32px))',
  maxHeight: 'calc(100vh - 96px)',
  overflow: 'hidden',
  borderRadius: '16px',
  background: 'rgba(15, 23, 42, 0.96)',
  border: '1px solid rgba(51, 65, 85, 0.8)',
  color: '#f1f5f9',
};
</script>

<template>
  <div>
    <!-- 主操作面板 -->
    <div
      v-if="runtime.isPanelOpen"
      class="fixed z-[99998] right-4 top-16 w-84 max-w-[calc(100vw-2rem)] bg-slate-900/95 border border-slate-700/80 rounded-2xl shadow-2xl backdrop-blur-xl flex flex-col overflow-hidden text-slate-100 transition-all"
      :style="panelFallbackStyle"
    >
      <!-- 面板顶栏 -->
      <div class="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800 bg-slate-950/40 select-none">
        <div class="flex items-center gap-2">
          <span class="text-sm font-semibold tracking-wide flex items-center gap-1.5">
            <span class="text-cyan-400">🧭</span>
            <span>玩卡助手</span>
          </span>
          <span class="text-[11px] text-slate-400 font-normal">· {{ activeTabTitle }}</span>
        </div>
        <div class="flex items-center gap-1">
          <button
            class="p-1 text-slate-400 hover:text-cyan-400 rounded-md transition-colors text-xs"
            title="设置"
            @click="runtime.isSettingsModalOpen = true"
          >
            ⚙️
          </button>
          <button
            class="p-1 text-slate-400 hover:text-white rounded-md transition-colors text-xs"
            title="关闭面板"
            @click="runtime.setPanelOpen(false)"
          >
            ✕
          </button>
        </div>
      </div>

      <!-- 标签页导航栏 -->
      <div class="flex border-b border-slate-800 bg-slate-950/60 p-1 gap-1 text-xs select-none">
        <button
          class="flex-1 py-1.5 rounded-lg font-medium transition-all text-center"
          :class="runtime.activeTab === 'floor' ? 'bg-cyan-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'"
          @click="runtime.setActiveTab('floor')"
        >
          楼层直达
        </button>
        <button
          class="flex-1 py-1.5 rounded-lg font-medium transition-all text-center"
          :class="runtime.activeTab === 'search' ? 'bg-cyan-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'"
          @click="runtime.setActiveTab('search')"
        >
          全篇搜索
        </button>
        <button
          class="flex-1 py-1.5 rounded-lg font-medium transition-all text-center"
          :class="runtime.activeTab === 'summary' ? 'bg-cyan-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'"
          @click="runtime.setActiveTab('summary')"
        >
          区间总结
        </button>
      </div>

      <!-- 面板主体内容展示 -->
      <div class="flex-1 overflow-hidden">
        <TabFloor v-show="runtime.activeTab === 'floor'" />
        <TabSearch v-show="runtime.activeTab === 'search'" />
        <TabSummary v-show="runtime.activeTab === 'summary'" />
      </div>
    </div>

    <!-- 弹窗组件挂载 -->
    <ResultModal />
    <SettingsModal />
  </div>
</template>
