/**
 * PostCSS 插件：把 Tailwind 生成的全局工具类限制在玩卡助手的挂载点内部。
 *
 * 为什么需要：
 *   1. Tailwind 会生成 `.fixed` / `.flex` / `.hidden` / `.container` / `.block`
 *      这类极通用的类名，直接注入酒馆宿主 <head> 会和酒馆自身样式互相打架；
 *   2. 加上 #id 前缀后特异性提升到 (1,1,0)，可以稳定压过酒馆的非 !important 规则。
 *
 * 只处理 src/玩卡助手/style.css，其它脚本的 CSS 完全不受影响。
 */
const ROOT = '#rain-card-assistant-app';
const KEEP_PREFIXES = [ROOT, '#rain-floor-jump-wand-item'];
const TARGET_FILE = 'style.css';

function scopeSelector(selector) {
  const sel = selector.trim();
  if (!sel) return sel;

  for (const p of KEEP_PREFIXES) {
    if (sel === p || sel.startsWith(p + ' ') || sel.startsWith(p + ':') || sel.startsWith(p + '.') || sel.startsWith(p + '[')) {
      return sel;
    }
  }

  if (sel === ':root' || sel === ':host') return ROOT;
  if (sel.startsWith(':root ') || sel.startsWith(':host ')) {
    return ROOT + sel.slice(sel.indexOf(' '));
  }
  return `${ROOT} ${sel}`;
}

module.exports = function scopeTailwind() {
  return {
    postcssPlugin: 'scope-tailwind',
    Once(root, { result }) {
      const from = (result.opts && result.opts.from) || '';
      // 只作用在玩卡助手的样式表上
      if (!from.includes('玩卡助手') || !from.endsWith(TARGET_FILE)) return;

      root.walkRules(rule => {
        // 跳过 @keyframes 内的 0% / from / to
        const parent = rule.parent;
        if (parent && parent.type === 'atrule' && /keyframes/i.test(parent.name)) return;
        // 跳过 CSS 嵌套里的子规则（父级是 rule），它们会自动继承父级的 scoped 选择器
        if (parent && parent.type === 'rule') return;
        if (!rule.selectors || !rule.selectors.length) return;
        if (rule.selectors.some(s => s.includes('&'))) return;

        rule.selectors = rule.selectors.map(scopeSelector);
      });
    },
  };
};
module.exports.postcss = true;
