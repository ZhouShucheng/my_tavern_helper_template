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
 * 把区间标签补回「实发 Chat History 文本」，并且**落在 `<observed_piece>` 块外侧**。
 *
 * 压缩插件会把多层合并进同一条 `<observed_piece>` 消息，写在各楼层正文里的标签
 * 会被吞掉或错位（实测起点层的 `<tag>` 会整个消失，只剩终点的 `</tag>`）。
 * 重新贴回时必须注意容器层级：
 *
 *   错误（贴在块内，且开闭分属两块 → XML 非法）：
 *     <observed_piece class="剧情"><floor_summary><content>…</content></observed_piece>
 *     <observed_piece class="下段剧情指令">…</floor_summary></observed_piece>
 *
 *   正确（只包住**区间楼层**对应的那段块链，标签自成一层）：
 *     <observed_piece class="剧情">…</observed_piece>   ← 区间外的块，不带标签
 *     <floor_summary>
 *     <observed_piece class="剧情">…</observed_piece>   ← 区间块
 *     <observed_piece class="下段剧情指令">…</observed_piece>
 *     </floor_summary>
 *     <observed_piece class="剧情">…</observed_piece>   ← 区间外的块，不带标签
 *
 * 注意：标签绝不能包住整条 Chat History —— 那等于「总结全部历史」，
 * 与用户填写的区间无关。只有区间楼层所映射的那几个块才该被包住。
 *
 * 定位策略：主判定按「块归属楼层」找出区间块（见下方 claimed 逻辑），
 * 标签边界取首/末区间块的块边界；只有当区间块一个都认不出来时才兜底，
 * 退回用楼层候选串找正文偏移并扩张到所在块边界。
 */
export function replantRangeTagsInSentText(
  text: string,
  plan: SummaryGenerationPlan,
): string {
  const tag = String(plan?.tag || '').trim();
  if (!tag) return String(text ?? '');
  const openTag = `<${tag}>`;
  const closeTag = `</${tag}>`;

  let clean = String(text ?? '').replace(/\r\n/g, '\n');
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

  const blocks = scanPieceBlocks(clean);

  /* 关键一步：先确定「区间楼层对应的块范围」，再让标签包住这一段块链。
   *
   * 不能再用「起始层正文首次出现 / 终点层正文末次出现」来定边界 —— 压缩插件会把
   * 同一批正文重排进多个块，同一句话可能在区间外的块里再次出现，于是标签被撑到
   * 不该管的块上（表现为「包住了整段 Chat History」= 总结全部历史）。
   *
   * 判定标准：一个块只要包含**任意一个区间楼层**的正文，就属于区间块；
   * 首尾两个区间块即标签边界，区间外的块（例如第 16 层）绝不能被包进去。
   *
   * 注意块与楼层是「多对多」：压缩插件把多层合并进同一块，所以不能用
   * 「一块只认一层」的贪婪匹配，否则区间很窄时会一层都认不出来而退化成整体包裹。*/
  const inRangeIds = new Set<number>((plan.visibleInRange || []).map(f => f.id));
  const rangeBlocks: number[] = [];
  if (inRangeIds.size) {
    /* 块与楼层是「多对多」且带重复副本：实测块 0 就同时含楼层 0/2/4/6/8/10/12/14
     * 的剧情正文，而 user 短消息（「就按照最新的advice说的来吧…」）会被合并成
     * 一份，并在后续块里再出现一次。
     *
     * 因此按「块顺序 + 楼层只认首次出现」来归属：
     *   - 逐块收集它包含的楼层（≥0.3），已认领过的楼层跳过（视作重复副本）；
     *   - 只要该块认领到**任意一个区间楼层**，它就是区间块。
     *
     * 这样区间 5-8 会得到块 0~1（区间层正文实际所在），而不是一路撑到含重复
     * user 副本的块 4 —— 后者看起来就是「把整段历史都包进去了」。 */
    const claimed = new Set<number>();
    blocks.forEach((b, i) => {
      const hay = normWs(clean.slice(b.innerStart, b.innerEnd));
      let claimedInRange = false;
      for (const f of plan.allVisibleFloors || []) {
        if (claimed.has(f.id)) continue;
        const a = sentenceAnchors(f.rawContent || f.macroExpanded || '');
        if (!a.length) continue;
        if (anchorScore(a, hay) < 0.3) continue;
        claimed.add(f.id);
        if (inRangeIds.has(f.id)) claimedInRange = true;
      }
      if (claimedInRange) rangeBlocks.push(i);
    });
  }

  let bodyStart: number;
  let bodyEnd: number;

  if (rangeBlocks.length) {
    bodyStart = blocks[rangeBlocks[0]].openStart;
    bodyEnd = blocks[rangeBlocks[rangeBlocks.length - 1]].end;
  } else {
    /* 兜底：一个区间块都没认出来（例如区间内楼层被插件整体裁掉），
     * 退回按首/末楼层正文定位，并扩张到所在块边界。 */
    const firstHit = locate(plan.firstRangeFloor, true);
    const lastHit = locate(plan.lastRangeFloor, false);
    if (!firstHit || !lastHit || lastHit.end < firstHit.start) {
      return `${openTag}\n${clean}\n${closeTag}`;
    }
    bodyStart = firstHit.start;
    bodyEnd = lastHit.end;
    const fb = blockAt(blocks, firstHit.start);
    if (fb) bodyStart = fb.openStart;
    const lb = blockAt(blocks, lastHit.end);
    if (lb) bodyEnd = lb.end;
  }

  // 扩张后两端顺序仍须合法，否则整体包一层
  if (bodyEnd <= bodyStart) return `${openTag}\n${clean}\n${closeTag}`;

  const head = clean.slice(0, bodyStart);
  const body = clean.slice(bodyStart, bodyEnd);
  const tail = clean.slice(bodyEnd);
  return `${head}${openTag}\n${body}\n${closeTag}${tail}`;
}

/**
 * 区间标签此刻在实发文本里包住的是哪几个块（下标）。
 *
 * `replantRangeTagsInSentText` 与 `sliceChatHistorySentText` 必须用同一套判定，
 * 否则「徽标上说区间内」和「标签实际包住的范围」会互相矛盾。
 */
function rangeBlockIndexes(
  text: string,
  blocks: PieceBlock[],
  floors: VisibleFloorInfo[],
  tag?: string,
): number[] {
  if (!blocks.length) return [];
  const openTag = tag ? `<${tag}>` : '';
  const closeTag = tag ? `</${tag}>` : '';
  const openPos = openTag ? text.indexOf(openTag) : -1;
  const closePos = closeTag ? text.lastIndexOf(closeTag) : -1;

  // 标签在块外时，直接用标签位置划范围：包住的就是这两个位置之间的块
  if (openPos >= 0 && closePos > openPos) {
    const idx: number[] = [];
    blocks.forEach((b, i) => {
      if (b.openStart >= openPos && b.end <= closePos) idx.push(i);
    });
    if (idx.length) return idx;
  }

  // 没有可用标签（未生成/已剥离）时，退回按「块是否含区间楼层正文」判定，
  // 与 replantRangeTagsInSentText 完全一致：楼层只认首次出现，跳过重复副本。
  const inRangeIds = new Set<number>(floors.filter(f => f.inRange).map(f => f.id));
  if (!inRangeIds.size) return [];
  const claimed = new Set<number>();
  const hits: number[] = [];
  blocks.forEach((b, i) => {
    const hay = normWs(text.slice(b.innerStart, b.innerEnd));
    let claimedInRange = false;
    for (const f of floors) {
      if (claimed.has(f.id)) continue;
      const a = sentenceAnchors(f.rawContent || f.macroExpanded || '');
      if (!a.length) continue;
      if (anchorScore(a, hay) < 0.3) continue;
      claimed.add(f.id);
      if (inRangeIds.has(f.id)) claimedInRange = true;
    }
    if (claimedInRange) hits.push(i);
  });
  if (!hits.length) return [];
  const list: number[] = [];
  for (let i = hits[0]; i <= hits[hits.length - 1]; i++) list.push(i);
  return list;
}

/* ─────────────── Chat History 实发文本 → 逐块切片（消息楼层视图） ─────────────── */

interface FloorSlice {
  /** 归属的真实楼层（能对上时才有） */
  floor: VisibleFloorInfo | null;
  role: string;
  /** 该片段在实发 Chat History 里的真实文本（含插件包裹标签） */
  content: string;
  /** 标题里用的标签，例如 `#1 user (周周)` 或 `剧情块 1` */
  label: string;
  /** 该片段是否落在总结区间内 */
  inRange: boolean;
  isFirstInRange: boolean;
  isLastInRange: boolean;
  /** 是否能在实发文本里对上真实楼层（false = 已合并/已改写） */
  matched: boolean;
}

/** 实发文本里的一个顶层 `<observed_piece>` 语义块（压缩插件的产物） */
interface PieceBlock {
  /** class 属性值，例如「剧情」「下段剧情指令」「设定」 */
  cls: string;
  /** 开标签起始位置 */
  openStart: number;
  /** 开标签之后的正文起点 */
  innerStart: number;
  /** 闭标签起始位置 */
  innerEnd: number;
  /** 闭标签结束位置（块的整体结束） */
  end: number;
}

/**
 * 扫描实发 Chat History 文本里的顶层 `<observed_piece>` 块。
 *
 * 「压缩相邻消息」插件会把多层合并成若干个语义块，块与块之间的文本（通常只剩空白）
 * 不属于任何块 —— 这正是总结区间标签应该待的地方（见 replantRangeTagsInSentText）。
 */
export function scanPieceBlocks(text: string): PieceBlock[] {
  const src = String(text ?? '').replace(/\r\n/g, '\n');
  const out: PieceBlock[] = [];
  const tagRx = /<(\/?)observed_piece(?=[\s>/])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let cur: { cls: string; openStart: number; innerStart: number } | null = null;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRx.exec(src)) !== null) {
    const whole = m[0];
    const isClose = m[1] === '/';
    if (/\/\s*>$/.test(whole)) continue; // 自闭合，忽略
    if (!isClose) {
      if (depth === 0) {
        const attr = whole.replace(/^<\s*observed_piece/i, '').replace(/>$/, '');
        const clsMatch = attr.match(/class\s*=\s*"([^"]*)"|class\s*=\s*'([^']*)'/i);
        const cls = (clsMatch ? clsMatch[1] || clsMatch[2] || '' : '').trim();
        cur = { cls, openStart: m.index, innerStart: tagRx.lastIndex };
      }
      depth++;
      continue;
    }
    depth--;
    if (depth === 0 && cur) {
      out.push({
        cls: cur.cls,
        openStart: cur.openStart,
        innerStart: cur.innerStart,
        innerEnd: m.index,
        end: tagRx.lastIndex,
      });
      cur = null;
    }
  }
  return out;
}

/** 找出包含指定位置（按偏移量）的块；pos 恰好落在块边界上时也算命中 */
function blockAt(blocks: PieceBlock[], pos: number): PieceBlock | null {
  for (const b of blocks) {
    if (pos >= b.openStart && pos <= b.end) return b;
  }
  return null;
}

/** 归一化空白，便于跨「压缩插件折叠空白」比对 */
function normWs(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/** 从文本里剥掉所有 XML 标签，只留正文（用于楼层指纹比对） */
function stripAllTags(text: string): string {
  return String(text ?? '').replace(/<[^>]*>/g, '\n');
}

/**
 * 取一段文本的「句子指纹集合」。
 * 压缩插件会折叠空白、剔除思维链、合并重复楼层，但**正文句子本身是原样保留**的，
 * 所以句子是最可靠的跨改写比对单位。
 */
export function sentenceAnchors(text: string, minLen = 12): string[] {
  const plain = stripAllTags(String(text ?? '').replace(/\r\n/g, '\n'));
  const segs = plain
    .split(/[\n。！？…”」）]+/)
    .map(s => normWs(s))
    .filter(s => s.length >= minLen);
  return [...new Set(segs)];
}

/** 某段文本里有多少句子能在目标文本中找到（0~1），用于替换掉「楼层对齐」 */
function anchorScore(anchors: string[], haystackNorm: string): number {
  if (!anchors.length) return 0;
  let hit = 0;
  for (const a of anchors) {
    if (haystackNorm.includes(a)) hit++;
  }
  return hit / anchors.length;
}

/**
 * 把实发 Chat History 文本切成「消息楼层」条目。
 *
 * 关键认知（实测）：
 *   开了「压缩相邻消息」后，实发文本不是逐层原文，而是插件重组后的若干
 *   `<observed_piece class="剧情|下段剧情指令|设定">` 语义块；user 楼层被并入块内，
 *   并且重复的 user 短消息被**合并成一份**。因此这里不能按楼层 1:1 展开，
 *   只能按实发文本自身的块结构切分——这样「消息楼层」才是 Chat History 那条内容的分片，
 *   不会再凭空多出已被插件压缩掉的楼层内容。
 */
export function sliceChatHistorySentText(
  sentText: string,
  floors: VisibleFloorInfo[],
  tag?: string,
): FloorSlice[] {
  const text = String(sentText ?? '').replace(/\r\n/g, '\n');
  if (!text.trim()) return [];

  const closeTag = tag ? `</${tag}>` : '';

  /* 1) 先按顶层 <observed_piece> 块切；没有该标签则退回楼层候选串切分 */
  const blocks = scanPieceBlocks(text);

  if (!blocks.length) {
    return sliceByFloorCandidates(text, floors, tag);
  }

  /* 2) 划出每块的展示区间：块本体 + 归属它的「空隙文本」
   *    - 区间标签现在被贴在块**外侧**（见 replantRangeTagsInSentText），
   *      必须随相邻的块一起展示，否则各块拼接起来就和 Chat History 原文对不上了；
   *    - 归并规则：开标签归后一块（它包住的是后面的块），闭标签归前一块，
   *      其余空隙一律归后一块 —— 这样每一块首尾相接，拼起来严格等于原文。 */
  const spans = blocks.map(b => ({ start: b.openStart, end: b.end }));
  spans[0].start = 0;
  for (let i = 1; i < blocks.length; i++) {
    const gap = text.slice(blocks[i - 1].end, blocks[i].openStart);
    if (closeTag && gap.includes(closeTag)) {
      // 闭标签落在块间空隙 → 挂到前一块尾部
      spans[i - 1].end = blocks[i].openStart;
      spans[i].start = blocks[i].openStart;
    } else {
      // 开标签（或普通空隙）→ 挂到后一块头部
      spans[i].start = blocks[i - 1].end;
      spans[i - 1].end = blocks[i - 1].end;
    }
  }
  spans[spans.length - 1].end = text.length;

  /* 3) 用句子指纹把每个块归属到真实楼层 */
  const usedFloors = new Set<number>();
  const blockOf = blocks.map(b => {
    const hay = normWs(text.slice(b.innerStart, b.innerEnd));
    let bestId = -1;
    let bestScore = 0;
    for (const f of floors) {
      if (usedFloors.has(f.id)) continue;
      const a = sentenceAnchors(f.rawContent || f.macroExpanded || '');
      const sc = anchorScore(a, hay);
      if (sc > bestScore) {
        bestScore = sc;
        bestId = f.id;
      }
    }
    let floor: VisibleFloorInfo | null = null;
    if (bestId >= 0 && bestScore >= 0.3) {
      floor = floors.find(f => f.id === bestId) || null;
      if (floor) usedFloors.add(floor.id);
    }
    return { block: b, floor };
  });

  /* 4) 区间边界与 replantRangeTagsInSentText 共用同一套判定：
   *    标签在块外时按标签位置划范围，标签缺失时退回按块归属楼层是否在区间内。 */
  const rangeIdx = new Set(rangeBlockIndexes(text, blocks, floors, tag));

  /* 5) 输出：每块一条，标题按块类型 + 归属楼层 */
  const out: FloorSlice[] = [];
  blockOf.forEach(({ block, floor }, idx) => {
    const span = spans[idx];
    const content = text.slice(span.start, span.end);
    const cls = block.cls || '内容';

    const inRange = rangeIdx.has(idx);
    // 起点/终点：rangeIdx 的首尾两块
    const firstIdx = rangeIdx.size ? Math.min(...rangeIdx) : -1;
    const lastIdx = rangeIdx.size ? Math.max(...rangeIdx) : -1;
    const isFirstInRange = idx === firstIdx;
    const isLastInRange = idx === lastIdx;

    const label = floor
      ? `#${floor.id} ${floor.role}${floor.name ? ` (${floor.name})` : ''} · ${cls}块`
      : `${cls}块 ${idx + 1}`;
    out.push({
      floor,
      role: floor?.role || 'assistant',
      content,
      label,
      inRange,
      isFirstInRange,
      isLastInRange,
      matched: !!floor,
    });
  });

  return out;
}

/** 未启用压缩插件时的兜底：按楼层候选串在原文里顺序切分 */
function sliceByFloorCandidates(
  text: string,
  floors: VisibleFloorInfo[],
  tag?: string,
): FloorSlice[] {
  const openTag = tag ? `<${tag}>` : '';
  const closeTag = tag ? `</${tag}>` : '';
  const starts: Array<{ floor: VisibleFloorInfo; at: number }> = [];
  let cursor = 0;
  for (const f of floors) {
    const anchors = sentenceAnchors(f.rawContent || f.macroExpanded || '');
    let best = -1;
    let bestLen = 0;
    for (const a of anchors) {
      const at = text.indexOf(a, cursor);
      if (at >= 0 && (best === -1 || at < best)) {
        best = at;
        bestLen = a.length;
      }
    }
    if (best >= 0) {
      cursor = best + Math.max(1, bestLen);
      starts.push({ floor: f, at: best });
    }
  }
  if (!starts.length) {
    return [
      {
        floor: null,
        role: 'assistant',
        content: text,
        label: 'Chat History 全文',
        inRange: false,
        isFirstInRange: false,
        isLastInRange: false,
        matched: false,
      },
    ];
  }
  const out: FloorSlice[] = [];
  starts.forEach((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].at : text.length;
    const frag = text.slice(s.at, end);
    out.push({
      floor: s.floor,
      role: s.floor.role,
      content: frag,
      label: `#${s.floor.id} ${s.floor.role}${s.floor.name ? ` (${s.floor.name})` : ''}`,
      inRange: s.floor.inRange,
      isFirstInRange: s.floor.isFirstInRange || (!!openTag && frag.includes(openTag)),
      isLastInRange: s.floor.isLastInRange || (!!closeTag && frag.includes(closeTag)),
      matched: true,
    });
  });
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
  // 与 Chat History 条目同源：直接切分「实发文本」，因此被压缩插件合并掉的 user 楼层
  // 不会凭空出现在这里；块数、顺序、正文都与提示词查看器完全一致。
  const floorSlices = sliceChatHistorySentText(chatHistoryFinalContent, visibleFloors, plan.tag);

  floorSlices.forEach(slice => {
    const f = slice.floor;
    const role = slice.role || f?.role || 'assistant';
    const content = slice.content;

    const openTag = `<${plan.tag}>`;
    const closeTag = `</${plan.tag}>`;

    let badge = `${role}`;
    if (!slice.matched) badge = `${role} · 插件合并块`;
    else if (slice.isFirstInRange && slice.isLastInRange) badge = `${role} · 起点+终点 <${plan.tag}>`;
    else if (slice.isFirstInRange) badge = `${role} · 起点 <${plan.tag}>`;
    else if (slice.isLastInRange) badge = `${role} · 终点 </${plan.tag}>`;
    else if (slice.inRange) badge = `${role} · 区间内`;

    // 一致性校验：起点块必须含开标签、终点块必须含闭标签
    if (plan.tag && slice.inRange) {
      if (slice.isFirstInRange && !content.includes(openTag)) badge += ' · ⚠ 缺起始标签';
      if (slice.isLastInRange && !content.includes(closeTag)) badge += ' · ⚠ 缺结束标签';
    }

    sections.push({
      kind: slice.inRange ? 'range_wrapped' : 'chat_floor',
      floorId: f?.id,
      title: slice.label,
      role,
      badge,
      content,
      isRange: slice.inRange,
      openByDefault: slice.isFirstInRange || slice.isLastInRange,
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
  const floorCount = floorSlices.length;

  const noteText =
    `真实请求拦截（对齐魔法棒）：实发 ${finalMessages.length} 条 API 消息` +
    (totalTokens ? ` · 约 ${totalTokens} tokens` : '') +
    ` · 预设 ${presetCount} 项（Chat History 为单条）` +
    ` · 激活世界书 ${wiCount} 项` +
    ` · 消息楼层 ${floorCount} 块` +
    ` · 插件/正则处理均已生效`;

  return { sections, noteText, messageCount: finalMessages.length, totalTokens };
}