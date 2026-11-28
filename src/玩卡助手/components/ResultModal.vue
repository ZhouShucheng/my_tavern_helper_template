<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, computed, watch } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { placeSummaryAtTargetFloor } from '../core/summary-runner';
import { stabilizedLocateFloor } from '../core/floor';

import { getHostWindow, getTavernContentBounds } from '../core/host';
const runtime = useRuntimeStore();
const backdropStyle = ref<Record<string, string>>({});
function updateBackdropBounds() {
  const b = getTavernContentBounds(0);
  backdropStyle.value = { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` };
}
watch(
  () => runtime.isResultModalOpen,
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
const expanded = ref(false);
const targetFloorInput = ref('');
const isInserting = ref(false);
const isLocating = ref(false);

const text = computed(() => runtime.summaryStatus.resultText || '');
const snapshot = computed(() => runtime.lastCapturedRequest);

const headline = computed(() => {
  if (runtime.summaryStatus.stage === 'error') return '总结生成失败';
  return '总结生成成功';
});

const subline = computed(() => {
  const len = text.value.length;
  const time = snapshot.value?.timeStr ? ` · ${snapshot.value.timeStr}` : '';
  return `共 ${len} 字${time}`;
});

const details = computed(() => {
  const audit = snapshot.value?.audit;
  if (!audit) return '';
  return `${audit.ok ? '标签校验正常' : '标签校验异常'}${audit.summary ? ' · ' + audit.summary : ''}`;
});

function copyText() {
  if (!text.value) return;
  try {
    (globalThis as any).navigator?.clipboard?.writeText(text.value);
    toastr?.success?.('已复制总结内容');
  } catch {
    toastr?.warning?.('复制失败，请手动选择文本');
  }
}

async function insertToFloor() {
  if (!text.value) {
    toastr?.warning?.('总结内容为空，无法插入');
    return;
  }
  const target = parseInt(targetFloorInput.value.trim(), 10);
  isInserting.value = true;
  try {
    const res = await placeSummaryAtTargetFloor(isNaN(target) ? 999999 : target, text.value);
    toastr?.success?.(`已插入到第 ${res.insertedFloorId} 楼`);
    runtime.isResultModalOpen = false;
  } catch (err: any) {
    toastr?.error?.(`插入失败：${err?.message || err}`);
  } finally {
    isInserting.value = false;
  }
}

async function jumpToInserted() {
  const floor = snapshot.value?.insertedFloorId ?? null;
  if (floor === null) {
    toastr?.warning?.('还没有可跳转的总结楼层');
    return;
  }
  isLocating.value = true;
  try {
    runtime.setPanelOpen(false);
    runtime.isResultModalOpen = false;
    stabilizedLocateFloor(floor, -100);
  } finally {
    isLocating.value = false;
  }
}
</script>

<template>
  <div
    class="rfj-res-backdrop"
    :style="backdropStyle"
    :class="{ 'rfj-res-open': runtime.isResultModalOpen }"
    role="dialog"
    aria-modal="true"
    aria-label="总结结果"
    @click.self="runtime.isResultModalOpen = false"
  >
    <div class="rfj-res-modal">
      <div class="rfj-res-header">
        <span class="rfj-res-title">总结结果</span>
        <button type="button" class="rfj-btn rfj-res-x" aria-label="关闭结果弹窗" @click="runtime.isResultModalOpen = false">×</button>
      </div>

      <div class="rfj-res-banner">
        <div class="rfj-res-headline">{{ headline }}</div>
        <div class="rfj-res-subline">{{ subline }}</div>
        <div class="rfj-res-details">{{ details }}</div>
      </div>

      <div class="rfj-res-collapse" :class="{ 'rfj-res-expanded': expanded }">
        <button type="button" class="rfj-res-collapse-btn" :aria-expanded="expanded" @click="expanded = !expanded">
          <span class="rfj-res-collapse-left">
            <span class="rfj-res-collapse-arrow">{{ expanded ? '▾' : '▸' }}</span>
            <span class="rfj-res-collapse-label">总结生成内容</span>
          </span>
          <span class="rfj-res-collapse-hint">{{ expanded ? '点击收起' : '点击展开' }}</span>
        </button>
        <div class="rfj-res-collapse-body">
          <div class="rfj-res-content-bar">
            <span class="rfj-res-content-hint">可复制后自行粘贴</span>
            <button type="button" class="rfj-btn rfj-res-copy" @click="copyText">复制内容</button>
          </div>
          <div class="rfj-res-content">{{ text || '（无返回内容）' }}</div>
        </div>
      </div>

      <div class="rfj-row" style="margin-top: 9px">
        <input
          v-model="targetFloorInput"
          class="rfj-input"
          type="number"
          placeholder="插入到指定楼层（留空=末尾）"
          aria-label="插入目标楼层"
        />
        <button type="button" class="rfj-btn rfj-btn-primary" :disabled="isInserting" @click="insertToFloor">
          {{ isInserting ? '插入中…' : '插入' }}
        </button>
      </div>

      <div class="rfj-res-footer">
        <button type="button" class="rfj-btn rfj-res-snapshot" :disabled="!snapshot" @click="runtime.isResultModalOpen = false">
          上次实发
        </button>
        <button type="button" class="rfj-btn rfj-res-jump" :disabled="isLocating" @click="jumpToInserted">跳转该楼层</button>
        <button type="button" class="rfj-btn rfj-res-close" @click="runtime.isResultModalOpen = false">关闭</button>
      </div>
    </div>
  </div>
</template>