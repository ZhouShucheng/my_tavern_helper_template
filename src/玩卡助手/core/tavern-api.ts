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