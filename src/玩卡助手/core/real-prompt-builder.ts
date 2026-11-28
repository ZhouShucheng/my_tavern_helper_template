/**
 * 真实提示词预览（对齐魔法棒「提示词查看器」）
 *
 * 原理：本脚本运行在酒馆同源 iframe（srcdoc，继承宿主 origin）中，
 * 通过带 webpackIgnore 的动态 import() 以绝对 URL 加载宿主页的真实 ESM 模块——
 * 拿到的是与酒馆页面同一个模块注册表里的活体单例（oai_settings / promptManager /
 * extension_prompts 全部共享）。
 *
 * 组装完全走酒馆真实管线 prepareOpenAIMessages(dryRun=true)：
 *   1) setExtensionPrompt 注入（与 Generate() 相同的键名与顺序）：
 *      - 清理旧 customDepthWI* / DEPTH_PROMPT*，清空 QUIET_PROMPT
 *      - 角色卡深度注释 DEPTH_PROMPT（depth 默认 4）
 *      - 世界书深度条目 customDepthWI_{depth}_{role}（getWorldInfoPrompt 真实激活结果）
 *      - 玩家人设 AT_DEPTH 注入（若启用）
 *   2) coreChat 构建（与 Generate() 一致）：
 *      - 过滤 is_system；逐层 getRegexedString(USER_INPUT/AI_OUTPUT, isPrompt+depth)
 *      - PromptReasoning 把思维链拼回消息
 *      - 区间楼层包 <tag>…</tag>（与真实总结注入相同形态）
 *      - 末尾追加 user 总结指令（真实请求的最后一条消息）
 *   3) getWorldInfoPrompt(chatForWI, maxContext, false) 真实世界书引擎
 *   4) prepareOpenAIMessages(dryRun=true)：prompt_order 顺序合并 + 深度注入 + 预算装填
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

/** 需要加载的酒馆模块（路径 → 返回对象里的键） */
const HOST_MODULE_MAP: Array<[string, string]> = [
  ['/script.js', 'script'],
  ['/scripts/openai.js', 'openai'],
  ['/scripts/world-info.js', 'worldinfo'],
  ['/scripts/power-user.js', 'poweruser'],
  ['/scripts/extensions/regex/engine.js', 'regex'],
  ['/scripts/reasoning.js', 'reasoning'],
];

/**
 * 本脚本运行在 about:srcdoc 的 iframe 里（location.origin === "null"），
 * 从 iframe 内部 import(宿主URL) 会被浏览器按「跨源加载」拒绝：
 *   Failed to resolve module specifier ... The base URL is about:blank
 *   because import() is called from a CORS-cross-origin ...
 * 所以必须借宿主文档自己做导入：往宿主 <head> 插一个 inline <script type="module">，
 * 它继承宿主的 origin，import 到的就是酒馆页面同一个模块实例（单例共享）。
 */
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

    // 宿主脚本把结果写回 window[resultKey]，本函数轮询取回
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
    if (!mods.script || !mods.openai || !mods.worldinfo || !mods.regex) {
      throw new Error('无法加载酒馆核心模块（script.js / openai.js / world-info.js / regex engine）');
    }
    return mods;
  })().catch(err => {
    modulesPromise = null;
    throw err;
  });
  return modulesPromise;
}

/* ───────────────────────── 常量（与酒馆一致） ───────────────────────── */

const EP_TYPE_IN_PROMPT = 0; // extension_prompt_types.IN_PROMPT
const EP_TYPE_IN_CHAT = 1; // extension_prompt_types.IN_CHAT
const WI_DEPTH_PREFIX = 'customDepthWI'; // inject_ids.CUSTOM_WI_DEPTH
const DEPTH_PROMPT_KEY = 'DEPTH_PROMPT'; // inject_ids.DEPTH_PROMPT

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
};

function deleteExtensionPromptKeys(ep: Record<string, any>, prefixes: string[]) {
  for (const key of Object.keys(ep)) {
    if (prefixes.some(p => key === p || key.startsWith(p))) delete ep[key];
  }
}

/* ───────────────────────── 主入口 ───────────────────────── */

export async function buildRealPromptSections(
  plan: SummaryGenerationPlan,
): Promise<RealPromptBuildResult> {
  const mods = await loadHostModules();
  const { openai, worldinfo, poweruser, regex, reasoning } = mods;
  // script.js 的导出本函数不直接用（角色卡字段走 ctx.getCharacterCardFields），
  // 但必须加载：它的副作用保证宿主酒馆核心单例已初始化。
  void mods.script;

  const ctx = (getHostWindow() as any).SillyTavern?.getContext?.();
  if (!ctx) throw new Error('无法获取酒馆上下文（SillyTavern.getContext）');
  if (String(ctx?.mainApi || '') !== 'openai') {
    throw new Error(
      '当前酒馆 API 不是「聊天补全」（当前：' + (ctx?.mainApi || '未知') + '），该预览仅支持聊天补全类 API',
    );
  }
  // dryRun 时 promptManager 需要有 activeCharacter 才能组装（酒馆运行中已就绪；兜底补一次）
  const pmAny: any = openai.promptManager;
  if (!pmAny?.activeCharacter) {
    pmAny.activeCharacter = { id: ctx.characterId, name: ctx.name2 };
  }

  const oai: any = openai.oai_settings;
  const pu: any = poweruser?.power_user ?? {};
  const ep: Record<string, any> = ctx.extensionPrompts; // 活体注入表（与酒馆共享）
  const tag = plan.tag;
  const openTag = `<${tag}>`;
  const closeTag = `</${tag}>`;

  /* ── 1) 注入准备（与 Generate() 相同的键名与动作） ── */
  deleteExtensionPromptKeys(ep, [WI_DEPTH_PREFIX, DEPTH_PROMPT_KEY]);
  ctx.setExtensionPrompt('QUIET_PROMPT', '', EP_TYPE_IN_PROMPT, 0, true);

  // 角色卡字段（宏已由酒馆 baseChatReplace 展开）
  const fields = await ctx.getCharacterCardFields();
  const character = ctx.characters?.[ctx.characterId] || {};
  const charDepthPromptText: string = fields.charDepthPrompt || '';
  const charDepthDepth = Number(character.data?.extensions?.depth_prompt?.depth ?? 4);
  const charDepthRoleName = String(character.data?.extensions?.depth_prompt?.role ?? 'system');
  const roleNumberByName = (name: string): number =>
    name === 'user' ? 1 : name === 'assistant' ? 2 : 0;
  ctx.setExtensionPrompt(
    DEPTH_PROMPT_KEY,
    charDepthPromptText,
    EP_TYPE_IN_CHAT,
    charDepthDepth,
    true,
    roleNumberByName(charDepthRoleName),
  );

  // 玩家人设 AT_DEPTH 注入（IN_PROMPT 情形由 openai.js 内部处理，无需注入）
  const personaDesc = String(pu.persona_description || '').trim();
  const P_POS = poweruser?.persona_description_positions;
  if (personaDesc && P_POS && pu.persona_description_position === P_POS.AT_DEPTH) {
    ctx.setExtensionPrompt(
      DEPTH_PROMPT_KEY,
      personaDesc,
      EP_TYPE_IN_CHAT,
      Number(pu.persona_description_depth ?? 4),
      true,
      roleNumberByName(String(pu.persona_description_role ?? 'system')),
    );
  }

  /* ── 2) coreChat 构建（与 Generate() 一致） ── */
  const rawChat: any[] = Array.isArray(ctx.chat) ? ctx.chat : [];
  const coreChat: any[] = [];
  rawChat.forEach((chatItem, rawIdx) => {
    if (chatItem?.is_system) return; // 系统楼层不进入请求（is_hidden 在当前版本即 is_system）
    const regexType = chatItem.is_user ? regex.regex_placement.USER_INPUT : regex.regex_placement.AI_OUTPUT;
    coreChat.push({
      ...chatItem,
      mes: String(chatItem.mes ?? ''),
      // 楼层号 = 原始 chat 数组下标（酒馆 mesid 约定）。
      // 必须显式挂到新对象上：coreChat 是展开出来的新对象，
      // 用 WeakMap 按原对象查会全部查不到，楼层条目就会整体丢失。
      __floorId: rawIdx,
      __regexType: regexType,
    });
  });
  // 正则深度要用「从末尾倒数」的位置，必须等 coreChat 长度确定后再算
  for (let i = 0; i < coreChat.length; i++) {
    const depth = coreChat.length - i - 1;
    let message = regex.getRegexedString(coreChat[i].mes, coreChat[i].__regexType, { isPrompt: true, depth });
    const titles: string[] = [];
    if (coreChat[i]?.extra?.append_title && coreChat[i]?.extra?.title) titles.push(coreChat[i].extra.title);
    if (Array.isArray(coreChat[i]?.extra?.media)) {
      for (const mediaItem of coreChat[i].extra.media) {
        if (mediaItem?.title && mediaItem?.append_title) titles.push(mediaItem.title);
      }
    }
    if (titles.length > 0) message = `${message}\n\n${titles.join('\n\n')}`;
    coreChat[i].mes = message;
  }

  // 思维链拼回（与 Generate() 相同）
  if (reasoning?.PromptReasoning) {
    try {
      const promptReasoning = new reasoning.PromptReasoning();
      for (let i = coreChat.length - 1; i >= 0; i--) {
        const rDepth = coreChat.length - i - 1;
        // 注意：这里必须就地改 mes，不能换新对象，否则 __floorId 会丢
        coreChat[i].mes = promptReasoning.addToMessage(
          coreChat[i].mes,
          regex.getRegexedString(
            String(coreChat[i].extra?.reasoning ?? ''),
            regex.regex_placement.REASONING,
            { isPrompt: true, depth: rDepth },
          ),
          false,
          coreChat[i].extra?.reasoning_duration,
        );
        if (promptReasoning.isLimitReached()) break;
      }
    } catch {
      /* reasoning 配置异常时忽略 */
    }
  }

  /* ── 3) 楼层区间标记（与真实总结注入相同形态） ── */
  // plan.allVisibleFloors 里的 id 就是原始 chat 下标（readAllChatMessagesSafe 的 message_id）
  const floorMetaById = new Map<number, VisibleFloorInfo>();
  for (const f of plan.allVisibleFloors) floorMetaById.set(f.id, f);

  for (const item of coreChat) {
    const fid = item.__floorId as number | undefined;
    const meta = fid == null ? undefined : floorMetaById.get(fid);
    if (!meta || !meta.inRange) continue;
    let content = String(item.mes ?? '');
    if (meta.isFirstInRange && meta.isLastInRange) content = `${openTag}\n${content}\n${closeTag}`;
    else if (meta.isFirstInRange) content = `${openTag}\n${content}`;
    else if (meta.isLastInRange) content = `${content}\n${closeTag}`;
    item.mes = content;
  }

  // 末尾追加总结指令（真实请求的最后一条 user 消息）
  const chatForRequest: any[] = [
    ...coreChat,
    { name: ctx.name1, mes: plan.promptText, is_user: true, is_system: false, extra: {} },
  ];

  /* ── 4) 真实世界书引擎 + 深度注入 ── */
  const maxContext = Number(oai?.openai_max_context ?? 8192);
  const chatForWI = chatForRequest.map(x => x.mes).reverse(); // world_info_include_names 默认 false
  const wi = await worldinfo.getWorldInfoPrompt(chatForWI, maxContext, false);
  if (Array.isArray(wi.worldInfoDepth)) {
    for (const e of wi.worldInfoDepth) {
      const key = `${WI_DEPTH_PREFIX}_${e.depth}_${e.role}`;
      ctx.setExtensionPrompt(key, (e.entries || []).join('\n'), EP_TYPE_IN_CHAT, e.depth, false, e.role);
    }
  }

  // 注入内容 → 标题映射（用于把聊天历史里的深度注入精确归类）
  const injectedByContent = new Map<string, { title: string; role: string; kind: string; badge: string }>();
  const registerInjection = (key: string, title: string, roleName: string, kind: string, badge: string) => {
    const content = String(ep[key]?.value ?? '').trim();
    if (content) injectedByContent.set(content, { title, role: roleName, kind, badge });
  };
  if (Array.isArray(wi.worldInfoDepth)) {
    for (const e of wi.worldInfoDepth) {
      registerInjection(
        `${WI_DEPTH_PREFIX}_${e.depth}_${e.role}`,
        `世界书深度注入 (depth=${e.depth})`,
        e.role === 1 ? 'user' : e.role === 2 ? 'assistant' : 'system',
        'worldbook',
        `世界书 · 深度 ${e.depth}`,
      );
    }
  }
  if (charDepthPromptText.trim()) {
    registerInjection(DEPTH_PROMPT_KEY, '角色卡 · 深度注释（A/N）', charDepthRoleName, 'card', `角色卡 · depth=${charDepthDepth}`);
  }
  if (personaDesc && P_POS && pu.persona_description_position === P_POS.AT_DEPTH) {
    registerInjection(DEPTH_PROMPT_KEY, '玩家人设（深度注入）', String(pu.persona_description_role ?? 'system'), 'card', '人设 · 深度注入');
  }

  /* ── 5) 酒馆真实管线组装（dryRun=true） ── */
  // 关键对齐：setOpenAIMessages 内部会做 \r 去除、wrap_in_quotes、names_behavior 处理、
  // IGNORE_SYMBOL（隐藏楼层）跳过——这里不预写名字前缀，全部交给它。
  const messages = openai.setOpenAIMessages(chatForRequest);
  const messageExamples = openai.setOpenAIMessageExamples(parseMesExamplesLocal(fields.mesExamples || ''));
  const [chat] = await openai.prepareOpenAIMessages(
    {
      name2: ctx.name2,
      charDescription: fields.description || '',
      charPersonality: fields.personality || '',
      scenario: fields.scenario || '',
      worldInfoBefore: wi.worldInfoBefore || '',
      worldInfoAfter: wi.worldInfoAfter || '',
      extensionPrompts: ep,
      bias: '',
      type: 'normal',
      quietPrompt: '',
      cyclePrompt: undefined,
      systemPromptOverride: fields.system || '',
      jailbreakPromptOverride: fields.jailbreak || '',
      messages,
      messageExamples,
    },
    true,
  );

  if (!Array.isArray(chat) || !chat.length) {
    throw new Error('酒馆管线返回空结果（请检查预设/角色是否正常加载）');
  }

  /* ── 6) 结构化拆条目：优先用 promptManager 的 MessageCollection（含 identifier 与 token） ── */
  const sections: PreviewSection[] = [];
  const promptsArr: any[] = Array.isArray(ctx.chatCompletionSettings?.prompts)
    ? ctx.chatCompletionSettings.prompts
    : [];
  const promptNameById = new Map<string, string>();
  for (const p of promptsArr) if (p && p.identifier) promptNameById.set(p.identifier, p.name || '');

  const collections: any[] = (() => {
    try {
      const root = openai.promptManager?.messages;
      return root?.getCollection?.() || [];
    } catch {
      return [];
    }
  })();

  // 楼层最终文本 → 楼层元信息。
  // 关键：chatHistory 里的内容是 setOpenAIMessages 处理后的文本（去了 \r、可能加了
  // "名字: " 前缀、可能被 wrap_in_quotes 包引号），所以这里必须用同样的规则再算一遍，
  // 直接拿 coreChat[i].mes 去匹配会全部匹配不上 → 楼层条目整体丢失。
  const namesBehavior = Number(oai?.names_behavior ?? 0); // 0=NONE 1=DEFAULT 2=CONTENT 3=COMPLETION
  const wrapInQuotes = !!oai?.wrap_in_quotes;
  const NARRATOR_TYPE = 'narrator';
  const finalTextOf = (item: any): string => {
    let role = item.is_user ? 'user' : 'assistant';
    if (item?.extra?.type === NARRATOR_TYPE) role = 'system';
    let content = String(item.mes ?? '');
    if (namesBehavior === 1 || namesBehavior === 2) {
      const isNarrator = item?.extra?.type === NARRATOR_TYPE;
      const isGroupOrSendas = namesBehavior === 2 || !!item?.force_avatar;
      if (!isNarrator && isGroupOrSendas && item?.name) content = `${item.name}: ${content}`;
    }
    content = content.replace(/\r/gm, '');
    if (role === 'user' && wrapInQuotes) content = `"${content}"`;
    return content;
  };

  const floorTextMap = new Map<string, VisibleFloorInfo>();
  for (const item of coreChat) {
    // 末尾追加的总结指令没有 __floorId，会被自然跳过，不会污染映射
    const fid = item.__floorId as number | undefined;
    const meta = fid == null ? undefined : floorMetaById.get(fid);
    if (meta) floorTextMap.set(finalTextOf(item), meta);
  }

  const tokBadge = (m: any) => (m?.tokens ? ` · ${m.tokens}t` : '');

  if (collections.length) {
    for (const col of collections) {
      const id = String(col.identifier || '');
      let msgs: any[] = [];
      try {
        msgs = col.getCollection() || [];
      } catch {
        msgs = [];
      }
      // 未激活的预设条目在集合里依然存在，但 content 为空字符串，
      // 真正发送时会被过滤掉 —— 这里必须同样跳过，否则「全部」条目数会远多于实际消息数。
      msgs = msgs.filter(m => String(m.content ?? '').trim().length > 0);
      if (!msgs.length) continue;

      if (id === 'chatHistory') {
        // 兜底：按顺序与请求里的非系统楼层（不含末尾总结指令）一一对应。
        // 文本精确匹配正常情况都能命中；万一酒馆改了前缀/引号规则导致匹配不上，
        // 也不会让整段聊天历史被标成「未匹配楼层」。
        const requestFloors = chatForRequest.filter(x => typeof x.__floorId === 'number');
        const byOrder = (i: number): VisibleFloorInfo | undefined => {
          const it = requestFloors[i];
          if (!it) return undefined;
          return floorMetaById.get(it.__floorId as number);
        };

        for (let mi = 0; mi < msgs.length; mi++) {
          const m = msgs[mi];
          const content = String(m.content ?? '');
          const inj = injectedByContent.get(content.trim());
          if (inj) {
            sections.push({
              kind: inj.kind,
              title: inj.title,
              role: inj.role,
              badge: `${inj.badge}${tokBadge(m)}`,
              content,
              isRange: false,
              openByDefault: false,
            });
            continue;
          }
          const meta = floorTextMap.get(content.trim()) ?? byOrder(mi);
          if (meta) {
            let badge: string = meta.role;
            if (meta.isFirstInRange && meta.isLastInRange) badge = `${meta.role} · 外层 <${tag}>…</${tag}>`;
            else if (meta.isFirstInRange) badge = `${meta.role} · 起点 <${tag}>`;
            else if (meta.isLastInRange) badge = `${meta.role} · 终点 </${tag}>`;
            else if (meta.inRange) badge = `${meta.role} · 区间内`;
            sections.push({
              kind: meta.inRange ? 'range_wrapped' : 'chat_floor',
              floorId: meta.id,
              title: `#${meta.id} ${meta.role}${meta.name ? ` (${meta.name})` : ''}${meta.inRange ? ' · 总结区间' : ''}`,
              role: meta.role,
              badge: `${badge}${tokBadge(m)}`,
              content,
              isRange: meta.inRange,
              openByDefault: meta.isFirstInRange || meta.isLastInRange,
            });
            continue;
          }
          sections.push({
            kind: 'other',
            title: '聊天消息（未匹配楼层）',
            role: m.role,
            badge: `${m.role}${tokBadge(m)}`,
            content,
            isRange: false,
            openByDefault: false,
          });
        }
        continue;
      }

      // 非 chatHistory 集合（预设条目 / 系统标记 / 控制提示）
      for (const m of msgs) {
        const known = IDENT_TITLES[id];
        const presetName = promptNameById.get(id);
        const title = known ? known : presetName ? `预设: ${presetName}` : `预设条目 ${id}`;
        sections.push({
          kind: kindOfIdentifier(id, promptNameById),
          title,
          role: m.role,
          badge: `${m.role}${tokBadge(m)}${m.name ? ` · ${m.name}` : ''}`,
          content: String(m.content ?? ''),
          isRange: false,
          openByDefault: false,
        });
      }
    }
  } else {
    // 回退：从扁平 chat 数组粗粒度展示
    for (const m of chat) {
      sections.push({
        kind: 'other',
        title: IDENT_TITLES[String((m as any).identifier || '')] || '消息',
        role: m.role,
        badge: m.role,
        content: String(m.content ?? ''),
        isRange: false,
        openByDefault: false,
      });
    }
  }

  // 末尾的总结指令（真实请求最后一条 user 消息）在 chatHistory 集合里没有独立标识，
  // 上面按内容匹配也匹配不到（它没有 __floorId），这里显式补一条，保证「全部」条目
  // 与真实发送的消息一一对应。
  sections.push({
    kind: 'other',
    title: '总结指令（末尾 user 消息）',
    role: 'user',
    badge: `user · 真实请求的最后一条`,
    content: String(plan.promptText ?? ''),
    isRange: false,
    openByDefault: false,
  });

  const totalTokens = (() => {
    try {
      return Number(openai.promptManager?.tokenUsage ?? 0);
    } catch {
      return 0;
    }
  })();

  // 自校验：条目数（过滤掉空条目后）应当与真实发送的消息数一致，不一致就在这里写明，
  // 避免「看起来对齐了、其实少了几条」的静默偏差。
  const diff = sections.length - chat.length;
  const alignNote =
    diff === 0
      ? '条目与实发消息一一对应'
      : `条目 ${sections.length} 条 / 实发 ${chat.length} 条（差 ${diff}，酒馆内部合并或裁剪导致）`;

  const noteText =
    `真实管线模拟（与魔法棒提示词查看器同源：prepareOpenAIMessages dryRun）：` +
    `共 ${chat.length} 条 API 消息${totalTokens ? ` · 约 ${totalTokens} tokens` : ''} · ` +
    `世界书由真实引擎激活（前 ${wi.worldInfoBefore?.length || 0} 字 / 后 ${wi.worldInfoAfter?.length || 0} 字 / ` +
    `深度注入 ${Array.isArray(wi.worldInfoDepth) ? wi.worldInfoDepth.length : 0} 组）· ` +
    `${alignNote} · 区间楼层带 <${tag}> 标记、末尾为总结指令（与真实总结请求形态一致）。`;

  return { sections, noteText, messageCount: chat.length, totalTokens };
}

/* ───────────────────────── 辅助 ───────────────────────── */

function kindOfIdentifier(id: string, promptNameById: Map<string, string>): string {
  if (id === 'worldInfoBefore' || id === 'worldInfoAfter' || id === 'authorsNote') return 'worldbook';
  if (
    id === 'charDescription' ||
    id === 'charPersonality' ||
    id === 'scenario' ||
    id === 'personaDescription' ||
    id === 'dialogueExamples'
  ) {
    return 'card';
  }
  if (promptNameById.has(id)) return 'preset';
  return 'other';
}

/** 复刻 script.js 的 parseMesExamples（该函数未导出，逻辑逐行对齐，openai 分支） */
function parseMesExamplesLocal(examplesStr: string): string[] {
  if (!examplesStr || examplesStr.length === 0 || examplesStr === '<START>') return [];
  let s = examplesStr;
  if (!s.startsWith('<START>')) s = '<START>\n' + s.trim();
  const blockHeading = '<START>\n'; // main_api === 'openai' 恒为该值
  return s
    .split(/<START>/gi)
    .slice(1)
    .map(block => `${blockHeading}${block.trim()}\n`);
}