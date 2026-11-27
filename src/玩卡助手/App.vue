<script setup lang="ts">
import FloatingBall from './components/FloatingBall.vue';
import MainPanel from './components/MainPanel.vue';
</script>

<template>
  <div class="rain-card-assistant-root">
    <FloatingBall />
    <MainPanel />
  </div>
</template>

<style>
/* 局部样式保证不受主网页全局 CSS 污染 */
.rain-card-assistant-root {
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
}
</style>
