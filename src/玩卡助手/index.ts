import assistantCss from './style.css?raw';
import panelCss from './panel.css?raw';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { useSettingsStore } from './stores/settings';
import { useRuntimeStore } from './stores/runtime';
import { updateMaxFloorInfo, readAllChatMessagesSafe, applyRangeVisibilityToDom, isApplyingRange } from './core/floor';
import { getHostDocument, getHostWindow, hasHostChat, hostCreate } from './core/host';
import { installErrorHooks, reportError, showDiagnostic, showToast } from './core/diag';
import { installMissingTavernApis } from './core/tavern-api';

let vueApp: any = null;
let mountEl: HTMLElement | null = null;
let wandObserver: MutationObserver | null = null;
let wandTimer: number | null = null;
let outsideHandlerInstalled = false;

const STYLE_ID = 'rain-card-assistant-style';
const APP_ID = 'rain-card-assistant-app';
const WAND_ID = 'rain-floor-jump-wand-item';
const WAND_MARK = 'v2';

/**
 * ⚠️ 核心：酒馆助手脚本运行在 iframe 沙箱里，但组件被挂载到 window.parent（宿主酒馆页面）。
 * webpack 的 style-loader / vue-style-loader 只会把 <style> 注入 iframe 自己的 head，
 * 对宿主文档里的组件完全无效 —— 这就是“面板只有左下角一点点样式、背景全透明”的原因。
 * 因此这里把编译后的 CSS 文本手动注入宿主 <head>（与原版脚本 line 252-255 的做法一致）。
 */
function injectHostStyles() {
  const doc = getHostDocument();
  if (!doc) return 0;

  const cssText = [assistantCss, panelCss]
    .map(item => (typeof item === 'string' ? item : String(item ?? '')))
    .filter(Boolean)
    .join('\n');
  const css = cssText;
  if (!css) {
    console.warn('[玩卡助手] 样式文本为空，样式可能无法生效');
    return 0;
  }

  let styleEl = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = STYLE_ID;
    (doc.head || doc.documentElement).appendChild(styleEl);
  }
  if (styleEl.textContent !== css) {
    styleEl.textContent = css;
  }
  return css.length;
}

function getExtensionsMenu(): HTMLElement | null {
  const doc = getHostDocument();
  return (
    (doc.getElementById('extensionsMenu') as HTMLElement | null) ||
    (doc.getElementById('extensions_menu') as HTMLElement | null) ||
    (doc.querySelector('.extensions_menu') as HTMLElement | null)
  );
}

/**
 * 原版脚本会先收起魔法棒菜单再开面板。
 * 不收起的话，菜单本身会盖住右上面板区域（手机上几乎全屏），
 * 看起来就是“点了魔法棒没有任何反应”。
 */
function collapseExtensionsMenu() {
  const win = getHostWindow() as any;
  const menu = getExtensionsMenu();
  if (!menu) return;
  try {
    const jq = win.jQuery;
    if (jq && typeof jq === 'function') {
      const $m = jq(menu);
      if ($m.is(':visible')) $m.hide();
    }
  } catch {
    /* ignore */
  }
  menu.style.display = 'none';
  menu.classList?.remove?.('open', 'show', 'active');
}

function setupWandMenuItem(runtime: ReturnType<typeof useRuntimeStore>) {
  const doc = getHostDocument();
  const win = getHostWindow();

  const openPanel = () => {
    collapseExtensionsMenu();
    // 等菜单收起一帧再显示面板，避免视觉上被菜单闪一下
    win.setTimeout(() => runtime.setPanelOpen(true), 0);
  };

  const installWand = () => {
    const menu = getExtensionsMenu();
    if (!menu) return;

    let item = doc.getElementById(WAND_ID) as HTMLElement | null;
    // 旧版本（或旧脚本）留下的节点没有我们的标记 —— 直接重建，否则点击事件挂不上
    if (item && item.dataset.rainCard !== WAND_MARK) {
      item.remove();
      item = null;
    }

    if (!item) {
      item = hostCreate('div');
      item.id = WAND_ID;
      item.dataset.rainCard = WAND_MARK;
      item.className = 'list-group-item flex-container flexGap5 interactable';
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.title = '玩卡助手';
      item.innerHTML =
        '<div class="fa-fw fa-solid fa-wand-sparkles extensionsMenuExtensionButton"></div><span>玩卡助手</span>';
      item.style.cursor = 'pointer';

      const activate = (e: Event) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        (e as any).stopImmediatePropagation?.();
        openPanel();
      };
      item.addEventListener('click', activate, true);
      item.addEventListener('touchend', activate as any, { passive: false, capture: true });
      item.addEventListener('keydown', e => {
        const key = (e as KeyboardEvent).key;
        if (key === 'Enter' || key === ' ') activate(e);
      });

      menu.appendChild(item);
    } else if (item.parentElement !== menu) {
      menu.appendChild(item);
    }
  };

  // 立即尝试 + 定时兜底（酒馆菜单可能是延迟渲染的）
  installWand();
  wandTimer = win.setInterval(installWand, 1500);

  try {
    wandObserver = new MutationObserver(() => installWand());
    wandObserver.observe(doc.body, { childList: true, subtree: true });
  } catch {
    /* ignore */
  }

  // 点击魔法棒按钮时立刻补一次
  const wandBtn =
    (doc.getElementById('extensionsMenuButton') as HTMLElement | null) ||
    (doc.querySelector('#extensionsMenuButton, .extensionsMenuButton') as HTMLElement | null);
  if (wandBtn) {
    wandBtn.addEventListener('click', () => win.setTimeout(installWand, 0), true);
  }

  // 页面卸载时清掉监听，避免脚本重载后堆叠多个定时器
  win.addEventListener('pagehide', () => {
    if (wandTimer !== null) win.clearInterval(wandTimer);
    wandObserver?.disconnect();
  });
}

/** 点击面板外部关闭面板（与原版一致，手机上很重要） */
function setupOutsideClose(runtime: ReturnType<typeof useRuntimeStore>) {
  if (outsideHandlerInstalled) return;
  outsideHandlerInstalled = true;

  const doc = getHostDocument();
  doc.addEventListener(
    'pointerdown',
    e => {
      if (!runtime.isPanelOpen) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const root = doc.getElementById(APP_ID);
      if (root && root.contains(target)) return;
      // 弹窗 teleport 到了 body，不在 #rain-card-assistant-app 里，
      // 必须单独放行，否则点弹窗里任何东西都会被当成“点外部”，把面板关掉并清空输入
      if (target.closest?.('.rfj-modal-host, .rfj-modal-backdrop, .rfj-res-backdrop')) return;
      // 弹窗开着的时候不要因为点击而关面板
      if (runtime.isSummaryModalOpen || runtime.isResultModalOpen) return;
      if (
        target.closest?.(
          `#${WAND_ID}, #extensionsMenuButton, .extensionsMenuButton, #extensionsMenu, #extensions_menu, .extensions_menu`,
        )
      ) {
        return;
      }
      runtime.setPanelOpen(false);
    },
    true,
  );
}

function syncFloorState(runtime: ReturnType<typeof useRuntimeStore>) {
  const msgs = readAllChatMessagesSafe();
  runtime.maxFloorId = msgs.length ? msgs.length - 1 : 0;
  updateMaxFloorInfo();
}

/**
 * 启动后自检：把“样式是否注入 / 悬浮球是否存在且可见”这些关键信息
 * 直接画到宿主页面上，方便在手机上看不到 console 时排查。
 */
function selfCheck(settings: ReturnType<typeof useSettingsStore>) {
  const doc = getHostDocument();
  const win = getHostWindow() as any;
  const issues: string[] = [];

  const app = doc.getElementById(APP_ID);
  if (!app) issues.push('挂载点 #rain-card-assistant-app 不存在');
  else if (!app.childElementCount) issues.push('Vue 未渲染任何节点');

  const styleEl = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) issues.push('样式节点不存在（CSS 未注入宿主 head）');
  else if ((styleEl.textContent || '').length < 1000) {
    issues.push(`样式内容异常（${(styleEl.textContent || '').length} 字符）`);
  }

  const ball = doc.querySelector(`#${APP_ID} .rfj-ball`) as HTMLElement | null;
  const rootEl = doc.querySelector(`#${APP_ID} .rain-card-assistant-root`) as HTMLElement | null;
  if (!rootEl) {
    issues.push('面板根节点不存在');
  } else {
    try {
      if (win.getComputedStyle(rootEl).position !== 'fixed') {
        issues.push('面板根节点未定位（position 不是 fixed），panel.css 可能没注入');
      }
    } catch {
      /* ignore */
    }
  }

  if (settings.data.hideFloatingBall) {
    // 悬浮球被用户主动隐藏，不算异常
  } else if (!ball) {
    issues.push('悬浮球节点不存在');
  } else {
    try {
      const cs = win.getComputedStyle(ball);
      if (cs.display === 'none' || cs.visibility === 'hidden') {
        issues.push(`悬浮球不可见（display=${cs.display}, visibility=${cs.visibility}）`);
      }
      const rect = ball.getBoundingClientRect();
      // 只在能测量到真实尺寸时才判断（某些环境没有布局引擎，量出来全是 0）
      if (rect.width > 0 && rect.height > 0) {
        if (rect.width < 10 || rect.height < 10) {
          issues.push(`悬浮球尺寸异常（${Math.round(rect.width)}×${Math.round(rect.height)}）`);
        }
        if (rect.bottom < 0 || rect.top > win.innerHeight || rect.right < 0 || rect.left > win.innerWidth) {
          issues.push(`悬浮球在视口外（x=${Math.round(rect.left)}, y=${Math.round(rect.top)}）`);
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (issues.length) {
    showDiagnostic(
      [
        '❌ 玩卡助手自检未通过',
        ...issues,
        '',
        `样式长度: ${(styleEl?.textContent || '').length}`,
        `ballPosition: ${JSON.stringify(settings.data.ballPosition)}`,
        `视口: ${win.innerWidth}×${win.innerHeight}`,
      ],
      true,
    );
  } else {
    showToast('✅ 玩卡助手已就绪');
    console.info('[玩卡助手] 自检通过');
  }
}

function main() {
  if (mountEl) return;
  // 若宿主聊天页面尚未就绪，稍后重试
  if (!hasHostChat()) {
    console.warn('[玩卡助手] 宿主酒馆聊天页面尚未就绪，300ms 后重试挂载');
    setTimeout(main, 300);
    return;
  }

  // 0-a. 最早期补齐酒馆助手 API 全局。
  // 用 import() URL 方式加载时，脚本可能运行在宿主主窗口而非沙箱 iframe，
  // 此时 getChatMessages / slash 等全局并不存在，裸调用会抛 "xxx is not defined"。
  try {
    const installed = installMissingTavernApis();
    if (installed.length) {
      console.info(`[玩卡助手] 已补齐酒馆助手 API：${installed.join(', ')}`);
    }
  } catch (err) {
    console.warn('[玩卡助手] 补齐酒馆助手 API 失败:', err);
  }

  const doc = getHostDocument();
  const win = getHostWindow();

  // 0. 先把样式注入宿主 <head>（必须在挂载前，避免闪烁）
  const cssLength = injectHostStyles();

  // 清理上一次（脚本重载 / 旧版本）留下的挂载点，避免出现两份 UI
  doc.getElementById(APP_ID)?.remove();
  // 弹窗是 Teleport 到 body 的独立容器，不会随挂载点一起消失，
  // 不清理的话每次热重载都会多留一份（多份 modal 叠加、状态互相干扰）
  doc.querySelectorAll('.rfj-modal-host').forEach(el => el.remove());
  // 顺便清理旧版脚本（玩卡助手js版）残留的面板/样式，避免新旧两套界面同时存在
  ['rain-floor-jump-v1', 'rain-floor-jump-v1-style'].forEach(id => doc.getElementById(id)?.remove());

  mountEl = doc.createElement('div');
  mountEl.id = APP_ID;
  doc.body.appendChild(mountEl);

  const pinia = createPinia();
  vueApp = createApp(App);
  vueApp.config.errorHandler = (err: unknown, _instance: any, info: string) => {
    reportError(`Vue 运行时错误（${info}）`, err);
  };
  vueApp.use(pinia);
  vueApp.mount(mountEl);

  const settings = useSettingsStore();
  const runtime = useRuntimeStore();

  // 1. 初始化设置（loadInitialSettings 已在 store 构造时完成）
  settings.init?.();
  // 把可能存在的老坐标（旧版脚本按宿主视口记录）夹回可视区，避免悬浮球跑到屏幕外
  settings.clampBallIntoView?.();

  // 2. 注册酒馆助手原生脚本库按钮
  try {
    (globalThis as any).appendInexistentScriptButtons?.([
      {
        name: '🧭 玩卡助手',
        visible: true,
        action: () => {
          runtime.togglePanel();
        },
      },
    ]);
  } catch (err) {
    console.warn('[玩卡助手] 注册酒馆按钮异常:', err);
  }

  // 3. 安装魔法棒菜单
  setupWandMenuItem(runtime);

  // 4. 点击外部关闭面板
  setupOutsideClose(runtime);

  // 5. 监听酒馆聊天事件更新楼层状态
  syncFloorState(runtime);
  // 区间过滤：酒馆重绘/分页加载后自动重新应用（挂在 body 上，聊天容器被重建也不会失效）
  try {
    let rafPending = false;
    const mo = new MutationObserver(() => {
      if (!runtime.activeRange || isApplyingRange() || rafPending) return;
      rafPending = true;
      win.requestAnimationFrame(() => {
        rafPending = false;
        if (runtime.activeRange && !isApplyingRange()) {
          applyRangeVisibilityToDom(runtime.activeRange);
        }
      });
    });
    mo.observe(doc.body, { childList: true, subtree: true });
  } catch {
    /* ignore */
  }
  try {
    const es = (win as any).eventSource;
    const evt = (win as any).event_types;
    es?.on?.(evt?.CHAT_CHANGED, () => syncFloorState(runtime));
    es?.on?.(evt?.CHARACTER_MESSAGE_RENDERED, () => syncFloorState(runtime));
    es?.on?.(evt?.USER_MESSAGE_RENDERED, () => syncFloorState(runtime));
  } catch {
    /* fallback */
  }

  // 6. 自检（延迟一帧，等 Vue 渲染完成）
  installErrorHooks();
  win.setTimeout(() => {
    try {
      selfCheck(settings);
    } catch (err) {
      reportError('自检异常', err);
    }
  }, 800);

  console.info(`[玩卡助手] 加载完成（样式 ${cssLength} 字符）`);
}

try {
  main();
} catch (err) {
  reportError('初始化失败', err);
}