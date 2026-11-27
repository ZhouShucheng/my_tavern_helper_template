<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { useSettingsStore } from '../stores/settings';
import { computeChatFloorStats, readAllChatMessagesSafe, stabilizedLocateFloor } from '../core/floor';
import { searchChatMessages } from '../core/search';
import { getHostWindow } from '../core/host';
import type { FloorStats, SearchMatchItem } from '../types';

const runtime = useRuntimeStore();
const settings = useSettingsStore();

/* ───────────────── 基础状态 ───────────────── */
const stats = ref<FloorStats>(computeChatFloorStats());
const jumpInput = ref('');
const visInput = ref('');
const tagInput = ref(settings.data.defaultTag || 'summary_context');
const sumRangeInput = ref('');
const tip = ref('');
let tipTimer: number | null = null;

const viewport = ref({ w: 0, h: 0 });

function showTip(text: string) {
  tip.value = text;
  const win = getHostWindow();
  if (tipTimer !== null) win.clearTimeout(tipTimer);
  tipTimer = win.setTimeout(() => {
    tip.value = '';
    tipTimer = null;
  }, 3200);
}

function refreshStats() {
  stats.value = computeChatFloorStats();
  runtime.maxFloorId = stats.value.latestId >= 0 ? stats.value.latestId : 0;
}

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

/** 跳转 */
function doJump() {
  const r = parseRange(jumpInput.value);
  if (!r) {
    showTip('请输入楼层号或区间，例如 12 或 1-10');
    return;
  }
  stabilizedLocateFloor(r.start, settings.data.defaultOffset ?? -100);
  showTip(`已跳转到第 ${r.start} 楼`);
}

function jumpLatest() {
  const msgs = readAllChatMessagesSafe();
  if (!msgs.length) {
    showTip('当前还没有消息楼层');
    return;
  }
  const last = Math.max(...msgs.map(m => Number(m.message_id)).filter(n => Number.isSafeInteger(n)));
  stabilizedLocateFloor(last, settings.data.defaultOffset ?? -100);
  refreshStats();
}

/** 显隐（真实改写楼层的 is_hidden，带保护规则） */
function setRangeHidden(hidden: boolean) {
  const r = parseRange(visInput.value);
  if (!r) {
    showTip('请输入要显示/隐藏的楼层或区间，例如 12 或 1-10');
    return;
  }
  const msgs = readAllChatMessagesSafe();
  const ids = msgs
    .map(m => Number(m.message_id))
    .filter(n => Number.isSafeInteger(n) && n >= 0 && n >= r.start && n <= r.end);
  if (!ids.length) {
    showTip('该区间内没有楼层');
    return;
  }
  const maxId = Math.max(...msgs.map(m => Number(m.message_id)).filter(n => Number.isSafeInteger(n)));
  const keep = new Set<number>();
  if (hidden) {
    if (settings.data.keepZero) keep.add(0);
    if (settings.data.keepLatestN) {
      for (let i = 0; i < settings.data.latestN; i++) keep.add(maxId - i);
    }
  }
  const payload = ids.filter(id => !keep.has(id)).map(id => ({ message_id: id, is_hidden: hidden }));
  if (!payload.length) {
    showTip('这些楼层被「保留第0层 / 保留最新N层」保护住了');
    return;
  }
  try {
    (globalThis as any).setChatMessages?.(payload, { refresh: 'affected' });
  } catch (err: any) {
    showTip('操作失败：' + (err?.message || err));
    return;
  }
  refreshStats();
  showTip(`${hidden ? '已隐藏' : '已显示'} ${payload.length} 层`);
}

/* ───────────────── 总结（弹窗在 SummaryModal.vue 里，这里只负责打开） ───────────────── */
function openSummaryModal() {
  const max = stats.value.latestId;
  if (!parseRange(sumRangeInput.value) && max >= 0) {
    sumRangeInput.value = `${Math.max(0, max - 9)}-${max}`;
  }
  runtime.summaryRange = sumRangeInput.value;
  runtime.isSummaryModalOpen = true;
}

/* ───────────────── 搜索页 ───────────────── */
const searchQuery = ref('');
const searchMode = ref<'phrase' | 'terms'>('terms');
const results = ref<SearchMatchItem[]>([]);
const page = ref(0);
const expandedId = ref<number | null>(null);
const searchMeta = ref('默认多词匹配：空格分隔的词须同时出现在同一楼');
const queryEl = ref<HTMLInputElement | null>(null);
const PAGE_SIZE = 10;

const pages = computed(() => Math.ceil(results.value.length / PAGE_SIZE));
const pageRows = computed(() => results.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE));

function goSearch() {
  runtime.setActiveTab('search');
  nextTick(() => queryEl.value?.focus());
}

function doSearch() {
  const q = searchQuery.value.trim();
  if (!q) {
    results.value = [];
    page.value = 0;
    searchMeta.value = '先输入要搜索的文字';
    return;
  }
  try {
    const blocked = (settings.data.filterTags || []).filter(t => t.blocked).map(t => t.name);
    const out = searchChatMessages(q, searchMode.value, blocked);
    results.value = out.matches;
    page.value = 0;
    expandedId.value = null;
    searchMeta.value = `找到 ${out.matches.length} 层` + (out.removedTotal ? ` · 已过滤 ${out.removedTotal} 处标签内容` : '');
  } catch (err: any) {
    results.value = [];
    searchMeta.value = '搜索失败：' + (err?.message || err);
  }
}

function setMode(mode: 'phrase' | 'terms') {
  searchMode.value = mode;
  if (results.value.length) {
    doSearch();
  } else {
    searchMeta.value =
      mode === 'terms' ? '默认多词匹配：空格分隔的词须同时出现在同一楼' : '连续匹配：整段文字作为一个整体去匹配';
  }
}

function toggleExpand(id: number) {
  expandedId.value = expandedId.value === id ? null : id;
}

async function jumpAndClose(id: number) {
  runtime.setPanelOpen(false);
  await nextTick();
  stabilizedLocateFloor(id, settings.data.defaultOffset ?? -100);
}

function roleText(role: string) {
  return role === 'user' ? '用户' : role === 'assistant' ? '角色' : '系统';
}

/* ───────────────── 设置页 ───────────────── */
const showBallModel = computed({
  get: () => !settings.data.hideFloatingBall,
  set: (v: boolean) => {
    settings.data.hideFloatingBall = !v;
  },
});

/* ───────────────── 面板定位 ───────────────── */
function updateViewport() {
  const win = getHostWindow();
  viewport.value = { w: win.innerWidth || 360, h: win.innerHeight || 640 };
}

const panelStyle = computed(() => {
  const win = getHostWindow() as any;
  const vw = viewport.value.w || win.innerWidth || 360;
  const vh = viewport.value.h || win.innerHeight || 640;
  const pw = Math.min(Math.max(settings.data.panelWidth || 278, 200), vw - 16);
  const ball = settings.data.ballSize || 46;

  if (settings.data.hideFloatingBall) {
    return { position: 'fixed', left: 'auto', right: '8px', top: '64px', width: `${pw}px`, maxHeight: `calc(100vh - 80px)` };
  }
  const bx = settings.data.ballPosition.x;
  const by = settings.data.ballPosition.y;
  // 球在右半边 → 面板向左展开；否则向右
  const left =
    bx + ball / 2 > vw / 2 ? Math.max(8, bx - pw - 8) : Math.min(vw - pw - 8, bx + ball + 8);
  const top = Math.min(Math.max(8, by - 8), Math.max(8, vh - 160));
  return {
    position: 'fixed',
    left: `${left}px`,
    right: 'auto',
    top: `${top}px`,
    width: `${pw}px`,
    maxHeight: `${Math.max(220, vh - top - 8)}px`,
  };
});

onMounted(() => {
  updateViewport();
  getHostWindow().addEventListener('resize', updateViewport);
  refreshStats();
});

onBeforeUnmount(() => {
  getHostWindow().removeEventListener('resize', updateViewport);
  const win = getHostWindow();
  if (tipTimer !== null) win.clearTimeout(tipTimer);
});
</script>

<template>
  <section class="rfj-panel" aria-label="玩卡助手" :style="panelStyle">
    <!-- ══════════ 首页 ══════════ -->
    <div class="rfj-main">
      <div class="rfj-stats" aria-label="当前聊天楼层统计">
        <div class="rfj-stats-counts">
          <span class="rfj-stat-total">总楼层: {{ stats.total }}</span>
          <span class="rfj-stat-shown">显示: {{ stats.shown }}</span>
          <span class="rfj-stat-hidden">隐藏: {{ stats.hidden }}</span>
        </div>
        <div class="rfj-stats-dist">
          <div class="rfj-stats-line rfj-dist-hidden">隐藏分布: {{ stats.hiddenRanges.join(', ') || '无' }}</div>
          <div class="rfj-stats-line rfj-dist-shown">显示分布: {{ stats.shownRanges.join(', ') || '无' }}</div>
          <div class="rfj-stats-line rfj-stat-latest">最新楼层: {{ stats.latestId >= 0 ? stats.latestId : '无' }}</div>
        </div>
      </div>

      <div class="rfj-row">
        <input
          v-model="jumpInput"
          class="rfj-input rfj-floor-input"
          type="text"
          inputmode="text"
          placeholder="跳转楼层或区间 (1-10)"
          aria-label="输入跳转楼层或区间"
          @keyup.enter="doJump"
        />
        <button type="button" class="rfj-btn rfj-btn-primary rfj-go" @click="doJump">跳转</button>
      </div>

      <div class="rfj-vis-row">
        <input
          v-model="visInput"
          class="rfj-input rfj-vis-input"
          type="text"
          inputmode="text"
          placeholder="显隐楼层或区间 (1-10)"
          aria-label="输入要显示或隐藏的楼层或区间"
          @keyup.enter="setRangeHidden(true)"
        />
        <button type="button" class="rfj-btn rfj-vis-hide" @click="setRangeHidden(true)">隐藏</button>
        <button type="button" class="rfj-btn rfj-vis-show" @click="setRangeHidden(false)">显示</button>
      </div>

      <div class="rfj-sum-box" aria-label="隐藏保护与总结功能区">
        <div class="rfj-sum-title">
          <span>保护与总结区</span>
          <button
            type="button"
            class="rfj-btn rfj-sum-last-btn"
            title="查看上次总结实际发送的数据"
            :disabled="!runtime.lastCapturedRequest"
            @click="runtime.isResultModalOpen = true"
          >
            上次实发
          </button>
        </div>

        <label class="rfj-chk-line">
          <span class="rfj-chk-left">
            <input type="checkbox" class="rfj-chk rfj-keep-zero" v-model="settings.data.keepZero" />
            <span>保留第 0 层消息</span>
          </span>
        </label>

        <div class="rfj-chk-line">
          <label class="rfj-chk-left" style="cursor: pointer">
            <input type="checkbox" class="rfj-chk rfj-keep-latest" v-model="settings.data.keepLatestN" />
            <span>保留最新</span>
          </label>
          <span style="display: inline-flex; align-items: center; gap: 4px">
            <input
              type="number"
              min="1"
              max="999"
              class="rfj-num-mini rfj-latest-n"
              aria-label="保留最新N层数量"
              v-model.number="settings.data.latestN"
            />
            <span>层</span>
          </span>
        </div>

        <label class="rfj-chk-line">
          <span class="rfj-chk-left">
            <input type="checkbox" class="rfj-chk rfj-jump-summary" v-model="settings.data.jumpToSummary" />
            <span>跳转到该次总结内容楼层</span>
          </span>
        </label>

        <div class="rfj-chk-line rfj-chk-child">
          <span>显示附近</span>
          <span style="display: inline-flex; align-items: center; gap: 4px">
            <input
              type="number"
              min="0"
              max="200"
              class="rfj-num-mini rfj-nearby-n"
              aria-label="跳转时显示总结楼层附近N层"
              v-model.number="settings.data.nearbyN"
            />
            <span>层</span>
          </span>
        </div>

        <div class="rfj-tag-row">
          <span class="rfj-tag-label">总结区间标记</span>
          <input v-model="tagInput" type="text" class="rfj-input rfj-tag-input" placeholder="默认 floor_summary" aria-label="总结区间标记" />
        </div>

        <div class="rfj-sum-exec-row">
          <input
            v-model="sumRangeInput"
            class="rfj-input rfj-sum-range-input"
            type="text"
            inputmode="text"
            placeholder="仅填区间，如 1-10"
            aria-label="输入要总结的楼层区间"
            @keyup.enter="openSummaryModal"
          />
          <button type="button" class="rfj-btn rfj-btn-primary rfj-sum-open" @click="openSummaryModal">总结</button>
        </div>
      </div>

      <div class="rfj-bottom-bar">
        <button type="button" class="rfj-btn rfj-latest" @click="jumpLatest">最新楼层</button>
        <button type="button" class="rfj-btn rfj-settings-entry" title="设置" @click="runtime.setActiveTab('settings')">设置</button>
      </div>

      <div class="rfj-tip" :class="{ 'rfj-tip-visible': !!tip }" role="status" aria-live="polite">{{ tip }}</div>
    </div>

    <!-- ══════════ 搜索页 ══════════ -->
    <div class="rfj-search">
      <div class="rfj-search-top">
        <input
          ref="queryEl"
          v-model="searchQuery"
          class="rfj-input rfj-query"
          type="text"
          placeholder="搜索聊天文字"
          aria-label="搜索聊天文字"
          @keyup.enter="doSearch"
        />
        <button type="button" class="rfj-btn rfj-do-search" @click="doSearch">搜索</button>
      </div>

      <div class="rfj-search-modes">
        <button
          type="button"
          class="rfj-btn rfj-search-mode"
          :aria-pressed="searchMode === 'phrase'"
          @click="setMode('phrase')"
        >
          连续匹配
        </button>
        <button
          type="button"
          class="rfj-btn rfj-search-mode"
          :aria-pressed="searchMode === 'terms'"
          @click="setMode('terms')"
        >
          多词都包含
        </button>
      </div>

      <div class="rfj-search-meta" role="status" aria-live="polite">{{ searchMeta }}</div>

      <div class="rfj-results">
        <div v-for="item in pageRows" :key="item.id" class="rfj-result">
          <span class="rfj-result-id">第 {{ item.id }} 楼</span>
          <span class="rfj-result-role">{{ roleText(item.role) }}</span>
          <div class="rfj-result-text">{{ item.preview }}</div>
          <div v-if="expandedId === item.id" class="rfj-full">{{ item.original }}</div>
          <div class="rfj-result-actions">
            <button type="button" class="rfj-btn" @click="toggleExpand(item.id)">
              {{ expandedId === item.id ? '收起全文' : '展开全文' }}
            </button>
            <button type="button" class="rfj-btn" @click="jumpAndClose(item.id)">跳转到这楼</button>
          </div>
        </div>
      </div>

      <div class="rfj-search-pages">
        <button type="button" class="rfj-btn rfj-prev" :disabled="page <= 0" @click="page--">上一页</button>
        <span class="rfj-search-page-info">{{ pages ? `${page + 1} / ${pages}` : '' }}</span>
        <button type="button" class="rfj-btn rfj-next" :disabled="page >= pages - 1" @click="page++">下一页</button>
      </div>
    </div>

    <!-- ══════════ 设置页 ══════════ -->
    <div class="rfj-settings">
      <div class="rfj-setting-title">
        <span>尺寸与入口设置</span>
        <button type="button" class="rfj-btn rfj-back" @click="runtime.setActiveTab('home')">返回</button>
      </div>

      <label class="rfj-setting-label" style="cursor: pointer">
        <span>显示右侧悬浮球</span>
        <input type="checkbox" class="rfj-show-ball" style="accent-color: #b69a89; width: 16px; height: 16px" v-model="showBallModel" />
      </label>

      <label class="rfj-setting-label"><span>悬浮球大小</span><strong>{{ settings.data.ballSize }}px</strong></label>
      <input class="rfj-range rfj-ball-range" type="range" min="34" max="72" step="2" v-model.number="settings.data.ballSize" />

      <label class="rfj-setting-label"><span>展开面板宽度</span><strong>{{ settings.data.panelWidth }}px</strong></label>
      <input class="rfj-range rfj-panel-range" type="range" min="200" max="340" step="10" v-model.number="settings.data.panelWidth" />

      <button type="button" class="rfj-btn rfj-restore" @click="settings.resetSizes()">恢复默认尺寸</button>
      <div class="rfj-setting-hint">已收纳至输入框旁「魔法棒 🪄」菜单 · 也可随时开启右侧悬浮球</div>
    </div>

    <!-- ══════════ 底部中间：页面切换 ══════════ -->
    <div class="rfj-tabbar" role="tablist" aria-label="功能页面切换">
      <button
        type="button"
        class="rfj-tab"
        role="tab"
        :aria-pressed="runtime.activeTab === 'home'"
        @click="runtime.setActiveTab('home')"
      >
        首页
      </button>
      <button type="button" class="rfj-tab" role="tab" :aria-pressed="runtime.activeTab === 'search'" @click="goSearch">搜索</button>
    </div>

    <!-- 总结弹窗在 SummaryModal.vue（必须放在面板外面，否则会被面板的 backdrop-filter 限制定位） -->
  </section>
</template>