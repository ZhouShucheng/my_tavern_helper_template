import type {
  AuditResult,
  FloorCandidateInfo,
  PreviewSection,
  SummaryGenerationPlan,
  VisibleFloorInfo,
} from '../types';
import { escapeRegExpStr, normLF } from './utils';
import { getHostWindow } from './host';
import { resolveTavernApi } from './tavern-api';

export interface OuterWrapperInfo {
  tagName: string;
  openStr: string;
  closeStr: string;
  inner: string;
}

/**
 * 反斜杠单字符常量。
 * 模板字面量里写 `\s` 会被求值成字母 `s`；用 `${BS}s` 才能拼出正则里的 `\s`。
 */
const BS = '\\';

export interface FloorRangeInspection {
  inRange: ChatMessage[];
  visibleInRange: ChatMessage[];
  hiddenInRangeCount: number;
}

export function inspectSummaryRange(start: number, end: number, msgs: ChatMessage[]): FloorRangeInspection {
  const inRange = msgs
    .filter(m => {
      const id = Number(m?.message_id);
      return Number.isSafeInteger(id) && id >= start && id <= end;
    })
    .sort((a, b) => Number(a.message_id) - Number(b.message_id));
  const visibleInRange = inRange.filter(m => !m.is_hidden);
  return {
    inRange,
    visibleInRange,
    hiddenInRangeCount: inRange.length - visibleInRange.length,
  };
}

export function parseWholeOuterWrapper(text: string): OuterWrapperInfo | null {
  const s = normLF(text).trim();
  if (!s.startsWith('<')) return null;
  const openMatch = s.match(/^<([a-zA-Z_][a-zA-Z0-9_:-]*)(?:\s+(?:[^>"]|"[^"]*"|'[^']*')*)?>/);
  if (!openMatch) return null;
  const tagName = openMatch[1];
  if (/^<\s*[^>]*\/\s*>$/.test(openMatch[0])) return null;
  const closeMatch = s.match(new RegExp(`<\\/\\s*(${escapeRegExpStr(tagName)})\\s*>$`, 'i'));
  if (!closeMatch) return null;

  // ⚠️ 模板字面量里必须用 `${BS}s`：直接写 `\s` 会被 JavaScript 求值成字母 s，
  //    生成的正则就成了 `<(\/?)s*observed_piece(?=[s>/]…`，对带属性的标签
  //    （<observed_piece class="…">）完全匹配不上 —— 这正是首个总结标签丢失的根因。
  const tagRx = new RegExp(
    `<(/?)${BS}s*${escapeRegExpStr(tagName)}(?=[${BS}s>/])(?:[^>"']|"[^"]*"|'[^']*')*>`,
    'gi',
  );
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRx.exec(s)) !== null) {
    const whole = m[0];
    const isClose = m[1] === '/';
    if (!isClose && /\/\s*>$/.test(whole)) continue;
    if (!isClose) depth++;
    else {
      depth--;
      if (depth === 0) {
        if (tagRx.lastIndex < s.length) return null;
        return {
          tagName,
          openStr: openMatch[0],
          closeStr: closeMatch[0],
          inner: s.slice(openMatch[0].length, s.length - closeMatch[0].length),
        };
      }
    }
  }
  return null;
}

export function peelOuterXmlLayers(text: string, maxDepth = 6): string[] {
  const layers: string[] = [];
  let cur = normLF(text).trim();
  layers.push(cur);
  for (let i = 0; i < maxDepth; i++) {
    const parsed = parseWholeOuterWrapper(cur);
    if (!parsed) break;
    const innerTrim = parsed.inner.trim();
    if (innerTrim === cur) break;
    cur = innerTrim;
    layers.push(cur);
  }
  return layers;
}

export function hoistTagsOutsideOuterWrappers(text: string, openTag: string, closeTag: string): string {
  let s = normLF(text);
  if (!openTag && !closeTag) return s;

  let changed = true;
  let guard = 0;
  while (changed && guard++ < 6) {
    changed = false;
    const leadWS = s.match(/^\s*/)?.[0] ?? '';
    const trailWS = s.match(/\s*$/)?.[0] ?? '';
    const core = s.slice(leadWS.length, s.length - trailWS.length);
    const parsed = parseWholeOuterWrapper(core);
    if (!parsed) break;

    let inner = parsed.inner;
    let hoistedOpen = false;
    let hoistedClose = false;

    if (openTag && !core.startsWith(openTag)) {
      const innerLead = inner.match(/^\s*/)?.[0] ?? '';
      const innerAfterLead = inner.slice(innerLead.length);
      if (innerAfterLead.startsWith(openTag)) {
        inner = innerLead + innerAfterLead.slice(openTag.length).replace(/^\n?/, '');
        hoistedOpen = true;
      } else {
        const nextInner = hoistTagsOutsideOuterWrappers(inner, openTag, '');
        if (nextInner !== inner) {
          inner = nextInner;
          const l2 = inner.match(/^\s*/)?.[0] ?? '';
          const a2 = inner.slice(l2.length);
          if (a2.startsWith(openTag)) {
            inner = l2 + a2.slice(openTag.length).replace(/^\n?/, '');
            hoistedOpen = true;
          }
        }
      }
    }

    if (closeTag && !core.endsWith(closeTag)) {
      const innerTrail = inner.match(/\s*$/)?.[0] ?? '';
      const innerBeforeTrail = inner.slice(0, inner.length - innerTrail.length);
      if (innerBeforeTrail.endsWith(closeTag)) {
        inner = innerBeforeTrail.slice(0, innerBeforeTrail.length - closeTag.length).replace(/\n?$/, '') + innerTrail;
        hoistedClose = true;
      } else {
        const nextInner = hoistTagsOutsideOuterWrappers(inner, '', closeTag);
        if (nextInner !== inner) {
          inner = nextInner;
          const t2 = inner.match(/\s*$/)?.[0] ?? '';
          const b2 = inner.slice(0, inner.length - t2.length);
          if (b2.endsWith(closeTag)) {
            inner = b2.slice(0, b2.length - closeTag.length).replace(/\n?$/, '') + t2;
            hoistedClose = true;
          }
        }
      }
    }

    if (hoistedOpen || hoistedClose) {
      s = `${leadWS}${hoistedOpen ? `${openTag}\n` : ''}${parsed.openStr}${inner}${parsed.closeStr}${hoistedClose ? `\n${closeTag}` : ''}${trailWS}`;
      changed = true;
    }
  }
  return s;
}

export function expandMacrosSafe(text: unknown): string {
  const s = String(text ?? '');
  try {
    return substitudeMacros(s);
  } catch {
    return s;
  }
}

export function applyPromptRegexSafe(
  text: unknown,
  source: 'user_input' | 'ai_output' | 'slash_command' | 'world_info' | 'reasoning',
  depth?: number,
): string {
  const s = String(text ?? '');
  try {
    return formatAsTavernRegexedString(s, source, 'prompt', Number.isFinite(depth) ? { depth } : undefined);
  } catch {
    return s;
  }
}

export function readInUsePresetSafe(): Preset | null {
  try {
    return getPreset('in_use');
  } catch {
    return null;
  }
}

export function buildFloorCandidates(
  floor: {
    role: 'system' | 'assistant' | 'user';
    name: string;
    rawContent: string;
    macroExpanded: string;
    formatted: string;
    formattedAfterQuotes: string;
  },
  preset: Preset | null,
): FloorCandidateInfo {
  const baseSet = new Set<string>();
  const add = (v: string) => {
    const s = normLF(v);
    if (s.trim()) baseSet.add(s);
  };
  add(floor.formattedAfterQuotes);
  add(floor.formatted);
  add(floor.macroExpanded);
  add(floor.rawContent);

  const exactSet = new Set<string>();
  const wrapQuotes = !!preset?.settings?.wrap_user_messages_in_quotes && floor.role === 'user';
  const prefixMode = preset?.settings?.character_name_prefix;
  const hasNamePrefix = !!floor.name && (prefixMode === 'default' || prefixMode === 'content');

  for (const b of baseSet) {
    exactSet.add(b);
    if (wrapQuotes) exactSet.add(`"${b}"`);
    if (hasNamePrefix) {
      exactSet.add(`${floor.name}: ${b}`);
      if (wrapQuotes) {
        exactSet.add(`${floor.name}: "${b}"`);
        exactSet.add(`"${floor.name}: ${b}"`);
      }
    }
  }

  const exactList = [...exactSet].sort((a, b) => b.length - a.length);
  const trimmedList = [...new Set(exactList.map(s => s.trim()).filter(Boolean))];
  const baseTrimmed = [...new Set([...baseSet].map(s => s.trim()).filter(Boolean))];
  return {
    exactList,
    trimmedList,
    baseTrimmed,
    isEmptyFloor: !floor.formattedAfterQuotes.trim() && !floor.formatted.trim() && !floor.rawContent.trim(),
  };
}

export function buildSummaryGenerationPlan(
  start: number,
  end: number,
  tag: string,
  promptText: string,
): SummaryGenerationPlan {
  const msgs = readAllChatMessagesSafe();
  if (!Array.isArray(msgs) || !msgs.length) {
    throw new Error('无法读取聊天楼层数据');
  }
  const { inRange, visibleInRange: visibleRaw, hiddenInRangeCount } = inspectSummaryRange(start, end, msgs);
  if (!inRange.length) throw new Error(`区间 ${start}-${end} 内没有有效楼层`);
  if (!visibleRaw.length) {
    throw new Error(`区间 ${start}-${end} 内楼层已全部隐藏（共 ${hiddenInRangeCount} 层），已阻止总结`);
  }

  const allVisibleRaw = msgs
    .filter(m => {
      const id = Number(m?.message_id);
      return Number.isSafeInteger(id) && id >= 0 && !m.is_hidden;
    })
    .sort((a, b) => Number(a.message_id) - Number(b.message_id));

  const preset = readInUsePresetSafe();
  const totalVisible = allVisibleRaw.length;
  const firstRangeId = Number(visibleRaw[0].message_id);
  const lastRangeId = Number(visibleRaw[visibleRaw.length - 1].message_id);
  const wrapUserQuotes = !!preset?.settings?.wrap_user_messages_in_quotes;

  const allVisibleFloors: VisibleFloorInfo[] = allVisibleRaw.map((m, idx) => {
    const id = Number(m.message_id);
    const role: 'system' | 'assistant' | 'user' =
      m.role === 'user' || m.role === 'assistant' || m.role === 'system' ? m.role : 'user';
    const name = String(m.name || '').trim();
    const rawContent = String(m.message ?? '');
    const macroExpanded = expandMacrosSafe(rawContent);
    const depth = Math.max(0, totalVisible - 1 - idx);
    const src = role === 'user' ? 'user_input' : 'ai_output';
    const quoted = wrapUserQuotes && role === 'user' ? `"${macroExpanded}"` : macroExpanded;
    const formattedAfterQuotes = applyPromptRegexSafe(quoted, src, depth);
    const formatted = applyPromptRegexSafe(macroExpanded, src, depth);
    const inThisRange = id >= start && id <= end;
    const isFirstInRange = id === firstRangeId;
    const isLastInRange = id === lastRangeId;
    const candidates = buildFloorCandidates(
      { role, name, rawContent, macroExpanded, formatted, formattedAfterQuotes },
      preset,
    );
    return {
      id,
      idx,
      depth,
      role,
      name,
      rawContent,
      macroExpanded,
      formatted,
      formattedAfterQuotes,
      inRange: inThisRange,
      isFirstInRange,
      isLastInRange,
      candidates,
    };
  });

  const visibleInRange = allVisibleFloors.filter(f => f.inRange);
  const firstRangeFloor = visibleInRange[0];
  const lastRangeFloor = visibleInRange[visibleInRange.length - 1];

  return {
    start,
    end,
    tag,
    promptText,
    preset,
    allVisibleFloors,
    visibleInRange,
    hiddenInRangeCount,
    firstRangeFloor,
    lastRangeFloor,
    firstRangeIdx: firstRangeFloor.idx,
    lastRangeIdx: lastRangeFloor.idx,
  };
}

export function getItemRole(item: any): 'system' | 'assistant' | 'user' {
  if (!item || typeof item !== 'object') return 'system';
  const raw = String(item.role || (item.is_user ? 'user' : item.is_system ? 'system' : 'assistant')).toLowerCase();
  if (raw === 'model') return 'assistant';
  if (raw === 'user' || raw === 'assistant' || raw === 'system') return raw;
  return 'assistant';
}

export function getItemText(item: any): string {
  if (typeof item === 'string') return item;
  if (!item || typeof item !== 'object') return String(item ?? '');
  if (typeof item.content === 'string') return item.content;
  if (Array.isArray(item.content)) {
    return item.content.map((p: any) => (typeof p === 'string' ? p : typeof p?.text === 'string' ? p.text : '')).join('\n');
  }
  if (Array.isArray(item.parts)) {
    return item.parts.map((p: any) => (typeof p === 'string' ? p : typeof p?.text === 'string' ? p.text : '')).join('\n');
  }
  if (typeof item.message === 'string') return item.message;
  if (typeof item.mes === 'string') return item.mes;
  return '';
}

function stripOuterTagIfPresent(text: string, openTag: string, closeTag: string) {
  let s = normLF(text);
  let hasOpen = false;
  let hasClose = false;
  const trimmedStart = s.trimStart();
  if (openTag && trimmedStart.startsWith(openTag)) {
    hasOpen = true;
    s = trimmedStart.slice(openTag.length).replace(/^\n+/, '');
  }
  const trimmedEnd = s.trimEnd();
  if (closeTag && trimmedEnd.endsWith(closeTag)) {
    hasClose = true;
    s = trimmedEnd.slice(0, trimmedEnd.length - closeTag.length).replace(/\n+$/, '');
  }
  return { stripped: s, hasOpen, hasClose };
}

function stripOptionalPrefixAndQuotes(text: string, name: string): string[] {
  const out = [text];
  const t = text.trim();
  if (t !== text) out.push(t);
  if (name) {
    const rx = new RegExp(`^${escapeRegExpStr(name)}:\\s*`);
    if (rx.test(t)) out.push(t.replace(rx, '').trim());
  }
  for (const v of [...out]) {
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
      const inner = v.slice(1, -1).trim();
      out.push(inner);
      if (name) {
        const rx = new RegExp(`^${escapeRegExpStr(name)}:\\s*`);
        if (rx.test(inner)) out.push(inner.replace(rx, '').trim());
      }
    }
  }
  return [...new Set(out)];
}

function prependTextToItem(item: any, prefix: string): boolean {
  if (!item || typeof item !== 'object') return false;
  if (typeof item.content === 'string') {
    item.content = prefix + item.content;
    return true;
  }
  if (Array.isArray(item.content)) {
    for (let i = 0; i < item.content.length; i++) {
      const p = item.content[i];
      if (typeof p === 'string') {
        item.content[i] = prefix + p;
        return true;
      }
      if (p && typeof p === 'object' && typeof p.text === 'string') {
        p.text = prefix + p.text;
        return true;
      }
    }
    item.content.unshift({ type: 'text', text: prefix });
    return true;
  }
  if (Array.isArray(item.parts)) {
    for (let i = 0; i < item.parts.length; i++) {
      const p = item.parts[i];
      if (typeof p === 'string') {
        item.parts[i] = prefix + p;
        return true;
      }
      if (p && typeof p === 'object' && typeof p.text === 'string') {
        p.text = prefix + p.text;
        return true;
      }
    }
    item.parts.unshift({ text: prefix });
    return true;
  }
  if (typeof item.message === 'string') {
    item.message = prefix + item.message;
    return true;
  }
  if (typeof item.mes === 'string') {
    item.mes = prefix + item.mes;
    return true;
  }
  return false;
}

function appendTextToItem(item: any, suffix: string): boolean {
  if (!item || typeof item !== 'object') return false;
  if (typeof item.content === 'string') {
    item.content = item.content + suffix;
    return true;
  }
  if (Array.isArray(item.content)) {
    for (let i = item.content.length - 1; i >= 0; i--) {
      const p = item.content[i];
      if (typeof p === 'string') {
        item.content[i] = p + suffix;
        return true;
      }
      if (p && typeof p === 'object' && typeof p.text === 'string') {
        p.text = p.text + suffix;
        return true;
      }
    }
    item.content.push({ type: 'text', text: suffix });
    return true;
  }
  if (Array.isArray(item.parts)) {
    for (let i = item.parts.length - 1; i >= 0; i--) {
      const p = item.parts[i];
      if (typeof p === 'string') {
        item.parts[i] = p + suffix;
        return true;
      }
      if (p && typeof p === 'object' && typeof p.text === 'string') {
        p.text = p.text + suffix;
        return true;
      }
    }
    item.parts.push({ text: suffix });
    return true;
  }
  if (typeof item.message === 'string') {
    item.message = item.message + suffix;
    return true;
  }
  if (typeof item.mes === 'string') {
    item.mes = item.mes + suffix;
    return true;
  }
  return false;
}

function transformItemStrings(item: any, transformer: (s: string) => string): boolean {
  if (!item || typeof item !== 'object') return false;
  let changed = false;
  if (typeof item.content === 'string') {
    const next = transformer(item.content);
    if (next !== item.content) {
      item.content = next;
      changed = true;
    }
    return changed;
  }
  if (Array.isArray(item.content)) {
    for (let i = 0; i < item.content.length; i++) {
      const p = item.content[i];
      if (typeof p === 'string') {
        const next = transformer(p);
        if (next !== p) {
          item.content[i] = next;
          changed = true;
        }
      } else if (p && typeof p === 'object' && typeof p.text === 'string') {
        const next = transformer(p.text);
        if (next !== p.text) {
          p.text = next;
          changed = true;
        }
      }
    }
    return changed;
  }
  if (Array.isArray(item.parts)) {
    for (let i = 0; i < item.parts.length; i++) {
      const p = item.parts[i];
      if (typeof p === 'string') {
        const next = transformer(p);
        if (next !== p) {
          item.parts[i] = next;
          changed = true;
        }
      } else if (p && typeof p === 'object' && typeof p.text === 'string') {
        const next = transformer(p.text);
        if (next !== p.text) {
          p.text = next;
          changed = true;
        }
      }
    }
    return changed;
  }
  if (typeof item.message === 'string') {
    const next = transformer(item.message);
    if (next !== item.message) {
      item.message = next;
      changed = true;
    }
  }
  if (typeof item.mes === 'string') {
    const next = transformer(item.mes);
    if (next !== item.mes) {
      item.mes = next;
      changed = true;
    }
  }
  return changed;
}

function expandSpanAroundOuterWrappers(str: string, spanStart: number, spanEnd: number): [number, number] {
  let start = spanStart;
  let end = spanEnd;
  for (let guard = 0; guard < 6; guard++) {
    const before = str.slice(0, start);
    const after = str.slice(end);
    const openM = before.match(/(<([a-zA-Z_][a-zA-Z0-9_:-]*)(?:\s+(?:[^>"]|"[^"]*"|'[^']*')*)?>)\s*$/);
    if (!openM || /\/\s*>$/.test(openM[1])) break;
    const closeM = after.match(new RegExp(`^\\s*(<\\/\\s*${escapeRegExpStr(openM[2])}\\s*>)`, 'i'));
    if (!closeM) break;
    start = before.length - openM[0].length;
    end = end + closeM[0].length;
  }
  return [start, end];
}

function spliceSubstringInItem(
  item: any,
  needle: string,
  openPrefix: string,
  closeSuffix: string,
  searchLimit?: number,
): boolean {
  if (!item || typeof item !== 'object' || !needle) return false;
  const trySpliceStr = (str: string): string | null => {
    const norm = normLF(str);
    const area = typeof searchLimit === 'number' ? norm.slice(0, searchLimit) : norm;
    let idx = area.lastIndexOf(needle);
    if (idx === -1) return null;
    if (str !== norm) {
      idx = str.lastIndexOf(needle);
      if (idx === -1) return null;
    }
    const [wrapStart, wrapEnd] = expandSpanAroundOuterWrappers(str, idx, idx + needle.length);
    let res = str;
    if (closeSuffix && !str.slice(wrapEnd, wrapEnd + closeSuffix.length + 6).includes(closeSuffix.trim())) {
      res = res.slice(0, wrapEnd) + closeSuffix + res.slice(wrapEnd);
    }
    if (
      openPrefix &&
      !str.slice(Math.max(0, wrapStart - openPrefix.length - 6), wrapStart).includes(openPrefix.trim())
    ) {
      res = res.slice(0, wrapStart) + openPrefix + res.slice(wrapStart);
    }
    return res === str ? null : res;
  };
  if (typeof item.content === 'string') {
    const next = trySpliceStr(item.content);
    if (next !== null) {
      item.content = next;
      return true;
    }
    return false;
  }
  if (Array.isArray(item.content)) {
    for (let i = item.content.length - 1; i >= 0; i--) {
      const p = item.content[i];
      if (typeof p === 'string') {
        const next = trySpliceStr(p);
        if (next !== null) {
          item.content[i] = next;
          return true;
        }
      } else if (p && typeof p === 'object' && typeof p.text === 'string') {
        const next = trySpliceStr(p.text);
        if (next !== null) {
          p.text = next;
          return true;
        }
      }
    }
    return false;
  }
  if (Array.isArray(item.parts)) {
    for (let i = item.parts.length - 1; i >= 0; i--) {
      const p = item.parts[i];
      if (typeof p === 'string') {
        const next = trySpliceStr(p);
        if (next !== null) {
          item.parts[i] = next;
          return true;
        }
      } else if (p && typeof p === 'object' && typeof p.text === 'string') {
        const next = trySpliceStr(p.text);
        if (next !== null) {
          p.text = next;
          return true;
        }
      }
    }
    return false;
  }
  if (typeof item.message === 'string') {
    const next = trySpliceStr(item.message);
    if (next !== null) {
      item.message = next;
      return true;
    }
  }
  if (typeof item.mes === 'string') {
    const next = trySpliceStr(item.mes);
    if (next !== null) {
      item.mes = next;
      return true;
    }
  }
  return false;
}

export interface FloorMatchResult {
  matchType: 'whole' | 'substring';
  hasOpen: boolean;
  hasClose: boolean;
  needle: string;
  offset?: number;
  length?: number;
}

export interface TopLevelBlock {
  /** 顶层标签在原文中的起始位置 */
  start: number;
  /** 顶层标签在原文中的结束位置（闭合标签之后） */
  end: number;
  /** 开标签结束位置，即 inner 的起点 */
  innerStart: number;
  tagName: string;
  openStr: string;
  inner: string;
}

const TOP_LEVEL_TAG_SRC =
  "<(\\/)?\\s*([a-zA-Z_][a-zA-Z0-9_:-]*)(?:\\s+(?:[^>\"']|\"[^\"]*\"|'[^']*')*)?>";

/**
 * 把一条消息拆成「顶层 XML 块」。
 *
 * 「压缩相邻消息」等插件会把多层楼层拼进同一条 assistant 消息，形如：
 *   <observed_piece class="下段剧情指令">…第1层…</observed_piece>
 *   <observed_piece class="剧情">…第2层…</observed_piece>
 * 此时整条消息的 role 已不能代表每块的真实 role，必须按块拆开逐块匹配。
 */
export function splitTopLevelBlocks(text: unknown): TopLevelBlock[] {
  const s = normLF(text);
  if (!s || s.indexOf('<') === -1) return [];
  const rx = new RegExp(TOP_LEVEL_TAG_SRC, 'g');
  const blocks: TopLevelBlock[] = [];
  let depth = 0;
  let top: TopLevelBlock | null = null;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(s)) !== null) {
    const whole = m[0];
    const isClose = m[1] === '/';
    const tagName = String(m[2] || '');
    if (/\/\s*>$/.test(whole)) continue;
    if (!isClose) {
      if (depth === 0) {
        top = {
          start: m.index,
          end: rx.lastIndex,
          innerStart: rx.lastIndex,
          tagName,
          openStr: whole,
          inner: '',
        };
      }
      depth++;
      continue;
    }
    depth--;
    if (depth > 0) continue;
    if (top && top.tagName.toLowerCase() === tagName.toLowerCase()) {
      top.end = rx.lastIndex;
      top.inner = s.slice(top.innerStart, m.index);
      blocks.push(top);
    }
    top = null;
    depth = 0;
  }
  return blocks;
}

/** 在「一条被压缩合并的消息」里，按顶层块找到某个楼层所在的整块 */
export function matchFloorAgainstBlocks(
  text: string,
  floor: VisibleFloorInfo,
  openTag: string,
  closeTag: string,
): FloorMatchResult | null {
  if (!floor || floor.candidates.isEmptyFloor) return null;
  const blocks = splitTopLevelBlocks(text);
  if (!blocks.length) return null;
  const norm = normLF(text);
  for (const block of blocks) {
    const inner = stripOuterTagIfPresent(block.inner, openTag, closeTag).stripped.trim();
    if (!inner) continue;
    const forms = stripOptionalPrefixAndQuotes(inner, floor.name);
    for (const f of forms) {
      if (!f) continue;
      if (!floor.candidates.trimmedList.includes(f) && !floor.candidates.baseTrimmed.includes(f)) continue;
      const before = norm.slice(Math.max(0, block.start - openTag.length - 6), block.start);
      const after = norm.slice(block.end, block.end + closeTag.length + 6);
      return {
        matchType: 'substring',
        offset: block.start,
        length: f.length,
        needle: f,
        hasOpen: !!openTag && before.includes(openTag),
        hasClose: !!closeTag && after.includes(closeTag),
      };
    }
  }
  return null;
}

function matchFloorAgainstItem(
  item: any,
  floor: VisibleFloorInfo,
  openTag: string,
  closeTag: string,
  searchLimit?: number,
): FloorMatchResult | null {
  const itemRole = getItemRole(item);
  const rawText = getItemText(item);
  const hoisted = hoistTagsOutsideOuterWrappers(rawText, openTag, closeTag);
  const { stripped, hasOpen, hasClose } = stripOuterTagIfPresent(hoisted, openTag, closeTag);
  const trimmed = stripped.trim();

  const roleCompatible = itemRole === floor.role || (floor.role === 'system' && itemRole === 'user');

  if (floor.candidates.isEmptyFloor) {
    if (roleCompatible) {
      const layers = peelOuterXmlLayers(trimmed);
      if (layers.some(l => l === '')) return { matchType: 'whole', hasOpen, hasClose, needle: '' };
    }
    return null;
  }

  if (roleCompatible) {
    const layers = peelOuterXmlLayers(trimmed);
    for (const layer of layers) {
      const afterInnerTag = stripOuterTagIfPresent(layer, openTag, closeTag).stripped.trim();
      const forms = stripOptionalPrefixAndQuotes(afterInnerTag, floor.name);
      for (const f of forms) {
        if (floor.candidates.trimmedList.includes(f) || floor.candidates.baseTrimmed.includes(f)) {
          return { matchType: 'whole', hasOpen, hasClose, needle: f };
        }
      }
    }
  }

  // 逐块匹配：覆盖「压缩相邻消息」把多层楼层拼进同一条消息、并把整条 role
  // 统一改写成 assistant 的情况。此时整条消息的 role 不再可信，必须按顶层
  // <observed_piece …> 块拆开逐块比对。
  const blockHit = matchFloorAgainstBlocks(hoisted, floor, openTag, closeTag);
  if (blockHit) return blockHit;

  if (itemRole === 'system' && floor.role === 'system') {
    const norm = normLF(rawText);
    const area = typeof searchLimit === 'number' ? norm.slice(0, searchLimit) : norm;
    for (const cand of floor.candidates.exactList) {
      if (!cand) continue;
      const pos = area.lastIndexOf(cand);
      if (pos !== -1) {
        const atLineStart = pos === 0 || area[pos - 1] === '\n';
        if (cand.length >= 12 || atLineStart) {
          const [wrapStart, wrapEnd] = expandSpanAroundOuterWrappers(norm, pos, pos + cand.length);
          const subHasOpen = openTag ? norm.slice(Math.max(0, wrapStart - openTag.length - 6), wrapStart).includes(openTag) : false;
          const subHasClose = closeTag ? norm.slice(wrapEnd, wrapEnd + closeTag.length + 6).includes(closeTag) : false;
          return {
            matchType: 'substring',
            offset: wrapStart,
            length: cand.length,
            needle: cand,
            hasOpen: subHasOpen,
            hasClose: subHasClose,
          };
        }
      }
    }
  }

  return null;
}

export interface LocatedFloorMatch extends FloorMatchResult {
  itemIdx: number;
  floor: VisibleFloorInfo;
}

export function locateRangeInMessages(items: any[], plan: SummaryGenerationPlan) {
  if (!Array.isArray(items) || !items.length || !plan?.allVisibleFloors?.length) {
    return { firstMatch: null as LocatedFloorMatch | null, lastMatch: null as LocatedFloorMatch | null, promptIdx: -1 };
  }
  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;
  const normPrompt = normLF(plan.promptText || '').trim();

  let promptIdx = -1;
  if (normPrompt) {
    for (let i = items.length - 1; i >= 0; i--) {
      if (getItemRole(items[i]) !== 'user') continue;
      const txt = normLF(getItemText(items[i])).trim();
      if (txt === normPrompt || txt.includes(normPrompt)) {
        promptIdx = i;
        break;
      }
    }
  }

  const chatUpperBound = promptIdx > 0 ? promptIdx - 1 : items.length - 1;
  let mCursor = chatUpperBound;
  const squashedLimits = new Map<number, number>();
  const matchedByFloorIdx = new Map<number, LocatedFloorMatch>();

  for (let uIdx = plan.allVisibleFloors.length - 1; uIdx >= plan.firstRangeIdx; uIdx--) {
    const floor = plan.allVisibleFloors[uIdx];
    let found: LocatedFloorMatch | null = null;
    for (let k = mCursor; k >= 0; k--) {
      const limit = squashedLimits.get(k);
      const hit = matchFloorAgainstItem(items[k], floor, openTag, closeTag, limit);
      if (hit) {
        found = { itemIdx: k, floor, ...hit };
        if (hit.matchType === 'substring') {
          squashedLimits.set(k, hit.offset ?? 0);
          mCursor = k;
        } else {
          mCursor = k - 1;
        }
        break;
      }
    }
    if (found) matchedByFloorIdx.set(uIdx, found);
  }

  return {
    firstMatch: matchedByFloorIdx.get(plan.firstRangeIdx) || null,
    lastMatch: matchedByFloorIdx.get(plan.lastRangeIdx) || null,
    promptIdx,
  };
}

export function hoistTagsInMessages(items: any[], plan: SummaryGenerationPlan): boolean {
  if (!Array.isArray(items) || !items.length || !plan) return false;
  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;
  let changed = false;
  for (const item of items) {
    const txt = getItemText(item);
    if (!txt || (!txt.includes(openTag) && !txt.includes(closeTag))) continue;
    if (transformItemStrings(item, s => hoistTagsOutsideOuterWrappers(s, openTag, closeTag))) {
      changed = true;
    }
  }
  return changed;
}

export function injectTagsIntoMessageList(items: any[], plan: SummaryGenerationPlan) {
  if (!Array.isArray(items) || !items.length || !plan) return { ok: false, modified: false, reason: 'empty' };
  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;
  let modified = hoistTagsInMessages(items, plan);

  const { firstMatch, lastMatch } = locateRangeInMessages(items, plan);
  if (!firstMatch || !lastMatch) {
    return {
      ok: false,
      modified,
      reason: !firstMatch && !lastMatch ? 'neither_matched' : !firstMatch ? 'first_not_matched' : 'last_not_matched',
    };
  }
  if (firstMatch.itemIdx > lastMatch.itemIdx) {
    return { ok: false, modified, reason: 'order_inverted' };
  }

  if (firstMatch.itemIdx === lastMatch.itemIdx) {
    const item = items[firstMatch.itemIdx];
    if (firstMatch.matchType === 'whole' && lastMatch.matchType === 'whole') {
      if (!firstMatch.hasOpen && prependTextToItem(item, `${openTag}\n`)) modified = true;
      if (!lastMatch.hasClose && appendTextToItem(item, `\n${closeTag}`)) modified = true;
    } else if (plan.firstRangeIdx === plan.lastRangeIdx) {
      const openP = firstMatch.hasOpen ? '' : `${openTag}\n`;
      const closeS = lastMatch.hasClose ? '' : `\n${closeTag}`;
      if ((openP || closeS) && spliceSubstringInItem(item, firstMatch.needle, openP, closeS)) modified = true;
    } else {
      if (!lastMatch.hasClose && spliceSubstringInItem(item, lastMatch.needle, '', `\n${closeTag}`)) modified = true;
      if (
        !firstMatch.hasOpen &&
        spliceSubstringInItem(item, firstMatch.needle, `${openTag}\n`, '', lastMatch.offset)
      ) {
        modified = true;
      }
    }
    return { ok: true, modified, firstIdx: firstMatch.itemIdx, lastIdx: lastMatch.itemIdx };
  }

  const firstItem = items[firstMatch.itemIdx];
  const lastItem = items[lastMatch.itemIdx];
  if (!firstMatch.hasOpen) {
    if (firstMatch.matchType === 'whole') {
      if (prependTextToItem(firstItem, `${openTag}\n`)) modified = true;
    } else if (spliceSubstringInItem(firstItem, firstMatch.needle, `${openTag}\n`, '')) {
      modified = true;
    }
  }
  if (!lastMatch.hasClose) {
    if (lastMatch.matchType === 'whole') {
      if (appendTextToItem(lastItem, `\n${closeTag}`)) modified = true;
    } else if (spliceSubstringInItem(lastItem, lastMatch.needle, '', `\n${closeTag}`)) {
      modified = true;
    }
  }
  return { ok: true, modified, firstIdx: firstMatch.itemIdx, lastIdx: lastMatch.itemIdx };
}

export function auditSummarySections(sections: PreviewSection[], plan: SummaryGenerationPlan): AuditResult {
  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;
  const userSection = sections.find(s => s.kind === 'user_input') || sections[sections.length - 1];
  const historySections = sections.filter(s => s !== userSection || s.isRange);

  let openTotal = 0;
  let closeTotal = 0;
  let firstOpenIdx = -1;
  let lastCloseIdx = -1;
  const countSub = (str: string, sub: string) => (sub ? str.split(sub).length - 1 : 0);

  historySections.forEach((sec, idx) => {
    const oc = countSub(sec.content, openTag);
    const cc = countSub(sec.content, closeTag);
    if (oc > 0 && firstOpenIdx === -1) firstOpenIdx = idx;
    if (cc > 0) lastCloseIdx = idx;
    openTotal += oc;
    closeTotal += cc;
  });

  const firstRawProbe = plan.firstRangeFloor?.candidates?.baseTrimmed?.[0] || '';
  const firstLayers = peelOuterXmlLayers(firstRawProbe);
  const firstProbe = (firstLayers[firstLayers.length - 1] || firstRawProbe).slice(0, 48);

  const lastRawProbe = plan.lastRangeFloor?.candidates?.baseTrimmed?.[0] || '';
  const lastLayers = peelOuterXmlLayers(lastRawProbe);
  const lastInner = lastLayers[lastLayers.length - 1] || lastRawProbe;
  const lastProbe = lastInner.length > 48 ? lastInner.slice(-48) : lastInner;

  let openBeforeStart = false;
  let closeAfterEnd = false;
  let trappedOpenTag: string | null = null;
  let trappedCloseTag: string | null = null;

  if (firstOpenIdx >= 0 && lastCloseIdx >= firstOpenIdx) {
    const openText = normLF(historySections[firstOpenIdx].content);
    const closeText = normLF(historySections[lastCloseIdx].content);
    const oPos = openText.indexOf(openTag);
    const cPos = closeText.lastIndexOf(closeTag);
    const sPos = firstProbe ? openText.indexOf(firstProbe) : -1;
    const ePos = lastProbe ? closeText.lastIndexOf(lastProbe) : -1;

    const wrapOpen = parseWholeOuterWrapper(openText.trim());
    if (wrapOpen && wrapOpen.tagName !== plan.tag && !openText.trimStart().startsWith(openTag)) {
      trappedOpenTag = wrapOpen.tagName;
    }
    const wrapClose = parseWholeOuterWrapper(closeText.trim());
    if (wrapClose && wrapClose.tagName !== plan.tag && !closeText.trimEnd().endsWith(closeTag)) {
      trappedCloseTag = wrapClose.tagName;
    }

    openBeforeStart = oPos >= 0 && (sPos === -1 || oPos < sPos) && !trappedOpenTag;
    closeAfterEnd =
      cPos >= 0 &&
      (ePos === -1 || cPos >= ePos + lastProbe.length - 1) &&
      (firstOpenIdx !== lastCloseIdx || cPos > oPos) &&
      !trappedCloseTag;
  }

  const promptHasTag = !!(userSection && userSection.content.includes(openTag));
  const ok =
    openTotal >= 1 &&
    closeTotal >= 1 &&
    firstOpenIdx >= 0 &&
    lastCloseIdx >= firstOpenIdx &&
    openBeforeStart &&
    closeAfterEnd;
  const firstId = plan.firstRangeFloor.id;
  const lastId = plan.lastRangeFloor.id;
  const spanText =
    firstOpenIdx === lastCloseIdx
      ? `第 ${firstOpenIdx + 1}/${sections.length} 段`
      : `第 ${firstOpenIdx + 1}~${lastCloseIdx + 1}/${sections.length} 段`;

  if (ok) {
    return {
      ok: true,
      summary: `✅ 校验通过：${openTag} 已置于 #${firstId} 楼最外侧前、${closeTag} 已置于 #${lastId} 楼最外侧后（${spanText}，共 ${plan.visibleInRange.length} 层有效${plan.hiddenInRangeCount ? `，忽略 ${plan.hiddenInRangeCount} 隐藏` : ''}${promptHasTag ? ' · 指令标签一致' : ''}）`,
    };
  }

  const issues: string[] = [];
  if (openTotal < 1 || closeTotal < 1) {
    issues.push(`未找到完整的 ${openTag}...${closeTag}（开 ${openTotal} / 闭 ${closeTotal}）`);
  } else {
    if (trappedOpenTag) issues.push(`${openTag} 被裹进了 <${trappedOpenTag}> 内部`);
    if (trappedCloseTag) issues.push(`${closeTag} 被裹进了 <${trappedCloseTag}> 内部`);
    if (!trappedOpenTag && !trappedCloseTag && (!openBeforeStart || !closeAfterEnd)) {
      issues.push(`标签未准确贴合在 #${firstId}-#${lastId} 首尾楼层外侧`);
    }
  }
  if (!promptHasTag) issues.push(`总结指令未包含 ${openTag}`);
  return { ok: false, summary: `⚠️ 校验提醒：${issues.join('；')}` };
}

/* ============================================================================
 * 以下为「运行时抓包 / 错误检测 / 消息读取」相关函数
 * 由原版玩卡助手 v2.4.1 移植而来，供 summary-runner 使用
 * ========================================================================== */

/** 安全读取全部聊天楼层 */
export function readAllChatMessagesSafe(): ChatMessage[] {
  try {
    const msgs = getChatMessages('0-{{lastMessageId}}');
    if (Array.isArray(msgs)) return msgs as ChatMessage[];
  } catch {
    /* 某些酒馆助手版本没有全局 getChatMessages，下面走命名空间兜底 */
  }
  try {
    const fn = resolveTavernApi('getChatMessages');
    if (fn) {
      const msgs = fn('0-{{lastMessageId}}');
      if (Array.isArray(msgs)) return msgs as ChatMessage[];
    }
  } catch {
    /* ignore */
  }
  return [];
}

/** 将抓包得到的任意条目归一化为 { role, name, content } */
function normalizeCapturedItem(item: any): { role: 'system' | 'assistant' | 'user'; name: string; content: string } {
  if (typeof item === 'string') return { role: 'system', name: '', content: item };
  if (!item || typeof item !== 'object') return { role: 'system', name: '', content: String(item ?? '') };
  return {
    role: getItemRole(item),
    name: item.name ? String(item.name) : '',
    content: getItemText(item),
  };
}

/** 从请求体 JSON 中提取可审计的消息段 */
export function extractCapturedItemsFromBodyObj(
  url: string,
  data: any,
): { sourceType: 'fetch'; url: string; items: Array<{ role: string; name: string; content: string }> } | null {
  if (!data || typeof data !== 'object' || data.dryRun) return null;
  const out: Array<{ role: string; name: string; content: string }> = [];

  if (data.system) {
    const sysText =
      typeof data.system === 'string'
        ? data.system
        : Array.isArray(data.system)
          ? data.system.map((p: any) => p?.text || JSON.stringify(p)).join('\n')
          : JSON.stringify(data.system);
    if (sysText) out.push({ role: 'system', name: 'system', content: sysText });
  }

  const sysInstr = data.system_instruction || data.systemInstruction;
  if (sysInstr) {
    const txt = Array.isArray(sysInstr.parts)
      ? sysInstr.parts.map((p: any) => p?.text || '').join('\n')
      : JSON.stringify(sysInstr);
    if (txt) out.push({ role: 'system', name: 'system_instruction', content: txt });
  }

  const pushAll = (arr: any[]) => {
    for (const m of arr) {
      const n = normalizeCapturedItem(m);
      out.push({ role: n.role, name: n.name, content: n.content });
    }
  };

  if (Array.isArray(data.messages) && data.messages.length) {
    pushAll(data.messages);
    return { sourceType: 'fetch', url, items: out };
  }
  if (Array.isArray(data.contents) && data.contents.length) {
    pushAll(data.contents);
    return { sourceType: 'fetch', url, items: out };
  }
  if (Array.isArray(data.chat) && data.chat.length) {
    pushAll(data.chat);
    return { sourceType: 'fetch', url, items: out };
  }
  if (typeof data.prompt === 'string' && data.prompt.trim()) {
    out.push({ role: 'user', name: 'prompt', content: data.prompt });
    return { sourceType: 'fetch', url, items: out };
  }
  return null;
}

/** 把抓包得到的消息列表转换成可展示的分段，并标注标签位置 */
export function buildCapturedSections(
  capturedArr: any[],
  plan: SummaryGenerationPlan,
): PreviewSection[] {
  const openTag = `<${plan.tag}>`;
  const closeTag = `</${plan.tag}>`;
  const normPrompt = normLF(plan.promptText || '').trim();
  const len = capturedArr.length;
  const loc = locateRangeInMessages(capturedArr, plan);
  const firstIdx = loc.firstMatch ? loc.firstMatch.itemIdx : -1;
  const lastIdx = loc.lastMatch ? loc.lastMatch.itemIdx : -1;

  return capturedArr.map((raw, idx) => {
    const item = normalizeCapturedItem(raw);
    const trimmed = item.content.trim();
    const isLastUser =
      loc.promptIdx === idx ||
      (loc.promptIdx === -1 &&
        idx === len - 1 &&
        (item.role === 'user' || len === 1) &&
        !!normPrompt &&
        trimmed.includes(normPrompt));
    const hasOpen = item.content.includes(openTag);
    const hasClose = item.content.includes(closeTag);
    const inLocatedSpan =
      firstIdx >= 0 && lastIdx >= firstIdx && idx >= firstIdx && idx <= lastIdx && !isLastUser;
    const isRange = inLocatedSpan || hasOpen || hasClose;
    const isEndpoint = idx === firstIdx || idx === lastIdx || hasOpen || hasClose;

    let badge = item.role as string;
    if (isLastUser && !isRange) badge = `${item.role} · 总结指令`;
    else if (hasOpen && hasClose) badge = `${item.role} · 外层 <${plan.tag}>...</${plan.tag}>`;
    else if (hasOpen) badge = `${item.role} · 起点 <${plan.tag}>`;
    else if (hasClose) badge = `${item.role} · 终点 </${plan.tag}>`;
    else if (inLocatedSpan) badge = `${item.role} · 区间内`;

    return {
      kind: isLastUser && !isRange ? 'user_input' : isRange ? 'range_wrapped' : 'captured',
      title:
        isLastUser && !isRange
          ? `#${idx + 1} 总结指令 (user_input)`
          : `#${idx + 1} ${item.role}${item.name ? ` (${item.name})` : ''}${isRange ? ` · 区间 ${plan.start}-${plan.end}` : ''}`,
      role: item.role,
      badge,
      content: item.content,
      isRange,
      openByDefault: isEndpoint || isLastUser,
    } as PreviewSection;
  });
}

/**
 * 临时拦截 fetch 与 toastr.error，以便：
 *  - 在真正发往 API 的请求体里注入总结标签
 *  - 记录实际发送的完整上下文
 *  - 捕获 API 层错误信息
 * 返回一个用于恢复原状的函数。
 */
export function installTemporaryFetchTap(runRef: any): () => void {
  const win = getHostWindow();
  const targets: Array<{ obj: any; orig: any }> = [];

  if (typeof win.fetch === 'function') targets.push({ obj: win, orig: win.fetch });
  if (typeof window !== 'undefined' && window !== win && typeof window.fetch === 'function') {
    targets.push({ obj: window, orig: window.fetch });
  }

  for (const t of targets) {
    t.obj.fetch = function (reqInput: any, reqInit: any) {
      let isTargetReq = false;
      let nextInit = reqInit;
      try {
        if (
          runRef &&
          reqInit &&
          String(reqInit.method || '').toUpperCase() === 'POST'
        ) {
          const url = typeof reqInput === 'string' ? reqInput : reqInput?.url || '';
          if (
            /generate|chat|completions|openai|claude|anthropic|google|gemini|mistral|cohere|openrouter|deepseek|custom/i.test(
              url,
            ) &&
            !/tokenize|count|\/api\/chats\/|\/save|\/settings|\/extensions|\/characters|\/presets|\/worldinfo/i.test(
              url,
            )
          ) {
            isTargetReq = true;
            const bodyStr = typeof reqInit.body === 'string' ? reqInit.body : '';
            if (bodyStr) {
              try {
                const data = JSON.parse(bodyStr);
                if (data && typeof data === 'object' && !data.dryRun) {
                  const targetArr = Array.isArray(data.messages)
                    ? data.messages
                    : Array.isArray(data.contents)
                      ? data.contents
                      : Array.isArray(data.chat)
                        ? data.chat
                        : null;
                  if (targetArr && targetArr.length && runRef.plan) {
                    const inj = injectTagsIntoMessageList(targetArr, runRef.plan);
                    if (inj.ok) {
                      if (!runRef.injectedAt) runRef.injectedAt = 'fetch';
                      else if (inj.modified) runRef.injectedAt += '+fetch_hoist';
                      if (inj.modified) {
                        nextInit = Object.assign({}, reqInit, { body: JSON.stringify(data) });
                      }
                    }
                  }
                  const parsed = extractCapturedItemsFromBodyObj(url, data);
                  if (parsed?.items?.length) runRef.capturedFetch = parsed;
                }
              } catch {
                /* ignore */
              }
            }
          }
        }
      } catch {
        /* ignore */
      }

      const promise =
        nextInit !== reqInit ? t.orig.call(this, reqInput, nextInit) : t.orig.apply(this, arguments);

      if (isTargetReq && promise && typeof promise.then === 'function') {
        promise.then(
          async (res: any) => {
            try {
              if (!res) return;
              if (!res.ok) {
                const errText = await res.clone().text().catch(() => '');
                runRef.fetchError = `HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}${errText ? ': ' + errText.slice(0, 300) : ''}`;
              } else {
                const ct = String(res.headers?.get?.('content-type') || '');
                if (ct.includes('application/json')) {
                  const txt = await res.clone().text().catch(() => '');
                  if (txt && txt.length <= 8192) {
                    try {
                      const json = JSON.parse(txt);
                      const apiErr =
                        json?.error?.message ||
                        json?.error?.msg ||
                        (typeof json?.error === 'string' ? json.error : '');
                      if (apiErr) runRef.fetchError = String(apiErr).slice(0, 300);
                    } catch {
                      /* ignore */
                    }
                  }
                }
              }
            } catch {
              /* ignore */
            }
          },
          (err: any) => {
            try {
              runRef.fetchError = err?.message || String(err);
            } catch {
              /* ignore */
            }
          },
        );
      }
      return promise;
    };
  }

  const toastrTargets: Array<{ toastr: any; orig: any }> = [];
  for (const scope of [win, typeof window !== 'undefined' ? window : null] as any[]) {
    try {
      if (
        scope?.toastr &&
        typeof scope.toastr.error === 'function' &&
        !toastrTargets.some(x => x.toastr === scope.toastr)
      ) {
        const origErr = scope.toastr.error;
        toastrTargets.push({ toastr: scope.toastr, orig: origErr });
        scope.toastr.error = function (msg: any, title?: any) {
          try {
            if (runRef) {
              const t = title ? `${String(title)}: ` : '';
              const m = String(msg ?? '').replace(/<[^>]+>/g, ' ').trim();
              if (m) runRef.toastrError = `${t}${m}`.slice(0, 300);
            }
          } catch {
            /* ignore */
          }
          return origErr.apply(this, arguments as any);
        };
      }
    } catch {
      /* ignore */
    }
  }

  return () => {
    for (const t of targets) {
      try {
        t.obj.fetch = t.orig;
      } catch {
        /* ignore */
      }
    }
    for (const tt of toastrTargets) {
      try {
        tt.toastr.error = tt.orig;
      } catch {
        /* ignore */
      }
    }
  };
}

/** 判断返回文本是否为 API 错误提示，若是则返回可读错误 */
export function detectApiErrorReply(replyText: string, runRef: any): string | null {
  if (runRef?.fetchError) return runRef.fetchError;
  const trimmed = String(replyText || '').trim();
  if (!trimmed) return 'AI 返回了空内容';

  if (
    /^\s*(?:\[\s*(?:API\s*(?:错误|Error)|Error|错误)\s*\]|(?:API|OpenAI|Claude|Anthropic|Gemini|Google|Custom(?:\s+endpoint)?|Fetch|Network)\s*Error\s*:)/i.test(
      trimmed,
    )
  ) {
    return trimmed.slice(0, 320);
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}') && trimmed.length <= 2500) {
    try {
      const obj = JSON.parse(trimmed);
      const errMsg =
        obj?.error?.message ||
        obj?.error?.msg ||
        (typeof obj?.error === 'string' ? obj.error : '') ||
        (Number(obj?.status || obj?.statusCode) >= 400 ? obj?.message || obj?.detail || '' : '');
      if (errMsg) return String(errMsg).slice(0, 320);
    } catch {
      /* ignore */
    }
  }

  const shortErrPattern =
    /\b(?:failed with status \d{3}|status(?: code)?\s*(?:4\d{2}|5\d{2})|model not found|incorrect api key|invalid api key|authentication fails|401\s+unauthorized|unauthorized\s+(?:error|request|api\s*key)|rate limit(?: reached| exceeded)?|quota exceeded|insufficient_quota|context_length_exceeded|econnrefused|etimedout|bad gateway|service unavailable|gateway timeout)\b/i;
  if (trimmed.length <= 800 && shortErrPattern.test(trimmed)) return trimmed.slice(0, 320);

  if (runRef?.toastrError && trimmed.length <= 400) {
    return `${runRef.toastrError}（${trimmed.slice(0, 180)}）`;
  }
  return null;
}
