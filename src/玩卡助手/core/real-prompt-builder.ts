/**
 * 真实提示词预览（对齐魔法棒「提示词查看器」）
 *
 * ## 规则：
 * 1. 预设、世界书条目**绝不合并**：哪一个条目被激活/发送，就展示哪个条目。
 * 2. 标题**以原名开头**，不加「预设: 」、「世界书: 」等啰嗦前缀。
 * 3. 预设与全部中的 **Chat History 只有一个条目**，打开详情即为魔法棒处全部楼层
 *    合在一起的完整内容（经「压缩相邻消息」等插件处理后的真实发送文本）。
 * 4. **消息楼层**按钮按真实楼号 `#0`..`#N` 正序展开，内容为经过全部正则、思维链、
 *    区间标签处理后的真实文本。
 */

import type { PreviewSection, SummaryGenerationPlan, VisibleFloorInfo } from '../types';
import { hoistTagsOutsideOuterWrappers } from './summary-tags';

export interface RealPromptBuildResult {
  sections: PreviewSection[];
  noteText: string;
  messageCount: number;
  totalTokens: number;
}

function getHostWindow(): Window {
  try {
    if (window.parent && window.parent !== window) return window.parent as Window;
  } catch {
    /* ignore */
  }
  return window;
}

/* ───────────────────────── 宿主模块加载 ───────────────────────── */

let modulesPromise: Promise<Record<string, any>> | null = null;

const HOST_MODULE_MAP: Array<[string, string]> = [
  ['/script.js', 'script'],
  ['/scripts/openai.js', 'openai'],
  ['/scripts/extensions/regex/engine.js', 'regex'],
];

function importInHostDocument(paths: string[]): Promise<Record<string, any>> {
  const doc = getHostWindow().document;
  const token = `rfj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const resultKey = `__rfjModules_${token}`;

  return new Promise((resolve, reject) => {
    let timer: number | null = null;
    const cleanup = () => {
      if (timer !== null) getHostWindow().clearTimeout(timer);
      delete (getHostWindow() as any)[resultKey];
    };

    const script = doc.createElement('script');
    script.type = 'module';
    script.textContent = [
      `const BASE = document.baseURI || location.href;`,
      `const U = (p) => new URL(p, BASE).href;`,
      `Promise.all([${paths.map(p => `import(U(${JSON.stringify(p)}))`).join(', ')}])`,
      `  .then((mods) => { window[${JSON.stringify(resultKey)}] = { ok: true, mods }; })`,
      `  .catch((e) => { window[${JSON.stringify(resultKey)}] = { ok: false, err: String((e && e.message) || e) }; });`,
    ].join('\n');

    (doc.head || doc.documentElement).appendChild(script);
    script.remove();

    const started = Date.now();
    const poll = () => {
      const payload = (getHostWindow() as any)[resultKey];
      if (payload) {
        cleanup();
        if (!payload.ok) reject(new Error(payload.err || '宿主模块导入失败'));
        else resolve(payload.mods);
        return;
      }
      if (Date.now() - started > 15000) {
        cleanup();
        reject(new Error('宿主模块导入超时（15s）'));
        return;
      }
      timer = getHostWindow().setTimeout(poll, 60);
    };
    poll();
  });
}

async function loadHostModules(): Promise<Record<string, any>> {
  if (modulesPromise) return modulesPromise;
  modulesPromise = (async () => {
    const paths = HOST_MODULE_MAP.map(([p]) => p);
    const list = await importInHostDocument(paths);
    const mods: Record<string, any> = {};
    HOST_MODULE_MAP.forEach(([, key], i) => {
      mods[key] = list[i] || null;
    });
    if (!mods.script || !mods.openai) {
      throw new Error('无法加载酒馆核心模块（script.js / openai.js）');
    }
    return mods;
  })().catch(err => {
    modulesPromise = null;
    throw err;
  });
  return modulesPromise;
}

/* ───────────────────────── 总结形态临时注入与还原 ───────────────────────── */

function applySummaryShape(
  ctx: any,
  plan: SummaryGenerationPlan,
): { restore: () => void; appendedText: string } {
  const chat: any[] = Array.isArray(ctx.chat) ? ctx.chat : [];
  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;

  const snapshot = chat.map(item => ({ item, mes: item?.mes }));
  const originLen = chat.length;

  /** 先剥掉楼层里已有的同名区间标签，保证包裹幂等（避免出现 2 对标签） */
  const stripExistingTag = (text: string): string => {
    let s = text;
    const leadTrim = s.replace(/^\s+/, '');
    if (leadTrim.startsWith(openTag)) s = leadTrim.slice(openTag.length);
    const tailTrim = s.replace(/\s+$/, '');
    if (tailTrim.endsWith(closeTag)) s = tailTrim.slice(0, tailTrim.length - closeTag.length);
    return s;
  };

  for (const f of plan.allVisibleFloors) {
    if (!f.inRange) continue;
    const item = chat[f.id];
    if (!item) continue;
    const body = stripExistingTag(String(item.mes ?? ''));
    if (f.isFirstInRange && f.isLastInRange) item.mes = `${openTag}\n${body}\n${closeTag}`;
    else if (f.isFirstInRange) item.mes = `${openTag}\n${body}`;
    else if (f.isLastInRange) item.mes = `${body}\n${closeTag}`;
  }

  const appendedText = String(plan.promptText ?? '').trim();
  if (appendedText) {
    chat.push({
      name: ctx.name1,
      is_user: true,
      is_system: false,
      send_date: Date.now(),
      mes: appendedText,
      extra: {},
    });
  }

  return {
    appendedText,
    restore: () => {
      for (const s of snapshot) {
        if (s.item) s.item.mes = s.mes;
      }
      chat.length = originLen;
    },
  };
}

/* ───────────────────────── 真实请求拦截与数据抓取 ───────────────────────── */

interface ActivatedWIEntry {
  uid: number;
  world: string;
  comment: string;
  key: string;
  position: number;
  depth: number;
  role: any;
  content: string;
}

interface PreCollectionData {
  identifier: string;
  name?: string;
  role: string;
  content: string;
}

interface InterceptSnapshot {
  /** 最终发给 API 的消息数组（包含压缩插件处理结果） */
  finalMessages: Array<{ role: string; content: string }>;
  /** 激活的各预设集合（未经插件合并的独立条目） */
  preCollections: PreCollectionData[];
  /** 真实激活的世界书条目列表 */
  activatedWI: ActivatedWIEntry[];
  /** 真实楼层消息（经过正则与思维链处理的独立楼层） */
  chatFloorItems: Array<{ role: string; content: string }>;
}

function flattenContent(raw: any): string {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) {
    return raw
      .map(part => {
        if (!part || typeof part !== 'object') return '';
        if (part.type === 'text') return String(part.text ?? '');
        if (part.type === 'image_url') return `[Image]`;
        if (part.type === 'video_url') return `[Video]`;
        return JSON.stringify(part);
      })
      .filter(Boolean)
      .join('\n');
  }
  return String(raw ?? '');
}

async function captureAllViaGenerate(ctx: any, openai: any): Promise<InterceptSnapshot> {
  const eventSource = ctx.eventSource;
  const eventTypes = ctx.eventTypes;
  if (!eventSource || !eventTypes) throw new Error('无法访问酒馆事件总线');
  if (typeof ctx.generate !== 'function' || typeof ctx.stopGeneration !== 'function') {
    throw new Error('当前酒馆上下文缺少 generate / stopGeneration');
  }

  let activatedWI: ActivatedWIEntry[] = [];
  let preCollections: PreCollectionData[] = [];
  let chatFloorItems: Array<{ role: string; content: string }> = [];
  let finalMessages: Array<{ role: string; content: string }> = [];

  const onWI = (entries: any[]) => {
    if (!Array.isArray(entries)) return;
    activatedWI = entries.map(e => ({
      uid: Number(e.uid ?? 0),
      world: String(e.world || ''),
      comment: String(e.comment || ''),
      key: String(e.key || ''),
      position: Number(e.position ?? 0),
      depth: Number(e.depth ?? 0),
      role: e.role,
      content: String(e.content || ''),
    }));
  };

  const onPromptReady = () => {
    try {
      const cols: any[] = openai.promptManager?.messages?.getCollection?.() || [];
      const list: PreCollectionData[] = [];
      for (const col of cols) {
        const id = String(col.identifier || '');
        let msgs: any[] = [];
        try {
          msgs = col.getCollection() || [];
        } catch {
          msgs = [];
        }
        const text = msgs.map(m => flattenContent(m?.content)).join('');
        if (!text.trim()) continue;
        const role = msgs[0] ? String(msgs[0].role || 'system') : 'system';
        list.push({
          identifier: id,
          role,
          content: text,
        });

        if (id === 'chatHistory') {
          // 提取真实楼层：排除压缩插件标记与深度注入
          chatFloorItems = msgs
            .map(m => ({
              role: String(m?.role || 'user'),
              content: flattenContent(m?.content),
            }))
            .filter(m => {
              const t = m.content.trim();
              if (t.startsWith('【【压缩相邻消息')) return false;
              if (t.startsWith('<OL>')) return false;
              return t.length > 0;
            });
        }
      }
      preCollections = list;
    } catch {
      preCollections = [];
    }
  };

  const onSettingsReady = (data: any) => {
    const raw = Array.isArray(data?.messages) ? data.messages : [];
    finalMessages = raw
      .map((m: any) => ({
        role: String(m?.role || 'system'),
        content: flattenContent(m?.content),
      }))
      .filter((m: { content: string }) => m.content.trim().length > 0);
    try {
      ctx.stopGeneration();
    } catch {
      /* ignore */
    }
  };

  eventSource.on(eventTypes.WORLD_INFO_ACTIVATED, onWI);
  eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
  eventSource.on(eventTypes.CHAT_COMPLETION_SETTINGS_READY, onSettingsReady);

  try {
    try {
      await ctx.generate('normal', { automatic_trigger: true }, false);
    } catch (err: any) {
      const name = String(err?.name || '');
      if (name !== 'AbortError' && !finalMessages.length) throw err;
    }
  } finally {
    eventSource.removeListener(eventTypes.WORLD_INFO_ACTIVATED, onWI);
    eventSource.removeListener(eventTypes.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
    eventSource.removeListener(eventTypes.CHAT_COMPLETION_SETTINGS_READY, onSettingsReady);
  }

  return { finalMessages, preCollections, activatedWI, chatFloorItems };
}

/* ─────────────── Chat History 实发文本（与「提示词查看器」同源） ─────────────── */

/**
 * 挑出 Chat History 的**真实发送文本**。
 *
 * 关键差异（实测）：
 *  - `promptManager` 的 `chatHistory` 集合在 `CHAT_COMPLETION_PROMPT_READY` 时仍是
 *    **压缩前**的逐层原文（18 层聊天会变成 21 条，含 8 条重复的 user 短消息）；
 *  - 真正发往 API 的 Chat History 只有 **1 条** `role=assistant` 的
 *    `<observed_piece class="剧情">` 合并块，user 楼层被折叠成
 *    `<observed_piece class="下段剧情指令">` 子块。
 *
 * 酒馆「提示词查看器」展示的是**实发**内容，所以这里也优先取实发合并块，
 * 否则 Chat History 条目会多出大量重复 user 楼层，与查看器对不上。
 */
export function pickSentChatHistoryText(
  finalMessages: Array<{ role: string; content: string }>,
  chatFloorItems: Array<{ role: string; content: string }>,
): { text: string; fromSent: boolean } {
  const merged = finalMessages.filter(m => m.content.includes('<observed_piece'));
  if (merged.length === 1) return { text: merged[0].content, fromSent: true };
  if (merged.length > 1) return { text: merged.map(m => m.content).join('\n\n'), fromSent: true };

  // 未开「压缩相邻消息」：集合本身就是逐层原文，拼接即为实发形态
  if (chatFloorItems.length) {
    return { text: chatFloorItems.map(m => m.content).join('\n\n'), fromSent: false };
  }
  return { text: finalMessages.map(m => m.content).join('\n\n'), fromSent: false };
}

/**
 * 把区间标签补回「实发 Chat History 文本」，并落到正确的楼层上。
 *
 * 压缩插件会把多层合并进同一条 `<observed_piece>` 消息，写在各楼层正文里的标签
 * 会被吞掉或错位（实测起点层的 `<tag>` 会整个消失，只剩终点的 `</tag>`）。
 * 所以这里先清掉残留标签，再按「起点楼层正文首次出现 / 终点楼层正文最后出现」
 * 的位置重新贴回，保证起止标记落在真实楼层边界上。
 */
export function replantRangeTagsInSentText(
  text: string,
  plan: SummaryGenerationPlan,
): string {
  const tag = String(plan?.tag || '').trim();
  if (!tag) return String(text ?? '');
  const openTag = `<${tag}>`;
  const closeTag = `</${tag}>`;

  let clean = String(text ?? '');
  if (clean.includes(openTag) || clean.includes(closeTag)) {
    clean = clean.split(openTag).join('').split(closeTag).join('');
  }

  /** 用楼层候选串在实发文本里定位该层的正文区间 */
  const locate = (floor: VisibleFloorInfo | undefined, fromStart: boolean) => {
    if (!floor) return null;
    const pool = [...new Set([...floor.candidates.baseTrimmed, ...floor.candidates.trimmedList])]
      .map(c => String(c || '').trim())
      .filter(c => c.length >= 12)
      .sort((a, b) => b.length - a.length);

    // 1) 整层原文直接命中（未压缩/未改写时最准确）
    for (const c of pool) {
      const at = fromStart ? clean.indexOf(c) : clean.lastIndexOf(c);
      if (at !== -1) return { start: at, end: at + c.length };
    }

    // 2) 片段命中：压缩插件可能改写空白、包裹 <content>、裁掉首尾，
    //    此时退化为「该层正文前段 / 尾段」定位，仍能落在该层内容范围内
    const pieces: string[] = [];
    for (const c of pool) {
      for (const len of [400, 200, 100, 60, 32, 16]) {
        if (c.length <= len) continue;
        const frag = fromStart ? c.slice(0, len).trim() : c.slice(-len).trim();
        if (frag.length >= 12) pieces.push(frag);
      }
    }
    for (const p of [...new Set(pieces)]) {
      const at = fromStart ? clean.indexOf(p) : clean.lastIndexOf(p);
      if (at !== -1) return { start: at, end: at + p.length };
    }
    return null;
  };

  const firstHit = locate(plan.firstRangeFloor, true);
  const lastHit = locate(plan.lastRangeFloor, false);

  // 定位不到（例如该层被整层裁掉、或候选串被插件改写）时整体包一层，至少成对
  if (!firstHit || !lastHit || lastHit.end < firstHit.start) {
    return `${openTag}\n${clean}\n${closeTag}`;
  }

  const head = clean.slice(0, firstHit.start);
  const body = clean.slice(firstHit.start, lastHit.end);
  const tail = clean.slice(lastHit.end);
  return `${head}${openTag}\n${body}\n${closeTag}${tail}`;
}

/* ───────────────────────── Chat History → 逐楼层切片 ───────────────────────── */

interface FloorSlice {
  floor: VisibleFloorInfo | null;
  role: string;
  /** 该楼层在「实发 Chat History」里的真实文本（含插件包裹标签） */
  content: string;
  /** 内容来源：实发切片 / 实发单条 / 未进入实发（原文兜底） */
  source: 'sliced' | 'direct' | 'raw';
}

/** 把一段文本剥掉外层 XML 壳，取最内层正文用于楼层识别 */
function peelToInner(text: string): string {
  let cur = String(text ?? '').replace(/\r\n/g, '\n').trim();
  for (let i = 0; i < 6; i++) {
    const m = cur.match(/^<([a-zA-Z_][a-zA-Z0-9_:-]*)(?:\s+(?:[^>"]|"[^"]*"|'[^']*')*)?>([\s\S]*)<\/\1\s*>$/);
    if (!m) break;
    cur = m[2].trim();
  }
  return cur;
}

/** 判断某个切片正文是否属于某一楼层（按候选串比对） */
function sliceMatchesFloor(innerText: string, floor: VisibleFloorInfo, tag?: string): boolean {
  const cands = floor?.candidates;
  if (!cands) return false;

  /** 去掉写在该层正文上的区间总结标签，还原出楼层原文用于比对 */
  const stripSummaryTags = (text: string): string => {
    let t = String(text ?? '');
    if (!tag) return t;
    const openTag = `<${tag}>`;
    const closeTag = `</${tag}>`;
    const trimmedStart = t.trimStart();
    if (trimmedStart.startsWith(openTag)) t = trimmedStart.slice(openTag.length).replace(/^\n+/, '');
    const trimmedEnd = t.trimEnd();
    if (trimmedEnd.endsWith(closeTag)) t = trimmedEnd.slice(0, trimmedEnd.length - closeTag.length).replace(/\n+$/, '');
    return t;
  };

  const withoutTags = stripSummaryTags(innerText);
  if (cands.isEmptyFloor) return !peelToInner(withoutTags).trim();
  const peeled = peelToInner(withoutTags);
  /**
   * 有些层会被插件整条包进一个外壳（如 `<ObservedPiece>`），此时区间标签在里面：
   *   `<外壳>\n<floor_summary>\n正文\n</外壳>`
   * 前端显示的切片仍是原文，但比对时要「先剥外壳、再去标签」，否则正文取不出来。
   */
  const peeledNoTag = stripSummaryTags(peelToInner(innerText)).trim();
  const forms = [innerText.trim(), withoutTags.trim(), peeled, peeledNoTag];
  /**
   * 候选串本身也可能带区间标签（例如上一轮总结的结果被写回了楼层正文），
   * 所以两边都要做一次去标签归一，避免「切片去标签、候选带标签」这种错位。
   */
  const candTrimmed: string[] = [];
  for (const c of cands.trimmedList) {
    candTrimmed.push(c.trim(), stripSummaryTags(c).trim());
  }
  const candBase: string[] = [];
  for (const c of cands.baseTrimmed) {
    candBase.push(c.trim(), stripSummaryTags(c).trim());
  }
  const candTrimmedSet = new Set(candTrimmed.filter(Boolean));
  const candBaseSet = new Set(candBase.filter(Boolean));
  for (const form of forms) {
    if (!form) continue;
    if (candTrimmedSet.has(form) || candBaseSet.has(form)) return true;
  }
  for (const form of forms) {
    if (!form) continue;
    const strippedForm = stripSummaryTags(form).trim();
    if (strippedForm && (candTrimmedSet.has(strippedForm) || candBaseSet.has(strippedForm))) return true;
    for (const cand of candBaseSet) {
      if (cand.length >= 12 && form.includes(cand)) return true;
      if (strippedForm && cand.length >= 12 && strippedForm.includes(cand)) return true;
    }
  }
  return false;
}

/**
 * 把「Chat History 集合」按楼层顺序展开为逐层片段。
 *
 * 数据源与酒馆「提示词查看器」完全同源（`promptManager` 的 `chatHistory` 集合），
 * 因此每一层的正文、以及写在该层里的区间总结标签，都是**真实存在**的：
 *  - 起点楼层的正文开头就是 `<tag>`（不会因压缩包裹或预算裁剪而丢失）；
 *  - 终点楼层的正文末尾就是 `</tag>`。
 *
 * 所以这里只做「按顺序贪心配对」，绝不再按 `<observed_piece>` 之类的外壳切块
 * —— 集合里每层的 `<content>` / `<advice>` 等都是正文的一部分，切块会造成错位。
 */
export function sliceChatHistoryFloors(
  chatFloorItems: Array<{ role: string; content: string }>,
  floors: VisibleFloorInfo[],
  tag?: string,
): FloorSlice[] {
  const items = Array.isArray(chatFloorItems) ? chatFloorItems : [];

  /* 1) 层数与集合条数一致且逐条对得上 —— 最常见的完美情况 */
  if (items.length && items.length === floors.length) {
    const exact = items.every((it, i) => sliceMatchesFloor(it.content, floors[i], tag));
    if (exact) {
      return floors.map((f, i) => ({
        floor: f,
        role: f.role,
        content: items[i].content,
        source: 'direct' as const,
      }));
    }
  }

  /* 2) 条数不一致（如集合末尾多出「总结指令」条目）—— 顺序贪心配对 */
  const slices: FloorSlice[] = [];
  let cursor = 0;
  for (const f of floors) {
    let hit = -1;
    for (let k = cursor; k < items.length; k++) {
      if (sliceMatchesFloor(items[k].content, f, tag)) {
        hit = k;
        break;
      }
    }
    if (hit >= 0) {
      cursor = hit + 1;
      slices.push({ floor: f, role: f.role, content: items[hit].content, source: 'direct' });
    } else {
      slices.push({ floor: f, role: f.role, content: '', source: 'raw' });
    }
  }
  return slices;
}

/* ───────────────────────── 条目名称与分类映射 ───────────────────────── */

const SYS_DEFAULT_NAMES: Record<string, string> = {
  main: '主提示（Main）',
  nsfw: 'NSFW',
  jailbreak: 'Jailbreak',
  enhanceDefinitions: '增强定义',
  impersonate: '模仿指令',
  quietPrompt: '静默指令',
  groupNudge: '群聊提示',
  bias: '提示偏置',
  summary: '记忆摘要',
  authorsNote: '作者注释',
  vectorsMemory: '向量记忆',
  vectorsDataBank: '数据银行检索',
  smartContext: '智能上下文',
  newMainChat: '新聊天提示',
  emptyUserMessageReplacement: '空用户消息替代',
  continueNudge: '继续提示',
  chatHistory: 'Chat History',
  charDescription: '角色描述',
  charPersonality: '角色性格',
  scenario: '情景',
  personaDescription: '玩家人设',
  dialogueExamples: '对话示例',
  worldInfoBefore: '世界书 · 角色定义前',
  worldInfoAfter: '世界书 · 角色定义后',
};

const WORLDBOOK_IDENTIFIERS = new Set(['worldInfoBefore', 'worldInfoAfter', 'authorsNote']);
const CARD_IDENTIFIERS = new Set([
  'charDescription',
  'charPersonality',
  'scenario',
  'personaDescription',
  'dialogueExamples',
]);

/* ───────────────────────── 主入口 ───────────────────────── */

export async function buildRealPromptSections(
  plan: SummaryGenerationPlan,
): Promise<RealPromptBuildResult> {
  const mods = await loadHostModules();
  const { openai } = mods;
  void mods.script;

  const ctx = (getHostWindow() as any).SillyTavern?.getContext?.();
  if (!ctx) throw new Error('无法获取酒馆上下文（SillyTavern.getContext）');
  if (String(ctx?.mainApi || '') !== 'openai') {
    throw new Error(
      '当前酒馆 API 不是「聊天补全」（当前：' + (ctx?.mainApi || '未知') + '），该预览仅支持聊天补全类 API',
    );
  }

  const pmAny: any = openai.promptManager;
  if (!pmAny?.activeCharacter) {
    pmAny.activeCharacter = { id: ctx.characterId, name: ctx.name2 };
  }

  /* ── 1) 注入总结形态 → 真实请求拦截 → 立即还原 ── */
  const shaped = applySummaryShape(ctx, plan);
  let snapshot: InterceptSnapshot;
  try {
    snapshot = await captureAllViaGenerate(ctx, openai);
  } finally {
    shaped.restore();
  }

  const { finalMessages, preCollections, activatedWI, chatFloorItems } = snapshot;

  /* ── 2) 预设元数据查表 ── */
  const promptsArr: any[] = Array.isArray(ctx.chatCompletionSettings?.prompts)
    ? ctx.chatCompletionSettings.prompts
    : [];
  const promptNameById = new Map<string, string>();
  for (const p of promptsArr) {
    if (p && p.identifier) {
      promptNameById.set(p.identifier, String(p.name || '').trim());
    }
  }

  /** 取条目的原名，不加任何啰嗦前缀 */
  const getRawTitle = (identifier: string): string => {
    const custom = promptNameById.get(identifier);
    if (custom) return custom;
    if (SYS_DEFAULT_NAMES[identifier]) return SYS_DEFAULT_NAMES[identifier];
    return identifier;
  };

  /* ── 3) 提取「真实发往 API」的 Chat History 内容（与提示词查看器同源） ── */
  // 实测：promptManager 里 chatHistory 集合在 PROMPT_READY 时是**压缩前**的逐层原文，
  // 而真正发往 API 的内容会被「压缩相邻消息」折叠成 1 条 <observed_piece class="剧情">
  // （user 楼层变成 <observed_piece class="下段剧情指令"> 子块）。酒馆「提示词查看器」
  // 展示的是后者，所以这里也取实发内容，避免 Chat History 条目多出重复 user 楼层。
  const sentChat = pickSentChatHistoryText(finalMessages, chatFloorItems);

  const chatHistoryFinalContent = (() => {
    const raw = sentChat.text;
    if (!plan.tag) return raw;
    // 压缩后的实发文本里标签会被吞掉/错位，需按楼层正文重新贴回正确位置
    if (sentChat.fromSent) return replantRangeTagsInSentText(raw, plan);
    // 未压缩：集合就是逐层原文，标签本就落在楼层边界上，直接保留
    if (chatFloorItems.length) return raw;
    // 兜底：退回实发消息拼接时，需把标签提到插件包裹外侧
    return hoistTagsOutsideOuterWrappers(raw, `<${plan.tag}>`, `</${plan.tag}>`);
  })();

  const sections: PreviewSection[] = [];

  /* ── 4) 组装「预设」与「全部」视图：逐个展示独立激活条目，不合并！ ── */
  for (const col of preCollections) {
    const id = col.identifier;
    const title = getRawTitle(id);

    if (id === 'chatHistory') {
      // Chat History 独立作为 1 个条目，内容为 chatHistory 集合逐条拼接的完整合集
      // （与酒馆「提示词查看器」同源，总结区间标签原位保留）
      const layerHint = plan.allVisibleFloors.length || chatFloorItems.length;
      sections.push({
        kind: 'preset',
        title: 'Chat History',
        role: 'mixed',
        badge: `${layerHint} 层消息已汇总 · ${chatHistoryFinalContent.length} 字`,
        content: chatHistoryFinalContent,
        isRange: false,
        openByDefault: false,
        visibleIn: ['all', 'preset'],
      });
      continue;
    }

    if (WORLDBOOK_IDENTIFIERS.has(id)) {
      // 预设中的世界书条目（如 worldInfoBefore），在「全部」和「预设」中独立展示
      sections.push({
        kind: 'worldbook',
        title,
        role: col.role,
        badge: `${col.role} · ${col.content.length} 字`,
        content: col.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['all', 'preset'],
      });
      continue;
    }

    if (CARD_IDENTIFIERS.has(id)) {
      sections.push({
        kind: 'card',
        title,
        role: col.role,
        badge: `${col.role} · ${col.content.length} 字`,
        content: col.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['all', 'card'],
      });
      continue;
    }

    // 其他独立预设条目（接、指南、文风、破甲、神秘……）
    sections.push({
      kind: 'preset',
      title,
      role: col.role,
      badge: `${col.role} · ${col.content.length} 字`,
      content: col.content,
      isRange: false,
      openByDefault: false,
      visibleIn: ['all', 'preset'],
    });
  }

  /* ── 5) 组装「世界书」视图：展示真实激活的每一个独立条目，不合并！ ── */
  if (activatedWI.length) {
    for (const entry of activatedWI) {
      const entryTitle = entry.comment.trim() || entry.world || `条目 #${entry.uid}`;
      const depthInfo = entry.position === 4 ? ` · depth=${entry.depth}` : '';
      const roleName = entry.role === 1 ? 'user' : entry.role === 2 ? 'assistant' : 'system';
      sections.push({
        kind: 'worldbook',
        title: entryTitle,
        role: roleName,
        badge: `${entry.world}${depthInfo} · ${entry.content.length} 字`,
        content: entry.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['worldbook'],
      });
    }
  } else {
    // 兜底：若事件未截到，从 preCollections 中提取 worldInfoBefore / worldInfoAfter
    for (const col of preCollections) {
      if (WORLDBOOK_IDENTIFIERS.has(col.identifier)) {
        sections.push({
          kind: 'worldbook',
          title: getRawTitle(col.identifier),
          role: col.role,
          badge: `${col.role} · ${col.content.length} 字`,
          content: col.content,
          isRange: false,
          openByDefault: false,
          visibleIn: ['worldbook'],
        });
      }
    }
  }

  /* ── 6) 组装「消息楼层」视图 ──
   * 这里是「Chat History 单条内容」的分楼层展开，不是另一份独立数据：
   * 顺序与正文都取真实发往 API 的 Chat History 文本，因此插件（压缩相邻消息）、
   * 正则、思维链、区间标签的影响全部体现在每一层里。
   */
  const visibleFloors = plan.allVisibleFloors.slice();
  const rawChat = Array.isArray(ctx.chat) ? ctx.chat : [];
  const floorSlices = sliceChatHistoryFloors(chatFloorItems, visibleFloors, plan.tag);

  floorSlices.forEach(slice => {
    const f = slice.floor;
    const role = slice.role || f?.role || 'assistant';
    let content = slice.content;
    // 集合里找不到该层时，才回落到原文，并明确标注
    if (!content && f) {
      content = String(rawChat[f.id]?.mes ?? '');
    }

    const openTag = `<${plan.tag}>`;
    const closeTag = `</${plan.tag}>`;

    let badge = `${role}`;
    if (slice.source === 'raw') badge = `${role} · ⚠ Chat History 未包含该层(原文)`;
    else if (f && f.isFirstInRange && f.isLastInRange) badge = `${role} · 起点+终点 <${plan.tag}>`;
    else if (f?.isFirstInRange) badge = `${role} · 起点 <${plan.tag}>`;
    else if (f?.isLastInRange) badge = `${role} · 终点 </${plan.tag}>`;
    else if (f?.inRange) badge = `${role} · 区间内`;
    else badge = `${role}`;

    // 一致性校验：起点层必须含开标签、终点层必须含闭标签
    if (f?.inRange && slice.source !== 'raw') {
      const hasOpen = content.includes(openTag);
      const hasClose = content.includes(closeTag);
      if (f.isFirstInRange && !hasOpen) badge += ' · ⚠ 缺起始标签';
      if (f.isLastInRange && !hasClose) badge += ' · ⚠ 缺结束标签';
    }

    const idText = f ? `#${f.id}` : '#(合成块)';
    sections.push({
      kind: f?.inRange ? 'range_wrapped' : 'chat_floor',
      floorId: f?.id,
      title: `${idText} ${role}${f?.name ? ` (${f.name})` : ''}${f?.inRange ? ' · 总结区间' : ''}`,
      role,
      badge,
      content,
      isRange: !!f?.inRange,
      openByDefault: !!f && (f.isFirstInRange || f.isLastInRange),
      visibleIn: ['floor'],
    });
  });

  // 如果有末尾总结指令，在楼层最后追加一条
  if (shaped.appendedText) {
    sections.push({
      kind: 'other',
      title: '总结指令（末尾 user 消息）',
      role: 'user',
      badge: `user · 真实请求末尾`,
      content: shaped.appendedText,
      isRange: false,
      openByDefault: false,
      visibleIn: ['all', 'floor', 'other'],
    });
  }

  const totalTokens = (() => {
    try {
      return Number(openai.promptManager?.tokenUsage ?? 0);
    } catch {
      return 0;
    }
  })();

  const presetCount = sections.filter(s => s.visibleIn?.includes('preset')).length;
  const wiCount = sections.filter(s => s.visibleIn?.includes('worldbook')).length;
  const floorCount = visibleFloors.length;

  const noteText =
    `真实请求拦截（对齐魔法棒）：实发 ${finalMessages.length} 条 API 消息` +
    (totalTokens ? ` · 约 ${totalTokens} tokens` : '') +
    ` · 预设 ${presetCount} 项（Chat History 为单条）` +
    ` · 激活世界书 ${wiCount} 项` +
    ` · 消息楼层 ${floorCount} 层` +
    ` · 插件/正则处理均已生效`;

  return { sections, noteText, messageCount: finalMessages.length, totalTokens };
}