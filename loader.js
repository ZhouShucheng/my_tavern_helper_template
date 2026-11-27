// 玩卡助手 - 远程 CDN 动态加载器（支持 jsDelivr 缓存绕过与模块化隔离）
(async function() {
  const SCRIPT_URL = 'https://cdn.jsdelivr.net/gh/ZhouShucheng/my_tavern_helper_template@main/dist/玩卡助手/index.js';
  try {
    console.log('[玩卡助手] 开始从 jsDelivr 动态拉取最新脚本...');
    // 使用 import() 动态加载 ES Module 模块
    await import(`${SCRIPT_URL}?t=${Date.now()}`);
    console.log('[玩卡助手] 远程加载成功');
  } catch (err) {
    console.error('[玩卡助手] 远程加载失败:', err);
    toastr?.error?.('玩卡助手远程加载失败，请检查网络或控制台输出: ' + (err?.message || err));
  }
})();
