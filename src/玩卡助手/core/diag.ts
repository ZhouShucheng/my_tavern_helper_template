/**
 * 运行期自检 / 错误上报。
 *
 * 为什么需要：
 *   酒馆助手脚本运行在隐藏 iframe 里，用户手机上基本看不到 console，
 *   一旦挂载失败或样式没注入，表现就是“点了没反应”，完全无法排查。
 *   所以这里把关键状态直接画到宿主页面顶部，用户截个图就能定位问题。
 */
import { getHostDocument, getHostWindow } from './host';

const DIAG_ID = 'rain-card-assistant-diag';
const OK_ID = 'rain-card-assistant-toast';

function removeById(doc: Document, id: string) {
  doc.getElementById(id)?.remove();
}

/** 顶部居中浮层，纯内联样式，不依赖 Tailwind */
export function showDiagnostic(lines: string[], isError = false, autoHideMs = 0) {
  const doc = getHostDocument();
  const win = getHostWindow();
  const body = doc.body || doc.documentElement;
  if (!body) return;

  removeById(doc, DIAG_ID);

  const box = doc.createElement('div');
  box.id = DIAG_ID;
  box.style.cssText = [
    'position:fixed',
    'top:10px',
    'left:50%',
    'transform:translateX(-50%)',
    'max-width:92vw',
    'max-height:62vh',
    'overflow:auto',
    'z-index:2147483647',
    'background:rgba(15,23,42,0.97)',
    'color:#e2e8f0',
    `border:1px solid ${isError ? '#ef4444' : '#22c55e'}`,
    'border-radius:10px',
    'box-shadow:0 10px 30px rgba(0,0,0,0.55)',
    'padding:26px 12px 10px 12px',
    'font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
    'white-space:pre-wrap',
    'word-break:break-all',
    'text-align:left',
    'pointer-events:auto',
  ].join(';');
  box.textContent = lines.join('\n');

  const close = doc.createElement('div');
  close.textContent = '✕';
  close.style.cssText =
    'position:absolute;top:4px;right:8px;cursor:pointer;font-size:13px;line-height:1;padding:4px;color:#94a3b8';
  close.addEventListener('click', () => box.remove());
  box.appendChild(close);

  body.appendChild(box);

  if (autoHideMs > 0) {
    win.setTimeout(() => box.remove(), autoHideMs);
  }
}

/** 短提示，正常情况给个“已就绪”反馈 */
export function showToast(text: string, ms = 4000) {
  const doc = getHostDocument();
  const win = getHostWindow();
  const body = doc.body || doc.documentElement;
  if (!body) return;
  removeById(doc, OK_ID);

  const el = doc.createElement('div');
  el.id = OK_ID;
  el.textContent = text;
  el.style.cssText = [
    'position:fixed',
    'top:8px',
    'left:50%',
    'transform:translateX(-50%)',
    'z-index:2147483646',
    'background:rgba(15,23,42,0.9)',
    'color:#a5f3fc',
    'border:1px solid rgba(34,211,238,0.5)',
    'border-radius:999px',
    'padding:5px 12px',
    'font:12px/1.4 system-ui,sans-serif',
    'pointer-events:none',
    'transition:opacity .3s',
  ].join(';');
  body.appendChild(el);
  win.setTimeout(() => {
    el.style.opacity = '0';
    win.setTimeout(() => el.remove(), 400);
  }, ms);
}

/** 上报一个错误：console 里留全量堆栈，页面上留一行可截图的信息 */
export function reportError(scope: string, err: unknown) {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const stack = err instanceof Error && err.stack ? '\n' + err.stack.split('\n').slice(0, 6).join('\n') : '';
  console.error(`[玩卡助手] ${scope} 出错:`, err);
  showDiagnostic([`❌ 玩卡助手：${scope}`, msg + stack], true);
}

/** 安装全局错误钩子（iframe 内的），把错误画到宿主页面 */
export function installErrorHooks() {
  try {
    window.addEventListener('error', (e: any) => {
      reportError('脚本运行错误', e?.error ?? e?.message ?? 'unknown');
    });
    window.addEventListener('unhandledrejection', (e: any) => {
      reportError('未处理的 Promise 异常', e?.reason ?? 'unknown');
    });
  } catch {
    /* ignore */
  }
}
