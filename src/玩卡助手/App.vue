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

<!-- 样式已统一放到 src/玩卡助手/style.css（注入宿主 <head>），此处不再使用 SFC 样式 -->
