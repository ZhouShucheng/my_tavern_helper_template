import { canonicalTagName, parseTagNames } from '../core/search';
import { clampNumber, getHostWindow, sanitizeTagName } from '../core/utils';
import { DEFAULT_SUMMARY_TAG, LEGACY_STORAGE_KEYS } from '../types';

const FilterTagSchema = z.object({
  name: z.string().min(1),
  blocked: z.boolean().default(true),
});

const SettingsSchema = z
  .object({
    migrated_from_local_storage: z.boolean().default(false),
    ball_size: z.number().int().min(34).max(72).default(46),
    panel_width: z.number().int().min(200).max(340).default(278),
    show_ball: z.boolean().default(false),
    pos_x: z.number().default(-1),
    pos_y: z.number().default(-1),
    keep_zero: z.boolean().default(true),
    keep_latest_n: z.boolean().default(true),
    latest_n: z.number().int().min(1).max(999).default(6),
    jump_to_summary: z.boolean().default(true),
    nearby_n: z.number().int().min(0).max(200).default(5),
    summary_tag: z.string().default(DEFAULT_SUMMARY_TAG),
    custom_prompt: z.string().default(''),
    filter_tags: z.array(FilterTagSchema).default([]),
  })
  .prefault({});

export type AssistantSettings = z.infer<typeof SettingsSchema>;

function readLegacyStorage(): Partial<AssistantSettings> | null {
  try {
    const win = getHostWindow();
    const storage = win.localStorage;
    if (!storage) return null;

    const patch: Partial<AssistantSettings> = {};
    let hasAny = false;

    const sizeRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.size) || 'null');
    if (sizeRaw && typeof sizeRaw === 'object') {
      hasAny = true;
      if (Number.isFinite(sizeRaw.ball)) {
        patch.ball_size = clampNumber(Math.round(sizeRaw.ball), 34, 72);
      }
      if (Number.isFinite(sizeRaw.panel)) {
        patch.panel_width = clampNumber(Math.round(sizeRaw.panel), 200, 340);
      }
      if (typeof sizeRaw.showBall === 'boolean') {
        patch.show_ball = sizeRaw.showBall;
      }
    }

    const posRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.pos) || 'null');
    if (posRaw && Number.isFinite(posRaw.x) && Number.isFinite(posRaw.y)) {
      hasAny = true;
      patch.pos_x = posRaw.x;
      patch.pos_y = posRaw.y;
    }

    const sumRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.sumCfg) || 'null');
    if (sumRaw && typeof sumRaw === 'object') {
      hasAny = true;
      if (typeof sumRaw.keepZero === 'boolean') patch.keep_zero = sumRaw.keepZero;
      if (typeof sumRaw.keepLatestN === 'boolean') patch.keep_latest_n = sumRaw.keepLatestN;
      if (Number.isFinite(Number(sumRaw.latestN))) {
        patch.latest_n = clampNumber(Math.round(Number(sumRaw.latestN)), 1, 999);
      }
      if (typeof sumRaw.jumpToSummary === 'boolean') patch.jump_to_summary = sumRaw.jumpToSummary;
      if (Number.isFinite(Number(sumRaw.nearbyN))) {
        patch.nearby_n = clampNumber(Math.round(Number(sumRaw.nearbyN)), 0, 200);
      }
      if (typeof sumRaw.summaryTag === 'string' && sumRaw.summaryTag.trim()) {
        patch.summary_tag = sanitizeTagName(sumRaw.summaryTag);
      }
      if (typeof sumRaw.customPrompt === 'string') {
        patch.custom_prompt = sumRaw.customPrompt;
      }
    }

    const tagsRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.tags) || 'null');
    if (Array.isArray(tagsRaw)) {
      hasAny = true;
      const dedup = new Map<string, boolean>();
      for (const item of tagsRaw) {
        if (!item || typeof item.name !== 'string') continue;
        const name = parseTagNames(item.name)[0] || canonicalTagName(item.name);
        if (name && !dedup.has(name)) {
          dedup.set(name, !!item.blocked);
        }
      }
      patch.filter_tags = Array.from(dedup.entries()).map(([name, blocked]) => ({ name, blocked }));
    } else {
      const oldTagsRaw = JSON.parse(storage.getItem(LEGACY_STORAGE_KEYS.oldTags) || 'null');
      if (oldTagsRaw && typeof oldTagsRaw === 'object') {
        hasAny = true;
        patch.filter_tags = parseTagNames(String(oldTagsRaw.names || '')).map(name => ({
          name,
          blocked: !!oldTagsRaw.enabled,
        }));
      }
    }

    return hasAny ? patch : null;
  } catch {
    return null;
  }
}

function loadInitialSettings(): AssistantSettings {
  const win = getHostWindow();
  const rawVars = (() => {
    try {
      return getVariables({ type: 'script', script_id: getScriptId() }) ?? {};
    } catch {
      return {};
    }
  })();

  const parsed = SettingsSchema.safeParse(rawVars);
  const base: AssistantSettings = parsed.success ? parsed.data : SettingsSchema.parse({});

  if (!base.migrated_from_local_storage) {
    const legacy = readLegacyStorage();
    if (legacy) {
      const merged = SettingsSchema.parse({
        ...base,
        ...legacy,
        migrated_from_local_storage: true,
      });
      if (merged.pos_x < 0) merged.pos_x = Math.max(8, win.innerWidth - 66);
      if (merged.pos_y < 0) merged.pos_y = Math.round(win.innerHeight * 0.42);
      merged.summary_tag = sanitizeTagName(merged.summary_tag);
      return merged;
    }
    base.migrated_from_local_storage = true;
  }

  if (base.pos_x < 0) base.pos_x = Math.max(8, win.innerWidth - 66);
  if (base.pos_y < 0) base.pos_y = Math.round(win.innerHeight * 0.42);
  base.summary_tag = sanitizeTagName(base.summary_tag);
  return base;
}

export const useSettingsStore = defineStore('assistant-settings', () => {
  const settings = ref<AssistantSettings>(loadInitialSettings());

  watchEffect(() => {
    try {
      insertOrAssignVariables(klona(settings.value), { type: 'script', script_id: getScriptId() });
    } catch (err) {
      console.warn('[玩卡助手] 保存脚本变量失败:', err);
    }
  });

  // 提供 data 别名，确保历史组件与新结构均能正常访问
  const data = computed({
    get: () => settings.value,
    set: val => {
      settings.value = val;
    },
  });

  function setBallPosition(x: number, y: number) {
    settings.value.pos_x = x;
    settings.value.pos_y = y;
  }

  function resetSizes() {
    settings.value.ball_size = 46;
    settings.value.panel_width = 278;
  }

  function init() {
    // 兼容可能存在的外部调用，初始化在 loadInitialSettings 已完成
  }

  return {
    settings,
    data: settings,
    init,
    setBallPosition,
    resetSizes,
  };
});
