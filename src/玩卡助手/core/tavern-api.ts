/**
 * 酒馆助手 API 解析器。
 *
 * 不同版本的酒馆助手把 API 放在不同位置：
 *   1. 直接挂在脚本 iframe 的全局上（globalThis.setChatMessages）
 *   2. 挂在宿主页面的 window 上（window.setChatMessages）
 *   3. 收进命名空间（TavernHelper.setChatMessages）
 * 原版脚本用 pickApi() 做了同样的兜底，这里照搬，避免某个版本下
 * “隐藏/显示楼层点了没反应”。
 */
import { getHostWindow } from './host';

type AnyFn = (...args: any[]) => any;

const cache = new Map<string, AnyFn>();

export function resolveTavernApi(name: string): AnyFn | null {
  const cached = cache.get(name);
  if (cached) return cached;

  const scopes: any[] = [];
  try {
    scopes.push(globalThis);
  } catch {
    /* ignore */
  }
  try {
    scopes.push(getHostWindow());
  } catch {
    /* ignore */
  }

  for (const scope of scopes) {
    try {
      const fn = scope?.[name];
      if (typeof fn === 'function') {
        const bound = fn.bind(scope);
        cache.set(name, bound);
        return bound;
      }
    } catch {
      /* ignore */
    }
  }
  for (const scope of scopes) {
    try {
      const ns = scope?.TavernHelper;
      const fn = ns?.[name];
      if (typeof fn === 'function') {
        const bound = fn.bind(ns);
        cache.set(name, bound);
        return bound;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** 调用酒馆助手 API 并等待可能的 Promise；找不到 API 时抛出明确错误 */
export async function callTavernApi<T = any>(name: string, ...args: any[]): Promise<T> {
  const fn = resolveTavernApi(name);
  if (!fn) throw new Error(`酒馆助手接口 ${name} 不可用`);
  const res = fn(...args);
  return res && typeof res.then === 'function' ? await res : (res as T);
}

/**
 * 需要保证存在于脚本作用域的酒馆助手 API。
 * 全部取自本仓库实际调用点（getChatMessages / 世界书 / slash ...）。
 */
const SHIM_API_NAMES = [
  'getChatMessages',
  'getLastMessageId',
  'setChatMessages',
  'createChatMessages',
  'deleteChatMessages',
  'formatAsTavernRegexedString',
  'getGlobalWorldbookNames',
  'getCharWorldbookNames',
  'getChatWorldbookName',
  'getWorldbook',
  'slash',
  'stopGeneration',
];

/**
 * 把缺失的酒馆助手 API 补齐到当前作用域。
 *
 * 为什么需要：脚本用 `import()` URL 方式加载时，代码可能运行在宿主主窗口而不是
 * 酒馆助手的沙箱 iframe 里。此时 `getChatMessages` 这类“全局函数”并不存在
 * （实测主窗口 `typeof window.getChatMessages === "undefined"`，但 `TavernHelper`
 * 命名空间在），裸调用就会抛 `xxx is not defined`。
 *
 * 这里在启动最早期做一次桥接：缺失的函数从 TavernHelper 命名空间 / 宿主 window 取回，
 * 挂到 globalThis，后续所有裸调用即可正常工作，无需在每个调用点写 try/catch。
 *
 * @returns 实际补上的 API 名称，便于自检日志
 */
export function installMissingTavernApis(names: string[] = SHIM_API_NAMES): string[] {
  const g = globalThis as any;
  const installed: string[] = [];
  for (const name of names) {
    try {
      if (typeof g[name] === 'function') continue;
      const fn = resolveTavernApi(name);
      if (!fn) continue;
      g[name] = fn;
      installed.push(name);
    } catch {
      /* ignore */
    }
  }
  return installed;
}