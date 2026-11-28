import { HIDDEN_RANGE_ATTR } from '../types';
import type { FloorStats, RangeBounds, ViewportAnchor } from '../types';
import { clampNumber, compressRanges } from './utils';
import { getHostDocument, getHostWindow } from './host';
import { resolveTavernApi } from './tavern-api';

const locateTimers = new Set<number>();
let locateToken = 0;

export function getChatContainer(): HTMLElement | null {
  return getHostDocument().querySelector('#chat');
}

export function getMesIdFromElement(el: Element | null): number | null {
  if (!el) return null;
  const raw = el.getAttribute('mesid') ?? el.getAttribute('data-message-id');
  if (raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function findMessageElement(id: number): HTMLElement | null {
  const chat = getChatContainer();
  if (!chat) return null;
  return chat.querySelector(`.mes[mesid="${id}"],[mesid="${id}"],[data-message-id="${id}"]`);
}

export function cancelLocateCalibration(): void {
  locateToken++;
  for (const tid of locateTimers) getHostWindow().clearTimeout(tid);
  locateTimers.clear();
}

export function instantLocate(el: HTMLElement | null, offsetFromTop = 12): boolean {
  const chat = getChatContainer();
  if (!chat || !el?.isConnected) return false;
  const chatRect = chat.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  if (rect.height === 0 && rect.width === 0) return false;
  const target = Math.max(0, chat.scrollTop + rect.top - chatRect.top - offsetFromTop);
  const old = chat.style.scrollBehavior;
  const oldDoc = getHostDocument().documentElement.style.scrollBehavior;
  chat.style.scrollBehavior = 'auto';
  getHostDocument().documentElement.style.scrollBehavior = 'auto';
  try {
    $(chat).stop(true, true);
  } catch {
    // ignore
  }
  chat.scrollTop = target;
  chat.style.scrollBehavior = old;
  getHostDocument().documentElement.style.scrollBehavior = oldDoc;
  return true;
}

export function stabilizedLocate(floorId: number, offsetFromTop = 12): void {
  cancelLocateCalibration();
  const token = locateToken;
  const alignOnce = (): boolean => {
    if (token !== locateToken) return false;
    const chat = getChatContainer();
    const el = findMessageElement(floorId);
    if (!chat || !el?.isConnected) return false;
    const chatRect = chat.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    if (rect.height === 0 && rect.width === 0) return false;
    const delta = rect.top - chatRect.top - offsetFromTop;
    if (Math.abs(delta) > 3) {
      const target = Math.max(0, chat.scrollTop + delta);
      const old = chat.style.scrollBehavior;
      const oldDoc = getHostDocument().documentElement.style.scrollBehavior;
      chat.style.scrollBehavior = 'auto';
      getHostDocument().documentElement.style.scrollBehavior = 'auto';
      try {
        $(chat).stop(true, true);
      } catch {
        // ignore
      }
      chat.scrollTop = target;
      chat.style.scrollBehavior = old;
      getHostDocument().documentElement.style.scrollBehavior = oldDoc;
    }
    return true;
  };
  instantLocate(findMessageElement(floorId), offsetFromTop);
  getHostWindow().requestAnimationFrame(() => alignOnce());
  for (const ms of [60, 180, 400, 750]) {
    const tid = getHostWindow().setTimeout(() => {
      locateTimers.delete(tid);
      alignOnce();
    }, ms);
    locateTimers.add(tid);
  }
}

export function stabilizedLocateLatest(latestId: number | null): void {
  cancelLocateCalibration();
  const token = locateToken;
  const alignLatest = (): void => {
    if (token !== locateToken) return;
    const chat = getChatContainer();
    if (!chat) return;
    const el = latestId !== null && Number.isSafeInteger(latestId) ? findMessageElement(latestId) : null;
    if (el?.isConnected) {
      const chatRect = chat.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 || rect.width > 0) {
        const old = chat.style.scrollBehavior;
        const oldDoc = getHostDocument().documentElement.style.scrollBehavior;
        chat.style.scrollBehavior = 'auto';
        getHostDocument().documentElement.style.scrollBehavior = 'auto';
        try {
          $(chat).stop(true, true);
        } catch {
          // ignore
        }
        if (rect.height <= chatRect.height - 16) {
          chat.scrollTop = Math.max(0, chat.scrollHeight - chat.clientHeight);
        } else {
          chat.scrollTop = Math.max(0, chat.scrollTop + rect.top - chatRect.top - 12);
        }
        chat.style.scrollBehavior = old;
        getHostDocument().documentElement.style.scrollBehavior = oldDoc;
        return;
      }
    }
    chat.scrollTop = Math.max(0, chat.scrollHeight - chat.clientHeight);
  };
  alignLatest();
  getHostWindow().requestAnimationFrame(() => alignLatest());
  for (const ms of [80, 220, 450, 800]) {
    const tid = getHostWindow().setTimeout(() => {
      locateTimers.delete(tid);
      alignLatest();
    }, ms);
    locateTimers.add(tid);
  }
}

export async function waitForFloorInDom(floorId: number, timeoutMs = 1500): Promise<HTMLElement | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const el = findMessageElement(floorId);
    if (el?.isConnected) return el;
    await new Promise(r => getHostWindow().setTimeout(r, 45));
  }
  return findMessageElement(floorId);
}

export async function waitForChatDomSettled(targetId: number | null, maxWaitMs = 1200): Promise<void> {
  await new Promise<void>(r => getHostWindow().requestAnimationFrame(() => getHostWindow().requestAnimationFrame(() => r())));
  await new Promise(r => getHostWindow().setTimeout(r, 80));
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const chat = getChatContainer();
    if (chat?.querySelector('.mes')) {
      const msgs = getChatMessages('0-{{lastMessageId}}');
      const maxId = Array.isArray(msgs) && msgs.length ? Math.max(...msgs.map(m => Number(m.message_id)).filter(Number.isSafeInteger)) : -1;
      if (targetId === null || findMessageElement(targetId) || (maxId >= 0 && maxId - targetId > 18)) return;
    }
    await new Promise(r => getHostWindow().setTimeout(r, 50));
  }
}

export function readLastMessageId(): number {
  try {
    const msgs = getChatMessages('0-{{lastMessageId}}');
    if (Array.isArray(msgs) && msgs.length) {
      const maxFromApi = msgs.reduce((acc, m) => {
        const id = Number(m?.message_id);
        return Number.isSafeInteger(id) ? Math.max(acc, id) : acc;
      }, -1);
      if (maxFromApi >= 0) return maxFromApi;
    }
  } catch {
    // fallback
  }
  try {
    const n = getLastMessageId();
    if (Number.isInteger(n)) return n;
  } catch {
    // fallback
  }
  const chat = getChatContainer();
  let max = -1;
  chat?.querySelectorAll('.mes[mesid]').forEach(el => {
    const n = Number(el.getAttribute('mesid'));
    if (Number.isInteger(n)) max = Math.max(max, n);
  });
  return max;
}

export function computeChatFloorStats(): FloorStats {
  try {
    const msgs = readAllChatMessagesSafe();
    if (!msgs.length) {
      return { available: false, total: 0, shown: 0, hidden: 0, hiddenRanges: [], shownRanges: [], latestId: -1 };
    }
    const shownIds: number[] = [];
    const hiddenIds: number[] = [];
    for (const m of msgs) {
      const mid = Number(m?.message_id);
      if (!Number.isSafeInteger(mid) || mid < 0) continue;
      if (m.is_hidden) hiddenIds.push(mid);
      else shownIds.push(mid);
    }
    const latestId = shownIds.length || hiddenIds.length ? Math.max(...shownIds, ...hiddenIds) : -1;
    return {
      available: true,
      total: shownIds.length + hiddenIds.length,
      shown: shownIds.length,
      hidden: hiddenIds.length,
      hiddenRanges: compressRanges(hiddenIds),
      shownRanges: compressRanges(shownIds),
      latestId,
    };
  } catch {
    return { available: false, total: 0, shown: 0, hidden: 0, hiddenRanges: [], shownRanges: [], latestId: -1 };
  }
}

export function applyRangeVisibilityToDom(activeRange: RangeBounds | null): void {
  const chat = getChatContainer();
  if (!chat) return;
  const allMes = chat.querySelectorAll<HTMLElement>('.mes');
  if (!activeRange) {
    allMes.forEach(el => {
      if (el.hasAttribute(HIDDEN_RANGE_ATTR)) {
        el.removeAttribute(HIDDEN_RANGE_ATTR);
        el.style.removeProperty('display');
      }
    });
    return;
  }
  allMes.forEach(el => {
    const mid = getMesIdFromElement(el);
    const inRange = mid !== null && mid >= activeRange.start && mid <= activeRange.end;
    if (inRange) {
      if (el.hasAttribute(HIDDEN_RANGE_ATTR)) {
        el.removeAttribute(HIDDEN_RANGE_ATTR);
        el.style.removeProperty('display');
      }
    } else {
      el.setAttribute(HIDDEN_RANGE_ATTR, '1');
      el.style.setProperty('display', 'none', 'important');
    }
  });
}

export function captureViewportAnchor(activeRange: RangeBounds | null, rangeLabel: string): ViewportAnchor {
  const chat = getChatContainer();
  if (!chat) return { origFloorId: null, offsetTop: 12, atBottom: true, rangeSnap: null };
  const chatRect = chat.getBoundingClientRect();
  const atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 48;
  const rangeSnap = activeRange ? { start: activeRange.start, end: activeRange.end, label: rangeLabel } : null;
  const allMes = chat.querySelectorAll<HTMLElement>('.mes');
  let best: ViewportAnchor | null = null;

  for (const el of allMes) {
    if (el.hasAttribute(HIDDEN_RANGE_ATTR)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 && rect.width <= 0) continue;
    if (rect.bottom <= chatRect.top + 4) continue;
    if (rect.top >= chatRect.bottom - 4) break;
    const id = getMesIdFromElement(el);
    if (id === null) continue;
    best = { origFloorId: id, offsetTop: Math.round(rect.top - chatRect.top), atBottom, rangeSnap };
    break;
  }

  if (!best) {
    for (let i = allMes.length - 1; i >= 0; i--) {
      const el = allMes[i];
      if (el.hasAttribute(HIDDEN_RANGE_ATTR)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 && rect.width <= 0) continue;
      const id = getMesIdFromElement(el);
      if (id !== null) {
        best = { origFloorId: id, offsetTop: 12, atBottom, rangeSnap };
        break;
      }
    }
  }

  return best || { origFloorId: null, offsetTop: 12, atBottom, rangeSnap };
}

export function computeProtectedFloorSet(
  msgs: ChatMessage[],
  keepZero: boolean,
  keepLatestN: boolean,
  latestN: number,
): Set<number> {
  const protectedIds = new Set<number>();
  const validIds = msgs
    .map(m => Number(m?.message_id))
    .filter(n => Number.isSafeInteger(n) && n >= 0)
    .sort((a, b) => a - b);
  if (!validIds.length) return protectedIds;
  if (keepZero && validIds.includes(0)) protectedIds.add(0);
  if (keepLatestN && latestN > 0) {
    for (const id of validIds.slice(-clampNumber(latestN, 1, 999))) {
      protectedIds.add(id);
    }
  }
  return protectedIds;
}

export function readAllChatMessagesSafe(): ChatMessage[] {
  try {
    const msgs = getChatMessages('0-{{lastMessageId}}');
    if (Array.isArray(msgs)) return msgs;
  } catch {
    /* 某些酒馆助手版本没有全局 getChatMessages，下面走命名空间兜底 */
  }
  try {
    const fn = resolveTavernApi('getChatMessages');
    if (fn) {
      const msgs = fn('0-{{lastMessageId}}');
      if (Array.isArray(msgs)) return msgs;
    }
  } catch {
    /* ignore */
  }
  return [];
}

export function updateMaxFloorInfo(): number {
  return readLastMessageId();
}

export function stabilizedLocateFloor(floorId: number, offsetFromTop = 12): void {
  stabilizedLocate(floorId, offsetFromTop);
}
