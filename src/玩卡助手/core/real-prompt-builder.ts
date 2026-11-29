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

/**
 * 把区间标签挂到「区间楼层」的外侧。
 *
 * ## 实现方式
 *
 * 标签由**独立的 assistant 消息**承载，紧贴区间楼层的边界插入：
 *
 *   … / <楼层 first-1> / `<tag>` / <楼层 first> … <楼层 last> / `</tag>` / <楼层 last+1> / …
 *
 * ## 为什么把标签写进楼层 mes 不行（实测）
 *
 * 「压缩相邻消息」在 `squash_into_one` 模式下会按 role 重新分组：所有 assistant 楼层
 * 被合进 `<observed_piece class="剧情">`，user 楼层被降级成 `<observed_piece class="下段剧情指令">`
 * 子块。实测把 `<tag>` 写到楼层 mes 开头时：
 *   - 首层是 assistant → 标签保留；
 *   - 首层是 user     → 开标签被**整个吞掉**（实发文本里 openAt=-1，只剩闭标签被
 *     埋进第一个块内部 offset 5063）。
 *
 * 独立 assistant 消息不参与 user→下段剧情指令 的折叠，实测开闭标签都能原样留在
 * 最终发往 API 的 Chat History 里，位置正好落在区间楼层的两侧（openAt=3057 恰在
 * 楼层 5 之后、楼层 6 之前）。这也正是用户要求的「在区间楼层聊天外面加标签」。
 */
function applySummaryShape(
  ctx: any,
  plan: SummaryGenerationPlan,
): { restore: () => void; appendedText: string } {
  const chat: any[] = Array.isArray(ctx.chat) ? ctx.chat : [];
  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;

  const snapshot = chat.map(item => ({ item, mes: item?.mes }));
  const originLen = chat.length;
  /** 记录本次实际插入的临时消息对象，restore 时按对象精确移除 */
  const injected: any[] = [];

  /** 剥掉楼层里可能残留的同名区间标签，保证幂等（避免叠出 2 对标签） */
  const stripExistingTag = (text: string): string => {
    let s = text;
    const leadTrim = s.replace(/^\s+/, '');
    if (leadTrim.startsWith(openTag)) s = leadTrim.slice(openTag.length);
    const tailTrim = s.replace(/\s+$/, '');
    if (tailTrim.endsWith(closeTag)) s = tailTrim.slice(0, tailTrim.length - closeTag.length);
    return s;
  };

  // 历史遗留：早前版本会把标签写进楼层 mes，读到就清掉，免得出现嵌套标签
  if (plan.tag) {
    for (const item of chat) {
      const cur = String(item?.mes ?? '');
      const next = stripExistingTag(cur);
      if (next !== cur) item.mes = next;
    }
  }

  const mkTagMessage = (text: string) => ({
    name: String(ctx.name2 || 'system'),
    is_user: false,
    is_system: false,
    send_date: Date.now(),
    mes: text,
    extra: {},
  });

  if (plan.tag && plan.firstRangeFloor && plan.lastRangeFloor) {
    const firstId = Number(plan.firstRangeFloor.id);
    const lastId = Number(plan.lastRangeFloor.id);
    if (Number.isSafeInteger(firstId) && Number.isSafeInteger(lastId) && firstId <= lastId) {
      // 从后往前插，先插的不受后插的下标偏移影响
      const closeMsg = mkTagMessage(closeTag);
      chat.splice(lastId + 1, 0, closeMsg);
      injected.push(closeMsg);
      const openMsg = mkTagMessage(openTag);
      chat.splice(firstId, 0, openMsg);
      injected.push(openMsg);
    }
  }

  const appendedText = String(plan.promptText ?? '').trim();
  if (appendedText) {
    const appendedMsg = {
      name: ctx.name1,
      is_user: true,
      is_system: false,
      send_date: Date.now(),
      mes: appendedText,
      extra: {},
    };
    chat.push(appendedMsg);
    injected.push(appendedMsg);
  }
  return {
    appendedText,
    restore: () => {
      /*
       * 还原策略（关键修复）：
       *
       * 早前版本用 `chat.length = originLen` 直接截断，这在「标签插在数组中间」时是错的：
       * 插 2 个标签后长度 +2，截断到 originLen 只会砍掉**末尾的真实楼层**，
       * 而插在中间的标签对象却原样留在 chat 里 —— 结果是聊天记录被永久污染
       * （实测表现为 #0 变成 `<floor_summary>`、末尾楼层丢失）。
       *
       * 正确做法：按「对象身份」删除注入的临时消息，其余元素保持原样，
       * 同时对被改写过 mes 的原楼层逐一回填，最后再兜底一次长度校正。
       */
      for (const s of snapshot) {
        if (s.item) s.item.mes = s.mes;
      }
      for (const msg of injected) {
        const at = chat.indexOf(msg);
        if (at >= 0) chat.splice(at, 1);
      }
      /*
       * 不做 `chat.length = originLen` 之类的暴力截断。
       * 若精确删除后长度仍与 originLen 不符，说明有外部因素（其他脚本同时改了 chat），
       * 此时宁可留下多出的对象，也绝不能砍掉真实楼层 —— 丢楼层是不可接受的数据损坏。
       * 只在开发期给出告警，便于早期发现异常。
       */
      if (chat.length !== originLen) {
        console.warn(
          `[玩卡助手] 总结标签还原后楼层数异常：期望 ${originLen}，实际 ${chat.length}（未做截断，避免丢失真实楼层）`,
        );
      }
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
  /**
   * 「压缩前」chatHistory 集合的原始逐条内容（**不过滤任何占位符**）。
   *
   * 实测（PROMPT_READY 阶段）它是逐条对应的：楼层 0 → 1 条、user 楼层 → 1 条、
   * 压缩插件的「【【压缩相邻消息-Dx】】」/「<OL>」注入也在其中。区间标签以独立
   * assistant 消息的形式出现在首/末楼层外侧，位置精确可辨。
   *
   * 压缩之后再想还原楼层边界是不可能的（实测同一句正文会散落在多个块里，
   * 且相邻楼层的正文互相穿插），所以消息楼层视图只能以这份数据为准。
   */
  chatHistoryPre: Array<{ role: string; content: string }>;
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
  let chatHistoryPre: Array<{ role: string; content: string }> = [];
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
          // 逐条保留压缩前的原始集合（含插件占位符、深度注入），不做任何过滤：
          // 「消息楼层」视图要按这份逐条数据展开，才能与真实楼层一一对应。
          chatHistoryPre = msgs.map(m => ({
            role: String(m?.role || 'user'),
            content: flattenContent(m?.content),
          }));
          // chatFloorItems 是旧接口（Chat History 兜底拼接用），保持过滤后的产物
          chatFloorItems = chatHistoryPre.filter(m => {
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

  /* 保底再抓一次「压缩前」的 chatHistory 集合（PROMPT_READY 可能早于插件跑完）。 */
  const capturePreChatHistory = () => {
    try {
      const cols: any[] = openai.promptManager?.messages?.getCollection?.() || [];
      const col = cols.find((c: any) => String(c.identifier || '') === 'chatHistory');
      if (!col) return;
      const msgs: any[] = col.getCollection?.() || [];
      const list = msgs
        .map((m: any) => ({ role: String(m?.role || 'user'), content: flattenContent(m?.content) }))
        .filter((m: { content: string }) => m.content.trim().length > 0);
      if (!list.length) return;
      chatHistoryPre = list;
      chatFloorItems = list.filter(m => {
        const t = m.content.trim();
        if (t.startsWith('【【压缩相邻消息')) return false;
        if (t.startsWith('<OL>')) return false;
        return true;
      });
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
    capturePreChatHistory();
    eventSource.removeListener(eventTypes.WORLD_INFO_ACTIVATED, onWI);
    eventSource.removeListener(eventTypes.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
    eventSource.removeListener(eventTypes.CHAT_COMPLETION_SETTINGS_READY, onSettingsReady);
  }

  return { finalMessages, preCollections, activatedWI, chatFloorItems, chatHistoryPre };
}


/* ─────────────── Chat History 逐条视图（与「提示词查看器」同源） ─────────────── */

/**
 * 挑出 Chat History 的**真实发送文本**。
 *
 * 实测：
 *  - `promptManager` 的 `chatHistory` 集合在 `CHAT_COMPLETION_PROMPT_READY` 阶段是
 *    **压缩前**的逐条数据（17 层聊天 → 21 条，多出的是压缩插件的占位符与重复 user 楼层）；
 *  - 真正发往 API 的 Chat History 只有 **1 条** `role=assistant` 的
 *    `<observed_piece class="剧情">` 合并块。
 *
 * 「提示词查看器」展示的是后者（实发消息数组），所以这里也优先取实发合并块。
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

/* ─────────────── 消息楼层：按「压缩前逐条集合」逐层展开 ─────────────── */

/** 楼层视图里的一条：要么是真实聊天楼层，要么是插件/深度注入条目 */
export interface ChatLayerItem {
  /** 对应真实楼层号；注入条目为 null */
  floorId: number | null;
  role: string;
  /** 真实正文（压缩前的逐条内容，含插件包裹标签） */
  content: string;
  /** 标题，例如 `#6 assistant (大少女乐队时代Re:birth)` */
  label: string;
  /** 副标题/徽标，例如 `区间起点 <floor_summary>` */
  badge: string;
  inRange: boolean;
  isFirstInRange: boolean;
  isLastInRange: boolean;
  /** 来源：真实楼层 / 压缩插件占位 / 深度注入 / 区间标签 */
  kind: 'floor' | 'plugin' | 'inject' | 'tag';
}

const PLUGIN_MARK_PREFIX = '【【压缩相邻消息';
const DEPTH_INJECT_PREFIXES = ['<OL>', '<ol>'];

/**
 * 把「压缩前 chatHistory 逐条集合」展开成消息楼层列表。
 *
 * ## 为什么必须用压缩前的数据（实测结论）
 *
 * 「压缩相邻消息」在 `squash_into_one` 模式下按 role 重新分组：所有 assistant 楼层
 * 合进 `<observed_piece class="剧情">`，user 楼层降级为 `<observed_piece class="下段剧情指令">`。
 * 压缩后实测同一层的正文会散落在多个块里、相邻楼层正文互相穿插、单个楼层正文出现
 * 多次副本（楼层 4 的正文同时出现在块 0 与块 3），**楼层边界在压缩后已不可恢复**。
 * 因此楼层视图只能以压缩前的逐条集合为准，这也正是「提示词查看器」在压缩前看到的形态。
 *
 * ## 与真实楼层的对应关系（实测 17 层 → 21 条）
 *
 * 逐条顺序与楼层顺序严格同序，user 楼层一一对应；插件占位符（`【【压缩相邻消息-…】】`）
 * 与 `<OL>` 设定注入不是楼层，单独标注但保留展示（用户要求「插入历史聊天深度的内容也要展示」）。
 * 区间标签以独立 assistant 消息出现，单独成条。
 */
export function buildChatLayers(
  chatHistoryPre: Array<{ role: string; content: string }>,
  floors: VisibleFloorInfo[],
  tag?: string,
): ChatLayerItem[] {
  const openTag = tag ? `<${tag}>` : '';
  const closeTag = tag ? `</${tag}>` : '';
  const out: ChatLayerItem[] = [];

  /*
   * 楼层号认领方式说明（重要）：
   *
   * `floors`（= plan.allVisibleFloors）只包含**可见**楼层，已剔除被酒馆/插件隐藏的楼层，
   * 所以它的 id 常常是不连续的（实测：0,7,8,9,13,14,15,16,17,18）。
   *
   * 早前版本用 `byId.get(cursorFloor)`（0,1,2,3… 连续序号）去查，
   * 只要中间有隐藏楼层就会从第 2 条起全部落空 → 大量「未对上楼层」。
   *
   * 正确做法：把 floors 当作**有序队列**，遇到一个真实楼层就顺序取下一个。
   * chatHistoryPre 里出现的真实楼层顺序与 floors 的顺序一致（都按 message_id 升序）。
   * 空正文的楼层也要占用一个位置（否则会整体错位），只是不输出。
   */
  let cursor = 0;
  for (const item of chatHistoryPre) {
    const text = String(item.content ?? '');
    const trimmed = text.trim();
    const isTagOpen = !!openTag && trimmed === openTag;
    const isTagClose = !!closeTag && trimmed === closeTag;
    const isPlugin = trimmed.startsWith(PLUGIN_MARK_PREFIX);
    const isInject = DEPTH_INJECT_PREFIXES.some(p => trimmed.startsWith(p));

    // 区间标签（独立消息）
    if (isTagOpen) {
      out.push({
        floorId: null,
        role: item.role,
        content: text,
        label: `区间起点 ${openTag}`,
        badge: `${item.role} · 总结标记`,
        inRange: true,
        isFirstInRange: true,
        isLastInRange: false,
        kind: 'tag',
      });
      continue;
    }
    if (isTagClose) {
      out.push({
        floorId: null,
        role: item.role,
        content: text,
        label: `区间终点 ${closeTag}`,
        badge: `${item.role} · 总结标记`,
        inRange: true,
        isFirstInRange: false,
        isLastInRange: true,
        kind: 'tag',
      });
      continue;
    }
    // 压缩插件占位符
    if (isPlugin) {
      out.push({
        floorId: null,
        role: item.role,
        content: text,
        label: `压缩插件标记 ${trimmed}`,
        badge: `${item.role} · 插件占位`,
        inRange: false,
        isFirstInRange: false,
        isLastInRange: false,
        kind: 'plugin',
      });
      continue;
    }
    // 深度注入（世界书 @depth 等）
    if (isInject) {
      out.push({
        floorId: null,
        role: item.role,
        content: text,
        label: `深度注入（历史聊天深度插入）`,
        badge: `${item.role} · 深度注入 · ${trimmed.length} 字`,
        inRange: false,
        isFirstInRange: false,
        isLastInRange: false,
        kind: 'inject',
      });
      continue;
    }
    // 真实楼层：按顺序认领下一个可见楼层（空正文也要占位，避免错位）
    const f = floors[cursor] || null;
    cursor++;
    if (!trimmed) continue;
    const id = f ? f.id : cursor - 1;
    const inRange = !!f?.inRange;
    const isFirst = !!f?.isFirstInRange;
    const isLast = !!f?.isLastInRange;
    let badge = `${item.role}`;
    if (inRange && isFirst && isLast) badge += ` · 起点+终点`;
    else if (inRange && isFirst) badge += ` · 起点`;
    else if (inRange && isLast) badge += ` · 终点`;
    else if (inRange) badge += ` · 区间内`;
    if (!f) badge += ' · 未对上楼层';
    out.push({
      floorId: id,
      role: item.role,
      content: text,
      label: `#${id} ${item.role}${f?.name ? ` (${f.name})` : ''}`,
      badge,
      inRange,
      isFirstInRange: isFirst,
      isLastInRange: isLast,
      kind: 'floor',
    });
  }
  return out;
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

  const { finalMessages, preCollections, activatedWI, chatFloorItems, chatHistoryPre } = snapshot;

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
  // 实测：promptManager 里 chatHistory 集合在 PROMPT_READY 时是**压缩前**的逐条数据，
  // 而真正发往 API 的内容会被「压缩相邻消息」折叠成 1 条 <observed_piece class="剧情">
  // （user 楼层变成 <observed_piece class="下段剧情指令"> 子块）。酒馆「提示词查看器」
  // 展示的是后者，所以这里也取实发内容，避免 Chat History 条目多出重复 user 楼层。
  //
  // 区间标签由 applySummaryShape 以**独立 assistant 消息**的形式插在首/末楼层外侧，
  // 压缩后它们依旧留在原处（实测 openAt=3057 恰在楼层 5 之后、楼层 6 之前），
  // 所以实发文本里标签的位置本来就是正确的，不需要任何「重新贴回」的推算。
  const sentChat = pickSentChatHistoryText(finalMessages, chatFloorItems);

  const chatHistoryFinalContent = (() => {
    const raw = sentChat.text;
    if (!plan.tag) return raw;
    // 压缩后的实发文本：标签由压缩前的独立消息带来，位置已正确
    if (sentChat.fromSent) return raw;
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
   * 逐层展开，数据源是**压缩前**的 chatHistory 逐条集合：
   *  - 每个真实楼层一条，标题就是它的真实楼号 `#N`；
   *  - 被插件合并/去掉的东西不会凭空出现（压缩插件的占位符单独标注为「插件占位」）；
   *  - 插入历史聊天深度的内容（`<OL>` 等 @depth 注入）也单独列出，不被丢弃。
   *
   * 不能用「压缩后的实发文本切块」：实测压缩插件按 role 重组，同一层正文会散落在
   * 多个块里、相邻楼层正文互相穿插，楼层边界在压缩后不可恢复。
   */
  const chatLayers = buildChatLayers(chatHistoryPre, plan.allVisibleFloors, plan.tag);
  const floorSlices = chatLayers;

  chatLayers.forEach(layer => {
    sections.push({
      kind: layer.inRange ? 'range_wrapped' : 'chat_floor',
      floorId: layer.floorId ?? undefined,
      title: layer.label,
      role: layer.role,
      badge: layer.badge,
      content: layer.content,
      isRange: layer.inRange,
      openByDefault: layer.isFirstInRange || layer.isLastInRange,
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
  const floorCount = floorSlices.filter(s => s.kind === 'floor' || s.kind === 'tag').length;

  const noteText =
    `真实请求拦截（对齐魔法棒）：实发 ${finalMessages.length} 条 API 消息` +
    (totalTokens ? ` · 约 ${totalTokens} tokens` : '') +
    ` · 预设 ${presetCount} 项（Chat History 为单条）` +
    ` · 激活世界书 ${wiCount} 项` +
    ` · 消息楼层 ${floorCount} 条` +
    ` · 插件/正则处理均已生效`;

  return { sections, noteText, messageCount: finalMessages.length, totalTokens };
}