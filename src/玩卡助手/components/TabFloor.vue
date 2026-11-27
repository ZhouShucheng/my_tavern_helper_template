<script setup lang="ts">
import { ref, computed } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { useSettingsStore } from '../stores/settings';
import { stabilizedLocateFloor, readAllChatMessagesSafe } from '../core/floor';

const runtime = useRuntimeStore();
const settings = useSettingsStore();

const targetInput = ref('');
const jumpOffset = ref(settings.data.defaultOffset ?? -100);

const parsedTarget = computed(() => {
  const val = parseInt(targetInput.value.trim(), 10);
  return isNaN(val) ? null : val;
});

function jumpTo(floorId: number) {
  if (floorId < 0) return;
  stabilizedLocateFloor(floorId, jumpOffset.value);
}

function handleInputJump() {
  if (parsedTarget.value !== null) {
    jumpTo(parsedTarget.value);
  }
}

function jumpToTop() {
  jumpTo(0);
}

function jumpToBottom() {
  const msgs = readAllChatMessagesSafe();
  if (msgs.length) {
    jumpTo(msgs.length - 1);
  }
}
</script>

<template>
  <div class="space-y-4 p-3 text-sm text-slate-200">
    <!-- 顶部状态信息 -->
    <div class="flex items-center justify-between text-xs text-slate-400 bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/50">
      <div>最新消息楼层: <span class="text-cyan-400 font-semibold">#{{ runtime.maxFloorId }}</span></div>
      <div v-if="runtime.currentVisibleFloor >= 0">当前可见: <span class="text-amber-400 font-semibold">#{{ runtime.currentVisibleFloor }}</span></div>
    </div>

    <!-- 楼层快速定位输入框 -->
    <div class="flex gap-2">
      <div class="relative flex-1">
        <span class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">#</span>
        <input
          v-model="targetInput"
          type="number"
          placeholder="输入目标楼层号 (如 0, 50, 100)"
          class="w-full pl-8 pr-3 py-2 bg-slate-900/80 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-colors"
          @keyup.enter="handleInputJump"
        />
      </div>
      <button
        class="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 active:bg-cyan-700 text-white font-medium rounded-lg shadow-sm transition-all text-xs flex items-center justify-center min-w-[64px]"
        :disabled="parsedTarget === null"
        @click="handleInputJump"
      >
        跳转
      </button>
    </div>

    <!-- 极速快捷楼层操作 -->
    <div class="grid grid-cols-2 gap-2">
      <button
        class="py-2 px-3 bg-slate-800 hover:bg-slate-700 active:bg-slate-900 border border-slate-700/70 rounded-lg text-xs font-medium text-slate-300 transition-colors flex items-center justify-center gap-1.5"
        @click="jumpToTop"
      >
        <span>⏮️</span>
        <span>首楼 (#0)</span>
      </button>
      <button
        class="py-2 px-3 bg-slate-800 hover:bg-slate-700 active:bg-slate-900 border border-slate-700/70 rounded-lg text-xs font-medium text-slate-300 transition-colors flex items-center justify-center gap-1.5"
        @click="jumpToBottom"
      >
        <span>⏭️</span>
        <span>最新楼 (#{{ runtime.maxFloorId }})</span>
      </button>
    </div>

    <!-- 偏移量微调设置 -->
    <div class="pt-2 border-t border-slate-800/80">
      <div class="flex justify-between items-center text-xs text-slate-400 mb-1.5">
        <span>垂直定位对齐偏移 (px):</span>
        <span class="text-cyan-400 font-mono">{{ jumpOffset }}px</span>
      </div>
      <input
        v-model.number="jumpOffset"
        type="range"
        min="-250"
        max="150"
        step="10"
        class="w-full accent-cyan-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
      />
      <div class="flex justify-between text-[10px] text-slate-500 mt-1">
        <span>-250px (偏上)</span>
        <span>0px (置顶)</span>
        <span>+150px (居中偏下)</span>
      </div>
    </div>
  </div>
</template>
