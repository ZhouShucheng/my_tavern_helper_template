<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { useSettingsStore } from '../stores/settings';
import {
  applyRangeVisibilityToDom,
  applyRangeVisibilityWithRetry,
  clearPeekedFloors,
  computeChatFloorStats,
  computeProtectedFloorSet,
  ensureFloorLoaded,
  peekFloorInDom,
  readAllChatMessagesSafe,
  stabilizedLocateFloor,
} from '../core/floor';
import { searchChatMessages } from '../core/search';
import { callTavernApi } from '../core/tavern-api';
import { getHostWindow, getTavernContentBounds } from '../core/host';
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

type ParsedInput =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'single'; id: number }
  | { kind: 'range'; start: number; end: number };

/** 与原版一致：支持 100 / 1-10 / 1~10 / 1～10 / 1到10 / 1至10 */
function parseJumpOrRange(raw: string): ParsedInput {
  const s = String(raw || '').trim();
  if (!s) return { kind: 'empty' };
  if (/^\d+$/.test(s)) {
    const id = Number(s);
    return Number.isSafeInteger(id) ? { kind: 'single', id } : { kind: 'invalid' };
  }
  const m = s.match(/^(\d+)\s*(?:-|~|～|到|至)\s*(\d+)$/);
  if (!m) return { kind: 'invalid' };
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return { kind: 'invalid' };
  return { kind: 'range', start: Math.min(a, b), end: Math.max(a, b) };
}

/** 取区间（单个数字视为 start=end），总结/显隐共用 */
function parseRange(raw: string): { start: number; end: number } | null {
  const p = parseJumpOrRange(raw);
  if (p.kind === 'range') return { start: p.start, end: p.end };
  if (p.kind === 'single') return { start: p.id, end: p.id };
  return null;
}

/** 清除区间过滤（恢复显示全部楼层），并还原被临时露出来的隐藏楼层 */
function clearRange(showMsg = true) {
  const had = !!runtime.activeRange;
  runtime.activeRange = null;
  applyRangeVisibilityToDom(null);
  clearPeekedFloors();
  if (showMsg && had) showTip('已恢复显示全部楼层');
}

/** 只显示 [start,end] 区间，并定位到 focus 楼 */
async function showRange(start: number, end: number, focus: number) {
  const last = stats.value.latestId;
  if (last >= 0 && start > last) {
    showTip(`当前最高编号为 ${last}，请重新输入`);
    return;
  }
  const clampedStart = Math.max(0, start);
  const clampedEnd = last >= 0 ? Math.min(end, last) : end;
  const clampedFocus = Math.min(Math.max(focus, clampedStart), Math.max(clampedStart, clampedEnd));

  // 1) 先把目标楼层加载出来：酒馆是分页渲染的，没渲染的楼层既跳不过去也过滤不了
  showTip(`正在加载第 ${clampedFocus} 楼…`);
  const anchor = (await ensureFloorLoaded(clampedFocus)) ?? (await ensureFloorLoaded(clampedStart));
  if (!anchor) {
    // 楼层没加载出来也不妨碍先过滤：至少能让区间内的楼层可见、减少滚动卡顿
    runtime.activeRange = { start: clampedStart, end: clampedEnd };
    applyRangeVisibilityWithRetry(runtime.activeRange);
    showTip(`已只看 ${clampedStart}-${clampedEnd} 楼，但第 ${clampedFocus} 楼还没加载出来，请再点一次跳转`);
    return;
  }

  // 2) 区间内的隐藏楼层：只在 DOM 层面临时露出来（不改 is_hidden 数据）
  clearPeekedFloors();
  runtime.activeRange = { start: clampedStart, end: clampedEnd };
  applyRangeVisibilityWithRetry(runtime.activeRange);
  await nextTick();
  await new Promise(r => getHostWindow().setTimeout(r, 60));

  // 3) 定位到区间起点
  stabilizedLocateFloor(clampedFocus, settings.data.defaultOffset ?? -100);
  showTip(`已只看 ${clampedStart}-${clampedEnd} 楼，定位在第 ${clampedFocus} 层`);
}

/**
 * 跳转：
 *   单个数字 → 定位到该楼层（并清除区间过滤）
 *   区间     → 只显示该区间内的楼层，并定位到区间起点
 */
async function doJump() {
  const parsed = parseJumpOrRange(jumpInput.value);
  if (parsed.kind === 'empty') {
    showTip('请输入楼层编号或区间，例如 100 或 1-10');
    return;
  }
  if (parsed.kind === 'invalid') {
    showTip('格式无效，请输入如 100 或 1-10');
    return;
  }
  if (parsed.kind === 'single') {
    clearRange(false);
    const id = parsed.id;
    showTip(`正在加载第 ${id} 楼…`);
    const el = await ensureFloorLoaded(id);
    if (!el) {
      showTip(`第 ${id} 楼还没被酒馆加载出来，已请求加载，请再点一次`);
      return;
    }
    // 隐藏楼层也可以跳：只在 DOM 层面临时露出来，**不改 is_hidden 数据**
    clearPeekedFloors();
    peekFloorInDom(id);
    await new Promise(r => getHostWindow().setTimeout(r, 30));
    stabilizedLocateFloor(id, settings.data.defaultOffset ?? -100);
    // 酒馆偶尔会在定位后再刷一次节点，补两次 peek 保证它还露在外面
    const win = getHostWindow();
    [180, 520].forEach(ms => win.setTimeout(() => peekFloorInDom(id), ms));
    const isHidden = readAllChatMessagesSafe().some(m => Number(m.message_id) === id && m.is_hidden);
    showTip(`已定位到第 ${id} 楼` + (isHidden ? '（该楼层是隐藏状态，已在屏幕上临时显示）' : ''));
    return;
  }
  await showRange(parsed.start, parsed.end, parsed.start);
}

function jumpLatest() {
  const msgs = readAllChatMessagesSafe();
  if (!msgs.length) {
    showTip('当前还没有消息楼层');
    return;
  }
  clearRange(false);
  const last = Math.max(...msgs.map(m => Number(m.message_id)).filter(n => Number.isSafeInteger(n)));
  stabilizedLocateFloor(last, settings.data.defaultOffset ?? -100);
  refreshStats();
}

/** 显隐：真实改写楼层的 is_hidden，隐藏时跳过保护楼层 */
async function setRangeHidden(hidden: boolean) {
  const parsed = parseJumpOrRange(visInput.value);
  if (parsed.kind === 'empty') {
    showTip('请输入要隐藏/显示的楼层或区间，如 5 或 1-10');
    return;
  }
  if (parsed.kind === 'invalid') {
    showTip('格式无效，请输入如 5 或 1-10');
    return;
  }
  const start = parsed.kind === 'single' ? parsed.id : parsed.start;
  const end = parsed.kind === 'single' ? parsed.id : parsed.end;

  const msgs = readAllChatMessagesSafe();
  if (!msgs.length) {
    showTip('当前没有可操作的聊天楼层');
    return;
  }
  const maxId = Math.max(...msgs.map(m => Number(m.message_id)).filter(n => Number.isSafeInteger(n)));
  if (maxId < 0) {
    showTip('当前没有可操作的聊天楼层');
    return;
  }
  if (start > maxId) {
    showTip(`当前最高楼层为 ${maxId}，请重新输入`);
    return;
  }
  const clampedEnd = Math.min(end, maxId);
  const existSet = new Set(msgs.map(m => Number(m.message_id)).filter(n => Number.isSafeInteger(n) && n >= 0));
  const protectedSet = hidden
    ? computeProtectedFloorSet(msgs, settings.data.keepZero, settings.data.keepLatestN, settings.data.latestN)
    : new Set<number>();

  const updates: { message_id: number; is_hidden: boolean }[] = [];
  let skippedProtected = 0;
  for (let id = start; id <= clampedEnd; id++) {
    if (!existSet.has(id)) continue;
    if (hidden && protectedSet.has(id)) {
      skippedProtected++;
      continue;
    }
    updates.push({ message_id: id, is_hidden: hidden });
  }
  if (!updates.length) {
    showTip(skippedProtected ? '所选楼层受保护（第0层或最新N层），无法隐藏' : '指定范围内没有有效楼层');
    return;
  }

  try {
    await callTavernApi('setChatMessages', updates, { refresh: 'all' });
  } catch (err: any) {
    showTip(`操作失败：${err?.message || '无法修改楼层状态'}`);
    return;
  }
  refreshStats();
  const label = start === clampedEnd ? `第 ${start} 楼` : `${start}-${clampedEnd} 楼（共 ${updates.length} 楼）`;
  const skipNote = skippedProtected ? `（已跳过 ${skippedProtected} 层受保护楼层）` : '';
  showTip(`已${hidden ? '隐藏' : '显示'}${label}${skipNote}`);
}

/* ───────────────── 总结（弹窗在 SummaryModal.vue 里，这里只负责打开） ───────────────── */
function openSummaryModal() {
  const raw = sumRangeInput.value.trim();
  if (!raw) {
    // 首页没填区间就不允许打开总结页
    showTip('请先填写总结区间，例如 1-10');
    return;
  }
  if (!parseRange(raw)) {
    showTip('区间格式不对，请写成 1-10 这种形式');
    return;
  }
  runtime.summaryRange = raw;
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

/** 展开全文 → 进入二级页（铺满酒馆内容区） */
function openDetail(item: SearchMatchItem) {
  runtime.detailFloor = item;
  runtime.setActiveTab('floor-detail');
}

function backFromDetail() {
  runtime.setActiveTab('search');
}

const detailItem = computed(() => runtime.detailFloor);

/* ───────── 提示词预览（三级页面，尺寸同二级） ───────── */
const PREVIEW_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'preset', label: '预设' },
  { key: 'worldbook', label: '世界书' },
  { key: 'card', label: '角色卡 / 人设' },
  { key: 'floor', label: '消息楼层' },
  { key: 'other', label: '其他' },
] as const;
type PreviewFilterKey = (typeof PREVIEW_FILTERS)[number]['key'];

function previewKindOf(kind: string): PreviewFilterKey {
  if (kind === 'preset') return 'preset';
  if (kind === 'worldbook') return 'worldbook';
  if (kind === 'placeholder') return 'card';
  if (kind === 'chat_floor' || kind === 'range_wrapped') return 'floor';
  return 'other';
}

/** 从 title「世界书(书名): 条目」里取书名 */
function worldbookNameOf(section: any): string {
  const m = String(section?.title || '').match(/^世界书\((.+?)\)/);
  return m ? m[1] : '未知世界书';
}

const previewFilter = ref<PreviewFilterKey>('all');
const worldbookBook = ref<string>('all');
const worldbookPickerOpen = ref(false);
/** 点条目打开的详情（预览页内部的四级视图） */
const currentPreviewIdx = ref<number | null>(null);

const currentPreviewItem = computed(() => {
  const list = runtime.previewSections || [];
  if (currentPreviewIdx.value == null) return null;
  return list[currentPreviewIdx.value] || null;
});

const worldbookBooks = computed(() => {
  const map = new Map<string, number>();
  for (const s of runtime.previewSections || []) {
    if (s.kind !== 'worldbook') continue;
    const name = worldbookNameOf(s);
    map.set(name, (map.get(name) || 0) + 1);
  }
  return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
});

/** 条目列表平铺（不折叠分类），内容只在详情页里看 */
const previewRows = computed(() => {
  const list = runtime.previewSections || [];
  const rows: Array<{ idx: number; section: any }> = [];
  list.forEach((section, idx) => {
    if (previewFilter.value !== 'all' && previewKindOf(section.kind) !== previewFilter.value) return;
    if (
      section.kind === 'worldbook' &&
      worldbookBook.value !== 'all' &&
      worldbookNameOf(section) !== worldbookBook.value
    ) {
      return;
    }
    rows.push({ idx, section });
  });
  return rows;
});

const previewOrderNote = computed(() =>
  previewFilter.value === 'all'
    ? '按预设占位符与深度顺序拼装；“上次实发”里能看酒馆真正发往 API 的抓包顺序'
    : '',
);

function setPreviewFilter(key: PreviewFilterKey) {
  previewFilter.value = key;
  currentPreviewIdx.value = null;
}
function openPreviewDetail(idx: number) {
  currentPreviewIdx.value = idx;
}
function closePreviewDetail() {
  currentPreviewIdx.value = null;
}
function selectBook(name: string) {
  worldbookBook.value = name;
  worldbookPickerOpen.value = false;
  currentPreviewIdx.value = null;
}
function backToSummary() {
  runtime.setActiveTab('home');
  runtime.isSummaryModalOpen = true;
}
function openLastCaptured() {
  if (!runtime.lastCapturedRequest) return;
  runtime.isResultModalOpen = true;
}
watch(
  () => runtime.previewSections,
  () => {
    currentPreviewIdx.value = null;
    worldbookBook.value = 'all';
    previewFilter.value = 'all';
  },
);

async function jumpAndClose(id: number) {
  const offset = settings.data.defaultOffset ?? -100;
  // 酒馆分页时该楼可能还没渲染，先强制加载再定位
  const el = await ensureFloorLoaded(id);
  if (!el) {
    showTip(`第 ${id} 楼还没加载出来，请稍等片刻再试一次`);
    return;
  }
  runtime.setPanelOpen(false);
  await nextTick();
  stabilizedLocateFloor(id, offset);
  peekFloorInDom(id);
  // 从二级详情页跳走后，下次打开面板不要还停在详情页
  if (runtime.activeTab === 'floor-detail') runtime.setActiveTab('search');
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

const panelEl = ref<HTMLElement | null>();
/** 首页面板总高度：一级页面统一用它，避免切换时高度跳动 */
const homePanelHeight = ref(0);
/** 一级页面：首页 / 搜索 / 设置；其余（未来的二级及更低级页面）铺满酒馆 */
const PRIMARY_TABS = ['home', 'search', 'settings'] as const;
const isSecondaryTab = computed(() => !(PRIMARY_TABS as readonly string[]).includes(runtime.activeTab));
const currentTabLabel = computed(() => {
  if (runtime.activeTab === 'search') return '搜索';
  if (runtime.activeTab === 'settings') return '设置';
  if (runtime.activeTab === 'floor-detail') return '楼层详情';
  if (runtime.activeTab === 'summary-preview') return '预览提示词';
  return '首页';
});
const tabMenuOpen = ref(false);

function switchTab(tab: 'home' | 'search' | 'settings') {
  tabMenuOpen.value = false;
  if (tab === 'search') goSearch();
  else runtime.setActiveTab(tab);
}

/** 量一下首页面板总高度（只在首页、且面板打开时量） */
async function measureHomePanel() {
  if (!runtime.isPanelOpen || runtime.activeTab !== 'home') return;
  await nextTick();
  const el = panelEl.value;
  if (!el) return;
  const h = Math.round(el.getBoundingClientRect().height);
  if (h > 120 && Math.abs(h - homePanelHeight.value) > 1) homePanelHeight.value = h;
}

const panelStyle = computed(() => {
  const win = getHostWindow() as any;
  const vw = viewport.value.w || win.innerWidth || 360;
  const vh = viewport.value.h || win.innerHeight || 640;
  const pw = Math.min(Math.max(settings.data.panelWidth || 278, 200), vw - 16);
  const ball = settings.data.ballSize || 46;
  // 二级及更低级页面：铺满酒馆（避开顶部菜单 56px）。
  // 这里必须用像素尺寸：酒馆的 <html> 带 transform 且高度为 0，
  // 用 fixed + inset(百分比/auto) 会被压成 0 高。
  // 二级及更低级页面：铺满酒馆内容区（#sheld）
  // 即顶部菜单栏之下、包含输入框区域。必须用像素尺寸（html 带 transform、高 0）
  if (isSecondaryTab.value) {
    const b = getTavernContentBounds(8);
    return {
      position: 'fixed',
      left: `${b.left}px`,
      top: `${b.top}px`,
      width: `${b.width}px`,
      height: `${b.height}px`,
      maxHeight: 'none',
    };
  }

  let style: Record<string, string>;

  if (settings.data.hideFloatingBall) {
    style = { position: 'fixed', left: 'auto', right: '8px', top: '64px', width: `${pw}px`, maxHeight: `calc(100vh - 80px)` };
  } else {
    const bx = settings.data.ballPosition.x;
    const by = settings.data.ballPosition.y;
    // 球在右半边 → 面板向左展开；否则向右
    const left = bx + ball / 2 > vw / 2 ? Math.max(8, bx - pw - 8) : Math.min(vw - pw - 8, bx + ball + 8);
    const top = Math.min(Math.max(8, by - 8), Math.max(8, vh - 160));
    style = {
      position: 'fixed',
      left: `${left}px`,
      right: 'auto',
      top: `${top}px`,
      width: `${pw}px`,
      maxHeight: `${Math.max(220, vh - top - 8)}px`,
    };
  }

  // 一级页面固定为首页尺寸；二级及更低级页面由 .rfj-subpage 的 CSS 铺满
  if (!isSecondaryTab.value && runtime.activeTab !== 'home' && homePanelHeight.value > 0) {
    style.height = `${homePanelHeight.value}px`;
    style.maxHeight = `${homePanelHeight.value}px`;
  }
  return style;
});

watch(
  () => [runtime.isPanelOpen, runtime.activeTab, runtime.activeRange, viewport.value.w, viewport.value.h],
  () => {
    void measureHomePanel();
  },
);

/**
 * 面板关闭后清空三个输入框（与原版 clearFloorInputs 一致）。
 * 打开时若已有区间过滤，重新应用一次，防止聊天重绘后过滤失效。
 */
watch(
  () => runtime.isPanelOpen,
  open => {
    if (open) {
      if (runtime.activeRange) applyRangeVisibilityToDom(runtime.activeRange);
      refreshStats();
      return;
    }
    jumpInput.value = '';
    visInput.value = '';
    sumRangeInput.value = '';
    runtime.summaryRange = '';
  },
);

onMounted(() => {
  updateViewport();
  getHostWindow().addEventListener('resize', updateViewport);
  refreshStats();
  void measureHomePanel();
  if (runtime.activeRange) applyRangeVisibilityToDom(runtime.activeRange);
});

onBeforeUnmount(() => {
  getHostWindow().removeEventListener('resize', updateViewport);
  const win = getHostWindow();
  if (tipTimer !== null) win.clearTimeout(tipTimer);
});
</script>

<template>
  <section
    ref="panelEl"
    class="rfj-panel"
    :class="{ 'rfj-subpage': isSecondaryTab }"
    aria-label="玩卡助手"
    :style="panelStyle"
  >
    <!-- ══════════ 首页（一级页面） ══════════ -->
    <div class="rfj-main">
      <!-- 顶部楼层分布统计区：保持不变 -->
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

      <!-- 总结区（标题已简化；总结输入+按钮移到「保留第 0 层消息」前面） -->
      <div class="rfj-sum-box" aria-label="总结功能区">
        <div class="rfj-sum-title">
          <span>总结区</span>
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
      </div>

      <!-- 区间过滤状态条（只在「只看某区间」时出现） -->
      <div class="rfj-range-bar">
        <span class="rfj-range-status">
          {{ runtime.activeRange ? `只看 ${runtime.activeRange.start}-${runtime.activeRange.end} 楼` : '' }}
        </span>
        <button type="button" class="rfj-btn rfj-range-clear" @click="clearRange()">恢复全部</button>
      </div>

      <!-- 显隐（已与跳转互换位置） -->
      <div class="rfj-actions">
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

      <!-- 跳转（已与显隐互换位置，位于「最新楼层」前面） -->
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

      <div class="rfj-bottom-bar">
        <button type="button" class="rfj-btn rfj-latest" @click="jumpLatest">最新楼层</button>
      </div>
      </div>

      <div class="rfj-tip" :class="{ 'rfj-tip-visible': !!tip }" role="status" aria-live="polite">{{ tip }}</div>
    </div>

    <!-- ══════════ 搜索页（一级页面） ══════════ -->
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
          <div class="rfj-result-actions">
            <button type="button" class="rfj-btn rfj-open-detail" @click="openDetail(item)">查看全文</button>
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

    <!-- ══════════ 设置页（一级页面） ══════════ -->
    <div class="rfj-settings">
      <div class="rfj-setting-title">
        <span>尺寸与入口设置</span>
        <button type="button" class="rfj-btn rfj-back" @click="switchTab('home')">返回</button>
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

    <!-- ══════════ 底部：一级页签（中间，点击弹起选项） + 设置（右下） ══════════ -->
    <!-- ═══ 楼层详情（二级页面，铺满酒馆内容区）═══ -->
    <div v-if="runtime.activeTab === 'floor-detail'" class="rfj-detail">
      <div class="rfj-detail-head">
        <button type="button" class="rfj-btn rfj-detail-back" @click="backFromDetail">返回</button>
        <span class="rfj-detail-title">第 {{ detailItem?.id ?? '-' }} 楼· {{ detailItem ? roleText(detailItem.role) : '' }}</span>
        <button type="button" class="rfj-btn rfj-detail-jump" @click="detailItem && jumpAndClose(detailItem.id)">跳转到这楼</button>
      </div>
      <div class="rfj-detail-body">{{ detailItem?.original || '（无内容）' }}</div>
    </div>

    <!-- ═══ 提示词预览（三级页面，尺寸同二级） ═══ -->
    <div v-if="runtime.activeTab === 'summary-preview'" class="rfj-preview">
      <!-- 四级视图：条目内容详情 -->
      <template v-if="currentPreviewItem">
        <div class="rfj-preview-head">
          <button type="button" class="rfj-btn rfj-preview-back" @click="closePreviewDetail">返回</button>
          <span class="rfj-preview-title">{{ currentPreviewItem.title }}</span>
          <span class="rfj-preview-item-badge">{{ currentPreviewItem.badge }}</span>
        </div>
        <div class="rfj-preview-detail-body">{{ currentPreviewItem.content }}</div>
      </template>

      <!-- 条目列表 -->
      <template v-else>
        <div class="rfj-preview-head">
          <button type="button" class="rfj-btn rfj-preview-back" @click="backToSummary">返回</button>
          <span class="rfj-preview-title">预览提示词</span>
          <button
            type="button"
            class="rfj-btn rfj-preview-lastbtn"
            :disabled="!runtime.lastCapturedRequest"
            title="查看上次总结实际发往 API 的抓包内容与顺序"
            @click="openLastCaptured"
          >
            上次实发
          </button>
        </div>
        <div class="rfj-preview-note">{{ runtime.isPreviewLoading ? '正在拼装…' : runtime.previewNoteText }}</div>

        <div class="rfj-preview-filters">
          <button
            v-for="f in PREVIEW_FILTERS"
            :key="f.key"
            type="button"
            class="rfj-btn rfj-preview-filter"
            :aria-pressed="previewFilter === f.key"
            @click="setPreviewFilter(f.key)"
          >
            {{ f.label }}
          </button>
        </div>

        <!-- 世界书筛选：默认全部，可选某本已激活的世界书 -->
        <div class="rfj-preview-toolbar">
          <span class="rfj-preview-toolbar-label">世界书</span>
          <button
            type="button"
            class="rfj-btn rfj-preview-bookbtn"
            :aria-expanded="worldbookPickerOpen"
            @click="worldbookPickerOpen = !worldbookPickerOpen"
          >
            {{ worldbookBook === 'all' ? `全部（${worldbookBooks.length} 本）` : worldbookBook }}<span class="rfj-preview-caret">▾</span>
          </button>
          <div v-if="worldbookPickerOpen" class="rfj-preview-bookpicker">
            <button type="button" class="rfj-preview-bookitem" :aria-pressed="worldbookBook === 'all'" @click="selectBook('all')">
              全部（{{ worldbookBooks.length }} 本）
            </button>
            <button
              v-for="b in worldbookBooks"
              :key="b.name"
              type="button"
              class="rfj-preview-bookitem"
              :aria-pressed="worldbookBook === b.name"
              @click="selectBook(b.name)"
            >
              {{ b.name }}（{{ b.count }} 条）
            </button>
          </div>
        </div>

        <div v-if="previewOrderNote" class="rfj-preview-order-note">{{ previewOrderNote }}</div>

        <div class="rfj-preview-body">
          <button
            v-for="row in previewRows"
            :key="row.idx"
            type="button"
            class="rfj-preview-row"
            :class="{ 'is-range': row.section.isRange }"
            @click="openPreviewDetail(row.idx)"
          >
            <span class="rfj-preview-row-index">{{ row.idx + 1 }}</span>
            <span class="rfj-preview-row-main">
              <span class="rfj-preview-item-title">{{ row.section.title }}</span>
              <span class="rfj-preview-item-badge">{{ row.section.badge }}</span>
            </span>
            <span class="rfj-preview-row-open">查看</span>
          </button>
          <div v-if="!previewRows.length" class="rfj-preview-empty">
            {{ runtime.isPreviewLoading ? '拼装中…' : '没有可展示的段落' }}
          </div>
        </div>
      </template>
    </div>

    <div class="rfj-footer">
      <div></div>
      <div class="rfj-footer-center">
        <div class="rfj-tabbar" role="tablist" aria-label="一级页面切换">
          <button
            type="button"
            class="rfj-tab-current"
            role="tab"
            :aria-expanded="tabMenuOpen"
            @click="tabMenuOpen = !tabMenuOpen"
          >
            {{ currentTabLabel }}<span class="rfj-tab-caret">▾</span>
          </button>
          <div v-show="tabMenuOpen" class="rfj-tab-menu" role="menu">
            <button
              type="button"
              class="rfj-tab-menu-item"
              role="menuitem"
              :aria-pressed="runtime.activeTab === 'home'"
              @click="switchTab('home')"
            >
              首页
            </button>
            <button
              type="button"
              class="rfj-tab-menu-item"
              role="menuitem"
              :aria-pressed="runtime.activeTab === 'search'"
              @click="switchTab('search')"
            >
              搜索
            </button>
          </div>
        </div>
      </div>
      <button type="button" class="rfj-btn rfj-settings-fab" title="设置" @click="switchTab('settings')">设置</button>
    </div>
  </section>
</template>
