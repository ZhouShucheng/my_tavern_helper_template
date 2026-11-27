import { ref } from 'vue';
import { defineStore } from 'pinia';
import { canonicalTagName, parseTagNames } from '../core/search';
import { clampNumber, sanitizeTagName } from '../core/utils';
import { getHostWindow } from '../core/host';
import { DEFAULT_SUMMARY_TAG, LEGACY_STORAGE_KEYS } from '../types';

export interface FilterTagItem {
  name: string;
  blocked: boolean;
}

export interface QuickPromptItem {
  id: string;
  label: string;
  content: string;
}

/** 组件层使用的统一设置结构（camelCase） */
export interface AssistantSettings {
  // 悬浮球 / 面板尺寸与位置
  ballSize: number;
  panelWidth: number;
  ballOpacity: number;
  hideFloatingBall: boolean;
  ballPosition: { x: number; y: number };

  // 楼层跳转
  defaultOffset: number;

  // 保护与总结区
  keepZero: boolean;
  keepLatestN: boolean;
  latestN: number;
  jumpToSummary: boolean;
  nearbyN: number;

  // 总结相关
  defaultPrompt: string;
  defaultTag: string;
  tagOptions: string[];
  quickPrompts: QuickPromptItem[];

  // 搜索过滤
  filterTags: FilterTagItem[];

  // 迁移标记
  migratedFromLocalStorage: boolean;
  /** v2 一度把旧脚本的 showBall=false 迁移成“隐藏悬浮球”，这里记一次“已恢复显示” */
  showBallResetV2: boolean;
}

const DEFAULT_TAG_OPTIONS = ['summary_context', 'observed_context', 'memory_block', 'story_recap'];

const DEFAULT_QUICK_PROMPTS: QuickPromptItem[] = [
  { id: 'qp_short', label: '简短回顾', content: '请用 3~5 句话简要回顾这段区间的剧情要点。' },
  { id: 'qp_detail', label: '详细总结', content: '请详细总结这段区间的剧情，包含人物关系变化与关键事件。' },
];

function defaultSettings(): AssistantSettings {
  const win = getHostWindow();
  return {
    ballSize: 46,
    panelWidth: 278,
    ballOpacity: 0.88,
    hideFloatingBall: false,
    ballPosition: {
      x: Math.max(8, (win.innerWidth || 400) - 66),
      y: Math.round((win.innerHeight || 800) * 0.42),
    },
    defaultOffset: -100,
    keepZero: true,
    keepLatestN: true,
    latestN: 6,
    jumpToSummary: true,
    nearbyN: 5,
    defaultPrompt: '',
    defaultTag: DEFAULT_SUMMARY_TAG,
    tagOptions: [...DEFAULT_TAG_OPTIONS],
    quickPrompts: [...DEFAULT_QUICK_PROMPTS],
    filterTags: [],
    migratedFromLocalStorage: false,
    showBallResetV2: false,
  };
}

/** 从酒馆助手脚本变量读取（兼容 snake_case 旧数据） */
function readScriptVariables(): Partial<AssistantSettings> {
  let raw: any = {};
  try {
    raw = getVariables({ type: 'script', script_id: getScriptId() }) ?? {};
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object') return {};

  const patch: Partial<AssistantSettings> = {};
  const num = (v: any): number | null => (Number.isFinite(Number(v)) ? Number(v) : null);

  // camelCase 新格式
  if (num(raw.ballSize) !== null) patch.ballSize = num(raw.ballSize)!;
  if (num(raw.panelWidth) !== null) patch.panelWidth = num(raw.panelWidth)!;
  if (num(raw.ballOpacity) !== null) patch.ballOpacity = num(raw.ballOpacity)!;
  if (typeof raw.hideFloatingBall === 'boolean') patch.hideFloatingBall = raw.hideFloatingBall;
  if (raw.ballPosition && num(raw.ballPosition.x) !== null && num(raw.ballPosition.y) !== null) {
    patch.ballPosition = { x: num(raw.ballPosition.x)!, y: num(raw.ballPosition.y)! };
  }
  if (num(raw.defaultOffset) !== null) patch.defaultOffset = num(raw.defaultOffset)!;
  if (typeof raw.keepZero === 'boolean') patch.keepZero = raw.keepZero;
  if (typeof raw.keepLatestN === 'boolean') patch.keepLatestN = raw.keepLatestN;
  if (num(raw.latestN) !== null) patch.latestN = clampNumber(Math.round(num(raw.latestN)!), 1, 999);
  if (typeof raw.jumpToSummary === 'boolean') patch.jumpToSummary = raw.jumpToSummary;
  if (num(raw.nearbyN) !== null) patch.nearbyN = clampNumber(Math.round(num(raw.nearbyN)!), 0, 200);
  if (typeof raw.defaultPrompt === 'string') patch.defaultPrompt = raw.defaultPrompt;
  if (typeof raw.defaultTag === 'string' && raw.defaultTag.trim()) {
    patch.defaultTag = sanitizeTagName(raw.defaultTag);
  }
  if (Array.isArray(raw.tagOptions)) {
    patch.tagOptions = raw.tagOptions.filter((t: any) => typeof t === 'string' && t.trim());
  }
  if (Array.isArray(raw.quickPrompts)) {
    patch.quickPrompts = raw.quickPrompts
      .filter((p: any) => p && typeof p.label === 'string' && typeof p.content === 'string')
      .map((p: any, i: number) => ({
        id: typeof p.id === 'string' && p.id ? p.id : `qp_custom_${i}`,
        label: p.label,
        content: p.content,
      }));
  }
  if (Array.isArray(raw.filterTags)) {
    patch.filterTags = raw.filterTags
      .filter((t: any) => t && typeof t.name === 'string')
      .map((t: any) => ({ name: canonicalTagName(t.name), blocked: !!t.blocked }));
  }
  if (typeof raw.migratedFromLocalStorage === 'boolean') {
    patch.migratedFromLocalStorage = raw.migratedFromLocalStorage;
  }
  if (typeof raw.showBallResetV2 === 'boolean') {
    patch.showBallResetV2 = raw.showBallResetV2;
  }

  // snake_case 兼容（早期版本可能写入过这些）
  if (patch.ballSize === undefined && num(raw.ball_size) !== null) patch.ballSize = num(raw.ball_size)!;
  if (patch.panelWidth === undefined && num(raw.panel_width) !== null) patch.panelWidth = num(raw.panel_width)!;
  // 注意：旧脚本的 showBall 默认是 false（它的悬浮球默认隐藏，只能从魔法棒打开），
  // 直接迁移过来会让新版的悬浮球“凭空消失”，所以这里故意不迁移显隐状态。
  if (patch.ballPosition === undefined && num(raw.pos_x) !== null && num(raw.pos_y) !== null) {
    patch.ballPosition = { x: num(raw.pos_x)!, y: num(raw.pos_y)! };
  }
  if (patch.defaultTag === undefined && typeof raw.summary_tag === 'string' && raw.summary_tag.trim()) {
    patch.defaultTag = sanitizeTagName(raw.summary_tag);
  }
  if (patch.defaultPrompt === undefined && typeof raw.custom_prompt === 'string') {
    patch.defaultPrompt = raw.custom_prompt;
  }

  return patch;
}

/** 从旧版 localStorage 迁移 */
function readLegacyStorage(): Partial<AssistantSettings> {
  const patch: Partial<AssistantSettings> = {};
  try {
    const storage = getHostWindow().localStorage;
    if (!storage) return patch;

    const sizeRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.size) || 'null');
    if (sizeRaw && typeof sizeRaw === 'object') {
      if (Number.isFinite(sizeRaw.ball)) patch.ballSize = clampNumber(Math.round(sizeRaw.ball), 34, 72);
      if (Number.isFinite(sizeRaw.panel)) patch.panelWidth = clampNumber(Math.round(sizeRaw.panel), 200, 340);
      // 旧脚本的 showBall 默认为 false（悬浮球默认隐藏），迁移过来会让新版“没有悬浮球”，
      // 因此这里只迁移尺寸，不迁移显隐。
    }

    const posRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.pos) || 'null');
    if (posRaw && Number.isFinite(posRaw.x) && Number.isFinite(posRaw.y)) {
      patch.ballPosition = { x: posRaw.x, y: posRaw.y };
    }

    const sumRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.sumCfg) || 'null');
    if (sumRaw && typeof sumRaw === 'object') {
      if (typeof sumRaw.summaryTag === 'string' && sumRaw.summaryTag.trim()) {
        patch.defaultTag = sanitizeTagName(sumRaw.summaryTag);
      }
      if (typeof sumRaw.customPrompt === 'string') {
        patch.defaultPrompt = sumRaw.customPrompt;
      }
    }

    const tagsRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.tags) || 'null');
    if (Array.isArray(tagsRaw)) {
      const dedup = new Map<string, boolean>();
      for (const item of tagsRaw) {
        if (!item || typeof item.name !== 'string') continue;
        const name = parseTagNames(item.name)[0] || canonicalTagName(item.name);
        if (name && !dedup.has(name)) dedup.set(name, !!item.blocked);
      }
      patch.filterTags = Array.from(dedup.entries()).map(([name, blocked]) => ({ name, blocked }));
    }
  } catch {
    /* ignore */
  }
  return patch;
}

function loadInitialSettings(): AssistantSettings {
  const base = defaultSettings();
  const fromVars = readScriptVariables();
  const merged: AssistantSettings = { ...base, ...fromVars };
  // 首次运行：从旧版 localStorage 迁移
  if (!merged.migratedFromLocalStorage) {
    const legacy = readLegacyStorage();
    Object.assign(merged, legacy);
    merged.migratedFromLocalStorage = true;
  }

  // v2 修复：旧版本会继承 showBall=false，导致用户在新版里“完全看不到悬浮球”。
  // 这里做一次性的恢复（只跑一次，之后用户的设置照常生效）。
  if (!merged.showBallResetV2) {
    merged.hideFloatingBall = false;
    merged.showBallResetV2 = true;
  }


  // 归一化
  merged.ballSize = clampNumber(Math.round(merged.ballSize || 46), 34, 72);
  merged.panelWidth = clampNumber(Math.round(merged.panelWidth || 278), 200, 340);
  merged.latestN = clampNumber(Math.round(merged.latestN ?? 6) || 6, 1, 999);
  merged.nearbyN = clampNumber(Math.round(merged.nearbyN ?? 5) || 0, 0, 200);
  if (!merged.tagOptions?.length) merged.tagOptions = [...DEFAULT_TAG_OPTIONS];
  if (!merged.quickPrompts) merged.quickPrompts = [...DEFAULT_QUICK_PROMPTS];
  if (!merged.filterTags) merged.filterTags = [];
  if (!merged.ballPosition || !Number.isFinite(merged.ballPosition.x)) merged.ballPosition = base.ballPosition;
  merged.defaultTag = sanitizeTagName(merged.defaultTag || DEFAULT_SUMMARY_TAG);
  return merged;
}

export const useSettingsStore = defineStore('assistant-settings', () => {
  const data = ref<AssistantSettings>(loadInitialSettings());

  // 变更后写回酒馆助手脚本变量
  watch(
    data,
    val => {
      try {
        insertOrAssignVariables(JSON.parse(JSON.stringify(val)), {
          type: 'script',
          script_id: getScriptId(),
        });
      } catch (err) {
        console.warn('[玩卡助手] 保存脚本变量失败:', err);
      }
    },
    { deep: true },
  );

  function setBallPosition(x: number, y: number) {
    data.value.ballPosition = { x, y };
  }

  function resetSizes() {
    data.value.ballSize = 46;
    data.value.panelWidth = 278;
  }

  /**
   * 把悬浮球坐标夹回可视区。
   * 旧脚本按宿主视口记录坐标，用户换设备/横竖屏后可能落在屏幕外，
   * 表现同样是“看不到悬浮球”。
   */
  function clampBallIntoView() {
    const win = getHostWindow();
    const vw = win.innerWidth || 400;
    const vh = win.innerHeight || 800;
    const size = data.value.ballSize || 46;
    const maxX = Math.max(4, vw - size - 4);
    const maxY = Math.max(4, vh - size - 4);
    const x = Math.min(Math.max(4, data.value.ballPosition.x), maxX);
    const y = Math.min(Math.max(4, data.value.ballPosition.y), maxY);
    if (x !== data.value.ballPosition.x || y !== data.value.ballPosition.y) {
      data.value.ballPosition = { x, y };
    }
  }

  /** 兼容旧入口调用（初始化已在 store 构造时完成） */
  function init() {
    /* no-op */
  }

  return {
    data,
    // 兼容部分代码可能通过 settings.settings 访问
    settings: data,
    setBallPosition,
    resetSizes,
    clampBallIntoView,
    init,
  };
});
