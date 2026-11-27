import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { useSettingsStore } from './stores/settings';
import { useRuntimeStore } from './stores/runtime';
import { updateMaxFloorInfo, readAllChatMessagesSafe } from './core/floor';
import { appendInexistentScriptButtons } from '../../util/script';

let vueApp: any = null;
let mountEl: HTMLElement | null = null;

function setupWandMenuItem(runtime: ReturnType<typeof useRuntimeStore>) {
  const wandId = 'rain-floor-jump-wand-item';
  const installWand = () => {
    if (document.getElementById(wandId)) return;

    // 寻找扩展菜单容器、魔法棒容器或输入栏插件区域
    const wandMenu =
      document.getElementById('wand_menu') ||
      document.getElementById('chat_plugins') ||
      document.querySelector('#form_sheld #wand_menu') ||
      document.querySelector('.chat-input-buttons #wand_menu');

    if (!wandMenu) return;

    const item = document.createElement('div');
    item.id = wandId;
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.innerHTML = '<span class="fa-fw fa-solid fa-compass"></span> <span>玩卡助手</span>';
    item.style.cursor = 'pointer';
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      runtime.setPanelOpen(true);
    });
    wandMenu.appendChild(item);
  };

  installWand();
  // 持续观察 body，防止切换卡片或 DOM 重新渲染时按钮丢失
  const obs = new MutationObserver(() => installWand());
  obs.observe(document.body, { childList: true, subtree: true });
}

function syncFloorState(runtime: ReturnType<typeof useRuntimeStore>) {
  const msgs = readAllChatMessagesSafe();
  runtime.maxFloorId = msgs.length ? msgs.length - 1 : 0;
  updateMaxFloorInfo();
}

function main() {
  if (mountEl) return;

  mountEl = document.createElement('div');
  mountEl.id = 'rain-card-assistant-app';
  document.body.appendChild(mountEl);

  const pinia = createPinia();
  vueApp = createApp(App);
  vueApp.use(pinia);
  vueApp.mount(mountEl);

  const settings = useSettingsStore();
  const runtime = useRuntimeStore();

  // 1. 初始化设置与历史数据热迁移
  settings.init();

  // 2. 注册酒馆助手原生脚本库按钮
  try {
    appendInexistentScriptButtons([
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
    eventSource?.on?.(event_types.CHAT_CHANGED, () => {
      syncFloorState(runtime);
    });
    eventSource?.on?.(event_types.CHARACTER_MESSAGE_RENDERED, () => {
      syncFloorState(runtime);
    });
    eventSource?.on?.(event_types.USER_MESSAGE_RENDERED, () => {
      syncFloorState(runtime);
    });
  } catch {
    // fallback
  }

  console.info('[玩卡助手] TypeScript + Vue 3 模块化脚本加载完成');
}

main();
