/**
 * 真实提示词预览（100% 照抄魔法棒「提示词查看器」）
 *
 * ## 为什么之前对不上
 * 魔法棒（酒馆助手 PromptViewer.vue）**不用** `dryRun = true`！
 * 实测确认：「压缩相邻消息」插件在 `GENERATE_AFTER_DATA` 回调里明确写着
 *   `if (dryRun || !enabled()) return;`
 * 并在 `GENERATION_AFTER_COMMANDS` 同样写着 `if (dryRun) return;`。
 * 所以凡是走 `dryRun = true` 或手工 `prepareOpenAIMessages` 的路径，压缩插件
 * 与众多扩展根本**不会执行**，拿到的提示词和魔法棒完全不一样！
 *
 * ## 魔法棒的真实做法（直接照抄）
 * 1. 调用 `ctx.generate('normal', { automatic_trigger: true }, false)`（真实生成流程，`dryRun = false`）
 * 2. 监听 `CHAT_COMPLETION_PROMPT_READY`：趁压缩插件还没合并，先快照酒馆的
 *    `promptManager.messages.getCollection()`（含每条目的精确 `identifier`）与
 *    `extensionPrompts`（含 `customDepthWI_*`、`DEPTH_PROMPT*` 深度注入）
 * 3. 监听 `CHAT_COMPLETION_SETTINGS_READY`：此时所有插件（包含「压缩相邻消息」、
 *    ST-Prompt-Template、正则、扩展等）**全部处理完毕**，拿到真正要发给 API 的
 *    `data.messages`，并**立刻调用 `ctx.stopGeneration()`**！
 *    `stopGeneration()` 会把酒馆的 `abortController.signal` 置为已中止，紧接着
 *    `openai.js:2574` 的 `fetch(..., { signal })` 在发出任何网络请求前直接抛出
 *    `AbortError`，`finishGenerating()` 捕获退出——**零 HTTP 请求、零聊天记录写入**。
 *
 * ## 各筛选视图的呈现规则（逐条满足用户要求）
 * - 「全部」：直接对应魔法棒「提示词查看器」拦截到的真实消息序列。
 *   如果未开压缩插件，连续/分散的 `chatHistory` 会被合成为 **1 个** `Chat History` 条目；
 *   如果开了压缩插件，本身就已被插件合并成一整条（如 `<observed_piece>…</observed_piece>`），
 *   同样作为**唯一 1 个** `Chat History` 条目，位置、内容与魔法棒 100% 一致。
 * - 「预设」：所有独立/合并预设条目 + **1 个 `Chat History` 条目**（打开详情即为魔法棒里的全部楼层合集）。
 * - 「世界书」「角色卡 / 人设」：既保留独立条目，也会从集合/深度注入里把被插件并进大块的内容单独提取到对应分类，避免切换按钮后找不到。
 * - 「消息楼层」：以楼号 `#0`、`#1`… 逐条展开（不合并），使用队列匹配避免相同内容的多个 user 消息全部撞到 `#1`，排除 `customDepthWI_*` 等非聊天楼层注入，并完整保留总结区间 `<tag>` / `</tag>` 标记。
 */

import type { PreviewSection, SummaryGenerationPlan, VisibleFloorInfo } from '../types';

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

/* ───────────────────────── 常量 ───────────────────────── */

const IDENT_TITLES: Record<string, string> = {
  worldInfoBefore: '世界书 · 角色定义前',
  worldInfoAfter: '世界书 · 角色定义后',
  charDescription: '角色卡 · 描述',
  charPersonality: '角色卡 · 性格',
  scenario: '角色卡 · 情景',
  personaDescription: '玩家人设',
  dialogueExamples: '对话示例',
  main: '主提示（Main）',
  nsfw: 'NSFW',
  jailbreak: 'Jailbreak',
  enhanceDefinitions: '增强定义',
  impersonate: '模仿指令',
  quietPrompt: '静默指令',
  groupNudge: '群聊提示',
  bias: '提示偏置',
  summary: '记忆摘要（Summarize）',
  authorsNote: '作者注释（含世界书 AN 上下）',
  vectorsMemory: '向量记忆（Vectors）',
  vectorsDataBank: '数据银行检索（Data Bank）',
  smartContext: '智能上下文（ChromaDB）',
  newMainChat: '新聊天提示',
  emptyUserMessageReplacement: '空用户消息替代',
  continueNudge: '继续提示',
  chatHistory: 'Chat History',
  controlPrompts: '控制提示（末尾）',
};

const WORLDBOOK_IDS = new Set(['worldInfoBefore', 'worldInfoAfter', 'authorsNote']);
const CARD_IDS = new Set([
  'charDescription',
  'charPersonality',
  'scenario',
  'personaDescription',
  'dialogueExamples',
]);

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

  for (const f of plan.allVisibleFloors) {
    if (!f.inRange) continue;
    const item = chat[f.id];
    if (!item) continue;
    const body = String(item.mes ?? '');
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

/* ───────────────────────── 虚假生成请求 + 拦截 ───────────────────────── */

interface CollectionMsg {
  identifier: string;
  role: string;
  content: string;
  name?: string;
}

interface ExtensionInjection {
  key: string;
  role: string;
  depth: number;
  content: string;
}

interface InterceptResult {
  /** 最终要发给 API 的消息数组（与魔法棒提示词查看器完全一致） */
  finalMessages: Array<{ role: string; content: string }>;
  /** 压缩/插件合并之前的集合平铺（用于精确溯源标识符与拆楼层） */
  preItems: CollectionMsg[];
  /** 聊天中注入的深度扩展内容（customDepthWI_* / DEPTH_PROMPT*） */
  depthInjections: ExtensionInjection[];
}

function roleNameFromNum(role: any): string {
  if (role === 1 || role === 'user') return 'user';
  if (role === 2 || role === 'assistant') return 'assistant';
  return 'system';
}

function flattenMsgContent(raw: any): string {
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

async function runInterceptedGenerate(ctx: any, openai: any): Promise<InterceptResult> {
  const eventSource = ctx.eventSource;
  const eventTypes = ctx.eventTypes;
  if (!eventSource || !eventTypes) throw new Error('无法访问酒馆事件总线');
  if (typeof ctx.generate !== 'function' || typeof ctx.stopGeneration !== 'function') {
    throw new Error('当前酒馆上下文缺少 generate / stopGeneration');
  }

  let preItems: CollectionMsg[] = [];
  let depthInjections: ExtensionInjection[] = [];
  let finalMessages: Array<{ role: string; content: string }> | null = null;

  const snapshotPre = () => {
    try {
      const cols: any[] = openai.promptManager?.messages?.getCollection?.() || [];
      const list: CollectionMsg[] = [];
      for (const col of cols) {
        const id = String(col.identifier || '');
        let msgs: any[] = [];
        try {
          msgs = col.getCollection() || [];
        } catch {
          msgs = [];
        }
        for (const m of msgs) {
          const content = flattenMsgContent(m?.content);
          if (!content.trim()) continue;
          list.push({
            identifier: id,
            role: String(m?.role || 'system'),
            content,
            name: m?.name,
          });
        }
      }
      preItems = list;
    } catch {
      preItems = [];
    }

    try {
      const ep: Record<string, any> = ctx.extensionPrompts || {};
      const list: ExtensionInjection[] = [];
      for (const k of Object.keys(ep)) {
        const v = ep[k];
        const content = String(v?.value ?? '').trim();
        if (!content) continue;
        // 只记录深度注入（position === 1），用于区分聊天记录中的非楼层内容
        if (v?.position === 1) {
          list.push({
            key: k,
            role: roleNameFromNum(v.role),
            depth: Number(v.depth ?? 0),
            content,
          });
        }
      }
      depthInjections = list;
    } catch {
      depthInjections = [];
    }
  };

  const onPromptReady = () => {
    snapshotPre();
  };

  const onSettingsReady = (data: any) => {
    if (!preItems.length) snapshotPre();
    const raw = Array.isArray(data?.messages) ? data.messages : [];
    finalMessages = raw
      .map((m: any) => ({
        role: String(m?.role || 'system'),
        content: flattenMsgContent(m?.content),
      }))
      .filter((m: { content: string }) => m.content.trim().length > 0);
    // 关键：同步中止生成，拦截在 fetch 之前（100% 照抄魔法棒 PromptViewer）
    try {
      ctx.stopGeneration();
    } catch {
      /* ignore */
    }
  };

  eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
  eventSource.on(eventTypes.CHAT_COMPLETION_SETTINGS_READY, onSettingsReady);
  try {
    try {
      await ctx.generate('normal', { automatic_trigger: true }, false);
    } catch (err: any) {
      // fetch 被 stopGeneration() 中止时可能抛出 AbortError，属于预期拦截行为
      const name = String(err?.name || '');
      if (name !== 'AbortError' && !finalMessages) throw err;
    }
  } finally {
    eventSource.removeListener(eventTypes.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
    eventSource.removeListener(eventTypes.CHAT_COMPLETION_SETTINGS_READY, onSettingsReady);
  }

  const captured = finalMessages as Array<{ role: string; content: string }> | null;
  if (!captured || !captured.length) {
    throw new Error('未能截获 CHAT_COMPLETION_SETTINGS_READY（请确认已连接聊天补全预设）');
  }
  return { finalMessages: captured, preItems, depthInjections };
}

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

  /* ── 1) 注入总结形态 → 发虚假生成请求并在发往 API 前拦截 → 还原 ── */
  const shaped = applySummaryShape(ctx, plan);
  let intercepted: InterceptResult;
  try {
    intercepted = await runInterceptedGenerate(ctx, openai);
  } finally {
    shaped.restore();
  }

  const { finalMessages, preItems, depthInjections } = intercepted;

  /* ── 2) 预设条目名称映射 ── */
  const promptsArr: any[] = Array.isArray(ctx.chatCompletionSettings?.prompts)
    ? ctx.chatCompletionSettings.prompts
    : [];
  const promptNameById = new Map<string, string>();
  for (const p of promptsArr) if (p && p.identifier) promptNameById.set(p.identifier, p.name || '');

  const labelOfItem = (item: CollectionMsg): string => {
    if (IDENT_TITLES[item.identifier]) return IDENT_TITLES[item.identifier];
    const presetName = item.name || promptNameById.get(item.identifier);
    return presetName ? `预设: ${presetName}` : `预设条目 ${item.identifier}`;
  };

  const kindOfId = (id: string): string => {
    if (WORLDBOOK_IDS.has(id)) return 'worldbook';
    if (CARD_IDS.has(id)) return 'card';
    if (id === 'chatHistory') return 'preset';
    if (promptNameById.has(id)) return 'preset';
    return 'other';
  };

  /* ── 3) 从 preItems 分离出三类特征：非 chatHistory 条目、chatHistory 条目、深度注入 ── */
  const presetAndMetaPre = preItems.filter(p => p.identifier !== 'chatHistory');
  const chatHistoryPre = preItems.filter(p => p.identifier === 'chatHistory');

  // 用于在压缩合并后的长消息中匹配「包含哪些子条目」：取去首尾空白后的前 40 字与精确文本
  const snippetOf = (text: string): string => {
    const lines = text
      .split('\n')
      .map(s => s.trim())
      .filter(s => s.length >= 6);
    return lines[0] ? lines[0].slice(0, 40) : text.trim().slice(0, 40);
  };

  // 非 chatHistory 条目集合，用于区分哪些内容是 preset 自带（例如 {{lastUserMessage}}）
  const presetExactSet = new Set(presetAndMetaPre.map(p => p.content.trim()));

  // 深度注入内容 → 分类/标题
  const depthByExact = new Map<string, { title: string; kind: string; depth: number; role: string }>();
  for (const inj of depthInjections) {
    if (inj.key.startsWith('customDepthWI')) {
      depthByExact.set(inj.content, {
        title: `世界书深度注入 (depth=${inj.depth})`,
        kind: 'worldbook',
        depth: inj.depth,
        role: inj.role,
      });
    } else if (inj.key.startsWith('DEPTH_PROMPT')) {
      depthByExact.set(inj.content, {
        title: `角色卡 / 人设 · 深度注释 (depth=${inj.depth})`,
        kind: 'card',
        depth: inj.depth,
        role: inj.role,
      });
    } else if (inj.key.includes('压缩相邻消息')) {
      depthByExact.set(inj.content, {
        title: '插件标记（压缩相邻消息）',
        kind: 'other',
        depth: inj.depth,
        role: inj.role,
      });
    }
  }

  // 从 chatHistoryPre 里排除掉深度注入与总结指令，剩下的就是「真正的聊天楼层」
  const chatFloorPre = chatHistoryPre.filter(item => {
    const t = item.content.trim();
    if (depthByExact.has(t)) return false;
    if (shaped.appendedText && t === shaped.appendedText) return false;
    return true;
  });

  // 用于把每条最终消息判定为「是不是 Chat History」的特征样本（排掉与 preset 宏重合的短文本）
  const uniqueFloorSnippets = chatFloorPre
    .map(p => ({ exact: p.content.trim(), snip: snippetOf(p.content) }))
    .filter(x => x.snip.length >= 8 && !presetExactSet.has(x.exact));

  /* ── 4) 分析每条 finalMessages[i] 的来源归属 ── */
  interface AnalyzedMsg {
    idx: number;
    role: string;
    content: string;
    isChatHistory: boolean;
    matchedNonChat: CollectionMsg[];
    matchedFloorHits: number;
  }

  const analyzed: AnalyzedMsg[] = finalMessages.map((fm, idx) => {
    const fc = fm.content;
    const fcTrim = fc.trim();

    // 匹配哪些非 chatHistory 条目被包含/对应到了这条 finalMessage
    const matchedNonChat: CollectionMsg[] = [];
    for (const p of presetAndMetaPre) {
      const pt = p.content.trim();
      if (!pt) continue;
      if (fcTrim === pt) {
        matchedNonChat.push(p);
        continue;
      }
      const snip = snippetOf(pt);
      if (snip.length >= 8 && fc.includes(snip)) {
        matchedNonChat.push(p);
      }
    }

    // 匹配多少条独有的 chatHistory 楼层正文落在了这条 finalMessage 内
    let matchedFloorHits = 0;
    for (const u of uniqueFloorSnippets) {
      if (fcTrim === u.exact || fc.includes(u.snip)) matchedFloorHits += 1;
    }

    // 判定是否属于 Chat History：
    //   - 情况 1（压缩插件已合并）：命中了 >= 2 条独有楼层，或者命中楼层且没命中非 chat 预设
    //   - 情况 2（未压缩，单条楼层）：精确等于某条 chatHistoryPre 且不在 presetExactSet 里
    const exactInChatHistory = chatHistoryPre.some(c => c.content.trim() === fcTrim);
    const isInstructionOnly = !!shaped.appendedText && fcTrim === shaped.appendedText;
    const isChatHistory =
      !isInstructionOnly &&
      ((matchedFloorHits >= 2 && matchedNonChat.length === 0) ||
        (matchedFloorHits >= 1 && matchedNonChat.length === 0) ||
        (exactInChatHistory && !presetExactSet.has(fcTrim) && !depthByExact.has(fcTrim)));

    return {
      idx,
      role: fm.role,
      content: fc,
      isChatHistory,
      matchedNonChat,
      matchedFloorHits,
    };
  });

  /* ── 5) 构建「全部」与「预设」条目（Chat History 统一合为 1 条） ── */
  const sections: PreviewSection[] = [];
  const chatHistoryMsgs = analyzed.filter(a => a.isChatHistory);
  const firstChatHistoryIdx = chatHistoryMsgs.length ? chatHistoryMsgs[0].idx : -1;
  let chatHistoryInserted = false;

  // 记录哪些世界书/角色卡条目在 finalMessages 里已经作为「独立条目」出现，
  // 被压缩插件吞进合并块里的条目会额外补一条分类视图专用条目。
  const standalonePreIds = new Set<string>();

  for (const a of analyzed) {
    if (a.isChatHistory) {
      if (!chatHistoryInserted && a.idx === firstChatHistoryIdx) {
        chatHistoryInserted = true;
        const mergedContent = chatHistoryMsgs.map(m => m.content).join('\n\n');
        const wasCompressed = chatHistoryMsgs.length === 1 && chatFloorPre.length > 1;
        sections.push({
          kind: 'preset',
          title: 'Chat History',
          role: chatHistoryMsgs.length === 1 ? chatHistoryMsgs[0].role : 'mixed',
          badge: wasCompressed
            ? `${chatHistoryMsgs[0].role} · 已过插件压缩合并（含 ${chatFloorPre.length} 层）· ${mergedContent.length} 字`
            : `${chatHistoryMsgs.length} 条消息已合并 · ${mergedContent.length} 字`,
          content: mergedContent,
          isRange: false,
          openByDefault: false,
          visibleIn: ['all', 'preset'],
        });
      }
      continue;
    }

    // 末尾总结指令（如果没被压缩进 Chat History 里、单独作为一条发送时）
    if (shaped.appendedText && a.content.trim() === shaped.appendedText) {
      sections.push({
        kind: 'other',
        title: '总结指令（末尾 user 消息）',
        role: a.role,
        badge: `${a.role} · 总结指令`,
        content: a.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['all', 'other'],
      });
      continue;
    }

    // 单一匹配：1 对 1 对应某预设 / 世界书 / 角色卡条目
    if (a.matchedNonChat.length === 1) {
      const p = a.matchedNonChat[0];
      standalonePreIds.add(p.identifier);
      const k = kindOfId(p.identifier);
      const vis: PreviewSection['visibleIn'] =
        k === 'worldbook'
          ? ['all', 'worldbook']
          : k === 'card'
            ? ['all', 'card']
            : k === 'preset'
              ? ['all', 'preset']
              : ['all', 'other'];
      sections.push({
        kind: k,
        title: labelOfItem(p),
        role: a.role,
        badge: a.role,
        content: a.content,
        isRange: false,
        openByDefault: false,
        visibleIn: vis,
      });
      continue;
    }

    // 多条目被插件（如「压缩相邻消息」）合并成了一条
    if (a.matchedNonChat.length > 1) {
      const names = a.matchedNonChat.map(labelOfItem);
      const hasWorldbook = a.matchedNonChat.some(p => WORLDBOOK_IDS.has(p.identifier));
      const hasCard = a.matchedNonChat.some(p => CARD_IDS.has(p.identifier));
      const summary = names.slice(0, 3).join(' / ') + (names.length > 3 ? ` 等 ${names.length} 项` : '');
      const hasPreset = a.matchedNonChat.some(p => kindOfId(p.identifier) === 'preset');
      const vis: PreviewSection['visibleIn'] = ['all'];
      if (hasPreset || (!hasWorldbook && !hasCard)) vis.push('preset');
      sections.push({
        kind: 'preset',
        title: `合并提示块（${summary}）`,
        role: a.role,
        badge: `${a.role} · 插件合并 ${names.length} 项 · ${a.content.length} 字`,
        content: a.content,
        isRange: false,
        openByDefault: false,
        visibleIn: vis,
      });
      continue;
    }

    // 没匹配到预设的独立条目：检查是否为深度注入，否则归「其他」
    const inj = depthByExact.get(a.content.trim());
    if (inj) {
      sections.push({
        kind: inj.kind,
        title: inj.title,
        role: a.role,
        badge: `${a.role} · depth=${inj.depth}`,
        content: a.content,
        isRange: false,
        openByDefault: false,
        visibleIn: inj.kind === 'worldbook' ? ['all', 'worldbook'] : inj.kind === 'card' ? ['all', 'card'] : ['all', 'other'],
      });
    } else {
      sections.push({
        kind: 'other',
        title: '插件 / 扩展生成的消息',
        role: a.role,
        badge: `${a.role} · ${a.content.length} 字`,
        content: a.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['all', 'other'],
      });
    }
  }

  /* ── 6) 分类视图专用条目：把被压缩合并的世界书 / 角色卡补全给各自标签看 ── */
  for (const p of presetAndMetaPre) {
    if (standalonePreIds.has(p.identifier)) continue;
    const k = kindOfId(p.identifier);
    if (k === 'worldbook') {
      sections.push({
        kind: 'worldbook',
        title: `${labelOfItem(p)}（已合并入上方提示块）`,
        role: p.role,
        badge: `${p.role} · ${p.content.length} 字`,
        content: p.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['worldbook'],
      });
    } else if (k === 'card') {
      sections.push({
        kind: 'card',
        title: `${labelOfItem(p)}（已合并入上方提示块）`,
        role: p.role,
        badge: `${p.role} · ${p.content.length} 字`,
        content: p.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['card'],
      });
    }
  }
  // 深度世界书 / 角色卡注入（例如 customDepthWI_3_0 被压进 Chat History 后，世界书标签依然能单看）
  for (const inj of depthInjections) {
    if (inj.key.startsWith('customDepthWI')) {
      sections.push({
        kind: 'worldbook',
        title: `世界书深度注入 (depth=${inj.depth})`,
        role: inj.role,
        badge: `${inj.role} · depth=${inj.depth} · ${inj.content.length} 字`,
        content: inj.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['worldbook'],
      });
    } else if (inj.key.startsWith('DEPTH_PROMPT')) {
      sections.push({
        kind: 'card',
        title: `角色卡 / 人设 · 深度注释 (depth=${inj.depth})`,
        role: inj.role,
        badge: `${inj.role} · depth=${inj.depth} · ${inj.content.length} 字`,
        content: inj.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['card'],
      });
    }
  }

  /* ── 7) 「消息楼层」视图：按楼号逐条拆开（使用队列配对，同文本不撞成 #1） ── */
  const floorById = new Map<number, VisibleFloorInfo>();
  const floorQueueByText = new Map<string, VisibleFloorInfo[]>();
  const pushFloorCandidate = (text: string, f: VisibleFloorInfo) => {
    const key = text.trim();
    if (!key) return;
    let q = floorQueueByText.get(key);
    if (!q) {
      q = [];
      floorQueueByText.set(key, q);
    }
    if (!q.includes(f)) q.push(f);
  };
  for (const f of plan.allVisibleFloors) {
    floorById.set(f.id, f);
    pushFloorCandidate(f.formattedAfterQuotes, f);
    pushFloorCandidate(f.formatted, f);
    pushFloorCandidate(f.macroExpanded, f);
  }

  // 与 chatFloorPre 顺序严格对应的可见楼层表（用于精准按顺序配对，正则改写过的第 0 层也能对上 #0）
  const visibleFloorsOrdered = plan.allVisibleFloors.slice();
  const usedFloorIds = new Set<number>();

  chatFloorPre.forEach((cf, idx) => {
    const txt = cf.content.trim();
    let matched: VisibleFloorInfo | undefined;

    // 优先按队列取出下一个未占用的同名楼层
    const q = floorQueueByText.get(txt);
    if (q) {
      while (q.length && usedFloorIds.has(q[0].id)) q.shift();
      if (q.length) matched = q.shift();
    }

    // 兜底 1：按去掉外层总结标签再查队列（区间首/尾楼层我们套了 <tag> / </tag>）
    if (!matched) {
      const openTag = `<${plan.tag}>`;
      const closeTag = `</${plan.tag}>`;
      let stripped = txt;
      if (stripped.startsWith(openTag)) stripped = stripped.slice(openTag.length).trim();
      if (stripped.endsWith(closeTag)) stripped = stripped.slice(0, -closeTag.length).trim();
      if (stripped !== txt) {
        const q2 = floorQueueByText.get(stripped);
        if (q2) {
          while (q2.length && usedFloorIds.has(q2[0].id)) q2.shift();
          if (q2.length) matched = q2.shift();
        }
      }
    }

    // 兜底 2：按顺序位置对应（正则改写过导致文本与渲染态不同，例如第 0 层）
    if (!matched && idx < visibleFloorsOrdered.length) {
      const cand = visibleFloorsOrdered[idx];
      if (cand && !usedFloorIds.has(cand.id)) matched = cand;
    }

    if (matched) {
      usedFloorIds.add(matched.id);
      let badge: string = matched.role;
      if (matched.isFirstInRange && matched.isLastInRange) badge = `${matched.role} · 外层 <${plan.tag}>…</${plan.tag}>`;
      else if (matched.isFirstInRange) badge = `${matched.role} · 起点 <${plan.tag}>`;
      else if (matched.isLastInRange) badge = `${matched.role} · 终点 </${plan.tag}>`;
      else if (matched.inRange) badge = `${matched.role} · 区间内`;

      sections.push({
        kind: matched.inRange ? 'range_wrapped' : 'chat_floor',
        floorId: matched.id,
        title: `#${matched.id} ${matched.role}${matched.name ? ` (${matched.name})` : ''}${matched.inRange ? ' · 总结区间' : ''}`,
        role: matched.role,
        badge,
        content: cf.content,
        isRange: matched.inRange,
        openByDefault: matched.isFirstInRange || matched.isLastInRange,
        visibleIn: ['floor'],
      });
    } else {
      sections.push({
        kind: 'chat_floor',
        title: `消息 #${idx + 1}（${cf.role}）`,
        role: cf.role,
        badge: `${cf.role} · ${cf.content.length} 字`,
        content: cf.content,
        isRange: false,
        openByDefault: false,
        visibleIn: ['floor'],
      });
    }
  });

  const totalTokens = (() => {
    try {
      return Number(openai.promptManager?.tokenUsage ?? 0);
    } catch {
      return 0;
    }
  })();

  const allCount = sections.filter(s => !s.visibleIn || s.visibleIn.includes('all')).length;
  const noteText =
    `真实请求拦截（100% 对齐魔法棒提示词查看器：真实管线 + STOP 拦截）：` +
    `最终实发 ${finalMessages.length} 条 API 消息` +
    (allCount !== finalMessages.length ? `（Chat History 已合并，列表中展示 ${allCount} 项）` : '') +
    (totalTokens ? ` · 约 ${totalTokens} tokens` : '') +
    ` · 压缩插件、扩展、正则、世界书后处理已全部生效`;

  return { sections, noteText, messageCount: finalMessages.length, totalTokens };
}