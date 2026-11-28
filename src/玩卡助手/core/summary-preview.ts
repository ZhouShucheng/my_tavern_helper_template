import type { PreviewSection, SummaryGenerationPlan, VisibleFloorInfo } from '../types';
import { applyPromptRegexSafe, expandMacrosSafe, readInUsePresetSafe } from './summary-tags';

export function matchWorldbookKey(scanLower: string, rawKey: string | RegExp): boolean {
  if (rawKey instanceof RegExp) {
    try {
      return new RegExp(rawKey.source, rawKey.flags.replace(/g/g, '')).test(scanLower);
    } catch {
      return false;
    }
  }
  const s = String(rawKey || '').trim();
  if (!s) return false;
  if (s.length >= 2 && s.startsWith('/') && /\/[a-z]*$/i.test(s)) {
    const lastSlash = s.lastIndexOf('/');
    if (lastSlash > 0) {
      try {
        const rx = new RegExp(s.slice(1, lastSlash), s.slice(lastSlash + 1).replace(/g/g, ''));
        return rx.test(scanLower);
      } catch {
        // ignore
      }
    }
  }
  return scanLower.includes(s.toLocaleLowerCase());
}

export function isWorldbookEntryActivated(entry: WorldbookEntry, scanLower: string): boolean {
  if (!entry || entry.enabled === false) return false;
  const st = entry.strategy || {};
  if (st.type === 'constant') return true;
  if (st.type === 'vectorized') return false;
  const keys = Array.isArray(st.keys) ? st.keys : [];
  if (!keys.length) return false;
  const primaryHit = keys.some(k => matchWorldbookKey(scanLower, k));
  if (!primaryHit) return false;
  const secKeys = Array.isArray(st.keys_secondary?.keys) ? st.keys_secondary.keys.filter(Boolean) : [];
  if (!secKeys.length) return true;
  const logic = st.keys_secondary?.logic || 'and_any';
  const hits = secKeys.map(k => matchWorldbookKey(scanLower, k));
  if (logic === 'and_all') return hits.every(Boolean);
  if (logic === 'not_all') return !hits.every(Boolean);
  if (logic === 'not_any') return !hits.some(Boolean);
  return hits.some(Boolean);
}

export interface ActivatedWorldbookEntry {
  bookName: string;
  name: string;
  role: 'system' | 'assistant' | 'user';
  depth: number;
  order: number;
  strategyType: 'constant' | 'selective' | 'vectorized';
  content: string;
}

export interface WorldbookBuckets {
  before_character_definition: ActivatedWorldbookEntry[];
  after_character_definition: ActivatedWorldbookEntry[];
  before_example_messages: ActivatedWorldbookEntry[];
  after_example_messages: ActivatedWorldbookEntry[];
  before_author_note: ActivatedWorldbookEntry[];
  after_author_note: ActivatedWorldbookEntry[];
}

export interface CollectedWorldbookResult {
  buckets: WorldbookBuckets;
  atDepthList: ActivatedWorldbookEntry[];
  bookNames: string[];
  totalBooks: number;
  outletCount: number;
  activeCount: number;
}

export function collectActiveWorldbookNames(): string[] {
  const names: string[] = [];
  const addName = (n: unknown) => {
    if (typeof n === 'string' && n.trim() && !names.includes(n.trim())) {
      names.push(n.trim());
    }
  };
  try {
    const list = getGlobalWorldbookNames();
    if (Array.isArray(list)) list.forEach(addName);
  } catch {
    // fallback
  }
  try {
    const cb = getCharWorldbookNames('current');
    if (cb) {
      addName(cb.primary);
      if (Array.isArray(cb.additional)) cb.additional.forEach(addName);
    }
  } catch {
    // fallback
  }
  try {
    addName(getChatWorldbookName('current'));
  } catch {
    // fallback
  }
  return names;
}

export async function collectActivatedWorldbookBuckets(
  scanSourceText: string,
): Promise<CollectedWorldbookResult> {
  const bookNames = collectActiveWorldbookNames();
  const buckets: WorldbookBuckets = {
    before_character_definition: [],
    after_character_definition: [],
    before_example_messages: [],
    after_example_messages: [],
    before_author_note: [],
    after_author_note: [],
  };
  const atDepthList: ActivatedWorldbookEntry[] = [];
  let outletCount = 0;
  let activeCount = 0;
  const scanLower = String(scanSourceText || '').toLocaleLowerCase();

  for (const bookName of bookNames) {
    let entries: WorldbookEntry[] = [];
    try {
      entries = await getWorldbook(bookName);
    } catch {
      continue;
    }
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!isWorldbookEntryActivated(entry, scanLower)) continue;
      const posType = entry.position?.type || 'before_character_definition';
      if (posType === 'outlet') {
        outletCount++;
        continue;
      }
      const rawContent = String(entry.content ?? '');
      if (!rawContent.trim()) continue;
      const expanded = applyPromptRegexSafe(expandMacrosSafe(rawContent), 'world_info');
      const item: ActivatedWorldbookEntry = {
        bookName,
        name: entry.name || `条目 #${entry.uid ?? ''}`,
        role: entry.position?.role || 'system',
        depth: Math.max(0, Number(entry.position?.depth ?? 4)),
        order: Number(entry.position?.order ?? 100),
        strategyType: entry.strategy?.type || 'selective',
        content: expanded,
      };
      if (posType === 'at_depth') atDepthList.push(item);
      else if (posType in buckets) buckets[posType as keyof WorldbookBuckets].push(item);
      else buckets.before_character_definition.push(item);
      activeCount++;
    }
  }
  for (const k of Object.keys(buckets) as (keyof WorldbookBuckets)[]) {
    buckets[k].sort((a, b) => a.order - b.order);
  }
  atDepthList.sort((a, b) => b.depth - a.depth || a.order - b.order);
  return {
    buckets,
    atDepthList,
    bookNames,
    totalBooks: bookNames.length,
    outletCount,
    activeCount,
  };
}

export function applyPresetFloorFormatting(
  floor: VisibleFloorInfo,
  preset: Preset | null,
  charName: string,
): string {
  let text = floor.formattedAfterQuotes ?? floor.formatted;
  const prefixMode = preset?.settings?.character_name_prefix;
  if (
    floor.name &&
    (prefixMode === 'content' || (prefixMode === 'default' && floor.name !== charName))
  ) {
    text = `${floor.name}: ${text}`;
  }
  return text;
}

export async function buildFullPromptSections(
  plan: SummaryGenerationPlan,
  applyTags = true,
): Promise<{ sections: PreviewSection[]; noteText: string }> {
  const preset = plan.preset || readInUsePresetSafe();
  let charData: any = null;
  let personaData: any = null;
  try {
    charData = getCharData('current');
  } catch {
    // fallback
  }
  try {
    personaData = getPersona('current');
  } catch {
    // fallback
  }

  const charName = String(charData?.name ?? SillyTavern.getContext?.()?.name2 ?? '').trim();
  const charDesc = String(charData?.description ?? charData?.data?.description ?? '');
  const charPers = String(charData?.personality ?? charData?.data?.personality ?? '');
  const charScen = String(charData?.scenario ?? charData?.data?.scenario ?? '');
  const charExamples = String(charData?.mes_example ?? charData?.data?.mes_example ?? '');
  const personaDesc = String(personaData?.description ?? '');

  const allFloorTexts = plan.allVisibleFloors
    .map(f => f.formattedAfterQuotes ?? f.formatted)
    .join('\n');
  const scanSource = [allFloorTexts, plan.promptText, charDesc, charPers, charScen].join('\n');
  const wb = await collectActivatedWorldbookBuckets(scanSource);

  const sections: PreviewSection[] = [];
  const pushWorldbookBucket = (bucketName: keyof WorldbookBuckets, label: string) => {
    const list = wb.buckets[bucketName] || [];
    for (const item of list) {
      sections.push({
        kind: 'worldbook',
        title: `世界书(${item.bookName}): ${item.name}`,
        role: item.role || 'system',
        badge: `${item.role || 'system'} · ${item.strategyType === 'constant' ? '蓝灯' : '绿灯'} · ${label}`,
        content: item.content,
        isRange: false,
        openByDefault: false,
      });
    }
  };
  const pushExpandedTextSection = (
    title: string,
    role: string,
    badge: string,
    rawText: string,
  ) => {
    const trimmed = String(rawText || '');
    if (!trimmed.trim()) return;
    const expanded = applyPromptRegexSafe(expandMacrosSafe(trimmed), 'world_info');
    if (!expanded.trim()) return;
    sections.push({
      kind: 'placeholder',
      title,
      role,
      badge,
      content: expanded,
      isRange: false,
      openByDefault: false,
    });
  };

  const allPrompts = Array.isArray(preset?.prompts)
    ? preset.prompts.filter(p => p && p.enabled !== false)
    : [];
  const relativePrompts = allPrompts.filter(p => p.position?.type !== 'in_chat');
  const inChatPrompts = allPrompts.filter(p => p.position?.type === 'in_chat');
  const chatIdx = relativePrompts.findIndex(p => p.id === 'chatHistory');
  const beforeRel = chatIdx >= 0 ? relativePrompts.slice(0, chatIdx) : relativePrompts;
  const afterRel = chatIdx >= 0 ? relativePrompts.slice(chatIdx + 1) : [];

  const pushPresetPrompt = (p: PresetPrompt, extraTag?: string, isRangeArea = false) => {
    if (typeof p.content === 'string') {
      const src = p.role === 'user' ? 'user_input' : 'ai_output';
      const expanded = applyPromptRegexSafe(expandMacrosSafe(p.content), src);
      if (!expanded.trim()) return;
      sections.push({
        kind: 'preset',
        title: `预设: ${p.name || p.id}${extraTag ? ` (${extraTag})` : ''}`,
        role: p.role || 'system',
        badge: p.role || 'system',
        content: expanded,
        isRange: isRangeArea,
        openByDefault: false,
      });
      return;
    }
    if (p.id === 'worldInfoBefore') pushWorldbookBucket('before_character_definition', '角色前');
    else if (p.id === 'worldInfoAfter') pushWorldbookBucket('after_character_definition', '角色后');
    else if (p.id === 'personaDescription') {
      pushExpandedTextSection(
        `玩家人设 (${personaData?.name || 'current'})`,
        p.role || 'system',
        'persona',
        personaDesc,
      );
    } else if (p.id === 'charDescription') {
      pushExpandedTextSection(
        `角色卡描述 (${charData?.name || 'current'})`,
        p.role || 'system',
        'char_desc',
        charDesc,
      );
    } else if (p.id === 'charPersonality') {
      pushExpandedTextSection('角色性格', p.role || 'system', 'char_pers', charPers);
    } else if (p.id === 'scenario') {
      pushExpandedTextSection('情景设定', p.role || 'system', 'scenario', charScen);
    } else if (p.id === 'dialogueExamples') {
      pushWorldbookBucket('before_example_messages', '示例前');
      pushExpandedTextSection('对话示例', p.role || 'system', 'examples', charExamples);
      pushWorldbookBucket('after_example_messages', '示例后');
    }
  };

  for (const p of beforeRel) pushPresetPrompt(p);
  pushWorldbookBucket('before_author_note', '作者注释前');
  pushWorldbookBucket('after_author_note', '作者注释后');

  const depthItems: Array<{
    kind: 'worldbook' | 'preset';
    depth: number;
    order: number;
    wbItem?: ActivatedWorldbookEntry;
    presetItem?: PresetPrompt;
  }> = [];
  for (const w of wb.atDepthList) {
    depthItems.push({ kind: 'worldbook', depth: w.depth, order: w.order, wbItem: w });
  }
  for (const p of inChatPrompts) {
    depthItems.push({
      kind: 'preset',
      depth: Math.max(0, Number(p.position?.depth ?? 0)),
      order: Number(p.position?.order ?? 0),
      presetItem: p,
    });
  }
  depthItems.sort((a, b) => b.depth - a.depth || a.order - b.order);

  const pushDepthItem = (di: (typeof depthItems)[number]) => {
    const betweenRange =
      di.depth > plan.lastRangeFloor.depth && di.depth <= plan.firstRangeFloor.depth;
    if (di.kind === 'worldbook' && di.wbItem) {
      const w = di.wbItem;
      sections.push({
        kind: 'worldbook',
        title: `世界书(${w.bookName}): ${w.name} (深度 ${w.depth})`,
        role: w.role || 'system',
        badge: `${w.role || 'system'} · ${w.strategyType === 'constant' ? '蓝灯' : '绿灯'} · 深度 ${w.depth}`,
        content: w.content,
        isRange: betweenRange,
        openByDefault: false,
      });
    } else if (di.presetItem) {
      pushPresetPrompt(di.presetItem, `深度 ${di.depth}`, betweenRange);
    }
  };

  const totalVisible = plan.allVisibleFloors.length;
  for (const di of depthItems.filter(d => d.depth >= totalVisible)) pushDepthItem(di);

  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;

  for (let i = 0; i < totalVisible; i++) {
    const depthBeforeThis = totalVisible - i;
    for (const di of depthItems.filter(d => d.depth === depthBeforeThis)) pushDepthItem(di);

    const f = plan.allVisibleFloors[i];
    let content = applyPresetFloorFormatting(f, preset, charName);
    if (applyTags) {
      if (f.isFirstInRange && f.isLastInRange) content = `${openTag}\n${content}\n${closeTag}`;
      else if (f.isFirstInRange) content = `${openTag}\n${content}`;
      else if (f.isLastInRange) content = `${content}\n${closeTag}`;
    }

    let badge = f.role;
    if (f.isFirstInRange && f.isLastInRange) badge = `${f.role} · 外层 <${plan.tag}>...</${plan.tag}>`;
    else if (f.isFirstInRange) badge = `${f.role} · 起点 <${plan.tag}>`;
    else if (f.isLastInRange) badge = `${f.role} · 终点 </${plan.tag}>`;
    else if (f.inRange) badge = `${f.role} · 区间内`;

    sections.push({
      kind: f.inRange ? 'range_wrapped' : 'chat_floor',
      floorId: f.id,
      title: `#${f.id} ${f.role}${f.name ? ` (${f.name})` : ''}${f.inRange ? ' · 总结区间' : ''}`,
      role: f.role,
      badge,
      content,
      isRange: f.inRange,
      openByDefault: f.isFirstInRange || f.isLastInRange,
    });
  }

  for (const di of depthItems.filter(d => d.depth === 0)) pushDepthItem(di);

  const quotedUserPrompt = preset?.settings?.wrap_user_messages_in_quotes
    ? `"${expandMacrosSafe(plan.promptText)}"`
    : expandMacrosSafe(plan.promptText);
  sections.push({
    kind: 'user_input',
    title: '总结指令 (user_input)',
    role: 'user',
    badge: `user · 含 <${plan.tag}>`,
    content: applyPromptRegexSafe(quotedUserPrompt, 'user_input'),
    isRange: false,
    openByDefault: true,
  });

  for (const p of afterRel) pushPresetPrompt(p);

  // 当前预设若没有包含角色卡/人设占位条目，这里主动补充，避免预览缺少这些内容
  const hasCardSection = sections.some(s => s.kind === 'placeholder');
  let supplementedCount = 0;
  if (!hasCardSection) {
    const extra: PreviewSection[] = [];
    const pushExtra = (title: string, badge: string, raw: string) => {
      const text = applyPromptRegexSafe(expandMacrosSafe(String(raw || '')), 'world_info');
      if (!text.trim()) return;
      extra.push({
        kind: 'placeholder',
        title,
        role: 'system',
        badge: `${badge} · 补充`,
        content: text,
        isRange: false,
        openByDefault: false,
      });
    };
    pushExtra(`角色卡描述 (${charName || 'current'})`, 'char_desc', charDesc);
    pushExtra('角色性格', 'char_pers', charPers);
    pushExtra('情景设定', 'scenario', charScen);
    pushExtra('对话示例', 'examples', charExamples);
    pushExtra(`玩家人设 (${personaData?.name || 'current'})`, 'persona', personaDesc);
    if (extra.length) {
      sections.unshift(...extra);
      supplementedCount = extra.length;
    }
  }
  const cardNote = hasCardSection
    ? ''
    : supplementedCount > 0
      ? '当前预设未包含角色卡/人设占位条目，相关段落为补充展示（实发顺序可能不同）；'
      : '';

  const squashNote = preset?.settings?.squash_system_messages
    ? '已开启「压缩连续系统消息」，实发时相邻 system 段会被合并；'
    : '';
  const hiddenNote = plan.hiddenInRangeCount
    ? `区间内已忽略 ${plan.hiddenInRangeCount} 层隐藏楼层；`
    : '';
  const noteText = `原生完整上下文（共 ${totalVisible} 层未隐藏楼层，按「引号→提示词正则→外层标记」顺序预览）：已展开 ${wb.totalBooks} 本世界书（命中 ${wb.activeCount} 条，含深度条目）、角色卡与人设。${cardNote}${hiddenNote}${squashNote}最终实发以「上次实发」抓包为准。`;

  return { sections, noteText };
}
