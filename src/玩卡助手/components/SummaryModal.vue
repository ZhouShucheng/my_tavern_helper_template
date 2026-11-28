<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { useSettingsStore } from '../stores/settings';
import { buildSummaryGenerationPlan } from '../core/summary-tags';
import { buildFullPromptSections } from '../core/summary-preview';
import { buildRealPromptSections } from '../core/real-prompt-builder';
import { runSummaryViaGenerate } from '../core/summary-runner';
import { getHostWindow, getTavernContentBounds } from '../core/host';
import { computeChatFloorStats } from '../core/floor';

const runtime = useRuntimeStore();
const settings = useSettingsStore();

/** 弹窗范围 = 酒馆内容区（#sheld：菜单栏之下、含输入框），不是浏览器视口 */
const backdropStyle = ref<Record<string, string>>({});
function updateBackdropBounds() {
  const b = getTavernContentBounds(0);
  backdropStyle.value = { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` };
}
watch(
  () => runtime.isSummaryModalOpen,
  open => {
    if (open) updateBackdropBounds();
  },
);
onMounted(() => {
  updateBackdropBounds();
  getHostWindow().addEventListener('resize', updateBackdropBounds);
});
onBeforeUnmount(() => {
  getHostWindow().removeEventListener('resize', updateBackdropBounds);
});

const promptText = ref(settings.data.defaultPrompt || '');
const tagText = ref(settings.data.defaultTag || 'summary_context');
const previewText = ref('');
const previewNote = ref('');
const isPreviewing = ref(false);
const tipText = ref('');

function parseRange(raw: string): { start: number; end: number } | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const m = s.match(/^(\d+)\s*[-~—到]\s*(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return { start: n, end: n };
  }
  return null;
}

function buildPlanOrTip() {
  const r = parseRange(runtime.summaryRange);
  if (!r) {
    tipText.value = '请先填写总结区间，例如 1-10';
    return null;
  }
  try {
    return buildSummaryGenerationPlan(r.start, r.end, tagText.value || settings.data.defaultTag, promptText.value);
  } catch (err: any) {
    tipText.value = '生成计划失败：' + (err?.message || err);
    return null;
  }
}

async function openPreviewPage() {
  const plan = buildPlanOrTip();
  if (!plan) return;
  runtime.summaryTag = tagText.value || settings.data.defaultTag;
  runtime.summaryCustomPrompt = promptText.value;
  runtime.isSummaryModalOpen = false;
  runtime.isPreviewLoading = true;
  runtime.previewSections = [];
  runtime.previewNoteText = '';
  runtime.setActiveTab('summary-preview');
  try {
    // 优先走酒馆真实管线（与魔法棒提示词查看器同源）
    const real = await buildRealPromptSections(plan);
    runtime.previewSections = real.sections;
    runtime.previewNoteText = real.noteText;
  } catch (realErr: any) {
    // 真实管线不可用时降级为本地模拟拼装，并注明
    try {
      const { sections, noteText } = await buildFullPromptSections(plan, true);
      runtime.previewSections = sections;
      runtime.previewNoteText =
        `⚠️ 真实管线不可用（${realErr?.message || realErr}），以下为本地模拟拼装：` + noteText;
    } catch (err: any) {
      runtime.previewNoteText = '预览失败：' + (err?.message || err);
    }
  } finally {
    runtime.isPreviewLoading = false;
  }
}

async function confirmSummary() {
  const plan = buildPlanOrTip();
  if (!plan) return;
  runtime.setSummaryStatus({ isGenerating: true, stage: 'generating', text: '正在发起总结任务...', errorMsg: '' });
  runtime.isSummaryModalOpen = false;
  try {
    const { replyText, snapshot } = await runSummaryViaGenerate(plan);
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
    tipText.value = '总结失败：' + (err?.message || err);
  }
}

// 打开时：没填区间就默认最近 10 层
watch(
  () => runtime.isSummaryModalOpen,
  open => {
    if (!open) return;
    previewText.value = '';
    previewNote.value = '';
    tipText.value = '';
    if (!parseRange(runtime.summaryRange)) {
      const stats = computeChatFloorStats();
      if (stats.latestId >= 0) {
        runtime.summaryRange = `${Math.max(0, stats.latestId - 9)}-${stats.latestId}`;
      }
    }
  },
);
</script>

<template>
  <div
    class="rfj-modal-backdrop"
    :style="backdropStyle"
    :class="{ 'rfj-modal-open': runtime.isSummaryModalOpen }"
    role="dialog"
    aria-modal="true"
    aria-label="总结楼层"
    @click.self="runtime.isSummaryModalOpen = false"
  >
    <div class="rfj-modal">
      <div class="rfj-modal-header">
        <span class="rfj-modal-title">总结楼层</span>
        <button type="button" class="rfj-btn rfj-modal-clear" @click="promptText = ''">清空提示词</button>
      </div>

      <div class="rfj-row" style="margin-bottom: 8px">
        <input v-model="runtime.summaryRange" class="rfj-input" type="text" placeholder="区间，如 1-10" aria-label="总结区间" />
        <input v-model="tagText" class="rfj-input" type="text" placeholder="标签 floor_summary" aria-label="总结标签" />
      </div>

      <textarea
        v-model="promptText"
        class="rfj-modal-textarea"
        aria-label="总结提示词"
        placeholder="留空则使用默认提示词"
      ></textarea>
      <div class="rfj-modal-status">
        {{ tipText || '提示：可先点「预览提示词」检查将要发送的完整上下文，再确认生成。' }}
      </div>

      <div class="rfj-modal-footer">
        <button type="button" class="rfj-btn rfj-modal-cancel" @click="runtime.isSummaryModalOpen = false">取消</button>
        <button type="button" class="rfj-btn rfj-modal-preview" :disabled="isPreviewing" @click="openPreviewPage">
          {{ isPreviewing ? '拼装中…' : '预览提示词' }}
        </button>
        <button
          type="button"
          class="rfj-btn rfj-btn-primary rfj-modal-confirm"
          :disabled="runtime.summaryStatus.isGenerating"
          @click="confirmSummary"
        >
          {{ runtime.summaryStatus.isGenerating ? '生成中…' : '确认' }}
        </button>
      </div>
    </div>
  </div>
</template>