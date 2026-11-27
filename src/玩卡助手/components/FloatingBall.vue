<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue';
import { useSettingsStore } from '../stores/settings';
import { useRuntimeStore } from '../stores/runtime';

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

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging.value) return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
    hasMoved.value = true;
  }
  const size = settings.data.ballSize || 38;
  const maxX = window.innerWidth - size;
  const maxY = window.innerHeight - size;

  const newX = Math.min(Math.max(4, initialX + dx), maxX - 4);
  const newY = Math.min(Math.max(4, initialY + dy), maxY - 4);

  settings.setBallPosition(newX, newY);
}

function onPointerUp() {
  if (!isDragging.value) return;
  isDragging.value = false;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);

  if (!hasMoved.value) {
    runtime.togglePanel();
  }
}

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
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

<style scoped>
.rain-float-ball {
  background: radial-gradient(circle at 35% 35%, #4f46e5, #0f172a);
  border: 1px solid rgba(255, 255, 255, 0.25);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
  touch-action: none;
}
</style>
