<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue';
import { useSettingsStore } from '../stores/settings';
import { useRuntimeStore } from '../stores/runtime';
import { getHostWindow } from '../core/host';

const settings = useSettingsStore();
const runtime = useRuntimeStore();

const isDragging = ref(false);
const hasMoved = ref(false);
let startX = 0;
let startY = 0;
let initialX = 0;
let initialY = 0;

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  isDragging.value = true;
  hasMoved.value = false;
  startX = e.clientX;
  startY = e.clientY;
  initialX = settings.data.ballPosition.x;
  initialY = settings.data.ballPosition.y;
  // 监听器必须挂在宿主窗口上，挂在 iframe 的 window 上收不到鼠标移动
  const win = getHostWindow();
  win.addEventListener('pointermove', onPointerMove as any);
  win.addEventListener('pointerup', onPointerUp as any);
  win.addEventListener('pointercancel', onPointerUp as any);
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging.value) return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) hasMoved.value = true;
  const size = settings.data.ballSize || 46;
  const win = getHostWindow();
  const newX = Math.min(Math.max(4, initialX + dx), Math.max(4, win.innerWidth - size - 4));
  const newY = Math.min(Math.max(4, initialY + dy), Math.max(4, win.innerHeight - size - 4));
  settings.setBallPosition(newX, newY);
}

function onPointerUp() {
  if (!isDragging.value) return;
  isDragging.value = false;
  const win = getHostWindow();
  win.removeEventListener('pointermove', onPointerMove as any);
  win.removeEventListener('pointerup', onPointerUp as any);
  win.removeEventListener('pointercancel', onPointerUp as any);
  if (!hasMoved.value) runtime.togglePanel();
}

onBeforeUnmount(() => {
  const win = getHostWindow();
  win.removeEventListener('pointermove', onPointerMove as any);
  win.removeEventListener('pointerup', onPointerUp as any);
  win.removeEventListener('pointercancel', onPointerUp as any);
});
</script>

<template>
  <!-- 与原版脚本完全一致的悬浮球按钮 -->
  <button
    type="button"
    class="rfj-ball"
    title="轻点展开 · 拖动移动"
    aria-label="玩卡助手，轻点展开面板"
    @pointerdown="onPointerDown"
    @contextmenu.prevent
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m12 2 9 5-9 5-9-5 9-5Z" />
      <path d="m3 12 9 5 9-5" />
      <path d="m3 17 9 5 9-5" />
    </svg>
  </button>
</template>