import { DEFAULT_SUMMARY_TAG } from '../types';
import { getHostDocument, getHostWindow } from './host';

export function clampNumber(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

export function normLF(text: unknown): string {
  return String(text ?? '').replace(/\r\n/g, '\n');
}

export function escapeRegExpStr(text: string): string {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizeTagName(raw: unknown): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^<\s*\/?\s*|\s*>$/g, '')
    .replace(/[^a-zA-Z0-9_:-]/g, '_')
    .replace(/^[^a-zA-Z_]+/, '');
  return cleaned || DEFAULT_SUMMARY_TAG;
}

export function makeDefaultPrompt(tag?: string): string {
  return `总结<${tag || DEFAULT_SUMMARY_TAG}> 里的内容。`;
}

export function applyTagToPrompt(
  rawPrompt: string,
  targetTag: string,
  extraKnownTag?: string,
): string {
  const safeTag = sanitizeTagName(targetTag);
  const base = String(rawPrompt || '').trim() || makeDefaultPrompt(safeTag);
  let text = base;
  const tagsToReplace = new Set<string>([DEFAULT_SUMMARY_TAG]);
  if (extraKnownTag) {
    tagsToReplace.add(sanitizeTagName(extraKnownTag));
  }
  for (const oldTag of tagsToReplace) {
    if (!oldTag || oldTag === safeTag) continue;
    const esc = escapeRegExpStr(oldTag);
    text = text
      .replace(new RegExp(`<\\s*${esc}\\s*>`, 'g'), `<${safeTag}>`)
      .replace(new RegExp(`<\\s*\\/\\s*${esc}\\s*>`, 'g'), `</${safeTag}>`)
      .replace(
        new RegExp(`(^|[^a-zA-Z0-9_:-])(${esc})(?=$|[^a-zA-Z0-9_:-])`, 'g'),
        (_, prefix: string) => `${prefix}${safeTag}`,
      );
  }
  return text;
}

export function compressRanges(ids: number[]): string[] {
  const sorted = [...new Set(ids.filter(n => Number.isSafeInteger(n) && n >= 0))].sort(
    (a, b) => a - b,
  );
  if (!sorted.length) return [];
  const out: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    out.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = cur;
    prev = cur;
  }
  out.push(start === prev ? `${start}` : `${start}-${prev}`);
  return out;
}

export type ParsedJumpOrRange =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'single'; id: number }
  | { kind: 'range'; start: number; end: number };

export function parseJumpOrRange(raw: string): ParsedJumpOrRange {
  const s = String(raw || '').trim();
  if (!s) return { kind: 'empty' };
  if (/^\d+$/.test(s)) return { kind: 'single', id: Number(s) };
  const match = s.match(/^(\d+)\s*(?:-|~|～|到|至)\s*(\d+)$/);
  if (match) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return { kind: 'invalid' };
    return { kind: 'range', start: Math.min(a, b), end: Math.max(a, b) };
  }
  return { kind: 'invalid' };
}

export type ParsedStrictRange =
  | { kind: 'empty' }
  | { kind: 'not_range' }
  | { kind: 'invalid' }
  | { kind: 'range'; start: number; end: number };

export function parseStrictlyRange(raw: string): ParsedStrictRange {
  const s = String(raw || '').trim();
  if (!s) return { kind: 'empty' };
  const match = s.match(/^(\d+)\s*(?:-|~|～|到|至)\s*(\d+)$/);
  if (!match) return { kind: 'not_range' };
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return { kind: 'invalid' };
  return { kind: 'range', start: Math.min(a, b), end: Math.max(a, b) };
}

export function getCurrentChatSignature(): string {
  try {
    const ctx = SillyTavern.getContext();
    if (ctx) {
      const charPart = ctx.groupId ? `g:${ctx.groupId}` : `c:${ctx.characterId ?? ctx.name2 ?? ''}`;
      const chatId = SillyTavern.getCurrentChatId?.() || ctx.chatId || '';
      if (chatId) return `${charPart}::${chatId}`;
      const firstSend =
        Array.isArray(ctx.chat) && ctx.chat[0] ? String((ctx.chat[0] as any).send_date || '') : '';
      return `${charPart}::${firstSend}`;
    }
  } catch {
    // ignore
  }
  try {
    const msgs = getChatMessages('0-{{lastMessageId}}');
    const firstMsg = Array.isArray(msgs) && msgs[0] ? String(msgs[0].message || '').slice(0, 32) : '';
    return `fallback::${firstMsg}`;
  } catch {
    return 'fallback::';
  }
}

export async function copyTextSafe(text: string): Promise<boolean> {
  const s = String(text ?? '');
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(s);
      return true;
    }
  } catch {
    // fallback
  }
  try {
    const hdoc = getHostDocument();
    const ta = hdoc.createElement('textarea');
    ta.value = s;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    hdoc.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = hdoc.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch {
    return false;
  }
}

/** 兼容旧引用：统一转发到 core/host 的实现 */
export { getHostWindow, getHostDocument };
