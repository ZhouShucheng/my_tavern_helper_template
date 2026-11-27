<script setup lang="ts">
import { ref } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { searchChatFloors } from '../core/search';
import { stabilizedLocateFloor } from '../core/floor';

const runtime = useRuntimeStore();
const isSearching = ref(false);

function triggerSearch() {
  if (!runtime.searchQuery.trim()) return;
  isSearching.value = true;
  try {
    const results = searchChatFloors(runtime.searchQuery, {
      mode: runtime.searchMode,
      includeHidden: runtime.searchIncludeHidden,
    });
    runtime.searchResults = results;
  } finally {
    isSearching.value = false;
  }
}

function handleSelectFloor(floorId: number) {
  stabilizedLocateFloor(floorId, -100);
}
</script>

<template>
  <div class="flex flex-col h-full space-y-3 p-3 text-sm text-slate-200">
    <!-- 搜索输入区 -->
    <div class="space-y-2">
      <div class="flex gap-2">
        <input
          v-model="runtime.searchQuery"
          type="text"
          placeholder="搜索关键词 (支持多词空格 或 /regex/)"
          class="flex-1 px-3 py-2 bg-slate-900/80 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-colors"
          @keyup.enter="triggerSearch"
        />
        <button
          class="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white font-medium rounded-lg text-xs transition-colors"
          :disabled="isSearching || !runtime.searchQuery.trim()"
          @click="triggerSearch"
        >
          {{ isSearching ? '搜索中' : '搜索' }}
        </button>
      </div>

      <!-- 模式筛选栏 -->
      <div class="flex items-center justify-between text-xs text-slate-400 pt-1">
        <div class="flex gap-3">
          <label class="flex items-center gap-1 cursor-pointer">
            <input v-model="runtime.searchMode" type="radio" value="content" class="accent-cyan-500" />
            <span>正文</span>
          </label>
          <label class="flex items-center gap-1 cursor-pointer">
            <input v-model="runtime.searchMode" type="radio" value="thought" class="accent-cyan-500" />
            <span>内心独白</span>
          </label>
          <label class="flex items-center gap-1 cursor-pointer">
            <input v-model="runtime.searchMode" type="radio" value="all" class="accent-cyan-500" />
            <span>全部文本</span>
          </label>
        </div>
        <label class="flex items-center gap-1 cursor-pointer">
          <input v-model="runtime.searchIncludeHidden" type="checkbox" class="accent-cyan-500 rounded" />
          <span>含隐藏楼层</span>
        </label>
      </div>
    </div>

    <!-- 搜索结果列表 -->
    <div class="flex-1 overflow-y-auto space-y-2 pr-1 max-h-[380px]">
      <div v-if="runtime.searchResults.length === 0" class="py-8 text-center text-xs text-slate-500">
        {{ runtime.searchQuery ? '未找到相关匹配楼层' : '输入关键词并回车开始检索' }}
      </div>

      <div
        v-for="item in runtime.searchResults"
        :key="item.id"
        class="p-2.5 bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-lg cursor-pointer transition-all space-y-1"
        @click="handleSelectFloor(item.id)"
      >
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold text-cyan-400">#{{ item.id }}</span>
          <span class="text-[11px] px-1.5 py-0.5 rounded bg-slate-900/60 text-slate-400">{{ item.role }}</span>
        </div>
        <div class="text-xs text-slate-300 line-clamp-3 leading-relaxed">
          {{ item.content }}
        </div>
      </div>
    </div>
  </div>
</template>
