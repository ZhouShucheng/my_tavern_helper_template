/**
 * 酒馆助手的脚本运行在 iframe 沙箱中，
 * 真正的酒馆页面在 window.parent（或 window.top）。
 * 所有 DOM 操作必须指向宿主文档，否则元素会被插入到不可见的 iframe 中。
 */

let cachedDoc: Document | null = null;
let cachedWin: Window | null = null;

function pickHostWindow(): Window {
  try {
    if (window.parent && window.parent !== window) {
      const pdoc = window.parent.document;
      if (pdoc && pdoc.querySelector('#chat')) return window.parent;
    }
  } catch {
    /* 跨域时忽略 */
  }
  try {
    if (window.top && window.top !== window) {
      const tdoc = window.top.document;
      if (tdoc && tdoc.querySelector('#chat')) return window.top as Window;
    }
  } catch {
    /* 跨域时忽略 */
  }
  return window;
}

export function getHostWindow(): Window {
  if (!cachedWin) cachedWin = pickHostWindow();
  return cachedWin;
}

export function getHostDocument(): Document {
  if (cachedDoc && cachedDoc.body) return cachedDoc;
  cachedDoc = getHostWindow().document;
  return cachedDoc;
}

/** 强制重新解析宿主文档（用于 iframe 重载或聊天切换的场景） */
export function resetHostRefs(): void {
  cachedDoc = null;
  cachedWin = null;
}

/** 判断当前是否已找到真实的酒馆聊天页面 */
export function hasHostChat(): boolean {
  try {
    return !!getHostDocument().querySelector('#chat');
  } catch {
    return false;
  }
}

/** 在宿主文档中按 id 查找元素 */
export function hostGetById<T extends HTMLElement = HTMLElement>(id: string): T | null {
  try {
    return getHostDocument().getElementById(id) as T | null;
  } catch {
    return null;
  }
}

/** 在宿主文档中按选择器查找元素 */
export function hostQuery<T extends Element = Element>(selector: string): T | null {
  try {
    return getHostDocument().querySelector(selector) as T | null;
  } catch {
    return null;
  }
}

/** 在宿主文档中创建元素 */
export function hostCreate<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  return getHostDocument().createElement(tag);
}
