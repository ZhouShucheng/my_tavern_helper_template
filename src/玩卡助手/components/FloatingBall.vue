<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue';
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

const ballStyle = computed(() => {
  const size = settings.data.ballSize || 38;
  return {
    // 关键定位属性用内联样式兜底：即使 Tailwind 样式因任何原因没生效，
    // 悬浮球也不会“变成页面底部一个奇怪的小方块”或者被别的层盖住。
    position: 'fixed',
    zIndex: 2147483000,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '9999px',
    width: `${size}px`,
    height: `${size}px`,
    left: `${settings.data.ballPosition.x}px`,
    top: `${settings.data.ballPosition.y}px`,
    opacity: settings.data.ballOpacity ?? 0.88,
  };
});

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  isDragging.value = true;
  hasMoved.value = false;
  startX = e.clientX;
  startY = e.clientY;
  initialX = settings.data.ballPosition.x;
  initialY = settings.data.ballPosition.y;

  // 关键：监听器必须挂在宿主窗口上，挂在 iframe 的 window 上收不到鼠标移动
  const win = getHostWindow();
  win.addEventListener('pointermove', onPointerMove as any);
  win.addEventListener('pointerup', onPointerUp as any);
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging.value) return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
    hasMoved.value = true;
  }
  const size = settings.data.ballSize || 38;
  // 用宿主窗口尺寸，而不是 iframe 的（iframe 通常极小甚至为 0）
  const win = getHostWindow();
  const maxX = win.innerWidth - size;
  const maxY = win.innerHeight - size;

  const newX = Math.min(Math.max(4, initialX + dx), Math.max(4, maxX - 4));
  const newY = Math.min(Math.max(4, initialY + dy), Math.max(4, maxY - 4));

  settings.setBallPosition(newX, newY);
}

function onPointerUp() {
  if (!isDragging.value) return;
  isDragging.value = false;
  const win = getHostWindow();
  win.removeEventListener('pointermove', onPointerMove as any);
  win.removeEventListener('pointerup', onPointerUp as any);

  if (!hasMoved.value) {
    runtime.togglePanel();
  }
}

onBeforeUnmount(() => {
  const win = getHostWindow();
  win.removeEventListener('pointermove', onPointerMove as any);
  win.removeEventListener('pointerup', onPointerUp as any);
});
</script>

<template>
  <div
    v-if="!settings.data.hideFloatingBall"
    class="rain-float-ball fixed z-[99999] select-none flex items-center justify-center rounded-full cursor-grab active:cursor-grabbing text-white shadow-lg backdrop-blur-md transition-shadow hover:shadow-cyan-500/50"
    :style="ballStyle"
    @pointerdown="onPointerDown"
  >
    <span class="text-base font-bold drop-shadow">🧭</span>
  </div>
</template>

<!-- 样式统一放在 src/玩卡助手/style.css，随 CSS 一起注入宿主 <head> -->