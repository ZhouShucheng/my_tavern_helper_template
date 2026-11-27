<script setup lang="ts">
import { ref, computed } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { useSettingsStore } from '../stores/settings';
import { buildFullPromptSections } from '../core/summary-preview';
import { runSummaryViaGenerate, placeSummaryAtTargetFloor } from '../core/summary-runner';
import { buildSummaryGenerationPlan, readAllChatMessagesSafe } from '../core/summary-tags';

const runtime = useRuntimeStore();
const settings = useSettingsStore();

const startFloorInput = ref(runtime.summaryStartFloor || '');
const endFloorInput = ref(runtime.summaryEndFloor || '');
const targetFloorInput = ref('');
const customPrompt = ref(runtime.summaryCustomPrompt || settings.data.defaultPrompt || '');
const selectedTag = ref(settings.data.defaultTag || 'summary_context');

const isPreviewing = ref(false);

const activeTagOptions = computed(() => {
  return settings.data.tagOptions || ['summary_context', 'observed_context', 'memory_block', 'story_recap'];
});

function handleQuickPromptSelect(promptText: string) {
  customPrompt.value = promptText;
}

function handleSelectRecentRange(recentCount: number) {
  const msgs = readAllChatMessagesSafe();
  if (!msgs.length) return;
  const maxId = msgs.length - 1;
  const startId = Math.max(0, maxId - recentCount + 1);
  startFloorInput.value = String(startId);
  endFloorInput.value = String(maxId);
}

async function handlePreview() {
  const start = parseInt(startFloorInput.value.trim(), 10);
  const end = parseInt(endFloorInput.value.trim(), 10);
  if (isNaN(start) || isNaN(end)) {
    toastr?.warning?.('请先填写有效的起始与结束楼层');
    return;
  }

  isPreviewing.value = true;
  try {
    const plan = buildSummaryGenerationPlan(start, end, selectedTag.value, customPrompt.value);
    const { sections, noteText } = await buildFullPromptSections(plan, true);
    runtime.setPreview(sections, noteText);
    runtime.isPanelOpen = true;
  } catch (err: any) {
    toastr?.error?.(`生成预览失败: ${err?.message || err}`);
  } finally {
    isPreviewing.value = false;
  }
}

async function handleStartGenerate() {
  const start = parseInt(startFloorInput.value.trim(), 10);
  const end = parseInt(endFloorInput.value.trim(), 10);
  if (isNaN(start) || isNaN(end)) {
    toastr?.warning?.('请先填写有效的起始与结束楼层');
    return;
  }

  runtime.setSummaryStatus({
    isGenerating: true,
    stage: 'generating',
    text: '正在发起总结任务...',
    errorMsg: '',
  });

  try {
    const plan = buildSummaryGenerationPlan(start, end, selectedTag.value, customPrompt.value);
    const { replyText, audit, snapshot } = await runSummaryViaGenerate(plan);
    
    runtime.setLastCapturedRequest(snapshot);
    runtime.setSummaryStatus({
      isGenerating: false,
      stage: 'success',
      text: '总结生成成功',
      resultText: replyText,
      hasResult: true,
    });
    runtime.isResultModalOpen = true;
  } catch (err: any) {
    runtime.setSummaryStatus({
      isGenerating: false,
      stage: 'error',
      text: '总结失败',
      errorMsg: err?.message || String(err),
    });
    toastr?.error?.(`总结生成出错: ${err?.message || err}`);
  }
}
</script>

<template>
  <div class="flex flex-col space-y-3.5 p-3 text-sm text-slate-200 overflow-y-auto max-h-[460px]">
    <!-- 区间楼层输入 -->
    <div class="space-y-1.5">
      <label class="text-xs text-slate-400 font-medium">总结楼层区间 (#起 - #止):</label>
      <div class="flex items-center gap-2">
        <input
          v-model="startFloorInput"
          type="number"
          placeholder="起始楼层"
          class="w-1/2 px-3 py-1.5 bg-slate-900/80 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
        />
        <span class="text-slate-500">至</span>
        <input
          v-model="endFloorInput"
          type="number"
          placeholder="结束楼层"
          class="w-1/2 px-3 py-1.5 bg-slate-900/80 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
        />
      </div>

      <!-- 快速最近范围选择 -->
      <div class="flex gap-1.5 pt-1 text-[11px]">
        <span class="text-slate-500 self-center">快捷选择:</span>
        <button
          v-for="num in [10, 20, 50, 100]"
          :key="num"
          class="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors border border-slate-700/60"
          @click="handleSelectRecentRange(num)"
        >
          近{{ num }}楼
        </button>
      </div>
    </div>

    <!-- 包装标签与注入配置 -->
    <div class="space-y-1.5">
      <label class="text-xs text-slate-400 font-medium">总结上下文包装标签:</label>
      <select
        v-model="selectedTag"
        class="w-full px-2.5 py-1.5 bg-slate-900/80 border border-slate-700 rounded-lg text-xs text-cyan-300 focus:outline-none focus:border-cyan-500 cursor-pointer"
      >
        <option v-for="tag in activeTagOptions" :key="tag" :value="tag">
          &lt;{{ tag }}&gt; ... &lt;/{{ tag }}&gt;
        </option>
      </select>
    </div>

    <!-- 提示词输入与快捷模板 -->
    <div class="space-y-1.5">
      <div class="flex justify-between items-center text-xs text-slate-400">
        <span class="font-medium">总结提示词 (Prompt):</span>
        <span class="text-[11px] text-slate-500">可包含宏 {{char}} / {{user}}</span>
      </div>
      <textarea
        v-model="customPrompt"
        rows="3"
        placeholder="输入发给模型的总结要求..."
        class="w-full px-3 py-2 bg-slate-900/80 border border-slate-700 rounded-lg text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-colors resize-y leading-relaxed"
      ></textarea>

      <!-- 快捷提示词标签流 -->
      <div v-if="settings.data.quickPrompts?.length" class="flex flex-wrap gap-1.5 pt-1">
        <button
          v-for="qp in settings.data.quickPrompts"
          :key="qp.id"
          class="px-2 py-1 rounded bg-slate-800/80 hover:bg-slate-700 text-[11px] text-slate-300 border border-slate-700/60 transition-colors max-w-[130px] truncate"
          :title="qp.content"
          @click="handleQuickPromptSelect(qp.content)"
        >
          {{ qp.label }}
        </button>
      </div>
    </div>

    <!-- 底部操作按钮群 -->
    <div class="flex gap-2 pt-2 border-t border-slate-800">
      <button
        class="flex-1 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700/80 transition-colors flex items-center justify-center gap-1.5"
        :disabled="isPreviewing"
        @click="handlePreview"
      >
        <span>👁️</span>
        <span>{{ isPreviewing ? '拼装预览中...' : '预览原生发前上下文' }}</span>
      </button>

      <button
        class="flex-1 py-2 bg-cyan-600 hover:bg-cyan-500 active:bg-cyan-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-all flex items-center justify-center gap-1.5"
        :disabled="runtime.summaryStatus.isGenerating"
        @click="handleStartGenerate"
      >
        <span>⚡</span>
        <span>{{ runtime.summaryStatus.isGenerating ? 'AI 生成中...' : '开始总结并抓包' }}</span>
      </button>
    </div>

    <!-- 上次实发抓包入口 -->
    <div v-if="runtime.lastCapturedRequest" class="text-center pt-1">
      <button
        class="text-[11px] text-amber-400 hover:text-amber-300 underline underline-offset-2 transition-colors"
        @click="runtime.isResultModalOpen = true"
      >
        查看上次实发抓包明细 ({{ runtime.lastCapturedRequest.timeStr }})
      </button>
    </div>
  </div>
</template>
