import fs from 'node:fs';

const orig = fs.readFileSync('/tmp/orig-css.css', 'utf8');

// 原脚本用 `#${ID}` 作用域，这里换成组件根节点类名
const scoped = orig.split('#${ID}').join('.rain-card-assistant-root');

const header = `/*
 * 玩卡助手面板样式 —— 直接取自重构前的脚本 src/脚本/玩卡助手js版.js 的 \`css\` 模板，
 * 只把作用域选择器 #\${ID} 换成 .rain-card-assistant-root（Vue 组件根节点）。
 * 这样面板的配色/圆角/毛玻璃/排布与原版完全一致。
 *
 * 由 PostCSS 作用域插件再包一层 #rain-card-assistant-app，避免污染酒馆页面。
 */

`;

const extra = `

/* ───────── 新增：底部中间 页面切换（首页 / 搜索） ───────── */
.rain-card-assistant-root .rfj-tabbar{display:flex;gap:4px;margin-top:8px;padding:3px;border-radius:12px;border:1px solid rgba(255,255,255,.68);background:rgba(255,255,255,.26);box-shadow:inset 0 1px rgba(255,255,255,.5)}
.rain-card-assistant-root .rfj-tab{flex:1;height:30px;border:0;border-radius:9px;background:transparent;color:#8a7a70;font-size:12px;font-weight:600;cursor:pointer;transition:background .18s ease,color .18s ease,box-shadow .18s ease}
.rain-card-assistant-root .rfj-tab[aria-pressed="true"]{background:rgba(255,255,255,.78);color:#4f423c;box-shadow:0 1px 5px rgba(120,100,88,.2)}

/* 面板高度自适应，手机上正文区域内部滚动 */
.rain-card-assistant-root .rfj-panel{max-height:calc(100vh - 24px)}
.rain-card-assistant-root .rfj-main,
.rain-card-assistant-root .rfj-search,
.rain-card-assistant-root .rfj-settings{max-height:calc(100vh - 96px);overflow-y:auto;overscroll-behavior:contain}

/* 搜索结果里的完整原文块 */
.rain-card-assistant-root .rfj-full{margin-top:6px;padding:8px;border-radius:9px;border:1px solid rgba(255,255,255,.5);background:rgba(255,255,255,.34);font-size:12px;line-height:1.55;color:#5f524b;white-space:pre-wrap;overflow-wrap:anywhere;max-height:min(38vh,300px);overflow-y:auto;-webkit-user-select:text;user-select:text}
`;

fs.writeFileSync('src/玩卡助手/panel.css', header + scoped + extra);
console.log('panel.css 写入完成，长度:', (header + scoped + extra).length);
console.log('残留 ${ID}:', (header + scoped + extra).includes('${ID}'));