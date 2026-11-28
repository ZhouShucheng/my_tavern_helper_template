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

import type { PreviewSection, SummaryGenerationPlan } from '../types';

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

  /* ── 3) 提取经过插件改写后的 Chat History 完整内容 ── */
  // 在开了「压缩相邻消息」时，楼层被压缩成类似 <observed_piece> 的整块；
  // 找出包含楼层特征的 finalMessages，如果没开压缩则是多条拼接
  const chatHistoryFinalContent = (() => {
    // 优先：包含 <observed_piece> 的消息就是压缩后的完整聊天
    const pieceMsg = finalMessages.find(m => m.content.includes('<observed_piece'));
    if (pieceMsg) return pieceMsg.content;

    // 次优：寻找匹配到多个楼层片段的消息
    if (chatFloorItems.length >= 2) {
      const snip1 = chatFloorItems[0].content.trim().slice(0, 30);
      const snipLast = chatFloorItems[chatFloorItems.length - 1].content.trim().slice(0, 30);
      const matched = finalMessages.filter(m => m.content.includes(snip1) || m.content.includes(snipLast));
      if (matched.length) return matched.map(m => m.content).join('\n\n');
    }

    // 兜底：直接把 pre 里的 chatFloorItems 拼在一起
    return chatFloorItems.map(m => m.content).join('\n\n');
  })();

  const sections: PreviewSection[] = [];

  /* ── 4) 组装「预设」与「全部」视图：逐个展示独立激活条目，不合并！ ── */
  for (const col of preCollections) {
    const id = col.identifier;
    const title = getRawTitle(id);

    if (id === 'chatHistory') {
      // Chat History 独立作为 1 个条目，内容为经插件处理后的完整合集
      sections.push({
        kind: 'preset',
        title: 'Chat History',
        role: 'mixed',
        badge: `${chatFloorItems.length} 层消息已汇总 · ${chatHistoryFinalContent.length} 字`,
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

  /* ── 6) 组装「消息楼层」视图：严格按正序 #0..#N 排布，包含插件/正则/区间处理 ── */
  // plan.allVisibleFloors 按自然楼号正序排列
  const visibleFloors = plan.allVisibleFloors.slice();
  const rawChat = Array.isArray(ctx.chat) ? ctx.chat : [];

  visibleFloors.forEach((f, idx) => {
    // 从截获的真实处理后楼层中按正序获取
    const realMsg = chatFloorItems[idx];
    const role = realMsg ? realMsg.role : f.role;
    let content = realMsg ? realMsg.content : String(rawChat[f.id]?.mes || '');

    // 确保区间标记在展示时清晰体现
    const openTag = `<${plan.tag}>`;
    const closeTag = `</${plan.tag}>`;
    if (f.inRange) {
      if (f.isFirstInRange && !content.startsWith(openTag)) content = `${openTag}\n${content}`;
      if (f.isLastInRange && !content.endsWith(closeTag)) content = `${content}\n${closeTag}`;
    }

    let badge = `${role}`;
    if (f.isFirstInRange && f.isLastInRange) badge = `${role} · 外层 <${plan.tag}>…</${plan.tag}>`;
    else if (f.isFirstInRange) badge = `${role} · 起点 <${plan.tag}>`;
    else if (f.isLastInRange) badge = `${role} · 终点 </${plan.tag}>`;
    else if (f.inRange) badge = `${role} · 区间内`;

    sections.push({
      kind: f.inRange ? 'range_wrapped' : 'chat_floor',
      floorId: f.id,
      title: `#${f.id} ${role}${f.name ? ` (${f.name})` : ''}${f.inRange ? ' · 总结区间' : ''}`,
      role,
      badge,
      content,
      isRange: f.inRange,
      openByDefault: f.isFirstInRange || f.isLastInRange,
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