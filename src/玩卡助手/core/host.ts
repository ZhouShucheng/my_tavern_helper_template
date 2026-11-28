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

/**
 * 酒馆「内容区」范围：#sheld
 *  - 顶部菜单栏（#top-bar）之下
 *  - 包含聊天区（#chat）和输入框区（#send_form）
 * 二级及更低级页面统一铺满这个范围（不是浏览器视口）。
 */
export interface TavernContentBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function getTavernContentBounds(pad = 0): TavernContentBounds {
  const doc = getHostDocument();
  const win = getHostWindow();
  const vw = win.innerWidth || 360;
  const vh = win.innerHeight || 640;

  const sheld = doc.getElementById('sheld');
  if (sheld) {
    const r = sheld.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return {
        left: Math.max(0, Math.round(r.left + pad)),
        top: Math.max(0, Math.round(r.top + pad)),
        width: Math.max(120, Math.round(r.width - pad * 2)),
        height: Math.max(160, Math.round(r.height - pad * 2)),
      };
    }
  }

  // 回落：顶部菜单栏下方 → 视口底部
  const topBar = doc.getElementById('top-bar') || doc.getElementById('top-settings-holder');
  const top = topBar ? topBar.getBoundingClientRect().bottom : 30;
  return {
    left: pad,
    top: Math.round(top + pad),
    width: Math.max(120, Math.round(vw - pad * 2)),
    height: Math.max(160, Math.round(vh - top - pad * 2)),
  };
}
