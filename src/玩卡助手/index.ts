import assistantCss from './style.css?raw';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { useSettingsStore } from './stores/settings';
import { useRuntimeStore } from './stores/runtime';
import { updateMaxFloorInfo, readAllChatMessagesSafe } from './core/floor';
import { getHostDocument, getHostWindow, hasHostChat, hostCreate } from './core/host';

let vueApp: any = null;
let mountEl: HTMLElement | null = null;
let wandObserver: MutationObserver | null = null;
let wandTimer: number | null = null;

const STYLE_ID = 'rain-card-assistant-style';

/**
 * ⚠️ 核心：酒馆助手脚本运行在 iframe 沙箱里，但组件被挂载到 window.parent（宿主酒馆页面）。
 * webpack 的 style-loader / vue-style-loader 只会把 <style> 注入 iframe 自己的 head，
 * 对宿主文档里的组件完全无效 —— 这就是“面板只有左下角一点点样式、背景全透明”的原因。
 * 因此这里把编译后的 CSS 文本手动注入宿主 <head>（与原版脚本 line 252-255 的做法一致）。
 */
function injectHostStyles() {
  const doc = getHostDocument();
  if (!doc) return;

  const css = typeof assistantCss === 'string' ? assistantCss : String(assistantCss ?? '');
  if (!css) {
    console.warn('[玩卡助手] 样式文本为空，样式可能无法生效');
    return;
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
}

/**
 * 把 UI 挂载到宿主（酒馆主页面的）document 上，
 * 否则插入的元素会落在不可见的 iframe 里。
 */
function setupWandMenuItem(runtime: ReturnType<typeof useRuntimeStore>) {
  const wandId = 'rain-floor-jump-wand-item';
  const doc = getHostDocument();
  const win = getHostWindow();

  const getMenu = (): HTMLElement | null => {
    // 与原生玩卡助手保持一致：酒馆的扩展（魔法棒）菜单容器
    return (
      (doc.getElementById('extensionsMenu') as HTMLElement | null) ||
      (doc.getElementById('extensions_menu') as HTMLElement | null) ||
      (doc.querySelector('.extensions_menu') as HTMLElement | null)
    );
  };

  const installWand = () => {
    const menu = getMenu();
    if (!menu) return;

    let item = doc.getElementById(wandId) as HTMLElement | null;
    if (!item) {
      item = hostCreate('div');
      item.id = wandId;
      item.className = 'list-group-item flex-container flexGap5 interactable';
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.innerHTML =
        '<div class="fa-fw fa-solid fa-wand-sparkles extensionsMenuExtensionButton"></div><span>玩卡助手</span>';
      item.style.cursor = 'pointer';
      item.addEventListener(
        'click',
        e => {
          e.preventDefault?.();
          e.stopPropagation?.();
          runtime.setPanelOpen(true);
        },
        true,
      );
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
}

function syncFloorState(runtime: ReturnType<typeof useRuntimeStore>) {
  const msgs = readAllChatMessagesSafe();
  runtime.maxFloorId = msgs.length ? msgs.length - 1 : 0;
  updateMaxFloorInfo();
}

function main() {
  if (mountEl) return;

  // 若宿主聊天页面尚未就绪，稍后重试
  if (!hasHostChat()) {
    console.warn('[玩卡助手] 宿主酒馆聊天页面尚未就绪，300ms 后重试挂载');
    setTimeout(main, 300);
    return;
  }

  const doc = getHostDocument();
  const win = getHostWindow();

  // 0. 先把样式注入宿主 <head>（必须在挂载前，避免闪烁）
  injectHostStyles();

  mountEl = doc.createElement('div');
  mountEl.id = 'rain-card-assistant-app';
  doc.body.appendChild(mountEl);

  const pinia = createPinia();
  vueApp = createApp(App);
  vueApp.use(pinia);
  vueApp.mount(mountEl);

  const settings = useSettingsStore();
  const runtime = useRuntimeStore();

  // 1. 初始化设置（loadInitialSettings 已在 store 构造时完成）
  settings.init?.();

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

  // 4. 监听酒馆聊天事件更新楼层状态
  syncFloorState(runtime);
  try {
    const es = (win as any).eventSource;
    const evt = (win as any).event_types;
    es?.on?.(evt?.CHAT_CHANGED, () => syncFloorState(runtime));
    es?.on?.(evt?.CHARACTER_MESSAGE_RENDERED, () => syncFloorState(runtime));
    es?.on?.(evt?.USER_MESSAGE_RENDERED, () => syncFloorState(runtime));
  } catch {
    /* fallback */
  }

  console.info('[玩卡助手] TypeScript + Vue 3 模块化脚本加载完成');
}

main();