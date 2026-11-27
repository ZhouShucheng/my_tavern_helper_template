<script setup lang="ts">
import { ref } from 'vue';
import { useSettingsStore } from '../stores/settings';
import { useRuntimeStore } from '../stores/runtime';

const settings = useSettingsStore();
const runtime = useRuntimeStore();

const newTag = ref('');
const newPromptLabel = ref('');
const newPromptContent = ref('');

function handleAddTag() {
  const val = newTag.value.trim().replace(/^<|>$/g, '');
  if (!val) return;
  if (!settings.data.tagOptions.includes(val)) {
    settings.data.tagOptions.push(val);
  }
  newTag.value = '';
}

function handleRemoveTag(tag: string) {
  settings.data.tagOptions = settings.data.tagOptions.filter(t => t !== tag);
}

function handleAddPrompt() {
  if (!newPromptLabel.value.trim() || !newPromptContent.value.trim()) return;
  settings.data.quickPrompts.push({
    id: `custom_${Date.now()}`,
    label: newPromptLabel.value.trim(),
    content: newPromptContent.value.trim(),
  });
  newPromptLabel.value = '';
  newPromptContent.value = '';
}

function handleRemovePrompt(id: string) {
  settings.data.quickPrompts = settings.data.quickPrompts.filter(p => p.id !== id);
}
</script>

<template>
  <div
    v-if="runtime.isSettingsModalOpen"
    class="fixed inset-0 z-[100000] flex items-center justify-center p-3 bg-black/75 backdrop-blur-sm"
  >
    <div class="w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden text-slate-100">
      <div class="flex items-center justify-between px-4 py-3 border-b border-slate-800">
        <span class="text-sm font-semibold">⚙️ 玩卡助手设置 (配置双向同步变量)</span>
        <button class="text-slate-400 hover:text-white p-1 rounded-lg text-lg" @click="runtime.isSettingsModalOpen = false">✕</button>
      </div>

      <div class="p-4 flex-1 overflow-y-auto space-y-4 text-xs">
        <!-- 悬浮球设置 -->
        <div class="space-y-2">
          <span class="font-medium text-slate-300">悬浮球行为</span>
          <div class="space-y-2 pl-1">
            <label class="flex items-center gap-2 cursor-pointer">
              <input v-model="settings.data.hideFloatingBall" type="checkbox" class="accent-cyan-500 rounded" />
              <span class="text-slate-300">隐藏悬浮球 (可通过魔法棒或酒馆按钮打开面板)</span>
            </label>
            <div class="flex items-center justify-between">
              <span class="text-slate-400">尺寸: {{ settings.data.ballSize }}px</span>
              <input v-model.number="settings.data.ballSize" type="range" min="28" max="60" class="accent-cyan-500 w-32" />
            </div>
            <div class="flex items-center justify-between">
              <span class="text-slate-400">透明度: {{ settings.data.ballOpacity }}</span>
              <input v-model.number="settings.data.ballOpacity" type="range" min="0.3" max="1" step="0.05" class="accent-cyan-500 w-32" />
            </div>
          </div>
        </div>

        <!-- 包装标签列表管理 -->
        <div class="space-y-2 pt-2 border-t border-slate-800">
          <span class="font-medium text-slate-300">可用标签选项</span>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="tag in settings.data.tagOptions"
              :key="tag"
              class="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 flex items-center gap-1.5 text-cyan-300 text-[11px]"
            >
              <span>{{ tag }}</span>
              <button class="hover:text-rose-400" @click="handleRemoveTag(tag)">✕</button>
            </span>
          </div>
          <div class="flex gap-2 pt-1">
            <input
              v-model="newTag"
              type="text"
              placeholder="新标签名 (不带括号)"
              class="flex-1 px-2.5 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs"
              @keyup.enter="handleAddTag"
            />
            <button class="px-3 py-1 bg-cyan-600 hover:bg-cyan-500 rounded-lg text-xs font-medium" @click="handleAddTag">添加</button>
          </div>
        </div>

        <!-- 快捷提示词管理 -->
        <div class="space-y-2 pt-2 border-t border-slate-800">
          <span class="font-medium text-slate-300">快捷提示词模板</span>
          <div class="space-y-1.5 max-h-40 overflow-y-auto">
            <div
              v-for="qp in settings.data.quickPrompts"
              :key="qp.id"
              class="flex justify-between items-center p-2 rounded bg-slate-950/80 border border-slate-800 text-[11px]"
            >
              <div class="truncate pr-2">
                <span class="text-cyan-400 font-medium">{{ qp.label }}:</span>
                <span class="text-slate-400 pl-1">{{ qp.content }}</span>
              </div>
              <button class="text-slate-500 hover:text-rose-400 shrink-0" @click="handleRemovePrompt(qp.id)">✕</button>
            </div>
          </div>

          <div class="space-y-1.5 pt-1">
            <input
              v-model="newPromptLabel"
              type="text"
              placeholder="模板标签名 (如: 简短回顾)"
              class="w-full px-2.5 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs"
            />
            <textarea
              v-model="newPromptContent"
              rows="2"
              placeholder="提示词正文..."
              class="w-full px-2.5 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs"
            ></textarea>
            <button
              class="w-full py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-medium transition-colors"
              @click="handleAddPrompt"
            >
              添加快捷提示词
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
