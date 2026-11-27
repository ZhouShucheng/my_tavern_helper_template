import type { SearchMatchItem } from '../types';

export function canonicalTagName(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[﹍﹎‗]/g, '_')
    .replace(/^\s*<\s*\/?\s*/, '')
    .replace(/\s*>\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

export function parseTagNames(value: unknown): string[] {
  return [
    ...new Set(
      String(value || '')
        .split(/[,，;；\s]+/)
        .map(canonicalTagName)
        .filter(n => /^[a-z][a-z0-9_:-]*$/i.test(n)),
    ),
  ];
}

export interface StripResult {
  text: string;
  removed: number;
  unclosed: number;
  seen: number;
}

export function stripBlocksDetailed(text: string, names: string[]): StripResult {
  const original = String(text ?? '');
  const enabled = new Set(names.map(canonicalTagName).filter(Boolean));
  if (!enabled.size) return { text: original, removed: 0, unclosed: 0, seen: 0 };

  const tokenizer = /`+|<[^<>]{1,160}>|&lt;[^<>]{1,160}?&gt;|＜[^＜＞]{1,160}＞/gi;
  const stacks = new Map<string, number[]>();
  const spans: [number, number][] = [];
  let codeTicks = 0;
  let seen = 0;
  let token: RegExpExecArray | null;

  while ((token = tokenizer.exec(original)) !== null) {
    const raw = token[0];
    if (raw[0] === '`') {
      if (codeTicks === 0) {
        const next = original.indexOf(raw, tokenizer.lastIndex);
        if (next !== -1 && (raw.length >= 3 || !original.slice(tokenizer.lastIndex, next).includes('\n'))) {
          codeTicks = raw.length;
        }
      } else if (raw.length === codeTicks) {
        codeTicks = 0;
      }
      continue;
    }
    if (codeTicks) continue;
    const normalized = raw
      .replace(/^&lt;/i, '<')
      .replace(/&gt;$/i, '>')
      .normalize('NFKC')
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
    const parts = /^<\s*(\/?)\s*([^<>]+?)\s*>$/.exec(normalized);
    if (!parts) continue;
    const closing = !!parts[1];
    const name = canonicalTagName(parts[2].replace(/[﹍﹎‗]/g, '_'));
    if (!enabled.has(name)) continue;
    if (!closing) {
      const stack = stacks.get(name) || [];
      if (stack.length) {
        const lineStart = original.lastIndexOf('\n', token.index - 1) + 1;
        const prefix = original.slice(lineStart, token.index);
        if (!/^\s*$/.test(prefix)) continue;
      }
      seen++;
      stack.push(token.index);
      stacks.set(name, stack);
    } else {
      const stack = stacks.get(name);
      if (!stack?.length) continue;
      const start = stack.pop()!;
      if (!stack.length) spans.push([start, tokenizer.lastIndex]);
    }
  }

  let unclosed = 0;
  for (const stack of stacks.values()) unclosed += stack.length;
  spans.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([span[0], span[1]]);
  }
  let output = '';
  let cursor = 0;
  for (const [start, end] of merged) {
    output += original.slice(cursor, start);
    cursor = end;
  }
  output += original.slice(cursor);
  return { text: output, removed: merged.length, unclosed, seen };
}

export function makeSearchSnippet(text: string, term: string): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '（空消息）';
  const idx = clean.toLocaleLowerCase().indexOf(term.toLocaleLowerCase());
  const start = Math.max(0, (idx < 0 ? 0 : idx) - 38);
  const body = clean.slice(start, start + 115);
  return (start ? '…' : '') + body + (start + 115 < clean.length ? '…' : '');
}

export interface SearchMessagesOutput {
  matches: SearchMatchItem[];
  removedTotal: number;
  unclosedTotal: number;
}

export function searchChatMessages(
  query: string,
  mode: 'phrase' | 'terms',
  blockedTagNames: string[],
): SearchMessagesOutput {
  const q = query.trim();
  if (!q) return { matches: [], removedTotal: 0, unclosedTotal: 0 };

  const messages = getChatMessages('0-{{lastMessageId}}');
  if (!Array.isArray(messages)) {
    throw new Error('读取的聊天记录格式不正确');
  }

  const terms = q
    .split(/\s+/)
    .filter(Boolean)
    .map(t => t.toLocaleLowerCase());
  const phrase = q.toLocaleLowerCase();
  const matches: SearchMatchItem[] = [];
  let removedTotal = 0;
  let unclosedTotal = 0;

  for (const m of messages) {
    const id = Number(m.message_id);
    if (!Number.isSafeInteger(id) || id < 0) continue;
    const original = String(m.message || '');
    const parsed = stripBlocksDetailed(original, blockedTagNames);
    const shown = parsed.text;
    const lower = shown.toLocaleLowerCase();
    removedTotal += parsed.removed;
    unclosedTotal += parsed.unclosed;
    const found =
      mode === 'phrase' ? lower.includes(phrase) : terms.every(term => lower.includes(term));
    if (found) {
      matches.push({
        id,
        role: m.role,
        original,
        filtered: shown,
        preview: makeSearchSnippet(shown, mode === 'phrase' ? q : terms[0]),
      });
    }
  }

  return { matches, removedTotal, unclosedTotal };
}

export interface SearchMode {
  mode?: 'content' | 'thought' | 'all' | 'phrase' | 'terms';
  includeHidden?: boolean;
}

function stripThoughtBlocks(text: string): string {
  return String(text ?? '').replace(/<thought>[\s\S]*?<\/thought>/gi, '');
}

/**
 * 供 UI 使用的楼层搜索入口，返回带 id / role / content 的结果列表。
 * mode:
 *  - content: 仅正文（剔除 thought 区与屏蔽标签）
 *  - thought: 仅内心独白（thought 区）
 *  - all:     全部文本
 */
export function searchChatFloors(query: string, options: SearchMode = {}): SearchMatchItem[] {
  const q = String(query || '').trim();
  if (!q) return [];

  const mode = options.mode || 'content';
  const includeHidden = !!options.includeHidden;

  let messages: ChatMessage[] = [];
  try {
    messages = getChatMessages('0-{{lastMessageId}}') || [];
  } catch {
    return [];
  }
  if (!Array.isArray(messages)) return [];

  const terms = q.split(/\s+/).filter(Boolean).map(t => t.toLocaleLowerCase());
  const isRegex = q.length > 2 && q.startsWith('/') && /\/[a-z]*$/i.test(q);
  let regex: RegExp | null = null;
  if (isRegex) {
    const last = q.lastIndexOf('/');
    if (last > 0) {
      try {
        regex = new RegExp(q.slice(1, last), q.slice(last + 1).replace(/g/g, '') || 'i');
      } catch {
        regex = null;
      }
    }
  }

  const blockedTagNames: string[] = [];
  const results: SearchMatchItem[] = [];

  for (const m of messages) {
    if (!includeHidden && (m as any).is_hidden) continue;
    const id = Number(m?.message_id);
    if (!Number.isSafeInteger(id) || id < 0) continue;

    const original = String(m?.message || '');
    const withoutBlocks = stripBlocksDetailed(original, blockedTagNames).text;
    const thoughtMatches = withoutBlocks.match(/<thought>[\s\S]*?<\/thought>/gi) || [];
    const thoughtText = thoughtMatches.join('\n').replace(/<\/?thought>/gi, '');
    const contentText = stripThoughtBlocks(withoutBlocks);

    const haystack =
      mode === 'thought' ? thoughtText : mode === 'all' ? withoutBlocks : contentText;

    if (!haystack) continue;

    const lower = haystack.toLocaleLowerCase();
    const found = regex
      ? regex.test(haystack)
      : terms.length
        ? terms.every(t => lower.includes(t))
        : false;
    if (!found) continue;

    results.push({
      id,
      role: (m?.role as any) || 'assistant',
      original,
      filtered: haystack,
      preview: makeSearchSnippet(haystack, regex ? q : terms[0] || q),
      content: makeSearchSnippet(haystack, regex ? q : terms[0] || q),
    } as SearchMatchItem & { content: string });
  }

  return results;
}
