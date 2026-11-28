import { HIDDEN_RANGE_ATTR } from '../types';
import type { FloorStats, RangeBounds, ViewportAnchor } from '../types';
import { clampNumber, compressRanges } from './utils';
import { getHostDocument, getHostWindow } from './host';
import { resolveTavernApi, callTavernApi } from './tavern-api';

const locateTimers = new Set<number>();
let locateToken = 0;
/** 自己正在改 display 时置位，避免 MutationObserver 自激 */
let applyingRange = false;
const RANGE_DISPLAY_BACKUP = 'data-rfj-range-display';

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

/**
 * 区间过滤：
 *   - 区间内：强制可见（会临时撤掉酒馆给隐藏楼层设的 display:none）
 *   - 区间外：display:none !important
 *   - 取消过滤：按备份还原每层的原始 display
 * 原值统一记在 data-rfj-range-display 上，避免把用户真正隐藏的楼层弄丢。
 */
export function applyRangeVisibilityToDom(activeRange: RangeBounds | null): void {
  const chat = getChatContainer();
  if (!chat) return;
  applyingRange = true;
  try {
    const allMes = chat.querySelectorAll<HTMLElement>('.mes');
    for (const el of allMes) {
      const backup = el.getAttribute(RANGE_DISPLAY_BACKUP);

      // 取消过滤：还原原始 display
      if (!activeRange) {
        el.removeAttribute(HIDDEN_RANGE_ATTR);
        if (backup !== null) {
          if (backup) el.style.setProperty('display', backup);
          else el.style.removeProperty('display');
          el.removeAttribute(RANGE_DISPLAY_BACKUP);
        }
        continue;
      }

      const mid = getMesIdFromElement(el);
      const inRange = mid !== null && mid >= activeRange.start && mid <= activeRange.end;

      if (inRange) {
        // 第一次碰到这一层时记录原始 display
        if (backup === null) {
          el.setAttribute(RANGE_DISPLAY_BACKUP, el.style.getPropertyValue('display') || '');
        }
        el.removeAttribute(HIDDEN_RANGE_ATTR);
        // 区间内一律可见（隐藏楼层也放开）
        if (el.style.getPropertyValue('display') === 'none') {
          el.style.removeProperty('display');
        }
      } else {
        if (backup === null) {
          el.setAttribute(RANGE_DISPLAY_BACKUP, el.style.getPropertyValue('display') || '');
        }
        el.setAttribute(HIDDEN_RANGE_ATTR, '1');
        el.style.setProperty('display', 'none', 'important');
      }
    }
  } finally {
    applyingRange = false;
  }
}

/** 自己是否正在改 display（给 MutationObserver 用，避免自激循环） */
export function isApplyingRange(): boolean {
  return applyingRange;
}

/**
 * 区间过滤 + 反复校准。
 * 酒馆在加载分页 / 重绘消息时会把 `.mes` 整个替换掉，
 * 只应用一次很容易被覆盖，所以这里持续校准几百毫秒。
 */
export function applyRangeVisibilityWithRetry(activeRange: RangeBounds | null, rounds = 6): void {
  const win = getHostWindow();
  applyRangeVisibilityToDom(activeRange);
  for (let i = 1; i <= rounds; i++) {
    win.setTimeout(() => applyRangeVisibilityToDom(activeRange), i * 120);
  }
}

/**
 * 确保目标楼层已经渲染在 DOM 里。
 * 酒馆是分页渲染的，跳远处的楼层时它可能还没加载 —— 用 `/chat-jump` 让酒馆去取。
 */
export async function ensureFloorLoaded(floorId: number, timeoutMs = 2500): Promise<HTMLElement | null> {
  if (!Number.isSafeInteger(floorId) || floorId < 0) return null;
  const existing = findMessageElement(floorId);
  if (existing?.isConnected && existing.getBoundingClientRect().height > 0) return existing;

  const slash = resolveTavernApi('triggerSlash');
  const askTavern = async () => {
    if (!slash) return;
    try {
      await slash(`/chat-jump ${floorId}`);
    } catch {
      /* ignore */
    }
  };

  await askTavern();
  await new Promise(r => getHostWindow().setTimeout(r, 60));
  let found = await waitForFloorInDom(floorId, timeoutMs);
  if (found?.isConnected) return found;

  // 再兜底一次：有些版本第一次 /chat-jump 只把分页指针挪过去，需要第二次才渲染
  await askTavern();
  await new Promise(r => getHostWindow().setTimeout(r, 150));
  found = await waitForFloorInDom(floorId, timeoutMs);
  return found?.isConnected ? found : null;
}

/** 把指定楼层真正设为「显示」（is_hidden=false），返回改动的楼层数 */
export async function revealFloors(ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const wanted = new Set(ids.filter(n => Number.isSafeInteger(n) && n >= 0));
  if (!wanted.size) return 0;
  const msgs = readAllChatMessagesSafe();
  const updates = msgs
    .filter(m => m.is_hidden && wanted.has(Number(m.message_id)))
    .map(m => ({ message_id: Number(m.message_id), is_hidden: false }));
  if (!updates.length) return 0;
  try {
    await callTavernApi('setChatMessages', updates, { refresh: 'all' });
  } catch {
    return 0;
  }
  return updates.length;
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
