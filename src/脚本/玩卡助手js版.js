// 玩卡助手 · v2.4.1（外层封装标签兼容 + 延后终态注入 + 发前预览对齐酒馆引号/正则顺序）
(() => {
  const ID = 'rain-floor-jump-v1';
  const WAND_ID = 'rain-floor-jump-wand-item';
  let doc;
  try { doc = window.parent.document; } catch (_) {}
  if (!doc?.querySelector?.('#chat')) { try { doc = window.top.document; } catch (_) {} }
  if (!doc?.body || !doc.querySelector('#chat')) { console.warn('[玩卡助手] 找不到酒馆聊天页面'); return; }
  const win = doc.defaultView;
  try { win.__rainFloorJumpCleanup?.(); } catch (_) {}
  doc.getElementById(ID)?.remove();
  doc.getElementById(ID + '-style')?.remove();
  doc.getElementById(WAND_ID)?.remove();

  const POS_KEY = 'rain-floor-jump-pos-v1';
  const SIZE_KEY = 'rain-floor-jump-size-v1.2';
  const SUM_CFG_KEY = 'rain-floor-jump-summary-cfg-v3';
  const SNAPSHOT_KEY = 'rain-floor-jump-last-snapshot-v1';
  const DEFAULT_SUMMARY_TAG = 'floor_summary';

  let storage, sessStorage;
  try { storage = win.localStorage; } catch (_) {}
  try { sessStorage = win.sessionStorage; } catch (_) {}

  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const sizes = { ball: 46, panel: 278, showBall: false };
  try {
    const a = JSON.parse(storage?.getItem(SIZE_KEY) || 'null');
    if (a) {
      if (Number.isFinite(a.ball)) sizes.ball = clampN(Math.round(a.ball), 34, 72);
      if (Number.isFinite(a.panel)) sizes.panel = clampN(Math.round(a.panel), 200, 340);
      if (typeof a.showBall === 'boolean') sizes.showBall = a.showBall;
    }
  } catch (_) {}

  let x = Math.max(8, win.innerWidth - 66), y = Math.round(win.innerHeight * 0.42);
  try {
    const a = JSON.parse(storage?.getItem(POS_KEY) || 'null');
    if (a && Number.isFinite(a.x) && Number.isFinite(a.y)) { x = a.x; y = a.y; }
  } catch (_) {}

  function sanitizeTagName(raw) {
    const cleaned = String(raw || '').trim()
      .replace(/^<\s*\/?\s*|\s*>$/g, '')
      .replace(/[^a-zA-Z0-9_:-]/g, '_')
      .replace(/^[^a-zA-Z_]+/, '');
    return cleaned || DEFAULT_SUMMARY_TAG;
  }

  const sumCfg = {
    keepZero: true,
    keepLatestN: true,
    latestN: 6,
    jumpToSummary: true,
    nearbyN: 5,
    summaryTag: DEFAULT_SUMMARY_TAG,
    customPrompt: ''
  };
  try {
    const saved = JSON.parse(storage?.getItem(SUM_CFG_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (typeof saved.keepZero === 'boolean') sumCfg.keepZero = saved.keepZero;
      if (typeof saved.keepLatestN === 'boolean') sumCfg.keepLatestN = saved.keepLatestN;
      if (Number.isFinite(Number(saved.latestN))) sumCfg.latestN = clampN(Math.round(Number(saved.latestN)), 1, 999);
      if (typeof saved.jumpToSummary === 'boolean') sumCfg.jumpToSummary = saved.jumpToSummary;
      if (Number.isFinite(Number(saved.nearbyN))) sumCfg.nearbyN = clampN(Math.round(Number(saved.nearbyN)), 0, 200);
      if (typeof saved.summaryTag === 'string' && saved.summaryTag.trim()) sumCfg.summaryTag = sanitizeTagName(saved.summaryTag);
      if (typeof saved.customPrompt === 'string') sumCfg.customPrompt = saved.customPrompt;
    }
  } catch (_) {}
  function saveSumCfg() { try { storage?.setItem(SUM_CFG_KEY, JSON.stringify(sumCfg)); } catch (_) {} }

  const css = `
#${ID}{position:fixed;z-index:2147482000;touch-action:none;font-family:system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#574e4b;-webkit-user-select:none;user-select:none;box-sizing:border-box;--rfj-ball:46px;--rfj-panel:278px}
#${ID} *{box-sizing:border-box}
#${ID}.rfj-hide-ball{width:0;height:0;overflow:visible}
#${ID}.rfj-hide-ball .rfj-ball{display:none!important}
#${ID} .rfj-ball{width:var(--rfj-ball);height:var(--rfj-ball);display:flex;align-items:center;justify-content:center;border-radius:50%;border:1px solid rgba(255,255,255,.84);background:rgba(255,250,244,.48);box-shadow:0 5px 18px rgba(88,74,65,.13),inset 0 1px rgba(255,255,255,.68);backdrop-filter:blur(12px) saturate(115%);-webkit-backdrop-filter:blur(12px) saturate(115%);color:#776961;cursor:grab;touch-action:none;padding:0}
#${ID} .rfj-ball svg{width:51%;height:51%;min-width:17px;min-height:17px;max-width:33px;max-height:33px;pointer-events:none}
#${ID} .rfj-ball:active{cursor:grabbing}
#${ID} .rfj-panel{position:absolute;width:min(var(--rfj-panel),calc(100vw - 16px));display:none;padding:11px;border-radius:19px;border:1px solid rgba(255,255,255,.73);background:rgba(250,245,238,.84);box-shadow:0 10px 29px rgba(80,68,58,.15),inset 0 1px rgba(255,255,255,.6);backdrop-filter:blur(13px) saturate(112%);-webkit-backdrop-filter:blur(13px) saturate(112%);touch-action:auto;-webkit-user-select:auto;user-select:auto;overflow:hidden}
#${ID}.rfj-open .rfj-panel{display:block}
#${ID} .rfj-row{display:flex;gap:6px;align-items:center}
#${ID} .rfj-input{width:100%;min-width:0;height:36px;padding:0 9px;border-radius:11px;border:1px solid rgba(255,255,255,.72);background:rgba(255,255,255,.34);color:#514742;font-size:12px;outline:none;box-shadow:inset 0 0 0 1px rgba(133,115,103,.06);-webkit-user-select:text;user-select:text}
#${ID} .rfj-input::placeholder{color:rgba(107,94,87,.62)}
#${ID} .rfj-input:focus{border-color:rgba(176,145,129,.72);background:rgba(255,255,255,.54)}
#${ID} .rfj-btn{border:1px solid rgba(255,255,255,.66);border-radius:11px;background:rgba(255,255,255,.36);color:#645750;height:36px;white-space:nowrap;padding:0 10px;font-weight:550;font-size:12px;cursor:pointer;box-shadow:inset 0 1px rgba(255,255,255,.42)}
#${ID} .rfj-btn:active{background:rgba(255,255,255,.58)}
#${ID} .rfj-btn:disabled{opacity:.42;cursor:not-allowed}
#${ID} .rfj-btn-primary{background:rgba(255,255,255,.48);color:#574a45}
#${ID} .rfj-range-bar{display:none;align-items:center;justify-content:space-between;gap:6px;margin-top:7px;padding:6px 8px;border-radius:10px;border:1px solid rgba(255,255,255,.65);background:rgba(255,255,255,.4);font-size:12px;color:#5d4f48}
#${ID}.rfj-range-active .rfj-range-bar{display:flex}
#${ID} .rfj-range-clear{height:26px;padding:0 8px;font-size:12px;border-radius:8px;background:rgba(255,255,255,.58)}
#${ID} .rfj-stats{margin:0 0 8px;padding:8px 9px;border-radius:11px;border:1px solid rgba(255,255,255,.65);background:rgba(255,255,255,.28);font-size:12px;color:#62544c;line-height:1.5}
#${ID} .rfj-stats-counts{display:flex;justify-content:space-between;gap:4px;font-weight:600;font-size:12px;color:#554740}
#${ID} .rfj-stats-dist{margin-top:4px;font-size:12px;color:#6d5e56;line-height:1.45;word-break:break-word;overflow-wrap:anywhere}
#${ID} .rfj-stats-line{margin-top:2px}
#${ID} .rfj-vis-row{display:flex;gap:6px;align-items:center;margin-top:7px}
#${ID} .rfj-vis-row .rfj-btn{padding:0 9px}
#${ID} .rfj-sum-box{margin-top:8px;padding:8px;border-radius:12px;border:1px solid rgba(255,255,255,.65);background:rgba(255,255,255,.26)}
#${ID} .rfj-sum-title{font-size:12px;font-weight:600;color:#5d4f48;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;gap:6px}
#${ID} .rfj-sum-last-btn{height:24px;padding:0 8px;font-size:11px;border-radius:8px}
#${ID} .rfj-chk-line{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;color:#5f5149;margin:4px 0;cursor:pointer}
#${ID} .rfj-chk-child{padding-left:20px;margin:3px 0 6px;position:relative}
#${ID} .rfj-chk-child::before{content:'└';position:absolute;left:7px;top:0;color:#8e7c72;font-size:12px;line-height:1.4}
#${ID} .rfj-chk-child.rfj-child-disabled{opacity:.52}
#${ID} .rfj-chk-left{display:flex;align-items:center;gap:6px;min-width:0}
#${ID} .rfj-chk{accent-color:#b69a89;width:15px;height:15px;margin:0;cursor:pointer;flex:0 0 auto}
#${ID} .rfj-num-mini{width:52px;height:26px;padding:0 6px;border-radius:8px;border:1px solid rgba(255,255,255,.72);background:rgba(255,255,255,.45);color:#514742;font-size:12px;text-align:center;outline:none}
#${ID} .rfj-tag-row{display:flex;align-items:center;gap:6px;margin-top:6px}
#${ID} .rfj-tag-label{font-size:12px;color:#5f5149;white-space:nowrap}
#${ID} .rfj-tag-input{height:30px;font-size:12px}
#${ID} .rfj-sum-exec-row{display:flex;gap:6px;align-items:center;margin-top:7px}
#${ID} .rfj-sum-range-input{height:32px;font-size:12px}
#${ID} .rfj-sum-open{height:32px;padding:0 10px;font-size:12px}
#${ID} .rfj-bottom-bar{display:flex;align-items:center;justify-content:space-between;gap:7px;margin-top:9px;padding-top:8px;border-top:1px solid rgba(255,255,255,.55)}
#${ID} .rfj-latest{flex:1;height:34px}
#${ID} .rfj-settings-entry{height:34px;padding:0 11px}
#${ID} .rfj-tip{margin-top:0;max-height:0;overflow:hidden;opacity:0;font-size:12px;color:rgba(99,81,72,.85);line-height:1.4;transition:opacity .22s ease,max-height .22s ease,margin-top .22s ease}
#${ID} .rfj-tip.rfj-tip-visible{margin-top:8px;max-height:76px;opacity:1}
#${ID} .rfj-search-entry{width:34px;min-width:34px;padding:0;display:grid;place-items:center}
#${ID} .rfj-search-entry svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round}
#${ID} .rfj-search{display:none}
#${ID}.rfj-search-on .rfj-main,#${ID}.rfj-search-on .rfj-settings{display:none}
#${ID}.rfj-search-on .rfj-search{display:block}
#${ID} .rfj-search-top{display:flex;gap:7px;align-items:center;margin-bottom:8px}
#${ID} .rfj-search-top .rfj-input{flex:1}
#${ID} .rfj-search-modes{display:flex;gap:5px;margin:3px 0 8px}
#${ID} .rfj-search-mode{flex:1;height:30px;font-size:12px}
#${ID} .rfj-search-mode[aria-pressed=true]{background:rgba(255,255,255,.67);border-color:rgba(156,131,115,.45);font-weight:650}
#${ID} .rfj-results{max-height:min(42vh,330px);overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y}
#${ID} .rfj-result{display:block;width:100%;text-align:left;margin:0 0 6px;padding:9px;border:1px solid rgba(255,255,255,.53);border-radius:10px;white-space:normal;height:auto;background:rgba(255,255,252,.22)}
#${ID} .rfj-result-actions{display:flex;justify-content:space-between;gap:6px;align-items:center;margin-top:7px}
#${ID} .rfj-result-actions .rfj-btn{height:29px;font-size:12px}
#${ID} .rfj-full{max-height:230px;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text;font-size:12px;line-height:1.65;border-radius:9px;border:1px solid rgba(255,255,255,.6);background:rgba(255,255,255,.24);padding:9px;margin-top:7px}
#${ID} .rfj-filter{margin:0 0 8px;font-size:12px;color:#79695f}
#${ID} .rfj-filter-toggle{display:flex;align-items:center;justify-content:space-between;width:100%;padding:7px 3px;height:auto;background:none;border:0;text-align:left;color:#6b5c54;font-size:12px;font-weight:600;cursor:pointer}
#${ID} .rfj-filter-body{display:none;padding:7px 0 9px}
#${ID} .rfj-filter.rfj-filter-open .rfj-filter-body{display:block}
#${ID} .rfj-filter-arrow{font-size:12px;opacity:.7}
#${ID} .rfj-filter-add{display:flex;gap:5px;margin-bottom:7px}
#${ID} .rfj-filter-add .rfj-input{height:33px}
#${ID} .rfj-filter-add .rfj-btn{height:33px}
#${ID} .rfj-tag-columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px}
#${ID} .rfj-tag-col{border:1px solid rgba(255,255,255,.62);border-radius:11px;padding:7px 5px;min-width:0;min-height:76px;background:rgba(255,255,255,.15)}
#${ID} .rfj-tag-col-title{font-size:12px;color:#806d63;text-align:center;margin-bottom:6px}
#${ID} .rfj-tag-list{display:flex;flex-direction:column;gap:5px}
#${ID} .rfj-tag-chip{display:flex;align-items:center;gap:2px;min-width:0;border-radius:9px;background:rgba(255,255,255,.38);border:1px solid rgba(255,255,255,.66);padding:0 2px 0 5px;touch-action:pan-y}
#${ID} .rfj-tag-name{font-size:12px;color:#695c55;background:transparent;border:0;flex:1;min-width:0;overflow-wrap:anywhere;padding:8px 0;text-align:left;touch-action:pan-y}
#${ID} .rfj-tag-delete{border:0;background:none;color:#9c7d77;font-size:16px;min-width:23px;height:30px;padding:0;cursor:pointer}
#${ID} .rfj-filter-note{font-size:12px;line-height:1.4;opacity:.82;margin-top:7px}
#${ID} .rfj-tag-edit{display:none;margin-top:7px;gap:5px}
#${ID} .rfj-tag-edit.rfj-editing{display:flex}
#${ID} .rfj-tag-edit .rfj-input{height:32px}
#${ID} .rfj-tag-edit .rfj-btn{height:32px;padding:0 7px}
#${ID} .rfj-result-id{font-size:12px;font-weight:650;color:#5e514b}
#${ID} .rfj-result-role{font-size:12px;color:#9a8980;margin-left:6px}
#${ID} .rfj-result-text{font-size:12px;color:#756963;line-height:1.5;display:block;margin-top:3px;overflow-wrap:anywhere}
#${ID} .rfj-search-meta{font-size:12px;color:#85766e;line-height:1.4;margin:5px 0 7px}
#${ID} .rfj-search-pages{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-top:7px}
#${ID} .rfj-search-pages .rfj-btn{height:28px;padding:0 9px}
#${ID} .rfj-settings{display:none}
#${ID}.rfj-settings-on .rfj-main{display:none}
#${ID}.rfj-settings-on .rfj-settings{display:block}
#${ID} .rfj-setting-title{display:flex;align-items:center;justify-content:space-between;margin-bottom:11px;font-weight:600;font-size:12px;color:#5d514d}
#${ID} .rfj-back{padding:4px 9px;height:28px;font-size:12px}
#${ID} .rfj-setting-label{display:flex;align-items:center;justify-content:space-between;font-size:12px;margin:10px 0 4px;color:#655850}
#${ID} .rfj-range{width:100%;accent-color:#b69a89;touch-action:auto;display:block;height:25px}
#${ID} .rfj-restore{width:100%;margin-top:10px}
#${ID} .rfj-setting-hint{font-size:12px;color:#8b7e76;margin-top:9px;line-height:1.4}
#${ID} .rfj-modal-backdrop{position:fixed;inset:0;z-index:2147482100;display:none;align-items:center;justify-content:center;padding:12px;background:rgba(48,39,34,.38);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);touch-action:auto;-webkit-user-select:auto;user-select:auto}
#${ID} .rfj-modal-backdrop.rfj-modal-open{display:flex}
#${ID} .rfj-modal{width:min(640px,96vw);height:min(90vh,780px);display:flex;flex-direction:column;padding:14px;border-radius:18px;border:1px solid rgba(255,255,255,.85);background:rgba(251,246,240,.97);box-shadow:0 14px 36px rgba(66,54,46,.24);color:#574e4b;font-size:12px;overflow:hidden}
#${ID} .rfj-modal-header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex:0 0 auto}
#${ID} .rfj-modal-title{font-size:12px;font-weight:700;color:#4f433d}
#${ID} .rfj-modal-clear{height:28px;padding:0 9px;font-size:12px}
#${ID} .rfj-modal-textarea{width:100%;height:70px;min-height:70px;max-height:70px;resize:none;padding:8px 9px;border-radius:11px;border:1px solid rgba(176,145,129,.45);background:rgba(255,255,255,.8);color:#4f433d;font-size:12px;line-height:1.45;outline:none;font-family:inherit;-webkit-user-select:text;user-select:text;flex:0 0 auto}
#${ID} .rfj-modal-textarea::placeholder{color:rgba(120,104,95,.55)}
#${ID} .rfj-preview-wrap{display:none;flex:1 1 0;min-height:0;margin-top:8px;padding:9px;border-radius:12px;border:1px solid rgba(156,131,115,.35);background:rgba(255,255,255,.72);flex-direction:column;overflow:hidden}
#${ID} .rfj-preview-wrap.rfj-preview-visible{display:flex}
#${ID} .rfj-audit-box{margin-bottom:7px;padding:7px 9px;border-radius:10px;border:1px solid rgba(152,126,109,.35);background:rgba(255,255,255,.85);font-size:12px;line-height:1.45;flex:0 0 auto}
#${ID} .rfj-audit-box.rfj-audit-ok{border-color:rgba(79,138,85,.45);background:rgba(238,249,238,.94);color:#26532b}
#${ID} .rfj-audit-box.rfj-audit-warn{border-color:rgba(196,102,52,.55);background:rgba(254,242,235,.96);color:#7c2f0c}
#${ID} .rfj-audit-top{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px}
#${ID} .rfj-audit-source{font-size:11px;opacity:.88}
#${ID} .rfj-preview-mode-group{display:inline-flex;gap:4px;align-items:center}
#${ID} .rfj-preview-mode-btn{height:24px;padding:0 8px;font-size:11px;border-radius:7px}
#${ID} .rfj-preview-mode-btn[aria-pressed=true]{background:rgba(182,154,137,.28);border-color:rgba(138,108,89,.6);font-weight:650}
#${ID} .rfj-audit-summary{font-weight:600;word-break:break-word}
#${ID} .rfj-audit-note{margin-top:3px;font-size:11px;opacity:.85;word-break:break-word}
#${ID} .rfj-preview-search-row{display:flex;gap:5px;align-items:center;margin-bottom:8px;flex:0 0 auto;flex-wrap:nowrap}
#${ID} .rfj-preview-search{flex:1 1 auto;min-width:90px;height:30px;font-size:12px}
#${ID} .rfj-preview-search-clear{height:30px;padding:0 8px;font-size:12px;border-radius:9px;flex:0 0 auto}
#${ID} .rfj-preview-count{font-size:12px;font-weight:600;color:#3d2f28;white-space:nowrap;padding:0 2px;flex:0 0 auto}
#${ID} .rfj-preview-nav-group{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto}
#${ID} .rfj-preview-nav-btn{width:28px;min-width:28px;height:30px;padding:0;font-size:13px;font-weight:700;color:#2a1d17;background:rgba(218,192,172,.65);border:1px solid rgba(118,86,66,.65);border-radius:8px;display:inline-grid;place-items:center;line-height:1;flex:0 0 auto}
#${ID} .rfj-preview-nav-btn:hover:not(:disabled){background:rgba(198,166,142,.88);color:#1a110d}
#${ID} .rfj-preview-nav-btn:disabled{color:#77655b;background:rgba(235,225,217,.45);border-color:rgba(155,134,120,.32);opacity:.65}
#${ID} .rfj-preview-sections{flex:1 1 0;min-height:0;overflow-y:scroll;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y;display:block;padding-right:4px;scrollbar-width:auto}
#${ID} .rfj-preview-sections::-webkit-scrollbar{width:8px}
#${ID} .rfj-preview-sections::-webkit-scrollbar-thumb{background:rgba(124,96,79,.6);border-radius:999px}
#${ID} .rfj-preview-sections::-webkit-scrollbar-track{background:rgba(255,255,255,.42);border-radius:999px}
#${ID} .rfj-sec-item{display:block;width:100%;margin:0 0 6px;border:1px solid rgba(152,126,109,.42);border-radius:10px;background:rgba(255,255,255,.88);overflow:hidden}
#${ID} .rfj-sec-item:last-child{margin-bottom:0}
#${ID} .rfj-sec-item.rfj-sec-range{border-color:rgba(150,102,72,.75);background:rgba(252,243,234,.96)}
#${ID} .rfj-sec-header{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;height:34px;min-height:34px;margin:0;border:0;background:transparent;padding:0 10px;font-size:12px;font-weight:600;color:#42342d;cursor:pointer;text-align:left}
#${ID} .rfj-sec-header:hover{background:rgba(176,145,129,.15)}
#${ID} .rfj-sec-title-wrap{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#${ID} .rfj-sec-arrow{font-size:13px;font-weight:700;color:#33241d;flex:0 0 auto;width:14px;text-align:center}
#${ID} .rfj-sec-badge{font-size:12px;font-weight:600;color:#58473e;white-space:nowrap;flex:0 0 auto}
#${ID} .rfj-sec-body{display:none;max-height:230px;overflow-y:scroll;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y;padding:9px 10px;border-top:1px solid rgba(152,126,109,.28);background:rgba(255,255,255,.95);font-size:12px;line-height:1.58;color:#42342d;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:text;user-select:text;scrollbar-width:auto}
#${ID} .rfj-sec-item.rfj-sec-open > .rfj-sec-body{display:block}
#${ID} .rfj-sec-body::-webkit-scrollbar{width:8px}
#${ID} .rfj-sec-body::-webkit-scrollbar-thumb{background:rgba(124,96,79,.55);border-radius:999px}
#${ID} .rfj-sec-body::-webkit-scrollbar-track{background:rgba(255,255,255,.4);border-radius:999px}
#${ID} .rfj-preview-empty{padding:18px 12px;text-align:center;color:#6c5b52;font-size:12px}
#${ID} mark.rfj-hit{background:rgba(235,180,102,.55);color:#352822;padding:0 1px;border-radius:2px}
#${ID} mark.rfj-hit.rfj-hit-active{background:rgba(218,108,56,.88);color:#fff;font-weight:650}
#${ID} .rfj-modal-status{margin-top:8px;font-size:12px;color:#68574e;line-height:1.4;flex:0 0 auto}
#${ID} .rfj-modal-footer{display:flex;justify-content:flex-end;gap:8px;margin-top:10px;flex:0 0 auto}
#${ID} .rfj-bg-progress{position:fixed;right:14px;bottom:16px;z-index:2147482150;display:none;align-items:center;gap:8px;padding:8px 13px;border-radius:999px;border:1px solid rgba(255,255,255,.85);background:rgba(250,245,238,.94);box-shadow:0 8px 24px rgba(66,54,46,.18);color:#53453e;font-size:12px;font-weight:600;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);pointer-events:auto}
#${ID} .rfj-bg-progress.rfj-bg-visible{display:inline-flex}
#${ID} .rfj-bg-dot{width:8px;height:8px;border-radius:50%;background:#b67e59;flex:0 0 auto;animation:rfjPulse 1.2s ease-in-out infinite}
@keyframes rfjPulse{0%,100%{opacity:.35;transform:scale(.86)}50%{opacity:1;transform:scale(1.12)}}
#${ID} .rfj-res-backdrop{position:fixed;inset:0;z-index:2147482200;display:none;align-items:center;justify-content:center;padding:12px;background:rgba(48,39,34,.42);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);touch-action:auto;-webkit-user-select:auto;user-select:auto}
#${ID} .rfj-res-backdrop.rfj-res-open{display:flex}
#${ID} .rfj-res-modal{width:min(520px,94vw);max-height:86vh;display:flex;flex-direction:column;padding:15px;border-radius:18px;border:1px solid rgba(255,255,255,.88);background:rgba(251,246,240,.98);box-shadow:0 16px 40px rgba(56,44,37,.28);color:#50443e;font-size:12px;overflow:hidden}
#${ID} .rfj-res-header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex:0 0 auto}
#${ID} .rfj-res-title{font-size:14px;font-weight:700;color:#42352f}
#${ID} .rfj-res-x{width:28px;height:28px;padding:0;font-size:16px;line-height:1;border-radius:9px}
#${ID} .rfj-res-banner{padding:10px 11px;border-radius:12px;border:1px solid rgba(152,126,109,.35);margin-bottom:10px;flex:0 0 auto;max-height:30vh;overflow-y:auto;line-height:1.5}
#${ID} .rfj-res-banner.rfj-res-ok{border-color:rgba(79,138,85,.45);background:rgba(238,249,238,.95);color:#234f28}
#${ID} .rfj-res-banner.rfj-res-err{border-color:rgba(196,86,46,.52);background:rgba(254,241,234,.97);color:#7b280b}
#${ID} .rfj-res-headline{font-size:13px;font-weight:700;margin-bottom:3px}
#${ID} .rfj-res-subline{font-size:12px;font-weight:550;word-break:break-word}
#${ID} .rfj-res-details{margin-top:6px;padding-top:6px;border-top:1px dashed rgba(120,98,84,.25);font-size:11.5px;opacity:.92;word-break:break-word;white-space:pre-wrap}
#${ID} .rfj-res-collapse{border:1px solid rgba(152,126,109,.38);border-radius:12px;background:rgba(255,255,255,.78);display:flex;flex-direction:column;min-height:0;flex:0 1 auto;overflow:hidden}
#${ID} .rfj-res-collapse.rfj-res-expanded{flex:0 1 auto}
#${ID} .rfj-res-collapse-btn{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:36px;padding:7px 11px;border:0;background:transparent;color:#4a3c35;font-size:12px;font-weight:600;cursor:pointer;text-align:left;flex:0 0 auto}
#${ID} .rfj-res-collapse-btn:hover{background:rgba(176,145,129,.12)}
#${ID} .rfj-res-collapse-left{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#${ID} .rfj-res-collapse-arrow{font-size:12px;width:12px;flex:0 0 auto}
#${ID} .rfj-res-collapse-body{display:none;flex:0 1 auto;min-height:0;flex-direction:column;border-top:1px solid rgba(152,126,109,.25);background:rgba(255,255,255,.94)}
#${ID} .rfj-res-collapse.rfj-res-expanded .rfj-res-collapse-body{display:flex}
#${ID} .rfj-res-content-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-bottom:1px solid rgba(152,126,109,.18);background:rgba(250,245,238,.65);flex:0 0 auto}
#${ID} .rfj-res-content-hint{font-size:11px;color:#78675d}
#${ID} .rfj-res-copy{height:25px;padding:0 9px;font-size:11px;border-radius:8px}
#${ID} .rfj-res-content{flex:0 1 auto;min-height:0;max-height:min(40vh,340px);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;touch-action:pan-y;padding:10px 11px;font-size:12px;line-height:1.6;color:#3f322c;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:text;user-select:text}
#${ID} .rfj-res-footer{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:7px;margin-top:11px;flex:0 0 auto}
@media (prefers-reduced-motion:reduce){#${ID} .rfj-tip{transition:none}#${ID} .rfj-bg-dot{animation:none}}
`;
  const style = doc.createElement('style');
  style.id = ID + '-style';
  style.textContent = css;
  doc.head.appendChild(style);

  const root = doc.createElement('div');
  root.id = ID;
  root.innerHTML = `
<button type="button" class="rfj-ball" title="轻点展开 · 长按设置 · 拖动移动" aria-label="玩卡助手，长按打开尺寸设置">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/></svg></button>
<section class="rfj-panel" aria-label="玩卡助手">
 <div class="rfj-main">
  <div class="rfj-stats" aria-label="当前聊天楼层统计">
   <div class="rfj-stats-counts"><span class="rfj-stat-total">总楼层: -</span><span class="rfj-stat-shown">显示: -</span><span class="rfj-stat-hidden">隐藏: -</span></div>
   <div class="rfj-stats-dist"><div class="rfj-stats-line rfj-dist-hidden">隐藏分布: 无</div><div class="rfj-stats-line rfj-dist-shown">显示分布: 无</div><div class="rfj-stats-line rfj-stat-latest">最新楼层: -</div></div>
  </div>
  <div class="rfj-row"><input class="rfj-input" type="text" inputmode="text" placeholder="跳转楼层或区间 (1-10)" aria-label="输入跳转楼层或区间"/><button type="button" class="rfj-btn rfj-btn-primary rfj-go">跳转</button><button type="button" class="rfj-btn rfj-search-entry" title="查找聊天内容" aria-label="查找聊天内容"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.5"/><path d="m16 16 5 5"/></svg></button></div>
  <div class="rfj-vis-row"><input class="rfj-input rfj-vis-input" type="text" inputmode="text" placeholder="显隐楼层或区间 (1-10)" aria-label="输入要显示或隐藏的楼层或区间"/><button type="button" class="rfj-btn rfj-vis-hide">隐藏</button><button type="button" class="rfj-btn rfj-vis-show">显示</button></div>
  <div class="rfj-range-bar"><span class="rfj-range-status"></span><button type="button" class="rfj-btn rfj-range-clear">恢复全部</button></div>
  <div class="rfj-sum-box" aria-label="隐藏保护与总结功能区">
   <div class="rfj-sum-title"><span>保护与总结区</span><button type="button" class="rfj-btn rfj-sum-last-btn" title="查看上次总结实际发送的数据与标签位置校验" disabled>上次实发</button></div>
   <label class="rfj-chk-line" for="rfj-keep-zero"><span class="rfj-chk-left"><input type="checkbox" id="rfj-keep-zero" class="rfj-chk rfj-keep-zero"/><span>保留第 0 层消息</span></span></label>
   <div class="rfj-chk-line"><label class="rfj-chk-left" for="rfj-keep-latest" style="cursor:pointer"><input type="checkbox" id="rfj-keep-latest" class="rfj-chk rfj-keep-latest"/><span>保留最新</span></label><span style="display:inline-flex;align-items:center;gap:4px"><input type="number" min="1" max="999" class="rfj-num-mini rfj-latest-n" aria-label="保留最新N层数量"/><span>层</span></span></div>
   <label class="rfj-chk-line" for="rfj-jump-summary"><span class="rfj-chk-left"><input type="checkbox" id="rfj-jump-summary" class="rfj-chk rfj-jump-summary"/><span>跳转到该次总结内容楼层</span></span></label>
   <div class="rfj-chk-line rfj-chk-child"><span>显示附近</span><span style="display:inline-flex;align-items:center;gap:4px"><input type="number" min="0" max="200" class="rfj-num-mini rfj-nearby-n" aria-label="跳转时显示总结楼层附近N层"/><span>层</span></span></div>
   <div class="rfj-tag-row"><span class="rfj-tag-label">总结区间标记</span><input type="text" class="rfj-input rfj-tag-input" placeholder="默认 floor_summary" aria-label="总结区间标记"/></div>
   <div class="rfj-sum-exec-row"><input class="rfj-input rfj-sum-range-input" type="text" inputmode="text" placeholder="仅填区间，如 1-10" aria-label="输入要总结的楼层区间"/><button type="button" class="rfj-btn rfj-btn-primary rfj-sum-open">总结</button></div>
  </div>
  <div class="rfj-bottom-bar"><button type="button" class="rfj-btn rfj-latest">最新楼层</button><button type="button" class="rfj-btn rfj-settings-entry" title="设置">设置</button></div>
  <div class="rfj-tip" role="status" aria-live="polite"></div></div>
 <div class="rfj-search"><div class="rfj-search-top"><input class="rfj-input rfj-query" type="text" placeholder="搜索聊天文字" aria-label="搜索聊天文字"/><button type="button" class="rfj-btn rfj-do-search">搜索</button><button type="button" class="rfj-btn rfj-search-back">返回</button></div>
 <div class="rfj-search-modes"><button type="button" class="rfj-btn rfj-search-mode" data-mode="phrase" aria-pressed="false">连续匹配</button><button type="button" class="rfj-btn rfj-search-mode" data-mode="terms" aria-pressed="true">多词都包含</button></div>
 <div class="rfj-filter"><button type="button" class="rfj-filter-toggle" aria-expanded="false"><span>标签过滤管理 <span class="rfj-filter-count"></span></span><span class="rfj-filter-arrow">⌄</span></button>
  <div class="rfj-filter-body"><div class="rfj-filter-add"><input class="rfj-input rfj-new-tag" placeholder="标签名，例如 think_nya" aria-label="新标签名"/><button type="button" class="rfj-btn rfj-add-tag">添加</button></div>
    <div class="rfj-tag-columns"><div class="rfj-tag-col"><div class="rfj-tag-col-title">左 · 排除内容</div><div class="rfj-tag-list rfj-blocked-list"></div></div><div class="rfj-tag-col"><div class="rfj-tag-col-title">右 · 暂存不排除</div><div class="rfj-tag-list rfj-inactive-list"></div></div></div>
    <div class="rfj-tag-edit"><input class="rfj-input rfj-edit-name" type="text" aria-label="编辑标签名称"/><button type="button" class="rfj-btn rfj-edit-save">保存</button><button type="button" class="rfj-btn rfj-edit-cancel">取消</button></div>
    <div class="rfj-filter-note">点标签左右切换 · 右侧 × 永久移出列表 · 长按标签编辑 · 仅影响搜索和预览，聊天正文不变</div>
  </div></div>
 <div class="rfj-search-meta" role="status" aria-live="polite">默认多词匹配：空格分隔的词须同时出现在同一楼</div><div class="rfj-results"></div>
 <div class="rfj-search-pages"><button type="button" class="rfj-btn rfj-prev" disabled>上一页</button><span class="rfj-search-page-info"></span><button type="button" class="rfj-btn rfj-next" disabled>下一页</button></div></div>
 <div class="rfj-settings"><div class="rfj-setting-title"><span>尺寸与入口设置</span><button type="button" class="rfj-btn rfj-back">返回</button></div>
  <label class="rfj-setting-label" for="rfj-show-ball" style="cursor:pointer"><span>显示右侧悬浮球</span><input type="checkbox" id="rfj-show-ball" class="rfj-show-ball" style="accent-color:#b69a89;width:16px;height:16px"/></label>
  <label class="rfj-setting-label" for="rfj-ball-range"><span>悬浮球大小</span><strong class="rfj-ball-number"></strong></label>
  <input class="rfj-range rfj-ball-range" id="rfj-ball-range" type="range" min="34" max="72" step="2"/>
  <label class="rfj-setting-label" for="rfj-panel-range"><span>展开面板宽度</span><strong class="rfj-panel-number"></strong></label>
  <input class="rfj-range rfj-panel-range" id="rfj-panel-range" type="range" min="200" max="340" step="10"/>
  <button type="button" class="rfj-btn rfj-restore">恢复默认尺寸</button>
  <div class="rfj-setting-hint">已收纳至输入框旁「魔法棒 🪄」菜单 · 也可随时开启右侧悬浮球</div></div>
</section>
<div class="rfj-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rfj-modal-title">
 <div class="rfj-modal">
  <div class="rfj-modal-header"><span id="rfj-modal-title" class="rfj-modal-title">总结楼层</span><button type="button" class="rfj-btn rfj-modal-clear">清空提示词</button></div>
  <textarea class="rfj-modal-textarea" aria-label="总结提示词"></textarea>
  <div class="rfj-preview-wrap">
   <div class="rfj-audit-box">
    <div class="rfj-audit-top">
     <span class="rfj-audit-source">标签位置校验</span>
     <span class="rfj-preview-mode-group">
      <button type="button" class="rfj-btn rfj-preview-mode-btn rfj-mode-planned" aria-pressed="true">发前预览</button>
      <button type="button" class="rfj-btn rfj-preview-mode-btn rfj-mode-actual" aria-pressed="false" disabled>上次实发</button>
     </span>
    </div>
    <div class="rfj-audit-summary"></div>
    <div class="rfj-audit-note"></div>
   </div>
   <div class="rfj-preview-search-row"><input type="text" class="rfj-input rfj-preview-search" placeholder="搜索预览提示词关键字" aria-label="搜索预览提示词关键字"/><button type="button" class="rfj-btn rfj-preview-search-clear">清除</button><span class="rfj-preview-count">已找到 0/0 处</span><span class="rfj-preview-nav-group"><button type="button" class="rfj-btn rfj-preview-nav-btn rfj-preview-prev" title="上一个匹配" disabled>↑</button><button type="button" class="rfj-btn rfj-preview-nav-btn rfj-preview-next" title="下一个匹配" disabled>↓</button></span></div>
   <div class="rfj-preview-sections" aria-live="polite"></div>
  </div>
  <div class="rfj-modal-status" role="status" aria-live="polite"></div>
  <div class="rfj-modal-footer"><button type="button" class="rfj-btn rfj-modal-cancel">取消</button><button type="button" class="rfj-btn rfj-modal-preview">预览</button><button type="button" class="rfj-btn rfj-btn-primary rfj-modal-confirm">确认</button></div>
 </div>
</div>
<div class="rfj-bg-progress" role="status" aria-live="polite"><span class="rfj-bg-dot" aria-hidden="true"></span><span class="rfj-bg-text"></span></div>
<div class="rfj-res-backdrop" role="dialog" aria-modal="true" aria-labelledby="rfj-res-title">
 <div class="rfj-res-modal">
  <div class="rfj-res-header"><span id="rfj-res-title" class="rfj-res-title">总结结果</span><button type="button" class="rfj-btn rfj-res-x" aria-label="关闭结果弹窗">×</button></div>
  <div class="rfj-res-banner">
   <div class="rfj-res-headline"></div>
   <div class="rfj-res-subline"></div>
   <div class="rfj-res-details"></div>
  </div>
  <div class="rfj-res-collapse">
   <button type="button" class="rfj-res-collapse-btn" aria-expanded="false">
    <span class="rfj-res-collapse-left"><span class="rfj-res-collapse-arrow">▸</span><span class="rfj-res-collapse-label">总结生成内容</span></span>
    <span class="rfj-res-collapse-hint">点击展开</span>
   </button>
   <div class="rfj-res-collapse-body">
    <div class="rfj-res-content-bar"><span class="rfj-res-content-hint"></span><button type="button" class="rfj-btn rfj-res-copy">复制内容</button></div>
    <div class="rfj-res-content"></div>
   </div>
  </div>
  <div class="rfj-res-footer">
   <button type="button" class="rfj-btn rfj-res-edit-retry">修改提示词</button>
   <button type="button" class="rfj-btn rfj-btn-primary rfj-res-retry">一键重新总结</button>
   <button type="button" class="rfj-btn rfj-res-snapshot">上次实发</button>
   <button type="button" class="rfj-btn rfj-res-jump">跳转该楼层</button>
   <button type="button" class="rfj-btn rfj-res-close">关闭</button>
  </div>
 </div>
</div>`;
  doc.body.appendChild(root);

  const $ = s => root.querySelector(s);
  const ball = $('.rfj-ball'), panel = $('.rfj-panel'), input = $('.rfj-input'), visInput = $('.rfj-vis-input'), sumRangeInput = $('.rfj-sum-range-input'), tip = $('.rfj-tip');
  const ballRange = $('.rfj-ball-range'), panelRange = $('.rfj-panel-range'), showBallChk = $('.rfj-show-ball');
  const rangeStatus = $('.rfj-range-status'), rangeClearBtn = $('.rfj-range-clear');
  const statTotalEl = $('.rfj-stat-total'), statShownEl = $('.rfj-stat-shown'), statHiddenEl = $('.rfj-stat-hidden');
  const distHiddenEl = $('.rfj-dist-hidden'), distShownEl = $('.rfj-dist-shown'), statLatestEl = $('.rfj-stat-latest');
  const keepZeroChk = $('.rfj-keep-zero'), keepLatestChk = $('.rfj-keep-latest'), latestNInput = $('.rfj-latest-n');
  const jumpSummaryChk = $('.rfj-jump-summary'), nearbyRowEl = $('.rfj-chk-child'), nearbyNInput = $('.rfj-nearby-n'), summaryTagInput = $('.rfj-tag-input');
  const sumLastBtn = $('.rfj-sum-last-btn');
  const modalBackdrop = $('.rfj-modal-backdrop'), modalTitleEl = $('.rfj-modal-title'), modalTextarea = $('.rfj-modal-textarea'), modalClearBtn = $('.rfj-modal-clear');
  const previewWrap = $('.rfj-preview-wrap'), previewSectionsEl = $('.rfj-preview-sections'), modalStatusEl = $('.rfj-modal-status');
  const auditBoxEl = $('.rfj-audit-box'), auditSourceEl = $('.rfj-audit-source'), auditSummaryEl = $('.rfj-audit-summary'), auditNoteEl = $('.rfj-audit-note');
  const modePlannedBtn = $('.rfj-mode-planned'), modeActualBtn = $('.rfj-mode-actual');
  const previewSearchInput = $('.rfj-preview-search'), previewSearchClearBtn = $('.rfj-preview-search-clear');
  const previewCountEl = $('.rfj-preview-count'), previewPrevBtn = $('.rfj-preview-prev'), previewNextBtn = $('.rfj-preview-next');
  const modalCancelBtn = $('.rfj-modal-cancel'), modalPreviewBtn = $('.rfj-modal-preview'), modalConfirmBtn = $('.rfj-modal-confirm');
  const bgProgressEl = $('.rfj-bg-progress'), bgTextEl = $('.rfj-bg-text');
  const resBackdrop = $('.rfj-res-backdrop'), resTitleEl = $('.rfj-res-title'), resXBtn = $('.rfj-res-x');
  const resBannerEl = $('.rfj-res-banner'), resHeadlineEl = $('.rfj-res-headline'), resSublineEl = $('.rfj-res-subline'), resDetailsEl = $('.rfj-res-details');
  const resCollapseEl = $('.rfj-res-collapse'), resCollapseBtn = $('.rfj-res-collapse-btn'), resCollapseArrow = $('.rfj-res-collapse-arrow');
  const resCollapseLabel = $('.rfj-res-collapse-label'), resCollapseHint = $('.rfj-res-collapse-hint');
  const resContentHintEl = $('.rfj-res-content-hint'), resCopyBtn = $('.rfj-res-copy'), resContentEl = $('.rfj-res-content');
  const resEditRetryBtn = $('.rfj-res-edit-retry'), resRetryBtn = $('.rfj-res-retry'), resSnapshotBtn = $('.rfj-res-snapshot'), resJumpBtn = $('.rfj-res-jump'), resCloseBtn = $('.rfj-res-close');

  keepZeroChk.checked = !!sumCfg.keepZero;
  keepLatestChk.checked = !!sumCfg.keepLatestN;
  latestNInput.value = String(sumCfg.latestN);
  jumpSummaryChk.checked = !!sumCfg.jumpToSummary;
  nearbyNInput.value = String(sumCfg.nearbyN);
  summaryTagInput.value = sumCfg.summaryTag === DEFAULT_SUMMARY_TAG ? '' : sumCfg.summaryTag;
  summaryTagInput.placeholder = `默认 ${DEFAULT_SUMMARY_TAG}`;

  function makeDefaultPrompt(tag) { return `总结<${tag || DEFAULT_SUMMARY_TAG}> 里的内容。`; }
  const initTag = sumCfg.summaryTag || DEFAULT_SUMMARY_TAG;
  modalTextarea.placeholder = makeDefaultPrompt(initTag);
  if (!sumCfg.customPrompt || !sumCfg.customPrompt.trim()) {
    modalTextarea.value = makeDefaultPrompt(initTag);
  } else {
    modalTextarea.value = applyTagToPrompt(sumCfg.customPrompt, initTag);
    sumCfg.customPrompt = modalTextarea.value;
  }

  function clearFloorInputs() { input.value = ''; visInput.value = ''; sumRangeInput.value = ''; }
  function updateNearbyStateUI() {
    const enabled = !!jumpSummaryChk.checked;
    nearbyNInput.disabled = !enabled;
    nearbyRowEl.classList.toggle('rfj-child-disabled', !enabled);
  }
  updateNearbyStateUI();

  function syncSumCfgFromControls() {
    sumCfg.keepZero = !!keepZeroChk.checked;
    sumCfg.keepLatestN = !!keepLatestChk.checked;
    const nVal = Number(latestNInput.value);
    if (Number.isFinite(nVal) && nVal >= 1) sumCfg.latestN = clampN(Math.round(nVal), 1, 999);
    sumCfg.jumpToSummary = !!jumpSummaryChk.checked;
    const nearVal = Number(nearbyNInput.value);
    if (Number.isFinite(nearVal) && nearVal >= 0) sumCfg.nearbyN = clampN(Math.round(nearVal), 0, 200);
    const rawTag = summaryTagInput.value.trim();
    sumCfg.summaryTag = rawTag ? sanitizeTagName(rawTag) : DEFAULT_SUMMARY_TAG;
    saveSumCfg();
    updateNearbyStateUI();
  }

  function getEffectiveSummaryTag() {
    const raw = summaryTagInput.value.trim();
    const tag = raw ? sanitizeTagName(raw) : DEFAULT_SUMMARY_TAG;
    sumCfg.summaryTag = tag;
    saveSumCfg();
    return tag;
  }

  function applyTagToPrompt(rawPrompt, tag) {
    const safeTag = sanitizeTagName(tag);
    const base = String(rawPrompt || '').trim() || makeDefaultPrompt(safeTag);
    const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let text = base;
    const tagsToReplace = new Set([DEFAULT_SUMMARY_TAG]);
    if (sumCfg.summaryTag) tagsToReplace.add(sanitizeTagName(sumCfg.summaryTag));
    for (const t of tagsToReplace) {
      if (!t || t === safeTag) continue;
      const defEsc = escapeRegExp(t);
      text = text
        .replace(new RegExp(`<\\s*${defEsc}\\s*>`, 'g'), `<${safeTag}>`)
        .replace(new RegExp(`<\\s*\\/\\s*${defEsc}\\s*>`, 'g'), `</${safeTag}>`)
        .replace(new RegExp(`(^|[^a-zA-Z0-9_:-])(${defEsc})(?=$|[^a-zA-Z0-9_:-])`, 'g'), (_, p) => `${p}${safeTag}`);
    }
    return text;
  }

  function getEffectiveSummaryPrompt(tag = getEffectiveSummaryTag()) {
    const val = modalTextarea.value.trim();
    sumCfg.customPrompt = modalTextarea.value;
    saveSumCfg();
    return applyTagToPrompt(val || makeDefaultPrompt(tag), tag);
  }

  keepZeroChk.addEventListener('change', syncSumCfgFromControls);
  keepLatestChk.addEventListener('change', syncSumCfgFromControls);
  latestNInput.addEventListener('change', () => { syncSumCfgFromControls(); latestNInput.value = String(sumCfg.latestN); });
  jumpSummaryChk.addEventListener('change', syncSumCfgFromControls);
  nearbyNInput.addEventListener('change', () => { syncSumCfgFromControls(); nearbyNInput.value = String(sumCfg.nearbyN); });
  summaryTagInput.addEventListener('change', () => {
    const prevTag = sumCfg.summaryTag || DEFAULT_SUMMARY_TAG;
    syncSumCfgFromControls();
    const nextTag = sumCfg.summaryTag || DEFAULT_SUMMARY_TAG;
    if (prevTag !== nextTag) {
      if (sumCfg.customPrompt && sumCfg.customPrompt.trim()) {
        sumCfg.customPrompt = applyTagToPrompt(sumCfg.customPrompt, nextTag);
        saveSumCfg();
      }
      const curVal = modalTextarea.value.trim();
      modalTextarea.value = curVal ? applyTagToPrompt(modalTextarea.value, nextTag) : makeDefaultPrompt(nextTag);
      modalTextarea.placeholder = makeDefaultPrompt(nextTag);
    }
    if (sumCfg.summaryTag === DEFAULT_SUMMARY_TAG && !summaryTagInput.value.trim()) summaryTagInput.value = '';
  });

  function saveSizes() { try { storage?.setItem(SIZE_KEY, JSON.stringify(sizes)); } catch (_) {} }
  function savePos() { try { storage?.setItem(POS_KEY, JSON.stringify({ x, y })); } catch (_) {} }

  function clampPos() {
    if (!sizes.showBall) { root.style.left = '0px'; root.style.top = '0px'; root.style.right = 'auto'; return; }
    x = clampN(x, 4, Math.max(4, win.innerWidth - sizes.ball - 4));
    y = clampN(y, 4, Math.max(4, win.innerHeight - sizes.ball - 4));
    root.style.left = x + 'px';
    root.style.top = y + 'px';
    root.style.right = 'auto';
  }

  function placePanel() {
    const width = Math.min(sizes.panel, win.innerWidth - 16), gap = 9;
    if (!sizes.showBall) {
      const leftPos = Math.max(8, Math.round((win.innerWidth - width) / 2));
      const topPos = clampN(Math.round(win.innerHeight * 0.1), 32, Math.max(32, win.innerHeight - 430));
      panel.style.left = leftPos + 'px'; panel.style.right = 'auto';
      panel.style.top = topPos + 'px'; panel.style.bottom = 'auto';
      panel.style.maxHeight = Math.max(150, win.innerHeight - topPos - 14) + 'px';
      panel.style.overflowY = 'auto';
      return;
    }
    const fromLeft = clampN(x + sizes.ball - width, 8, Math.max(8, win.innerWidth - width - 8));
    panel.style.left = (fromLeft - x) + 'px'; panel.style.right = 'auto';
    const availableBelow = win.innerHeight - (y + sizes.ball + gap) - 8;
    const availableAbove = y - gap - 8;
    const baseMainH = activeRange ? 474 : 440;
    const panelHeight = root.classList.contains('rfj-search-on')
      ? Math.min(475, win.innerHeight * 0.65)
      : (root.classList.contains('rfj-settings-on') ? 230 : baseMainH);
    const above = availableBelow < panelHeight && availableAbove > availableBelow;
    panel.style.top = above ? 'auto' : (sizes.ball + gap) + 'px';
    panel.style.bottom = above ? (sizes.ball + gap) + 'px' : 'auto';
    panel.style.maxHeight = Math.max(130, above ? availableAbove : availableBelow) + 'px';
    panel.style.overflowY = 'auto';
  }

  function applySizes() {
    root.style.setProperty('--rfj-ball', sizes.ball + 'px');
    root.style.setProperty('--rfj-panel', sizes.panel + 'px');
    root.classList.toggle('rfj-hide-ball', !sizes.showBall);
    if (showBallChk) showBallChk.checked = !!sizes.showBall;
    ballRange.value = sizes.ball;
    panelRange.value = sizes.panel;
    $('.rfj-ball-number').textContent = sizes.ball + 'px';
    $('.rfj-panel-number').textContent = sizes.panel + 'px';
    clampPos();
    placePanel();
  }
  applySizes();

  function compressRanges(ids) {
    const sorted = [...new Set(ids.filter(n => Number.isSafeInteger(n) && n >= 0))].sort((a, b) => a - b);
    if (!sorted.length) return [];
    const out = [];
    let start = sorted[0], prev = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      const cur = sorted[i];
      if (cur === prev + 1) { prev = cur; continue; }
      out.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur; prev = cur;
    }
    out.push(start === prev ? `${start}` : `${start}-${prev}`);
    return out;
  }

  function pickApi(name) {
    try { if (typeof win.TavernHelper?.[name] === 'function') return win.TavernHelper[name].bind(win.TavernHelper); } catch (_) {}
    try { if (typeof win[name] === 'function') return win[name].bind(win); } catch (_) {}
    return null;
  }
  function readAllChatMessages() {
    if (typeof getChatMessages === 'function') return getChatMessages('0-{{lastMessageId}}');
    const fn = pickApi('getChatMessages');
    return fn ? fn('0-{{lastMessageId}}') : null;
  }
  function writeChatMessages(updates, options) {
    if (typeof setChatMessages === 'function') return setChatMessages(updates, options);
    const fn = pickApi('setChatMessages');
    return fn ? fn(updates, options) : null;
  }
  function getGenerateFn() {
    if (typeof generate === 'function') return generate;
    return pickApi('generate');
  }
  function readInUsePreset() {
    try {
      if (typeof getPreset === 'function') return getPreset('in_use');
      const fn = pickApi('getPreset');
      if (fn) return fn('in_use');
    } catch (_) {}
    return null;
  }
  function readCharDataSafe() {
    try {
      if (typeof getCharData === 'function') return getCharData('current');
      const fn = pickApi('getCharData');
      if (fn) return fn('current');
    } catch (_) {}
    return null;
  }
  function readPersonaSafe() {
    try {
      if (typeof getPersona === 'function') return getPersona('current');
      const fn = pickApi('getPersona');
      if (fn) return fn('current');
    } catch (_) {}
    return null;
  }
  function collectActiveWorldbookNames() {
    const names = [];
    const addName = n => { if (typeof n === 'string' && n.trim() && !names.includes(n.trim())) names.push(n.trim()); };
    try {
      const fn = typeof getGlobalWorldbookNames === 'function' ? getGlobalWorldbookNames : pickApi('getGlobalWorldbookNames');
      const arr = fn ? fn() : [];
      if (Array.isArray(arr)) arr.forEach(addName);
    } catch (_) {}
    try {
      const fn = typeof getCharWorldbookNames === 'function' ? getCharWorldbookNames : pickApi('getCharWorldbookNames');
      const cb = fn ? fn('current') : null;
      if (cb) {
        addName(cb.primary);
        if (Array.isArray(cb.additional)) cb.additional.forEach(addName);
      }
    } catch (_) {}
    try {
      const fn = typeof getChatWorldbookName === 'function' ? getChatWorldbookName : pickApi('getChatWorldbookName');
      addName(fn ? fn('current') : null);
    } catch (_) {}
    return names;
  }
  async function readWorldbookSafe(name) {
    try {
      const fn = typeof getWorldbook === 'function' ? getWorldbook : pickApi('getWorldbook');
      if (fn) return await fn(name);
    } catch (_) {}
    return [];
  }
  function expandMacrosSafe(text) {
    const s = String(text ?? '');
    try {
      if (typeof substitudeMacros === 'function') return substitudeMacros(s);
      const fn = pickApi('substitudeMacros');
      if (fn) return fn(s);
    } catch (_) {}
    return s;
  }
  function applyPromptRegexSafe(text, source, depth) {
    const s = String(text ?? '');
    try {
      const opt = Number.isFinite(depth) ? { depth } : undefined;
      if (typeof formatAsTavernRegexedString === 'function') return formatAsTavernRegexedString(s, source, 'prompt', opt);
      const fn = pickApi('formatAsTavernRegexedString');
      if (fn) return fn(s, source, 'prompt', opt);
    } catch (_) {}
    return s;
  }
  function inspectMaxDepthZeroDisplayRegexes() {
    const hits = [];
    const collect = (type, name) => {
      try {
        const fn = typeof getTavernRegexes === 'function' ? getTavernRegexes : pickApi('getTavernRegexes');
        if (!fn) return;
        const list = fn(name ? { type, name } : { type });
        if (!Array.isArray(list)) return;
        for (const r of list) {
          if (!r || r.enabled === false) continue;
          if (!r.destination?.display) continue;
          if (r.max_depth !== null && r.max_depth !== undefined && Number(r.max_depth) === 0) {
            hits.push({ scope: type, name: r.script_name || r.id || '未命名正则' });
          }
        }
      } catch (_) {}
    };
    collect('global');
    collect('preset', 'in_use');
    try {
      const charEnabledFn = typeof isCharacterTavernRegexesEnabled === 'function' ? isCharacterTavernRegexesEnabled : pickApi('isCharacterTavernRegexesEnabled');
      if (!charEnabledFn || charEnabledFn()) collect('character', 'current');
    } catch (_) {}
    return hits;
  }
  async function copyTextSafe(text) {
    const s = String(text ?? '');
    try {
      if (win.navigator?.clipboard?.writeText) {
        await win.navigator.clipboard.writeText(s);
        return true;
      }
    } catch (_) {}
    try {
      const ta = doc.createElement('textarea');
      ta.value = s;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      doc.body.appendChild(ta);
      ta.focus(); ta.select();
      const ok = doc.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (_) { return false; }
  }

  function refreshChatFloorStats() {
    const msgs = readAllChatMessages();
    if (!Array.isArray(msgs)) {
      statTotalEl.textContent = '总楼层: -';
      statShownEl.textContent = '显示: -';
      statHiddenEl.textContent = '隐藏: -';
      distHiddenEl.textContent = '隐藏分布: 不可用';
      distShownEl.textContent = '显示分布: 不可用';
      statLatestEl.textContent = '最新楼层: -';
      return;
    }
    const shownIds = [], hiddenIds = [];
    for (const m of msgs) {
      const mid = Number(m?.message_id);
      if (!Number.isSafeInteger(mid) || mid < 0) continue;
      if (m?.is_hidden) hiddenIds.push(mid);
      else shownIds.push(mid);
    }
    const totalCount = shownIds.length + hiddenIds.length;
    const shownCount = shownIds.length;
    const hiddenCount = hiddenIds.length;
    const maxId = shownIds.length || hiddenIds.length ? Math.max(...shownIds, ...hiddenIds) : -1;
    statTotalEl.textContent = `总楼层: ${totalCount}`;
    statShownEl.textContent = `显示: ${shownCount}`;
    statHiddenEl.textContent = `隐藏: ${hiddenCount}`;
    const hiddenRanges = compressRanges(hiddenIds);
    const shownRanges = compressRanges(shownIds);
    distHiddenEl.textContent = `隐藏分布: ${hiddenRanges.length ? hiddenRanges.join(', ') : '无'}`;
    distShownEl.textContent = `显示分布: ${shownRanges.length ? shownRanges.join(', ') : '无'}`;
    statLatestEl.textContent = `最新楼层: ${maxId >= 0 ? `第 ${maxId} 层` : '无'}`;
    placePanel();
  }
  refreshChatFloorStats();

  function showSettings() { root.classList.remove('rfj-search-on'); root.classList.add('rfj-open', 'rfj-settings-on'); placePanel(); }
  function showMain() { root.classList.remove('rfj-settings-on', 'rfj-search-on'); refreshChatFloorStats(); placePanel(); }
  function closePanel() { clearFloorInputs(); root.classList.remove('rfj-open', 'rfj-settings-on', 'rfj-search-on'); clearTip(); }
  function openMainPanel() { clearFloorInputs(); root.classList.remove('rfj-settings-on', 'rfj-search-on'); root.classList.add('rfj-open'); refreshChatFloorStats(); placePanel(); }
  function togglePanel() { if (root.classList.contains('rfj-open')) closePanel(); else openMainPanel(); }

  function getExtensionsMenuContainer() {
    return doc.getElementById('extensionsMenu') || doc.getElementById('extensions_menu') || doc.querySelector('.extensions_menu');
  }
  function collapseExtensionsMenu(menu) {
    if (!menu) return;
    try {
      if (win.jQuery && typeof win.jQuery === 'function') {
        const $m = win.jQuery(menu);
        if ($m.is(':visible')) $m.hide();
      }
    } catch (_) {}
    menu.style.display = 'none';
    menu.classList?.remove?.('open', 'show', 'active');
  }
  function handleWandItemActivate(e) {
    if (e) {
      e.preventDefault?.();
      e.stopPropagation?.();
      e.stopImmediatePropagation?.();
    }
    const menu = getExtensionsMenuContainer();
    collapseExtensionsMenu(menu);
    win.setTimeout(() => { openMainPanel(); }, 0);
  }
  function ensureWandItem() {
    const menu = getExtensionsMenuContainer();
    if (!menu) return;
    let item = doc.getElementById(WAND_ID);
    if (!item) {
      item = doc.createElement('div');
      item.id = WAND_ID;
      item.className = 'list-group-item flex-container flexGap5 interactable';
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.innerHTML = '<div class="fa-fw fa-solid fa-wand-sparkles extensionsMenuExtensionButton"></div><span>玩卡助手</span>';
      item.addEventListener('click', handleWandItemActivate, true);
      item.addEventListener('touchend', handleWandItemActivate, { passive: false, capture: true });
      item.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') handleWandItemActivate(e);
      });
      menu.appendChild(item);
    } else if (item.parentElement !== menu) {
      menu.appendChild(item);
    }
  }
  ensureWandItem();
  const wandTimer = win.setInterval(ensureWandItem, 1500);
  const wandBtn = doc.getElementById('extensionsMenuButton') || doc.querySelector('#extensionsMenuButton, .extensionsMenuButton');
  const onWandBtnClick = () => win.setTimeout(ensureWandItem, 0);
  if (wandBtn) wandBtn.addEventListener('click', onWandBtnClick, true);

  const outsidePointer = e => {
    if (!root.classList.contains('rfj-open')) return;
    const tgt = e.target;
    if (!tgt) return;
    if (root.contains(tgt) || modalBackdrop.contains(tgt) || resBackdrop.contains(tgt)) return;
    if (tgt.closest?.('#' + WAND_ID + ', #extensionsMenuButton, .extensionsMenuButton, #extensionsMenu, #extensions_menu, .extensions_menu')) return;
    closePanel();
  };
  doc.addEventListener('pointerdown', outsidePointer, true);
  const visibilityChange = () => { if (doc.hidden || !root.classList.contains('rfj-open')) clearFloorInputs(); };
  doc.addEventListener('visibilitychange', visibilityChange);
  win.addEventListener('pagehide', clearFloorInputs);
  win.addEventListener('blur', clearFloorInputs);

  if (showBallChk) showBallChk.addEventListener('change', () => { sizes.showBall = !!showBallChk.checked; applySizes(); saveSizes(); });
  ballRange.addEventListener('input', () => { sizes.ball = Number(ballRange.value); applySizes(); saveSizes(); });
  panelRange.addEventListener('input', () => { sizes.panel = Number(panelRange.value); applySizes(); saveSizes(); });
  $('.rfj-restore').addEventListener('click', () => { sizes.ball = 46; sizes.panel = 278; applySizes(); saveSizes(); });
  $('.rfj-back').addEventListener('click', showMain);
  $('.rfj-settings-entry').addEventListener('click', showSettings);
  $('.rfj-search-entry').addEventListener('click', () => { root.classList.remove('rfj-settings-on'); root.classList.add('rfj-open', 'rfj-search-on'); placePanel(); $('.rfj-query').focus(); });
  $('.rfj-search-back').addEventListener('click', showMain);

  let pointer = null, startX = 0, startY = 0, baseX = 0, baseY = 0, moved = false, longFired = false, pressTimer = null;
  function clearPress() { if (pressTimer !== null) { win.clearTimeout(pressTimer); pressTimer = null; } }
  ball.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0) return;
    pointer = e.pointerId; startX = e.clientX; startY = e.clientY; baseX = x; baseY = y; moved = false; longFired = false;
    clearPress();
    pressTimer = win.setTimeout(() => {
      pressTimer = null;
      if (pointer !== null && !moved) { longFired = true; showSettings(); }
    }, 600);
    try { ball.setPointerCapture(e.pointerId); } catch (_) {}
  });
  ball.addEventListener('pointermove', e => {
    if (pointer !== e.pointerId) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (!moved && Math.hypot(dx, dy) > 8) { moved = true; clearPress(); }
    if (moved) { x = baseX + dx; y = baseY + dy; clampPos(); placePanel(); }
  });
  ball.addEventListener('pointerup', e => {
    if (pointer !== e.pointerId) return;
    pointer = null; clearPress();
    if (moved) { savePos(); return; }
    if (!longFired) togglePanel();
  });
  ball.addEventListener('pointercancel', e => { if (pointer === e.pointerId) { pointer = null; clearPress(); if (moved) savePos(); } });
  ball.addEventListener('click', e => { if (e.detail === 0) togglePanel(); });
  ball.addEventListener('contextmenu', e => e.preventDefault());
  const resize = () => { clampPos(); placePanel(); };
  win.addEventListener('resize', resize);

  const chat = doc.querySelector('#chat');
  const HIDDEN_ATTR = 'data-rfj-range-hidden';
  let activeRange = null;
  let chatObserver = null;
  let locateToken = 0;
  const locateTimers = new Set();
  function cancelLocateCalibration() {
    locateToken++;
    for (const t of locateTimers) win.clearTimeout(t);
    locateTimers.clear();
  }
  const onUserChatScrollAttempt = () => cancelLocateCalibration();
  chat.addEventListener('wheel', onUserChatScrollAttempt, { passive: true });
  chat.addEventListener('touchstart', onUserChatScrollAttempt, { passive: true });
  chat.addEventListener('pointerdown', onUserChatScrollAttempt, { passive: true });

  function getMesId(el) {
    const raw = el?.getAttribute?.('mesid') ?? el?.getAttribute?.('data-message-id');
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  function applyRangeVisibility() {
    const allMes = chat.querySelectorAll('.mes');
    if (!activeRange) {
      root.classList.remove('rfj-range-active');
      allMes.forEach(el => { if (el.hasAttribute(HIDDEN_ATTR)) { el.removeAttribute(HIDDEN_ATTR); el.style.removeProperty('display'); } });
      placePanel();
      return;
    }
    root.classList.add('rfj-range-active');
    allMes.forEach(el => {
      const mid = getMesId(el);
      const inRange = mid !== null && mid >= activeRange.start && mid <= activeRange.end;
      if (inRange) {
        if (el.hasAttribute(HIDDEN_ATTR)) { el.removeAttribute(HIDDEN_ATTR); el.style.removeProperty('display'); }
      } else {
        el.setAttribute(HIDDEN_ATTR, '1');
        el.style.setProperty('display', 'none', 'important');
      }
    });
    placePanel();
  }
  function ensureChatObserver() {
    if (chatObserver || typeof MutationObserver === 'undefined') return;
    chatObserver = new MutationObserver(mutations => {
      if (activeRange) applyRangeVisibility();
      for (const mut of mutations) {
        for (const node of mut.removedNodes) {
          if (node?.nodeType === 1 && (node.classList?.contains('mes') || node.querySelector?.('.mes'))) {
            refreshChatFloorStats();
            return;
          }
        }
      }
    });
    chatObserver.observe(chat, { childList: true, subtree: true });
  }
  ensureChatObserver();

  function clearRange(showMsg = true) {
    const hadRange = !!activeRange;
    cancelLocateCalibration();
    activeRange = null;
    applyRangeVisibility();
    if (showMsg && hadRange) setTip('已恢复显示全部楼层');
  }
  function parseJumpOrRange(raw) {
    const s = String(raw || '').trim();
    if (!s) return { kind: 'empty' };
    if (/^\d+$/.test(s)) return { kind: 'single', id: Number(s) };
    const m = s.match(/^(\d+)\s*(?:-|~|～|到|至)\s*(\d+)$/);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return { kind: 'invalid' };
      return { kind: 'range', start: Math.min(a, b), end: Math.max(a, b) };
    }
    return { kind: 'invalid' };
  }
  function parseStrictlyRange(raw) {
    const s = String(raw || '').trim();
    if (!s) return { kind: 'empty' };
    const m = s.match(/^(\d+)\s*(?:-|~|～|到|至)\s*(\d+)$/);
    if (!m) return { kind: 'not_range' };
    const a = Number(m[1]), b = Number(m[2]);
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return { kind: 'invalid' };
    return { kind: 'range', start: Math.min(a, b), end: Math.max(a, b) };
  }
  function findMessage(id) { return chat.querySelector(`.mes[mesid="${id}"],[mesid="${id}"],[data-message-id="${id}"]`); }
  async function waitForFloorInDom(floorId, timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const el = findMessage(floorId);
      if (el?.isConnected) return el;
      await new Promise(r => win.setTimeout(r, 45));
    }
    return findMessage(floorId);
  }
  async function waitForChatDomSettled(targetId, maxWaitMs = 1200) {
    await new Promise(r => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));
    await new Promise(r => win.setTimeout(r, 80));
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const hasAny = !!chat.querySelector('.mes');
      if (hasAny) {
        const msgs = readAllChatMessages();
        const maxId = Array.isArray(msgs) && msgs.length
          ? Math.max(...msgs.map(m => Number(m?.message_id)).filter(Number.isSafeInteger))
          : -1;
        if (targetId == null || findMessage(targetId) || (maxId >= 0 && maxId - targetId > 18)) return;
      }
      await new Promise(r => win.setTimeout(r, 50));
    }
  }
  function instantLocate(el, offsetFromTop = 12) {
    if (!el?.isConnected) return false;
    const chatRect = chat.getBoundingClientRect(), rect = el.getBoundingClientRect();
    if (rect.height === 0 && rect.width === 0) return false;
    const target = Math.max(0, chat.scrollTop + rect.top - chatRect.top - offsetFromTop);
    const old = chat.style.scrollBehavior, oldDoc = doc.documentElement.style.scrollBehavior;
    chat.style.scrollBehavior = 'auto'; doc.documentElement.style.scrollBehavior = 'auto';
    try { win.jQuery?.(chat).stop(true, true); } catch (_) {}
    chat.scrollTop = target;
    chat.style.scrollBehavior = old; doc.documentElement.style.scrollBehavior = oldDoc;
    return true;
  }
  function stabilizedLocate(floorId, offsetFromTop = 12) {
    cancelLocateCalibration();
    const token = locateToken;
    const alignOnce = () => {
      if (token !== locateToken) return false;
      const el = findMessage(floorId);
      if (!el?.isConnected) return false;
      const chatRect = chat.getBoundingClientRect(), rect = el.getBoundingClientRect();
      if (rect.height === 0 && rect.width === 0) return false;
      const delta = rect.top - chatRect.top - offsetFromTop;
      if (Math.abs(delta) > 3) {
        const target = Math.max(0, chat.scrollTop + delta);
        const old = chat.style.scrollBehavior, oldDoc = doc.documentElement.style.scrollBehavior;
        chat.style.scrollBehavior = 'auto'; doc.documentElement.style.scrollBehavior = 'auto';
        try { win.jQuery?.(chat).stop(true, true); } catch (_) {}
        chat.scrollTop = target;
        chat.style.scrollBehavior = old; doc.documentElement.style.scrollBehavior = oldDoc;
      }
      return true;
    };
    instantLocate(findMessage(floorId), offsetFromTop);
    win.requestAnimationFrame(() => alignOnce());
    for (const ms of [60, 180, 400, 750]) {
      const tid = win.setTimeout(() => { locateTimers.delete(tid); alignOnce(); }, ms);
      locateTimers.add(tid);
    }
  }
  function stabilizedLocateLatest(latestId) {
    cancelLocateCalibration();
    const token = locateToken;
    const alignLatest = () => {
      if (token !== locateToken) return;
      const el = Number.isSafeInteger(latestId) ? findMessage(latestId) : null;
      if (el?.isConnected) {
        const chatRect = chat.getBoundingClientRect(), rect = el.getBoundingClientRect();
        if (rect.height > 0 || rect.width > 0) {
          const old = chat.style.scrollBehavior, oldDoc = doc.documentElement.style.scrollBehavior;
          chat.style.scrollBehavior = 'auto'; doc.documentElement.style.scrollBehavior = 'auto';
          try { win.jQuery?.(chat).stop(true, true); } catch (_) {}
          if (rect.height <= chatRect.height - 16) {
            chat.scrollTop = Math.max(0, chat.scrollHeight - chat.clientHeight);
          } else {
            chat.scrollTop = Math.max(0, chat.scrollTop + rect.top - chatRect.top - 12);
          }
          chat.style.scrollBehavior = old; doc.documentElement.style.scrollBehavior = oldDoc;
          return;
        }
      }
      chat.scrollTop = Math.max(0, chat.scrollHeight - chat.clientHeight);
    };
    alignLatest();
    win.requestAnimationFrame(() => alignLatest());
    for (const ms of [80, 220, 450, 800]) {
      const tid = win.setTimeout(() => { locateTimers.delete(tid); alignLatest(); }, ms);
      locateTimers.add(tid);
    }
  }

  function captureViewportAnchor() {
    const chatRect = chat.getBoundingClientRect();
    const atBottom = (chat.scrollHeight - chat.scrollTop - chat.clientHeight) < 48;
    const rangeSnap = activeRange ? { start: activeRange.start, end: activeRange.end, label: rangeStatus.textContent || '' } : null;
    const allMes = chat.querySelectorAll('.mes');
    let best = null;
    for (const el of allMes) {
      if (el.hasAttribute(HIDDEN_ATTR)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 && rect.width <= 0) continue;
      if (rect.bottom <= chatRect.top + 4) continue;
      if (rect.top >= chatRect.bottom - 4) break;
      const id = getMesId(el);
      if (id === null) continue;
      best = { origFloorId: id, offsetTop: Math.round(rect.top - chatRect.top), atBottom, rangeSnap };
      break;
    }
    if (!best) {
      for (let i = allMes.length - 1; i >= 0; i--) {
        const el = allMes[i];
        if (el.hasAttribute(HIDDEN_ATTR)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0 && rect.width <= 0) continue;
        const id = getMesId(el);
        if (id !== null) {
          best = { origFloorId: id, offsetTop: 12, atBottom, rangeSnap };
          break;
        }
      }
    }
    return best || { origFloorId: null, offsetTop: 12, atBottom, rangeSnap };
  }

  async function restoreViewportOrFallbackLatest(anchor, insertedFloorId) {
    const latestId = lastMessageId();
    if (anchor?.rangeSnap) {
      const r = anchor.rangeSnap;
      const shifted = insertedFloorId <= r.end;
      const newStart = insertedFloorId <= r.start ? r.start + 1 : r.start;
      const newEnd = insertedFloorId <= r.end ? r.end + 1 : r.end;
      activeRange = { start: newStart, end: newEnd };
      applyRangeVisibility();
      rangeStatus.textContent = shifted && r.label
        ? r.label.replace(/\d+\s*-\s*\d+/, `${newStart}-${newEnd}`)
        : (r.label || `只看 ${newStart}-${newEnd} 楼`);
    }
    if (anchor && Number.isSafeInteger(anchor.origFloorId)) {
      const targetAnchorId = anchor.origFloorId >= insertedFloorId ? (anchor.origFloorId + 1) : anchor.origFloorId;
      let el = findMessage(targetAnchorId);
      if (!el && typeof triggerSlash === 'function') {
        try {
          await triggerSlash(`/chat-jump ${targetAnchorId}`);
          el = await waitForFloorInDom(targetAnchorId, 1500);
        } catch (_) {}
      }
      if (anchor.rangeSnap) applyRangeVisibility();
      if (el?.isConnected && !el.hasAttribute(HIDDEN_ATTR)) {
        stabilizedLocate(targetAnchorId, anchor.offsetTop);
        return { mode: 'anchor', floorId: targetAnchorId };
      }
    }
    if (latestId >= 0) {
      if (activeRange) clearRange(false);
      let latestEl = findMessage(latestId);
      if (!latestEl && typeof triggerSlash === 'function') {
        try {
          await triggerSlash(`/chat-jump ${latestId}`);
          latestEl = await waitForFloorInDom(latestId, 1500);
        } catch (_) {}
      }
      stabilizedLocateLatest(latestId);
      return { mode: 'latest', floorId: latestId };
    }
    return { mode: 'none', floorId: null };
  }

  function lastMessageId() {
    try {
      const msgs = readAllChatMessages();
      if (Array.isArray(msgs) && msgs.length) {
        const maxFromApi = msgs.reduce((acc, m) => { const id = Number(m?.message_id); return Number.isSafeInteger(id) ? Math.max(acc, id) : acc; }, -1);
        if (maxFromApi >= 0) return maxFromApi;
      }
    } catch (_) {}
    try { if (typeof getLastMessageId === 'function') { const n = getLastMessageId(); if (Number.isInteger(n)) return n; } } catch (_) {}
    let max = -1;
    chat.querySelectorAll('.mes[mesid]').forEach(el => { const n = Number(el.getAttribute('mesid')); if (Number.isInteger(n)) max = Math.max(max, n); });
    return max;
  }

  let busy = false, tipTimer = null;
  function clearTip() { if (tipTimer !== null) { win.clearTimeout(tipTimer); tipTimer = null; } tip.classList.remove('rfj-tip-visible'); }
  function setTip(s) {
    clearTip(); tip.textContent = s;
    if (!s) return;
    tip.classList.add('rfj-tip-visible');
    tipTimer = win.setTimeout(() => { tip.classList.remove('rfj-tip-visible'); tipTimer = null; },
      /失败|错误|无效|不存在|未找到|尚未|重新|正在|请|跳过|保护|仅填|区间|异常|全部隐藏|无法/.test(s) ? 3200 : 1800);
  }

  async function jump(id) {
    if (busy) { setTip('正在完成上一次操作，请稍后再试'); return; }
    if (!Number.isSafeInteger(id) || id < 0) { setTip('请输入有效的非负整数楼层号'); return; }
    const last = lastMessageId();
    if (last >= 0 && id > last) { setTip(`当前最高编号为 ${last}，请重新输入`); return; }
    busy = true;
    try {
      let target = findMessage(id);
      if (target) { stabilizedLocate(id); setTip(`已瞬间定位到第 ${id} 楼`); }
      else {
        setTip(`第 ${id} 楼尚未显示，正在请求酒馆加载…`);
        if (typeof triggerSlash !== 'function') throw new Error('未找到酒馆助手的 triggerSlash 接口');
        await triggerSlash(`/chat-jump ${id}`);
        target = await waitForFloorInDom(id, 1500);
        if (target) { stabilizedLocate(id); setTip(`已定位到第 ${id} 楼`); }
        else setTip(`已请求跳转第 ${id} 楼；请检查是否加载了历史消息`);
      }
    } catch (err) { setTip(`跳转失败：${err?.message || '请检查聊天是否已打开'}`); }
    finally { busy = false; }
  }

  async function showRange(start, end, focusFloor = start, statusLabel = null) {
    const last = lastMessageId();
    if (last >= 0 && start > last) { setTip(`当前最高编号为 ${last}，请重新输入`); return; }
    const clampedStart = Math.max(0, start);
    const clampedEnd = last >= 0 ? Math.min(end, last) : end;
    const clampedFocus = clampN(focusFloor, clampedStart, Math.max(clampedStart, clampedEnd));
    let anchor = findMessage(clampedFocus) || findMessage(clampedStart);
    if (!anchor && typeof triggerSlash === 'function') {
      setTip(`第 ${clampedFocus} 楼尚未显示，正在请求酒馆加载…`);
      await triggerSlash(`/chat-jump ${clampedFocus}`);
      anchor = await waitForFloorInDom(clampedFocus, 1500) || findMessage(clampedStart);
    }
    await new Promise(r => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));
    activeRange = { start: clampedStart, end: clampedEnd };
    applyRangeVisibility();
    anchor = findMessage(clampedFocus) || findMessage(clampedStart);
    if (anchor) {
      const targetId = getMesId(anchor) ?? clampedFocus;
      stabilizedLocate(targetId);
    }
    rangeStatus.textContent = statusLabel || `只看 ${clampedStart}-${clampedEnd} 楼`;
    setTip(`已显示 ${clampedStart}-${clampedEnd} 楼，定位在第 ${clampedFocus} 层`);
  }

  async function jumpOrRangeFromInput() {
    if (busy) { setTip('正在完成上一次操作，请稍后再试'); return; }
    const parsed = parseJumpOrRange(input.value);
    if (parsed.kind === 'empty') { setTip('请输入楼层编号或区间，例如 100 或 1-10'); return; }
    if (parsed.kind === 'invalid') { setTip('格式无效，请输入如 100 或 1-10'); return; }
    if (parsed.kind === 'single') { clearRange(false); await jump(parsed.id); return; }
    busy = true;
    try { await showRange(parsed.start, parsed.end, parsed.start); }
    catch (err) { setTip(`区间显示失败：${err?.message || '请检查聊天是否已打开'}`); }
    finally { busy = false; }
  }

  function getProtectedFloorSet(msgs) {
    syncSumCfgFromControls();
    const protectedIds = new Set();
    const validIds = msgs.map(m => Number(m?.message_id)).filter(n => Number.isSafeInteger(n) && n >= 0).sort((a, b) => a - b);
    if (!validIds.length) return protectedIds;
    if (sumCfg.keepZero && validIds.includes(0)) protectedIds.add(0);
    if (sumCfg.keepLatestN && sumCfg.latestN > 0) {
      const tail = validIds.slice(-sumCfg.latestN);
      for (const id of tail) protectedIds.add(id);
    }
    return protectedIds;
  }

  async function setFloorsHiddenState(shouldHide) {
    if (busy) { setTip('正在完成上一次操作，请稍后再试'); return; }
    const parsed = parseJumpOrRange(visInput.value);
    if (parsed.kind === 'empty') { setTip('请输入要隐藏/显示的楼层或区间，如 5 或 1-10'); return; }
    if (parsed.kind === 'invalid') { setTip('格式无效，请输入如 5 或 1-10'); return; }
    const msgs = readAllChatMessages();
    if (!Array.isArray(msgs) || !msgs.length) { setTip('当前没有可操作的聊天楼层'); return; }
    const maxId = msgs.reduce((acc, m) => { const id = Number(m?.message_id); return Number.isSafeInteger(id) ? Math.max(acc, id) : acc; }, -1);
    if (maxId < 0) { setTip('当前没有可操作的聊天楼层'); return; }
    const start = parsed.kind === 'single' ? parsed.id : parsed.start;
    const end = parsed.kind === 'single' ? parsed.id : parsed.end;
    if (start > maxId) { setTip(`当前最高楼层为 ${maxId}，请重新输入`); return; }
    const clampedEnd = Math.min(end, maxId);
    const existSet = new Set(msgs.map(m => Number(m?.message_id)).filter(n => Number.isSafeInteger(n) && n >= 0));
    const protectedSet = shouldHide ? getProtectedFloorSet(msgs) : new Set();
    const updates = [];
    let skippedProtected = 0;
    for (let id = start; id <= clampedEnd; id++) {
      if (!existSet.has(id)) continue;
      if (shouldHide && protectedSet.has(id)) { skippedProtected++; continue; }
      updates.push({ message_id: id, is_hidden: shouldHide });
    }
    if (!updates.length) {
      setTip(skippedProtected ? '所选楼层受保护（第0层或最新N层），无法隐藏' : '指定范围内没有有效楼层');
      return;
    }
    busy = true;
    try {
      markInternalChatReload(3500);
      const res = writeChatMessages(updates, { refresh: 'all' });
      if (!res) throw new Error('酒馆助手 setChatMessages 接口不可用');
      await res;
      refreshChatFloorStats();
      const label = start === clampedEnd ? `第 ${start} 楼` : `${start}-${clampedEnd} 楼（共 ${updates.length} 楼）`;
      const skipNote = skippedProtected ? `（已跳过 ${skippedProtected} 层受保护楼层）` : '';
      setTip(`已${shouldHide ? '隐藏' : '显示'}${label}${skipNote}`);
    } catch (err) {
      setTip(`操作失败：${err?.message || '无法修改楼层状态'}`);
    } finally {
      busy = false;
    }
  }

  // ==================== 总结 & 原生上下文拦截模块 (v2.4.1) ====================
  let activeSummaryRange = null;
  let capturingSummaryRun = null;
  let lastActualSummarySnapshot = null;
  let lastSummaryTask = null;
  let currentResultState = null;
  let currentPreviewMode = 'planned';
  let previewHitMarks = [], previewHitIndex = -1;
  let internalReloadUntil = 0;
  let lastKnownChatSig = '';

  function getSTContext() {
    try { if (typeof SillyTavern !== 'undefined' && typeof SillyTavern.getContext === 'function') return SillyTavern.getContext(); } catch (_) {}
    try { if (win.SillyTavern && typeof win.SillyTavern.getContext === 'function') return win.SillyTavern.getContext(); } catch (_) {}
    return null;
  }
  function getEventSource() {
    const ctx = getSTContext();
    return ctx?.eventSource || win.eventSource || null;
  }
  function getEventTypes() {
    const ctx = getSTContext();
    return ctx?.event_types || win.event_types || (typeof tavern_events !== 'undefined' && tavern_events) || win.tavern_events || {};
  }
  function getCurrentChatSignature() {
    const ctx = getSTContext();
    if (ctx) {
      const charPart = ctx.groupId ? `g:${ctx.groupId}` : `c:${ctx.characterId ?? ctx.name2 ?? ''}`;
      const chatId = ctx.chatId || ctx.chat_id || '';
      if (chatId) return `${charPart}::${chatId}`;
      const firstSend = Array.isArray(ctx.chat) && ctx.chat[0] ? (ctx.chat[0].send_date || '') : '';
      return `${charPart}::${firstSend}`;
    }
    const msgs = readAllChatMessages();
    const firstMsg = Array.isArray(msgs) && msgs[0] ? String(msgs[0].message || '').slice(0, 32) : '';
    return `fallback::${firstMsg}`;
  }
  function markInternalChatReload(ms = 4500) {
    internalReloadUntil = Math.max(internalReloadUntil, Date.now() + ms);
  }
  function saveSnapshotToSession(snapshot) {
    if (!sessStorage || !snapshot) return;
    try {
      const chatSig = getCurrentChatSignature();
      sessStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ chatSig, snapshot }));
    } catch (_) {}
  }
  function loadSnapshotFromSession(targetSig = getCurrentChatSignature()) {
    if (!sessStorage) return null;
    try {
      const raw = JSON.parse(sessStorage.getItem(SNAPSHOT_KEY) || 'null');
      if (!raw || !raw.snapshot) return null;
      if (!targetSig || !raw.chatSig || raw.chatSig === targetSig) return raw.snapshot;
      return null;
    } catch (_) { return null; }
  }
  function updateLastSnapshotBtnUI() {
    const hasSnap = !!lastActualSummarySnapshot;
    if (sumLastBtn) sumLastBtn.disabled = !hasSnap;
    if (modeActualBtn) modeActualBtn.disabled = !hasSnap;
  }
  lastKnownChatSig = getCurrentChatSignature();
  lastActualSummarySnapshot = loadSnapshotFromSession(lastKnownChatSig);
  updateLastSnapshotBtnUI();

  function showBgProgress(text) {
    bgTextEl.textContent = text || '正在总结…';
    bgProgressEl.classList.add('rfj-bg-visible');
  }
  function hideBgProgress() {
    bgProgressEl.classList.remove('rfj-bg-visible');
  }
  function setResultCollapsed(collapsed) {
    resCollapseEl.classList.toggle('rfj-res-expanded', !collapsed);
    resCollapseBtn.setAttribute('aria-expanded', String(!collapsed));
    resCollapseArrow.textContent = collapsed ? '▸' : '▾';
    resCollapseHint.textContent = collapsed ? '点击展开' : '点击收起';
  }
  function closeResultModal() {
    resBackdrop.classList.remove('rfj-res-open');
    currentResultState = null;
  }
  function openResultModal(opts) {
    currentResultState = opts;
    resTitleEl.textContent = '总结结果';
    resBannerEl.classList.toggle('rfj-res-ok', !!opts.ok);
    resBannerEl.classList.toggle('rfj-res-err', !opts.ok);
    resHeadlineEl.textContent = opts.headline || (opts.ok ? '总结成功' : '总结失败');
    resSublineEl.textContent = opts.subline || '';
    const detailStr = (opts.detailLines || []).filter(Boolean).join('\n');
    resDetailsEl.textContent = detailStr;
    resDetailsEl.style.display = detailStr ? 'block' : 'none';
    const bodyText = String(opts.contentText || '');
    const charLen = bodyText.trim().length;
    if (charLen > 0) {
      resCollapseEl.style.display = 'flex';
      resCollapseLabel.textContent = `${opts.contentTitle || '总结生成内容'}（${charLen} 字）`;
      resContentHintEl.textContent = opts.ok ? '以下为本次 AI 生成的总结原文' : '可展开核对内容或错误详情';
      resContentEl.textContent = bodyText;
      setResultCollapsed(true);
    } else {
      resCollapseEl.style.display = 'none';
      resContentEl.textContent = '';
    }
    const showRetry = !opts.ok && !!opts.canRetry && !!opts.task;
    resRetryBtn.style.display = showRetry ? '' : 'none';
    resEditRetryBtn.style.display = showRetry ? '' : 'none';
    resSnapshotBtn.style.display = (opts.ok && lastActualSummarySnapshot) ? '' : 'none';
    resJumpBtn.style.display = (opts.ok && Number.isSafeInteger(opts.insertedFloorId)) ? '' : 'none';
    if (Number.isSafeInteger(opts.insertedFloorId)) {
      resJumpBtn.textContent = `定位到第 ${opts.insertedFloorId} 层`;
    }
    resCloseBtn.classList.toggle('rfj-btn-primary', !!opts.ok);
    resBackdrop.classList.add('rfj-res-open');
  }
  function clearPreviewSearchState() {
    previewHitMarks = [];
    previewHitIndex = -1;
    previewCountEl.textContent = '已找到 0/0 处';
    previewPrevBtn.disabled = true;
    previewNextBtn.disabled = true;
  }
  function closeSummaryModal() {
    modalBackdrop.classList.remove('rfj-modal-open');
    previewWrap.classList.remove('rfj-preview-visible');
    previewSectionsEl.replaceChildren();
    previewSearchInput.value = '';
    clearPreviewSearchState();
    modalStatusEl.textContent = '';
    auditNoteEl.textContent = '';
    activeSummaryRange = null;
    modalTextarea.disabled = false;
    modalClearBtn.disabled = false;
    modalPreviewBtn.style.display = '';
    modalConfirmBtn.style.display = '';
    modalConfirmBtn.disabled = false;
    modalCancelBtn.textContent = '取消';
  }

  function inspectSummaryRange(start, end, msgs) {
    const inRange = msgs
      .filter(m => { const id = Number(m?.message_id); return Number.isSafeInteger(id) && id >= start && id <= end; })
      .sort((a, b) => Number(a.message_id) - Number(b.message_id));
    const visibleInRange = inRange.filter(m => !m.is_hidden);
    const hiddenInRangeCount = inRange.length - visibleInRange.length;
    return { inRange, visibleInRange, hiddenInRangeCount };
  }

  function openSummaryModal() {
    const parsed = parseStrictlyRange(sumRangeInput.value);
    if (parsed.kind === 'empty') { setTip('请先在总结区输入楼层区间，例如 1-10'); return; }
    if (parsed.kind === 'not_range') { setTip('总结仅支持输入区间，如 1-10，不能输入单个楼层号'); return; }
    if (parsed.kind === 'invalid') { setTip('区间格式无效，请输入如 1-10'); return; }
    const msgs = readAllChatMessages();
    if (!Array.isArray(msgs) || !msgs.length) { setTip('当前聊天没有可总结的楼层'); return; }
    const maxId = msgs.reduce((acc, m) => { const id = Number(m?.message_id); return Number.isSafeInteger(id) ? Math.max(acc, id) : acc; }, -1);
    if (parsed.start > maxId) { setTip(`当前最高楼层为 ${maxId}，无法总结 ${parsed.start}-${parsed.end}`); return; }
    const clampedEnd = Math.min(parsed.end, maxId);
    const { inRange, visibleInRange, hiddenInRangeCount } = inspectSummaryRange(parsed.start, clampedEnd, msgs);
    if (!inRange.length) {
      setTip(`区间 ${parsed.start}-${clampedEnd} 内没有有效楼层`);
      return;
    }
    if (!visibleInRange.length) {
      setTip(`区间 ${parsed.start}-${clampedEnd} 内楼层已全部隐藏（共 ${hiddenInRangeCount} 层），无法总结`);
      return;
    }

    const targetFloor = clampedEnd + 1;
    activeSummaryRange = { start: parsed.start, end: clampedEnd, targetFloor };
    const curTag = getEffectiveSummaryTag();
    const defaultPromptWithTag = makeDefaultPrompt(curTag);
    modalTextarea.disabled = false;
    modalClearBtn.disabled = false;
    modalPreviewBtn.style.display = '';
    modalConfirmBtn.style.display = '';
    modalConfirmBtn.disabled = false;
    modalCancelBtn.textContent = '取消';
    modalTitleEl.textContent = `总结 ${parsed.start}-${clampedEnd} 楼层`;
    if (!sumCfg.customPrompt || !sumCfg.customPrompt.trim()) {
      modalTextarea.value = defaultPromptWithTag;
    } else {
      modalTextarea.value = applyTagToPrompt(sumCfg.customPrompt, curTag);
      sumCfg.customPrompt = modalTextarea.value;
      saveSumCfg();
    }
    modalTextarea.placeholder = defaultPromptWithTag;
    previewWrap.classList.remove('rfj-preview-visible');
    previewSectionsEl.replaceChildren();
    previewSearchInput.value = '';
    clearPreviewSearchState();
    auditNoteEl.textContent = '';
    currentPreviewMode = 'planned';
    modePlannedBtn.disabled = false;
    modePlannedBtn.setAttribute('aria-pressed', 'true');
    modeActualBtn.setAttribute('aria-pressed', 'false');
    updateLastSnapshotBtnUI();
    modalStatusEl.textContent = `当前最高 ${maxId} 层 · 完整原生上下文 · 有效 ${visibleInRange.length} 层${hiddenInRangeCount ? `（已忽略 ${hiddenInRangeCount} 层隐藏）` : ''} · 插入至第 ${targetFloor} 层`;
    modalBackdrop.classList.add('rfj-modal-open');
    modalTextarea.focus();
  }

  function openSummaryModalWithTask(task) {
    if (!task) return;
    sumRangeInput.value = `${task.start}-${task.end}`;
    openSummaryModal();
    if (modalBackdrop.classList.contains('rfj-modal-open') && task.promptText) {
      modalTextarea.value = task.promptText;
    }
  }

  function normLF(s) { return String(s ?? '').replace(/\r\n/g, '\n'); }
  function escapeRx(s) { return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function parseWholeOuterWrapper(text) {
    const s = normLF(text).trim();
    if (!s.startsWith('<')) return null;
    const openMatch = s.match(/^<([a-zA-Z_][a-zA-Z0-9_:-]*)(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?>/);
    if (!openMatch) return null;
    const tagName = openMatch[1];
    if (/^<\s*[^>]*\/\s*>$/.test(openMatch[0])) return null;
    const closeMatch = s.match(new RegExp(`<\\/\\s*(${escapeRx(tagName)})\\s*>$`, 'i'));
    if (!closeMatch) return null;

    const tagRx = new RegExp(`<(\\/?)\\s*${escapeRx(tagName)}(?=[\\s>/])(?:[^>"']|"[^"]*"|'[^']*')*>`, 'gi');
    let depth = 0, m;
    while ((m = tagRx.exec(s)) !== null) {
      const whole = m[0];
      const isClose = m[1] === '/';
      if (!isClose && /\/\s*>$/.test(whole)) continue;
      if (!isClose) depth++;
      else {
        depth--;
        if (depth === 0) {
          if (tagRx.lastIndex < s.length) return null;
          return {
            tagName,
            openStr: openMatch[0],
            closeStr: closeMatch[0],
            inner: s.slice(openMatch[0].length, s.length - closeMatch[0].length)
          };
        }
      }
    }
    return null;
  }

  function peelOuterXmlLayers(text, maxDepth = 6) {
    const layers = [];
    let cur = normLF(text).trim();
    layers.push(cur);
    for (let i = 0; i < maxDepth; i++) {
      const parsed = parseWholeOuterWrapper(cur);
      if (!parsed) break;
      const innerTrim = parsed.inner.trim();
      if (innerTrim === cur) break;
      cur = innerTrim;
      layers.push(cur);
    }
    return layers;
  }

  function hoistTagsOutsideOuterWrappers(text, openTag, closeTag) {
    let s = normLF(text);
    if (!openTag && !closeTag) return s;

    let changed = true, guard = 0;
    while (changed && guard++ < 6) {
      changed = false;
      const leadWS = s.match(/^\s*/)[0];
      const trailWS = s.match(/\s*$/)[0];
      const core = s.slice(leadWS.length, s.length - trailWS.length);
      const parsed = parseWholeOuterWrapper(core);
      if (!parsed) break;

      let inner = parsed.inner;
      let hoistedOpen = false, hoistedClose = false;

      if (openTag && !core.startsWith(openTag)) {
        const innerLead = inner.match(/^\s*/)[0];
        const innerAfterLead = inner.slice(innerLead.length);
        if (innerAfterLead.startsWith(openTag)) {
          inner = innerLead + innerAfterLead.slice(openTag.length).replace(/^\n?/, '');
          hoistedOpen = true;
        } else {
          const nextInner = hoistTagsOutsideOuterWrappers(inner, openTag, '');
          if (nextInner !== inner) {
            inner = nextInner;
            const l2 = inner.match(/^\s*/)[0];
            const a2 = inner.slice(l2.length);
            if (a2.startsWith(openTag)) {
              inner = l2 + a2.slice(openTag.length).replace(/^\n?/, '');
              hoistedOpen = true;
            }
          }
        }
      }

      if (closeTag && !core.endsWith(closeTag)) {
        const innerTrail = inner.match(/\s*$/)[0];
        const innerBeforeTrail = inner.slice(0, inner.length - innerTrail.length);
        if (innerBeforeTrail.endsWith(closeTag)) {
          inner = innerBeforeTrail.slice(0, innerBeforeTrail.length - closeTag.length).replace(/\n?$/, '') + innerTrail;
          hoistedClose = true;
        } else {
          const nextInner = hoistTagsOutsideOuterWrappers(inner, '', closeTag);
          if (nextInner !== inner) {
            inner = nextInner;
            const t2 = inner.match(/\s*$/)[0];
            const b2 = inner.slice(0, inner.length - t2.length);
            if (b2.endsWith(closeTag)) {
              inner = b2.slice(0, b2.length - closeTag.length).replace(/\n?$/, '') + t2;
              hoistedClose = true;
            }
          }
        }
      }

      if (hoistedOpen || hoistedClose) {
        s = `${leadWS}${hoistedOpen ? `${openTag}\n` : ''}${parsed.openStr}${inner}${parsed.closeStr}${hoistedClose ? `\n${closeTag}` : ''}${trailWS}`;
        changed = true;
      }
    }
    return s;
  }

  function buildFloorCandidates(floor, preset) {
    const baseSet = new Set();
    const add = v => {
      const s = normLF(v);
      if (s.trim()) baseSet.add(s);
    };
    add(floor.formattedAfterQuotes);
    add(floor.formatted);
    add(floor.macroExpanded);
    add(floor.rawContent);

    const exactSet = new Set();
    const wrapQuotes = !!preset?.settings?.wrap_user_messages_in_quotes && floor.role === 'user';
    const prefixMode = preset?.settings?.character_name_prefix;
    const hasNamePrefix = !!floor.name && (prefixMode === 'default' || prefixMode === 'content');

    for (const b of baseSet) {
      exactSet.add(b);
      if (wrapQuotes) exactSet.add(`"${b}"`);
      if (hasNamePrefix) {
        exactSet.add(`${floor.name}: ${b}`);
        if (wrapQuotes) {
          exactSet.add(`${floor.name}: "${b}"`);
          exactSet.add(`"${floor.name}: ${b}"`);
        }
      }
    }

    const exactList = [...exactSet].sort((a, b) => b.length - a.length);
    const trimmedList = [...new Set(exactList.map(s => s.trim()).filter(Boolean))];
    const baseTrimmed = [...new Set([...baseSet].map(s => s.trim()).filter(Boolean))];
    return {
      exactList,
      trimmedList,
      baseTrimmed,
      isEmptyFloor: !floor.formattedAfterQuotes.trim() && !floor.formatted.trim() && !floor.rawContent.trim()
    };
  }

  function buildSummaryGenerationPlan(start, end, tag, promptText) {
    const msgs = readAllChatMessages();
    if (!Array.isArray(msgs) || !msgs.length) throw new Error('无法读取聊天楼层数据');

    const { inRange, visibleInRange: visibleRaw, hiddenInRangeCount } = inspectSummaryRange(start, end, msgs);
    if (!inRange.length) throw new Error(`区间 ${start}-${end} 内没有有效楼层`);
    if (!visibleRaw.length) {
      throw new Error(`区间 ${start}-${end} 内楼层已全部隐藏（共 ${hiddenInRangeCount} 层），已阻止总结`);
    }

    const allVisibleRaw = msgs
      .filter(m => { const id = Number(m?.message_id); return Number.isSafeInteger(id) && id >= 0 && !m.is_hidden; })
      .sort((a, b) => Number(a.message_id) - Number(b.message_id));

    const preset = readInUsePreset();
    const totalVisible = allVisibleRaw.length;
    const firstRangeId = Number(visibleRaw[0].message_id);
    const lastRangeId = Number(visibleRaw[visibleRaw.length - 1].message_id);
    const wrapUserQuotes = !!preset?.settings?.wrap_user_messages_in_quotes;

    const allVisibleFloors = allVisibleRaw.map((m, idx) => {
      const id = Number(m.message_id);
      const role = (m.role === 'user' || m.role === 'assistant' || m.role === 'system') ? m.role : 'user';
      const name = String(m.name || '').trim();
      const rawContent = String(m.message ?? '');
      const macroExpanded = expandMacrosSafe(rawContent);
      const depth = Math.max(0, totalVisible - 1 - idx);
      const src = role === 'user' ? 'user_input' : 'ai_output';
      const quoted = (wrapUserQuotes && role === 'user') ? `"${macroExpanded}"` : macroExpanded;
      const formattedAfterQuotes = applyPromptRegexSafe(quoted, src, depth);
      const formatted = applyPromptRegexSafe(macroExpanded, src, depth);
      const inThisRange = id >= start && id <= end;
      const isFirstInRange = id === firstRangeId;
      const isLastInRange = id === lastRangeId;
      const candidates = buildFloorCandidates({ role, name, rawContent, macroExpanded, formatted, formattedAfterQuotes }, preset);
      return {
        id,
        idx,
        depth,
        role,
        name,
        rawContent,
        macroExpanded,
        formatted,
        formattedAfterQuotes,
        inRange: inThisRange,
        isFirstInRange,
        isLastInRange,
        candidates
      };
    });

    const visibleInRange = allVisibleFloors.filter(f => f.inRange);
    const firstRangeFloor = visibleInRange[0];
    const lastRangeFloor = visibleInRange[visibleInRange.length - 1];

    return {
      start,
      end,
      tag,
      promptText,
      preset,
      allVisibleFloors,
      visibleInRange,
      hiddenInRangeCount,
      firstRangeFloor,
      lastRangeFloor,
      firstRangeIdx: firstRangeFloor.idx,
      lastRangeIdx: lastRangeFloor.idx
    };
  }

  function getItemRole(item) {
    if (!item || typeof item !== 'object') return 'system';
    const raw = String(item.role || (item.is_user ? 'user' : (item.is_system ? 'system' : 'assistant'))).toLowerCase();
    return raw === 'model' ? 'assistant' : raw;
  }

  function getItemText(item) {
    if (typeof item === 'string') return item;
    if (!item || typeof item !== 'object') return String(item ?? '');
    if (typeof item.content === 'string') return item.content;
    if (Array.isArray(item.content)) return item.content.map(p => (typeof p === 'string' ? p : (typeof p?.text === 'string' ? p.text : ''))).join('\n');
    if (Array.isArray(item.parts)) return item.parts.map(p => (typeof p === 'string' ? p : (typeof p?.text === 'string' ? p.text : ''))).join('\n');
    if (typeof item.message === 'string') return item.message;
    if (typeof item.mes === 'string') return item.mes;
    return '';
  }

  function stripOuterTagIfPresent(text, openTag, closeTag) {
    let s = normLF(text);
    let hasOpen = false, hasClose = false;
    const trimmedStart = s.trimStart();
    if (openTag && trimmedStart.startsWith(openTag)) {
      hasOpen = true;
      s = trimmedStart.slice(openTag.length).replace(/^\n+/, '');
    }
    const trimmedEnd = s.trimEnd();
    if (closeTag && trimmedEnd.endsWith(closeTag)) {
      hasClose = true;
      s = trimmedEnd.slice(0, trimmedEnd.length - closeTag.length).replace(/\n+$/, '');
    }
    return { stripped: s, hasOpen, hasClose };
  }

  function stripOptionalPrefixAndQuotes(text, name) {
    const out = [text];
    const t = text.trim();
    if (t !== text) out.push(t);
    if (name) {
      const rx = new RegExp(`^${escapeRx(name)}:\\s*`);
      if (rx.test(t)) out.push(t.replace(rx, '').trim());
    }
    for (const v of [...out]) {
      if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
        const inner = v.slice(1, -1).trim();
        out.push(inner);
        if (name) {
          const rx = new RegExp(`^${escapeRx(name)}:\\s*`);
          if (rx.test(inner)) out.push(inner.replace(rx, '').trim());
        }
      }
    }
    return [...new Set(out)];
  }

  function prependTextToItem(item, prefix) {
    if (!item || typeof item !== 'object') return false;
    if (typeof item.content === 'string') { item.content = prefix + item.content; return true; }
    if (Array.isArray(item.content)) {
      for (let i = 0; i < item.content.length; i++) {
        const p = item.content[i];
        if (typeof p === 'string') { item.content[i] = prefix + p; return true; }
        if (p && typeof p === 'object' && typeof p.text === 'string') { p.text = prefix + p.text; return true; }
      }
      item.content.unshift({ type: 'text', text: prefix });
      return true;
    }
    if (Array.isArray(item.parts)) {
      for (let i = 0; i < item.parts.length; i++) {
        const p = item.parts[i];
        if (typeof p === 'string') { item.parts[i] = prefix + p; return true; }
        if (p && typeof p === 'object' && typeof p.text === 'string') { p.text = prefix + p.text; return true; }
      }
      item.parts.unshift({ text: prefix });
      return true;
    }
    if (typeof item.message === 'string') { item.message = prefix + item.message; return true; }
    if (typeof item.mes === 'string') { item.mes = prefix + item.mes; return true; }
    return false;
  }

  function appendTextToItem(item, suffix) {
    if (!item || typeof item !== 'object') return false;
    if (typeof item.content === 'string') { item.content = item.content + suffix; return true; }
    if (Array.isArray(item.content)) {
      for (let i = item.content.length - 1; i >= 0; i--) {
        const p = item.content[i];
        if (typeof p === 'string') { item.content[i] = p + suffix; return true; }
        if (p && typeof p === 'object' && typeof p.text === 'string') { p.text = p.text + suffix; return true; }
      }
      item.content.push({ type: 'text', text: suffix });
      return true;
    }
    if (Array.isArray(item.parts)) {
      for (let i = item.parts.length - 1; i >= 0; i--) {
        const p = item.parts[i];
        if (typeof p === 'string') { item.parts[i] = p + suffix; return true; }
        if (p && typeof p === 'object' && typeof p.text === 'string') { p.text = p.text + suffix; return true; }
      }
      item.parts.push({ text: suffix });
      return true;
    }
    if (typeof item.message === 'string') { item.message = item.message + suffix; return true; }
    if (typeof item.mes === 'string') { item.mes = item.mes + suffix; return true; }
    return false;
  }

  function transformItemStrings(item, transformer) {
    if (!item || typeof item !== 'object') return false;
    let changed = false;
    if (typeof item.content === 'string') {
      const next = transformer(item.content);
      if (next !== item.content) { item.content = next; changed = true; }
      return changed;
    }
    if (Array.isArray(item.content)) {
      for (let i = 0; i < item.content.length; i++) {
        const p = item.content[i];
        if (typeof p === 'string') {
          const next = transformer(p);
          if (next !== p) { item.content[i] = next; changed = true; }
        } else if (p && typeof p === 'object' && typeof p.text === 'string') {
          const next = transformer(p.text);
          if (next !== p.text) { p.text = next; changed = true; }
        }
      }
      return changed;
    }
    if (Array.isArray(item.parts)) {
      for (let i = 0; i < item.parts.length; i++) {
        const p = item.parts[i];
        if (typeof p === 'string') {
          const next = transformer(p);
          if (next !== p) { item.parts[i] = next; changed = true; }
        } else if (p && typeof p === 'object' && typeof p.text === 'string') {
          const next = transformer(p.text);
          if (next !== p.text) { p.text = next; changed = true; }
        }
      }
      return changed;
    }
    if (typeof item.message === 'string') {
      const next = transformer(item.message);
      if (next !== item.message) { item.message = next; changed = true; }
    }
    if (typeof item.mes === 'string') {
      const next = transformer(item.mes);
      if (next !== item.mes) { item.mes = next; changed = true; }
    }
    return changed;
  }

  function expandSpanAroundOuterWrappers(str, spanStart, spanEnd) {
    let start = spanStart, end = spanEnd;
    for (let guard = 0; guard < 6; guard++) {
      const before = str.slice(0, start);
      const after = str.slice(end);
      const openM = before.match(/(<([a-zA-Z_][a-zA-Z0-9_:-]*)(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?>)\s*$/);
      if (!openM || /\/\s*>$/.test(openM[1])) break;
      const closeM = after.match(new RegExp(`^\\s*(<\\/\\s*${escapeRx(openM[2])}\\s*>)`, 'i'));
      if (!closeM) break;
      start = before.length - openM[0].length;
      end = end + closeM[0].length;
    }
    return [start, end];
  }

  function spliceSubstringInItem(item, needle, openPrefix, closeSuffix, searchLimit) {
    if (!item || typeof item !== 'object' || !needle) return false;
    const trySpliceStr = str => {
      const norm = normLF(str);
      const area = typeof searchLimit === 'number' ? norm.slice(0, searchLimit) : norm;
      let idx = area.lastIndexOf(needle);
      if (idx === -1) return null;
      if (str !== norm) {
        idx = str.lastIndexOf(needle);
        if (idx === -1) return null;
      }
      const [wrapStart, wrapEnd] = expandSpanAroundOuterWrappers(str, idx, idx + needle.length);
      let res = str;
      if (closeSuffix && !str.slice(wrapEnd, wrapEnd + closeSuffix.length + 6).includes(closeSuffix.trim())) {
        res = res.slice(0, wrapEnd) + closeSuffix + res.slice(wrapEnd);
      }
      if (openPrefix && !str.slice(Math.max(0, wrapStart - openPrefix.length - 6), wrapStart).includes(openPrefix.trim())) {
        res = res.slice(0, wrapStart) + openPrefix + res.slice(wrapStart);
      }
      return res === str ? null : res;
    };
    if (typeof item.content === 'string') {
      const next = trySpliceStr(item.content);
      if (next !== null) { item.content = next; return true; }
      return false;
    }
    if (Array.isArray(item.content)) {
      for (let i = item.content.length - 1; i >= 0; i--) {
        const p = item.content[i];
        if (typeof p === 'string') {
          const next = trySpliceStr(p);
          if (next !== null) { item.content[i] = next; return true; }
        } else if (p && typeof p === 'object' && typeof p.text === 'string') {
          const next = trySpliceStr(p.text);
          if (next !== null) { p.text = next; return true; }
        }
      }
      return false;
    }
    if (Array.isArray(item.parts)) {
      for (let i = item.parts.length - 1; i >= 0; i--) {
        const p = item.parts[i];
        if (typeof p === 'string') {
          const next = trySpliceStr(p);
          if (next !== null) { item.parts[i] = next; return true; }
        } else if (p && typeof p === 'object' && typeof p.text === 'string') {
          const next = trySpliceStr(p.text);
          if (next !== null) { p.text = next; return true; }
        }
      }
      return false;
    }
    if (typeof item.message === 'string') {
      const next = trySpliceStr(item.message);
      if (next !== null) { item.message = next; return true; }
    }
    if (typeof item.mes === 'string') {
      const next = trySpliceStr(item.mes);
      if (next !== null) { item.mes = next; return true; }
    }
    return false;
  }

  function matchFloorAgainstItem(item, floor, openTag, closeTag, searchLimit) {
    const itemRole = getItemRole(item);
    const rawText = getItemText(item);
    const hoisted = hoistTagsOutsideOuterWrappers(rawText, openTag, closeTag);
    const { stripped, hasOpen, hasClose } = stripOuterTagIfPresent(hoisted, openTag, closeTag);
    const trimmed = stripped.trim();

    const roleCompatible = itemRole === floor.role || (floor.role === 'system' && itemRole === 'user');
    if (!roleCompatible) return null;

    if (floor.candidates.isEmptyFloor) {
      if (itemRole === floor.role) {
        const layers = peelOuterXmlLayers(trimmed);
        if (layers.some(l => l === '')) return { matchType: 'whole', hasOpen, hasClose, needle: '' };
      }
      return null;
    }

    if (itemRole === floor.role) {
      const layers = peelOuterXmlLayers(trimmed);
      for (const layer of layers) {
        const afterInnerTag = stripOuterTagIfPresent(layer, openTag, closeTag).stripped.trim();
        const forms = stripOptionalPrefixAndQuotes(afterInnerTag, floor.name);
        for (const f of forms) {
          if (floor.candidates.trimmedList.includes(f) || floor.candidates.baseTrimmed.includes(f)) {
            return { matchType: 'whole', hasOpen, hasClose, needle: f };
          }
        }
      }
    }

    if (itemRole === 'system' && floor.role === 'system') {
      const norm = normLF(rawText);
      const area = typeof searchLimit === 'number' ? norm.slice(0, searchLimit) : norm;
      for (const cand of floor.candidates.exactList) {
        if (!cand) continue;
        const pos = area.lastIndexOf(cand);
        if (pos !== -1) {
          const atLineStart = pos === 0 || area[pos - 1] === '\n';
          if (cand.length >= 12 || atLineStart) {
            const [wrapStart, wrapEnd] = expandSpanAroundOuterWrappers(norm, pos, pos + cand.length);
            const subHasOpen = openTag ? norm.slice(Math.max(0, wrapStart - openTag.length - 6), wrapStart).includes(openTag) : false;
            const subHasClose = closeTag ? norm.slice(wrapEnd, wrapEnd + closeTag.length + 6).includes(closeTag) : false;
            return { matchType: 'substring', offset: wrapStart, length: cand.length, needle: cand, hasOpen: subHasOpen, hasClose: subHasClose };
          }
        }
      }
    }

    return null;
  }

  function locateRangeInMessages(items, plan) {
    if (!Array.isArray(items) || !items.length || !plan?.allVisibleFloors?.length) {
      return { firstMatch: null, lastMatch: null, promptIdx: -1 };
    }
    const openTag = `<${plan.tag}>`;
    const closeTag = `</${plan.tag}>`;
    const normPrompt = normLF(plan.promptText || '').trim();

    let promptIdx = -1;
    if (normPrompt) {
      for (let i = items.length - 1; i >= 0; i--) {
        if (getItemRole(items[i]) !== 'user') continue;
        const txt = normLF(getItemText(items[i])).trim();
        if (txt === normPrompt || txt.includes(normPrompt)) { promptIdx = i; break; }
      }
    }

    const chatUpperBound = promptIdx > 0 ? promptIdx - 1 : items.length - 1;
    let mCursor = chatUpperBound;
    const squashedLimits = new Map();
    const matchedByFloorIdx = new Map();

    for (let uIdx = plan.allVisibleFloors.length - 1; uIdx >= plan.firstRangeIdx; uIdx--) {
      const floor = plan.allVisibleFloors[uIdx];
      let found = null;
      for (let k = mCursor; k >= 0; k--) {
        const limit = squashedLimits.get(k);
        const hit = matchFloorAgainstItem(items[k], floor, openTag, closeTag, limit);
        if (hit) {
          found = { itemIdx: k, floor, ...hit };
          if (hit.matchType === 'substring') {
            squashedLimits.set(k, hit.offset);
            mCursor = k;
          } else {
            mCursor = k - 1;
          }
          break;
        }
      }
      if (found) matchedByFloorIdx.set(uIdx, found);
    }

    return {
      firstMatch: matchedByFloorIdx.get(plan.firstRangeIdx) || null,
      lastMatch: matchedByFloorIdx.get(plan.lastRangeIdx) || null,
      promptIdx
    };
  }

  function hoistTagsInMessages(items, plan) {
    if (!Array.isArray(items) || !items.length || !plan) return false;
    const openTag = `<${plan.tag}>`;
    const closeTag = `</${plan.tag}>`;
    let changed = false;
    for (const item of items) {
      const txt = getItemText(item);
      if (!txt || (!txt.includes(openTag) && !txt.includes(closeTag))) continue;
      if (transformItemStrings(item, s => hoistTagsOutsideOuterWrappers(s, openTag, closeTag))) changed = true;
    }
    return changed;
  }

  function injectTagsIntoMessageList(items, plan) {
    if (!Array.isArray(items) || !items.length || !plan) return { ok: false, modified: false, reason: 'empty' };
    const openTag = `<${plan.tag}>`;
    const closeTag = `</${plan.tag}>`;
    let modified = hoistTagsInMessages(items, plan);

    const { firstMatch, lastMatch } = locateRangeInMessages(items, plan);
    if (!firstMatch || !lastMatch) {
      return { ok: false, modified, reason: !firstMatch && !lastMatch ? 'neither_matched' : (!firstMatch ? 'first_not_matched' : 'last_not_matched') };
    }
    if (firstMatch.itemIdx > lastMatch.itemIdx) {
      return { ok: false, modified, reason: 'order_inverted' };
    }

    if (firstMatch.itemIdx === lastMatch.itemIdx) {
      const item = items[firstMatch.itemIdx];
      if (firstMatch.matchType === 'whole' && lastMatch.matchType === 'whole') {
        if (!firstMatch.hasOpen && prependTextToItem(item, `${openTag}\n`)) modified = true;
        if (!lastMatch.hasClose && appendTextToItem(item, `\n${closeTag}`)) modified = true;
      } else if (plan.firstRangeIdx === plan.lastRangeIdx) {
        const openP = firstMatch.hasOpen ? '' : `${openTag}\n`;
        const closeS = lastMatch.hasClose ? '' : `\n${closeTag}`;
        if ((openP || closeS) && spliceSubstringInItem(item, firstMatch.needle, openP, closeS)) modified = true;
      } else {
        if (!lastMatch.hasClose && spliceSubstringInItem(item, lastMatch.needle, '', `\n${closeTag}`)) modified = true;
        if (!firstMatch.hasOpen && spliceSubstringInItem(item, firstMatch.needle, `${openTag}\n`, '', lastMatch.offset)) modified = true;
      }
      return { ok: true, modified, firstIdx: firstMatch.itemIdx, lastIdx: lastMatch.itemIdx };
    }

    const firstItem = items[firstMatch.itemIdx];
    const lastItem = items[lastMatch.itemIdx];
    if (!firstMatch.hasOpen) {
      if (firstMatch.matchType === 'whole') {
        if (prependTextToItem(firstItem, `${openTag}\n`)) modified = true;
      } else if (spliceSubstringInItem(firstItem, firstMatch.needle, `${openTag}\n`, '')) {
        modified = true;
      }
    }
    if (!lastMatch.hasClose) {
      if (lastMatch.matchType === 'whole') {
        if (appendTextToItem(lastItem, `\n${closeTag}`)) modified = true;
      } else if (spliceSubstringInItem(lastItem, lastMatch.needle, '', `\n${closeTag}`)) {
        modified = true;
      }
    }
    return { ok: true, modified, firstIdx: firstMatch.itemIdx, lastIdx: lastMatch.itemIdx };
  }
// [PART 1 END - 请回复“继续”获取第 2/2 部分]
  // ==================== 世界书扫描与发前预览 ====================
  function matchWorldbookKey(scanLower, rawKey) {
    if (rawKey instanceof RegExp) {
      try { return new RegExp(rawKey.source, rawKey.flags.replace(/g/g, '')).test(scanLower); } catch (_) { return false; }
    }
    const s = String(rawKey || '').trim();
    if (!s) return false;
    if (s.length >= 2 && s.startsWith('/') && /\/[a-z]*$/i.test(s)) {
      const lastSlash = s.lastIndexOf('/');
      if (lastSlash > 0) {
        try {
          const rx = new RegExp(s.slice(1, lastSlash), s.slice(lastSlash + 1).replace(/g/g, ''));
          return rx.test(scanLower);
        } catch (_) {}
      }
    }
    return scanLower.includes(s.toLocaleLowerCase());
  }

  function isWorldbookEntryActivated(entry, scanLower) {
    if (!entry || entry.enabled === false) return false;
    const st = entry.strategy || {};
    if (st.type === 'constant') return true;
    if (st.type === 'vectorized') return false;
    const keys = Array.isArray(st.keys) ? st.keys : [];
    if (!keys.length) return false;
    const primaryHit = keys.some(k => matchWorldbookKey(scanLower, k));
    if (!primaryHit) return false;
    const secKeys = Array.isArray(st.keys_secondary?.keys) ? st.keys_secondary.keys.filter(Boolean) : [];
    if (!secKeys.length) return true;
    const logic = st.keys_secondary?.logic || 'and_any';
    const hits = secKeys.map(k => matchWorldbookKey(scanLower, k));
    if (logic === 'and_all') return hits.every(Boolean);
    if (logic === 'not_all') return !hits.every(Boolean);
    if (logic === 'not_any') return !hits.some(Boolean);
    return hits.some(Boolean);
  }

  async function collectActivatedWorldbookBuckets(scanSourceText) {
    const bookNames = collectActiveWorldbookNames();
    const buckets = {
      before_character_definition: [],
      after_character_definition: [],
      before_example_messages: [],
      after_example_messages: [],
      before_author_note: [],
      after_author_note: []
    };
    const atDepthList = [];
    let totalBooks = bookNames.length, outletCount = 0, activeCount = 0;
    const scanLower = String(scanSourceText || '').toLocaleLowerCase();

    for (const bookName of bookNames) {
      const entries = await readWorldbookSafe(bookName);
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!isWorldbookEntryActivated(entry, scanLower)) continue;
        const posType = entry.position?.type || 'before_character_definition';
        if (posType === 'outlet') { outletCount++; continue; }
        const rawContent = String(entry.content ?? '');
        if (!rawContent.trim()) continue;
        const expanded = applyPromptRegexSafe(expandMacrosSafe(rawContent), 'world_info');
        const item = {
          bookName,
          name: entry.name || `条目 #${entry.uid ?? ''}`,
          role: entry.position?.role || 'system',
          depth: Math.max(0, Number(entry.position?.depth ?? 4)),
          order: Number(entry.position?.order ?? 100),
          strategyType: entry.strategy?.type || 'selective',
          content: expanded
        };
        if (posType === 'at_depth') atDepthList.push(item);
        else if (buckets[posType]) buckets[posType].push(item);
        else buckets.before_character_definition.push(item);
        activeCount++;
      }
    }
    for (const k of Object.keys(buckets)) buckets[k].sort((a, b) => a.order - b.order);
    atDepthList.sort((a, b) => (b.depth - a.depth) || (a.order - b.order));
    return { buckets, atDepthList, bookNames, totalBooks, outletCount, activeCount };
  }

  // 与酒馆底层顺序保持一致：先宏展开 -> 用户消息加引号 -> 提示词正则（如 <observed_piece> 封装） -> 角色名前缀
  function applyPresetFloorFormatting(floor, preset, charName) {
    let text = floor.formattedAfterQuotes ?? floor.formatted;
    const prefixMode = preset?.settings?.character_name_prefix;
    if (floor.name && (prefixMode === 'content' || (prefixMode === 'default' && floor.name !== charName))) {
      text = `${floor.name}: ${text}`;
    }
    return text;
  }

  async function buildFullPromptSections(plan, applyTags = true) {
    const preset = plan.preset || readInUsePreset();
    const charData = readCharDataSafe();
    const personaData = readPersonaSafe();
    const charName = String(charData?.name ?? getSTContext()?.name2 ?? '').trim();
    const charDesc = String(charData?.description ?? charData?.data?.description ?? '');
    const charPers = String(charData?.personality ?? charData?.data?.personality ?? '');
    const charScen = String(charData?.scenario ?? charData?.data?.scenario ?? '');
    const charExamples = String(charData?.mes_example ?? charData?.data?.mes_example ?? '');
    const personaDesc = String(personaData?.description ?? '');

    const allFloorTexts = plan.allVisibleFloors.map(f => f.formattedAfterQuotes ?? f.formatted).join('\n');
    const scanSource = [allFloorTexts, plan.promptText, charDesc, charPers, charScen].join('\n');
    const wb = await collectActivatedWorldbookBuckets(scanSource);

    const sections = [];
    const pushWorldbookBucket = (bucketName, label) => {
      const list = wb.buckets[bucketName] || [];
      for (const item of list) {
        sections.push({
          kind: 'worldbook',
          title: `世界书(${item.bookName}): ${item.name}`,
          role: item.role || 'system',
          badge: `${item.role || 'system'} · ${item.strategyType === 'constant' ? '蓝灯' : '绿灯'} · ${label}`,
          content: item.content,
          isRange: false,
          openByDefault: false
        });
      }
    };
    const pushExpandedTextSection = (title, role, badge, rawText) => {
      const trimmed = String(rawText || '');
      if (!trimmed.trim()) return;
      const expanded = applyPromptRegexSafe(expandMacrosSafe(trimmed), 'world_info');
      if (!expanded.trim()) return;
      sections.push({ kind: 'placeholder', title, role, badge, content: expanded, isRange: false, openByDefault: false });
    };

    const allPrompts = Array.isArray(preset?.prompts) ? preset.prompts.filter(p => p && p.enabled !== false) : [];
    const relativePrompts = allPrompts.filter(p => p.position?.type !== 'in_chat');
    const inChatPrompts = allPrompts.filter(p => p.position?.type === 'in_chat');
    const chatIdx = relativePrompts.findIndex(p => p.id === 'chatHistory');
    const beforeRel = chatIdx >= 0 ? relativePrompts.slice(0, chatIdx) : relativePrompts;
    const afterRel = chatIdx >= 0 ? relativePrompts.slice(chatIdx + 1) : [];

    const pushPresetPrompt = (p, extraTag, isRangeArea = false) => {
      if (typeof p.content === 'string') {
        const src = p.role === 'user' ? 'user_input' : 'ai_output';
        const expanded = applyPromptRegexSafe(expandMacrosSafe(p.content), src);
        if (!expanded.trim()) return;
        sections.push({
          kind: 'preset',
          title: `预设: ${p.name || p.id}${extraTag ? ` (${extraTag})` : ''}`,
          role: p.role || 'system',
          badge: p.role || 'system',
          content: expanded,
          isRange: isRangeArea,
          openByDefault: false
        });
        return;
      }
      if (p.id === 'worldInfoBefore') pushWorldbookBucket('before_character_definition', '角色前');
      else if (p.id === 'worldInfoAfter') pushWorldbookBucket('after_character_definition', '角色后');
      else if (p.id === 'personaDescription') pushExpandedTextSection(`玩家人设 (${personaData?.name || 'current'})`, p.role || 'system', 'persona', personaDesc);
      else if (p.id === 'charDescription') pushExpandedTextSection(`角色卡描述 (${charData?.name || 'current'})`, p.role || 'system', 'char_desc', charDesc);
      else if (p.id === 'charPersonality') pushExpandedTextSection('角色性格', p.role || 'system', 'char_pers', charPers);
      else if (p.id === 'scenario') pushExpandedTextSection('情景设定', p.role || 'system', 'scenario', charScen);
      else if (p.id === 'dialogueExamples') {
        pushWorldbookBucket('before_example_messages', '示例前');
        pushExpandedTextSection('对话示例', p.role || 'system', 'examples', charExamples);
        pushWorldbookBucket('after_example_messages', '示例后');
      }
    };

    for (const p of beforeRel) pushPresetPrompt(p);
    pushWorldbookBucket('before_author_note', '作者注释前');
    pushWorldbookBucket('after_author_note', '作者注释后');

    const depthItems = [];
    for (const w of wb.atDepthList) depthItems.push({ kind: 'worldbook', depth: w.depth, order: w.order, wbItem: w });
    for (const p of inChatPrompts) depthItems.push({ kind: 'preset', depth: Math.max(0, Number(p.position?.depth ?? 0)), order: Number(p.position?.order ?? 0), presetItem: p });
    depthItems.sort((a, b) => (b.depth - a.depth) || (a.order - b.order));

    const pushDepthItem = di => {
      const betweenRange = di.depth > plan.lastRangeFloor.depth && di.depth <= plan.firstRangeFloor.depth;
      if (di.kind === 'worldbook') {
        const w = di.wbItem;
        sections.push({
          kind: 'worldbook',
          title: `世界书(${w.bookName}): ${w.name} (深度 ${w.depth})`,
          role: w.role || 'system',
          badge: `${w.role || 'system'} · ${w.strategyType === 'constant' ? '蓝灯' : '绿灯'} · 深度 ${w.depth}`,
          content: w.content,
          isRange: betweenRange,
          openByDefault: false
        });
      } else {
        pushPresetPrompt(di.presetItem, `深度 ${di.depth}`, betweenRange);
      }
    };

    const totalVisible = plan.allVisibleFloors.length;
    for (const di of depthItems.filter(d => d.depth >= totalVisible)) pushDepthItem(di);

    const openTag = `<${plan.tag}>`;
    const closeTag = `</${plan.tag}>`;

    for (let i = 0; i < totalVisible; i++) {
      const depthBeforeThis = totalVisible - i;
      for (const di of depthItems.filter(d => d.depth === depthBeforeThis)) pushDepthItem(di);

      const f = plan.allVisibleFloors[i];
      let content = applyPresetFloorFormatting(f, preset, charName);
      if (applyTags) {
        if (f.isFirstInRange && f.isLastInRange) content = `${openTag}\n${content}\n${closeTag}`;
        else if (f.isFirstInRange) content = `${openTag}\n${content}`;
        else if (f.isLastInRange) content = `${content}\n${closeTag}`;
      }

      let badge = f.role;
      if (f.isFirstInRange && f.isLastInRange) badge = `${f.role} · 外层 <${plan.tag}>...</${plan.tag}>`;
      else if (f.isFirstInRange) badge = `${f.role} · 起点 <${plan.tag}>`;
      else if (f.isLastInRange) badge = `${f.role} · 终点 </${plan.tag}>`;
      else if (f.inRange) badge = `${f.role} · 区间内`;

      sections.push({
        kind: f.inRange ? 'range_wrapped' : 'chat_floor',
        floorId: f.id,
        title: `#${f.id} ${f.role}${f.name ? ` (${f.name})` : ''}${f.inRange ? ' · 总结区间' : ''}`,
        role: f.role,
        badge,
        content,
        isRange: f.inRange,
        openByDefault: f.isFirstInRange || f.isLastInRange
      });
    }

    for (const di of depthItems.filter(d => d.depth === 0)) pushDepthItem(di);

    const quotedUserPrompt = preset?.settings?.wrap_user_messages_in_quotes ? `"${expandMacrosSafe(plan.promptText)}"` : expandMacrosSafe(plan.promptText);
    sections.push({
      kind: 'user_input',
      title: '总结指令 (user_input)',
      role: 'user',
      badge: `user · 含 <${plan.tag}>`,
      content: applyPromptRegexSafe(quotedUserPrompt, 'user_input'),
      isRange: false,
      openByDefault: true
    });

    for (const p of afterRel) pushPresetPrompt(p);

    const squashNote = preset?.settings?.squash_system_messages ? '已开启「压缩连续系统消息」，实发时相邻 system 段会被合并；' : '';
    const hiddenNote = plan.hiddenInRangeCount ? `区间内已忽略 ${plan.hiddenInRangeCount} 层隐藏楼层；` : '';
    const noteText = `原生完整上下文（共 ${totalVisible} 层未隐藏楼层，按「引号→提示词正则→外层标记」顺序预览）：已展开 ${wb.totalBooks} 本世界书（命中 ${wb.activeCount} 条，含深度条目）、角色卡与人设。${hiddenNote}${squashNote}最终实发以「上次实发」抓包为准。`;
    return { sections, noteText };
  }

  function normalizeCapturedItem(item) {
    if (typeof item === 'string') return { role: 'system', name: '', content: item };
    if (!item || typeof item !== 'object') return { role: 'system', name: '', content: String(item ?? '') };
    return { role: getItemRole(item), name: item.name ? String(item.name) : '', content: getItemText(item) };
  }

  function extractCapturedItemsFromBodyObj(url, data) {
    if (!data || typeof data !== 'object' || data.dryRun) return null;
    const out = [];
    if (data.system) {
      const sysText = typeof data.system === 'string'
        ? data.system
        : (Array.isArray(data.system) ? data.system.map(p => p?.text || JSON.stringify(p)).join('\n') : JSON.stringify(data.system));
      if (sysText) out.push({ role: 'system', name: 'system', content: sysText });
    }
    const sysInstr = data.system_instruction || data.systemInstruction;
    if (sysInstr) {
      const txt = Array.isArray(sysInstr.parts) ? sysInstr.parts.map(p => p?.text || '').join('\n') : JSON.stringify(sysInstr);
      if (txt) out.push({ role: 'system', name: 'system_instruction', content: txt });
    }
    if (Array.isArray(data.messages) && data.messages.length) {
      for (const m of data.messages) out.push(normalizeCapturedItem(m));
      return { sourceType: 'fetch', url, items: out };
    }
    if (Array.isArray(data.contents) && data.contents.length) {
      for (const c of data.contents) out.push(normalizeCapturedItem(c));
      return { sourceType: 'fetch', url, items: out };
    }
    if (Array.isArray(data.chat) && data.chat.length) {
      for (const c of data.chat) out.push(normalizeCapturedItem(c));
      return { sourceType: 'fetch', url, items: out };
    }
    if (typeof data.prompt === 'string' && data.prompt.trim()) {
      out.push({ role: 'user', name: 'prompt', content: data.prompt });
      return { sourceType: 'fetch', url, items: out };
    }
    return null;
  }

  function buildCapturedSections(capturedArr, plan) {
    const openTag = `<${plan.tag}>`, closeTag = `</${plan.tag}>`;
    const normPrompt = normLF(plan.promptText || '').trim();
    const len = capturedArr.length;
    const loc = locateRangeInMessages(capturedArr, plan);
    const firstIdx = loc.firstMatch ? loc.firstMatch.itemIdx : -1;
    const lastIdx = loc.lastMatch ? loc.lastMatch.itemIdx : -1;

    return capturedArr.map((raw, idx) => {
      const item = normalizeCapturedItem(raw);
      const trimmed = item.content.trim();
      const isLastUser = (loc.promptIdx === idx) || (loc.promptIdx === -1 && idx === len - 1 && (item.role === 'user' || len === 1) && normPrompt && trimmed.includes(normPrompt));
      const hasOpen = item.content.includes(openTag);
      const hasClose = item.content.includes(closeTag);
      const inLocatedSpan = firstIdx >= 0 && lastIdx >= firstIdx && idx >= firstIdx && idx <= lastIdx && !isLastUser;
      const isRange = inLocatedSpan || hasOpen || hasClose;
      const isEndpoint = idx === firstIdx || idx === lastIdx || hasOpen || hasClose;

      let badge = item.role;
      if (isLastUser && !isRange) badge = `${item.role} · 总结指令`;
      else if (hasOpen && hasClose) badge = `${item.role} · 外层 <${plan.tag}>...</${plan.tag}>`;
      else if (hasOpen) badge = `${item.role} · 起点 <${plan.tag}>`;
      else if (hasClose) badge = `${item.role} · 终点 </${plan.tag}>`;
      else if (inLocatedSpan) badge = `${item.role} · 区间内`;

      return {
        kind: isLastUser && !isRange ? 'user_input' : (isRange ? 'range_wrapped' : 'captured'),
        title: isLastUser && !isRange
          ? `#${idx + 1} 总结指令 (user_input)`
          : `#${idx + 1} ${item.role}${item.name ? ` (${item.name})` : ''}${isRange ? ` · 区间 ${plan.start}-${plan.end}` : ''}`,
        role: item.role,
        badge,
        content: item.content,
        isRange,
        openByDefault: isEndpoint || isLastUser
      };
    });
  }

  function auditSummarySections(sections, plan) {
    const openTag = `<${plan.tag}>`, closeTag = `</${plan.tag}>`;
    const userSection = sections.find(s => s.kind === 'user_input') || sections[sections.length - 1];
    const historySections = sections.filter(s => s !== userSection || s.isRange);

    let openTotal = 0, closeTotal = 0;
    let firstOpenIdx = -1, lastCloseIdx = -1;
    const countSub = (str, sub) => (sub ? str.split(sub).length - 1 : 0);

    historySections.forEach((sec, idx) => {
      const oc = countSub(sec.content, openTag);
      const cc = countSub(sec.content, closeTag);
      if (oc > 0 && firstOpenIdx === -1) firstOpenIdx = idx;
      if (cc > 0) lastCloseIdx = idx;
      openTotal += oc;
      closeTotal += cc;
    });

    const firstRawProbe = plan.firstRangeFloor?.candidates?.baseTrimmed?.[0] || '';
    const firstLayers = peelOuterXmlLayers(firstRawProbe);
    const firstProbe = (firstLayers[firstLayers.length - 1] || firstRawProbe).slice(0, 48);

    const lastRawProbe = plan.lastRangeFloor?.candidates?.baseTrimmed?.[0] || '';
    const lastLayers = peelOuterXmlLayers(lastRawProbe);
    const lastInner = lastLayers[lastLayers.length - 1] || lastRawProbe;
    const lastProbe = lastInner.length > 48 ? lastInner.slice(-48) : lastInner;

    let openBeforeStart = false, closeAfterEnd = false;
    let trappedOpenTag = null, trappedCloseTag = null;

    if (firstOpenIdx >= 0 && lastCloseIdx >= firstOpenIdx) {
      const openText = normLF(historySections[firstOpenIdx].content);
      const closeText = normLF(historySections[lastCloseIdx].content);
      const oPos = openText.indexOf(openTag);
      const cPos = closeText.lastIndexOf(closeTag);
      const sPos = firstProbe ? openText.indexOf(firstProbe) : -1;
      const ePos = lastProbe ? closeText.lastIndexOf(lastProbe) : -1;

      const wrapOpen = parseWholeOuterWrapper(openText.trim());
      if (wrapOpen && wrapOpen.tagName !== plan.tag && !openText.trimStart().startsWith(openTag)) {
        trappedOpenTag = wrapOpen.tagName;
      }
      const wrapClose = parseWholeOuterWrapper(closeText.trim());
      if (wrapClose && wrapClose.tagName !== plan.tag && !closeText.trimEnd().endsWith(closeTag)) {
        trappedCloseTag = wrapClose.tagName;
      }

      openBeforeStart = oPos >= 0 && (sPos === -1 || oPos < sPos) && !trappedOpenTag;
      closeAfterEnd = cPos >= 0 && (ePos === -1 || cPos >= ePos + lastProbe.length - 1) && (firstOpenIdx !== lastCloseIdx || cPos > oPos) && !trappedCloseTag;
    }

    const promptHasTag = !!(userSection && userSection.content.includes(openTag));
    const ok = openTotal >= 1 && closeTotal >= 1 && firstOpenIdx >= 0 && lastCloseIdx >= firstOpenIdx && openBeforeStart && closeAfterEnd;
    const firstId = plan.firstRangeFloor.id;
    const lastId = plan.lastRangeFloor.id;
    const spanText = firstOpenIdx === lastCloseIdx ? `第 ${firstOpenIdx + 1}/${sections.length} 段` : `第 ${firstOpenIdx + 1}~${lastCloseIdx + 1}/${sections.length} 段`;

    if (ok) {
      return {
        ok: true,
        summary: `✅ 校验通过：${openTag} 已置于 #${firstId} 楼最外侧前、${closeTag} 已置于 #${lastId} 楼最外侧后（${spanText}，共 ${plan.visibleInRange.length} 层有效${plan.hiddenInRangeCount ? `，忽略 ${plan.hiddenInRangeCount} 隐藏` : ''}${promptHasTag ? ' · 指令标签一致' : ''}）`
      };
    }
    const issues = [];
    if (openTotal < 1 || closeTotal < 1) issues.push(`未找到完整的 ${openTag}...${closeTag}（开 ${openTotal} / 闭 ${closeTotal}）`);
    else {
      if (trappedOpenTag) issues.push(`${openTag} 被裹进了 <${trappedOpenTag}> 内部`);
      if (trappedCloseTag) issues.push(`${closeTag} 被裹进了 <${trappedCloseTag}> 内部`);
      if (!trappedOpenTag && !trappedCloseTag && (!openBeforeStart || !closeAfterEnd)) {
        issues.push(`标签未准确贴合在 #${firstId}-#${lastId} 首尾楼层外侧`);
      }
    }
    if (!promptHasTag) issues.push(`总结指令未包含 ${openTag}`);
    return { ok: false, summary: `⚠️ 校验提醒：${issues.join('；')}` };
  }

  function applyPreviewSearchHighlight(rawQuery) {
    const q = String(rawQuery || '').trim();
    const bodies = previewSectionsEl.querySelectorAll('.rfj-sec-body');
    bodies.forEach(body => {
      const raw = body.dataset.rawText ?? body.textContent ?? '';
      body.dataset.rawText = raw;
      body.textContent = raw;
    });
    clearPreviewSearchState();
    if (!q) return;
    const lowerQ = q.toLocaleLowerCase();
    const marks = [];
    bodies.forEach(body => {
      const raw = body.dataset.rawText || '';
      const lowerRaw = raw.toLocaleLowerCase();
      let pos = 0, idx = lowerRaw.indexOf(lowerQ, pos);
      if (idx === -1) return;
      const frag = doc.createDocumentFragment();
      while (idx !== -1) {
        if (idx > pos) frag.appendChild(doc.createTextNode(raw.slice(pos, idx)));
        const mark = doc.createElement('mark');
        mark.className = 'rfj-hit';
        mark.textContent = raw.slice(idx, idx + q.length);
        frag.appendChild(mark);
        marks.push(mark);
        pos = idx + q.length;
        idx = lowerRaw.indexOf(lowerQ, pos);
      }
      if (pos < raw.length) frag.appendChild(doc.createTextNode(raw.slice(pos)));
      body.replaceChildren(frag);
    });
    previewHitMarks = marks;
    if (!marks.length) {
      previewCountEl.textContent = '已找到 0/0 处';
      return;
    }
    previewPrevBtn.disabled = false;
    previewNextBtn.disabled = false;
    focusPreviewHit(0);
  }

  function focusPreviewHit(nextIndex) {
    if (!previewHitMarks.length) return;
    const total = previewHitMarks.length;
    const idx = ((nextIndex % total) + total) % total;
    if (previewHitIndex >= 0 && previewHitMarks[previewHitIndex]) {
      previewHitMarks[previewHitIndex].classList.remove('rfj-hit-active');
    }
    previewHitIndex = idx;
    const activeMark = previewHitMarks[idx];
    activeMark.classList.add('rfj-hit-active');
    previewCountEl.textContent = `已找到 ${idx + 1}/${total} 处`;
    const secItem = activeMark.closest('.rfj-sec-item');
    const secBody = activeMark.closest('.rfj-sec-body');
    if (secItem && !secItem.classList.contains('rfj-sec-open')) {
      secItem.classList.add('rfj-sec-open');
      const arrow = secItem.querySelector('.rfj-sec-arrow');
      if (arrow) arrow.textContent = '▾';
    }
    if (secBody) {
      const bodyRect = secBody.getBoundingClientRect();
      const markRect = activeMark.getBoundingClientRect();
      secBody.scrollTop = Math.max(0, secBody.scrollTop + (markRect.top - bodyRect.top) - secBody.clientHeight * 0.35);
    }
    if (secItem) {
      const listRect = previewSectionsEl.getBoundingClientRect();
      const markRect = activeMark.getBoundingClientRect();
      previewSectionsEl.scrollTop = Math.max(0, previewSectionsEl.scrollTop + (markRect.top - listRect.top) - previewSectionsEl.clientHeight * 0.35);
    }
  }

  function renderPreviewBundle(bundle, mode) {
    currentPreviewMode = mode;
    modePlannedBtn.setAttribute('aria-pressed', String(mode === 'planned'));
    modeActualBtn.setAttribute('aria-pressed', String(mode === 'actual'));
    auditBoxEl.classList.toggle('rfj-audit-ok', !!bundle.audit?.ok);
    auditBoxEl.classList.toggle('rfj-audit-warn', !bundle.audit?.ok);
    auditSourceEl.textContent = bundle.sourceLabel || '';
    auditSummaryEl.textContent = bundle.audit?.summary || '';
    auditNoteEl.textContent = bundle.noteText || '';
    auditNoteEl.style.display = bundle.noteText ? 'block' : 'none';
    previewSectionsEl.replaceChildren();
    if (!bundle.sections?.length) {
      const empty = doc.createElement('div');
      empty.className = 'rfj-preview-empty';
      empty.textContent = '无可展示的提示词段落';
      previewSectionsEl.appendChild(empty);
      clearPreviewSearchState();
      previewWrap.classList.add('rfj-preview-visible');
      return;
    }
    for (const sec of bundle.sections) {
      const item = doc.createElement('div');
      item.className = 'rfj-sec-item' + (sec.isRange ? ' rfj-sec-range' : '') + (sec.openByDefault ? ' rfj-sec-open' : '');
      const header = doc.createElement('button');
      header.type = 'button'; header.className = 'rfj-sec-header';
      const titleWrap = doc.createElement('span'); titleWrap.className = 'rfj-sec-title-wrap';
      const arrow = doc.createElement('span'); arrow.className = 'rfj-sec-arrow'; arrow.textContent = sec.openByDefault ? '▾' : '▸';
      const titleSpan = doc.createElement('span'); titleSpan.textContent = sec.title;
      titleWrap.append(arrow, titleSpan);
      const badge = doc.createElement('span'); badge.className = 'rfj-sec-badge'; badge.textContent = sec.badge || '';
      header.append(titleWrap, badge);
      const body = doc.createElement('div'); body.className = 'rfj-sec-body';
      body.dataset.rawText = sec.content || '';
      body.textContent = sec.content || '';
      header.addEventListener('click', () => {
        const opened = item.classList.toggle('rfj-sec-open');
        arrow.textContent = opened ? '▾' : '▸';
      });
      item.append(header, body);
      previewSectionsEl.appendChild(item);
    }
    previewWrap.classList.add('rfj-preview-visible');
    applyPreviewSearchHighlight(previewSearchInput.value);
  }

  async function renderPlannedPreview() {
    if (!activeSummaryRange) return;
    syncSumCfgFromControls();
    const { start, end } = activeSummaryRange;
    const tag = getEffectiveSummaryTag();
    const promptText = getEffectiveSummaryPrompt(tag);
    modalStatusEl.textContent = '正在读取预设、角色卡、人设、世界书与全量楼层以组装预览…';
    const plan = buildSummaryGenerationPlan(start, end, tag, promptText);
    const { sections, noteText } = await buildFullPromptSections(plan, true);
    const audit = auditSummarySections(sections, plan);
    renderPreviewBundle({
      sourceLabel: `发前完整预览（${start}-${end} 楼 · 标签 <${tag}>）`,
      sections,
      audit,
      noteText
    }, 'planned');
    modalStatusEl.textContent = `共 ${sections.length} 段 · 总结 ${start}-${end} 共 ${plan.visibleInRange.length} 层有效${plan.hiddenInRangeCount ? `（已忽略 ${plan.hiddenInRangeCount} 层隐藏）` : ''} · 全聊未隐藏 ${plan.allVisibleFloors.length} 层`;
  }

  function renderActualSnapshotPreview() {
    if (!lastActualSummarySnapshot) {
      setTip('当前聊天尚未执行过总结');
      return;
    }
    renderPreviewBundle(lastActualSummarySnapshot, 'actual');
    modalStatusEl.textContent = `实发记录时间：${lastActualSummarySnapshot.timeStr} · 区间 ${lastActualSummarySnapshot.start}-${lastActualSummarySnapshot.end} 楼`;
  }

  function openLastActualSnapshotModal() {
    if (!lastActualSummarySnapshot) {
      lastActualSummarySnapshot = loadSnapshotFromSession();
      updateLastSnapshotBtnUI();
    }
    if (!lastActualSummarySnapshot) { setTip('当前聊天尚未执行过总结'); return; }
    activeSummaryRange = null;
    modalTitleEl.textContent = `上次实发快照（${lastActualSummarySnapshot.start}-${lastActualSummarySnapshot.end} 楼）`;
    modalTextarea.value = lastActualSummarySnapshot.promptText || '';
    modalTextarea.disabled = true;
    modalClearBtn.disabled = true;
    modalPreviewBtn.style.display = 'none';
    modalConfirmBtn.style.display = 'none';
    modalCancelBtn.textContent = '关闭';
    modePlannedBtn.disabled = true;
    updateLastSnapshotBtnUI();
    previewSearchInput.value = '';
    renderActualSnapshotPreview();
    modalBackdrop.classList.add('rfj-modal-open');
  }

  function installTemporaryFetchTap(runRef) {
    const targets = [];
    if (typeof win.fetch === 'function') targets.push({ obj: win, orig: win.fetch });
    if (typeof window !== 'undefined' && window !== win && typeof window.fetch === 'function') targets.push({ obj: window, orig: window.fetch });
    for (const t of targets) {
      t.obj.fetch = function(reqInput, reqInit) {
        let isTargetReq = false;
        let nextInit = reqInit;
        try {
          if (runRef && capturingSummaryRun === runRef && reqInit && String(reqInit.method || '').toUpperCase() === 'POST') {
            const url = typeof reqInput === 'string' ? reqInput : (reqInput?.url || '');
            if (/generate|chat|completions|openai|claude|anthropic|google|gemini|mistral|cohere|openrouter|deepseek|custom/i.test(url)
              && !/tokenize|count|\/api\/chats\/|\/save|\/settings|\/extensions|\/characters|\/presets|\/worldinfo/i.test(url)) {
              isTargetReq = true;
              const bodyStr = typeof reqInit.body === 'string' ? reqInit.body : '';
              if (bodyStr) {
                try {
                  const data = JSON.parse(bodyStr);
                  if (data && typeof data === 'object' && !data.dryRun) {
                    const targetArr = Array.isArray(data.messages) ? data.messages
                      : (Array.isArray(data.contents) ? data.contents
                        : (Array.isArray(data.chat) ? data.chat : null));
                    if (targetArr && targetArr.length && runRef.plan) {
                      const inj = injectTagsIntoMessageList(targetArr, runRef.plan);
                      if (inj.ok) {
                        if (!runRef.injectedAt) runRef.injectedAt = 'fetch';
                        else if (inj.modified) runRef.injectedAt += '+fetch_hoist';
                        if (inj.modified) {
                          nextInit = Object.assign({}, reqInit, { body: JSON.stringify(data) });
                        }
                      }
                    }
                    const parsed = extractCapturedItemsFromBodyObj(url, data);
                    if (parsed?.items?.length) runRef.capturedFetch = parsed;
                  }
                } catch (_) {}
              }
            }
          }
        } catch (_) {}
        const promise = nextInit !== reqInit ? t.orig.call(this, reqInput, nextInit) : t.orig.apply(this, arguments);
        if (isTargetReq && promise && typeof promise.then === 'function') {
          promise.then(async res => {
            try {
              if (!res) return;
              if (!res.ok) {
                const errText = await res.clone().text().catch(() => '');
                runRef.fetchError = `HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}${errText ? ': ' + errText.slice(0, 300) : ''}`;
              } else {
                const ct = String(res.headers?.get?.('content-type') || '');
                if (ct.includes('application/json')) {
                  const txt = await res.clone().text().catch(() => '');
                  if (txt && txt.length <= 8192) {
                    try {
                      const json = JSON.parse(txt);
                      const apiErr = json?.error?.message || json?.error?.msg || (typeof json?.error === 'string' ? json.error : '');
                      if (apiErr) runRef.fetchError = String(apiErr).slice(0, 300);
                    } catch (_) {}
                  }
                }
              }
            } catch (_) {}
          }, err => {
            try { runRef.fetchError = err?.message || String(err); } catch (_) {}
          });
        }
        return promise;
      };
    }
    const toastrTargets = [];
    for (const scope of [win, typeof window !== 'undefined' ? window : null]) {
      try {
        if (scope?.toastr && typeof scope.toastr.error === 'function' && !toastrTargets.some(x => x.toastr === scope.toastr)) {
          const origErr = scope.toastr.error;
          toastrTargets.push({ toastr: scope.toastr, orig: origErr });
          scope.toastr.error = function(msg, title) {
            try {
              if (runRef && capturingSummaryRun === runRef) {
                const t = title ? `${String(title)}: ` : '';
                const m = String(msg ?? '').replace(/<[^>]+>/g, ' ').trim();
                if (m) runRef.toastrError = `${t}${m}`.slice(0, 300);
              }
            } catch (_) {}
            return origErr.apply(this, arguments);
          };
        }
      } catch (_) {}
    }
    return () => {
      for (const t of targets) { try { t.obj.fetch = t.orig; } catch (_) {} }
      for (const tt of toastrTargets) { try { tt.toastr.error = tt.orig; } catch (_) {} }
    };
  }

  function detectApiErrorReply(replyText, runRef) {
    if (runRef?.fetchError) return runRef.fetchError;
    const trimmed = String(replyText || '').trim();
    if (!trimmed) return 'AI 返回了空内容';
    if (/^\s*(?:\[\s*(?:API\s*(?:错误|Error)|Error|错误)\s*\]|(?:API|OpenAI|Claude|Anthropic|Gemini|Google|Custom(?:\s+endpoint)?|Fetch|Network)\s*Error\s*:)/i.test(trimmed)) {
      return trimmed.slice(0, 320);
    }
    if (trimmed.startsWith('{') && trimmed.endsWith('}') && trimmed.length <= 2500) {
      try {
        const obj = JSON.parse(trimmed);
        const errMsg = obj?.error?.message || obj?.error?.msg || (typeof obj?.error === 'string' ? obj.error : '') || (Number(obj?.status || obj?.statusCode) >= 400 ? (obj?.message || obj?.detail || '') : '');
        if (errMsg) return String(errMsg).slice(0, 320);
      } catch (_) {}
    }
    const shortErrPattern = /\b(?:failed with status \d{3}|status(?: code)?\s*(?:4\d{2}|5\d{2})|model not found|incorrect api key|invalid api key|authentication fails|401\s+unauthorized|unauthorized\s+(?:error|request|api\s*key)|rate limit(?: reached| exceeded)?|quota exceeded|insufficient_quota|context_length_exceeded|econnrefused|etimedout|bad gateway|service unavailable|gateway timeout)\b/i;
    if (trimmed.length <= 800 && shortErrPattern.test(trimmed)) return trimmed.slice(0, 320);
    if (runRef?.toastrError && trimmed.length <= 400) return `${runRef.toastrError}（${trimmed.slice(0, 180)}）`;
    return null;
  }

  async function runSummaryViaGenerate(plan) {
    const genFn = getGenerateFn();
    if (!genFn) throw new Error('未找到酒馆助手的 generate 接口');
    const runRef = {
      start: plan.start,
      end: plan.end,
      tag: plan.tag,
      promptText: plan.promptText,
      plan,
      capturedChat: null,
      captureEvent: null,
      capturedFetch: null,
      injectedAt: null,
      fetchError: null,
      toastrError: null
    };
    capturingSummaryRun = runRef;
    const restoreFetch = installTemporaryFetchTap(runRef);
    try {
      let rawReply;
      try {
        rawReply = await genFn({
          preset_name: 'in_use',
          user_input: plan.promptText,
          should_stream: false,
          should_silence: false
        });
      } catch (apiErr) {
        if (!runRef.fetchError) await new Promise(r => win.setTimeout(r, 30));
        const baseMsg = apiErr?.message || (typeof apiErr === 'string' ? apiErr : 'API 生成请求失败');
        const extra = runRef.fetchError && !baseMsg.includes(runRef.fetchError)
          ? `（${runRef.fetchError}）`
          : (runRef.toastrError && !baseMsg.includes(runRef.toastrError) ? `（${runRef.toastrError}）` : '');
        throw new Error(`${baseMsg}${extra}`);
      }
      const replyText = typeof rawReply === 'string'
        ? rawReply.trim()
        : (rawReply && typeof rawReply === 'object' && typeof rawReply.content === 'string' ? rawReply.content.trim() : '');
      if (!runRef.fetchError) await new Promise(r => win.setTimeout(r, 30));
      const detectedErr = detectApiErrorReply(replyText, runRef);
      if (detectedErr) {
        const err = new Error(detectedErr);
        err.rawReplyText = replyText;
        throw err;
      }

      const capFetch = runRef.capturedFetch;
      const capChat = runRef.capturedChat;
      const capEvent = runRef.captureEvent;
      let sections, sourceLabel, noteText = '';
      if (capFetch?.items?.length) {
        sections = buildCapturedSections(capFetch.items, plan);
        sourceLabel = `真实请求体抓包 (fetch · 共 ${capFetch.items.length} 段)`;
        noteText = `抓包端点：${capFetch.url || 'POST generate'} · 注入阶段：${runRef.injectedAt || 'event'}（真正发往 API 的完整原生顺序）`;
      } else if (capChat?.length) {
        sections = buildCapturedSections(capChat, plan);
        sourceLabel = `酒馆事件抓包 (${capEvent || 'SETTINGS_READY'} · 共 ${capChat.length} 段)`;
        noteText = `捕获自酒馆提示词组装事件 · 注入阶段：${runRef.injectedAt || capEvent || 'event'}（含全量未隐藏楼层、世界书与预设）`;
      } else {
        const built = await buildFullPromptSections(plan, false);
        sections = built.sections;
        sourceLabel = `未截获运行时事件/请求体（降级记录 · 共 ${sections.length} 段）`;
        noteText = `当前环境 generate() 未触发网页层事件或 fetch，标签可能未能动态插入。${built.noteText}`;
      }
      const audit = auditSummarySections(sections, plan);
      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      lastActualSummarySnapshot = {
        start: plan.start,
        end: plan.end,
        tag: plan.tag,
        promptText: plan.promptText,
        timeStr: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
        sourceLabel,
        noteText,
        sections,
        audit
      };
      saveSnapshotToSession(lastActualSummarySnapshot);
      updateLastSnapshotBtnUI();
      return { replyText, audit };
    } finally {
      restoreFetch();
      if (capturingSummaryRun === runRef) capturingSummaryRun = null;
    }
  }

  async function placeSummaryAtTargetFloor(targetFloor, summaryText) {
    const ctx = getSTContext();
    const msgs = readAllChatMessages() || [];
    const validIds = msgs.map(m => Number(m?.message_id)).filter(n => Number.isSafeInteger(n) && n >= 0);
    const curMaxId = validIds.length ? Math.max(...validIds) : -1;
    const insertAtEnd = curMaxId < 0 || targetFloor > curMaxId;
    const insertedFloorId = insertAtEnd ? (curMaxId + 1) : clampN(targetFloor, 0, curMaxId);
    const charName = ctx?.name2 || msgs.find(m => m?.role === 'assistant')?.name || '总结';
    const createFn = typeof createChatMessages === 'function' ? createChatMessages : pickApi('createChatMessages');
    markInternalChatReload(6000);
    if (createFn) {
      await createFn([{
        role: 'assistant',
        name: charName,
        message: summaryText,
        is_hidden: false,
        extra: { api: 'summary_floor_jump', summary_target_floor: insertedFloorId }
      }], {
        insert_before: insertAtEnd ? 'end' : insertedFloorId,
        refresh: 'all'
      });
      await waitForChatDomSettled(insertedFloorId, 1200);
      return { insertedFloorId, insertedAtEnd: insertAtEnd };
    }
    if (Array.isArray(ctx?.chat)) {
      const insertIdx = clampN(insertedFloorId, 0, ctx.chat.length);
      const nowTs = Date.now();
      ctx.chat.splice(insertIdx, 0, {
        name: charName,
        is_user: false,
        is_system: false,
        send_date: nowTs,
        mes: summaryText,
        swipe_id: 0,
        swipes: [summaryText],
        swipe_info: [{ send_date: nowTs, gen_started: nowTs, gen_finished: nowTs, extra: {} }],
        extra: { api: 'summary_floor_jump', summary_target_floor: insertedFloorId }
      });
      if (typeof ctx.saveChat === 'function') await ctx.saveChat();
      else if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional();
      if (typeof ctx.reloadCurrentChat === 'function') await ctx.reloadCurrentChat();
      else if (typeof writeChatMessages === 'function') await writeChatMessages([], { refresh: 'all' });
      else if (typeof ctx.clearChat === 'function' && typeof ctx.printMessages === 'function') {
        ctx.clearChat();
        await ctx.printMessages();
      }
      await waitForChatDomSettled(insertedFloorId, 1200);
      return { insertedFloorId, insertedAtEnd: insertAtEnd };
    }
    throw new Error('当前环境不支持将总结内容插入至指定楼层');
  }

  async function executeSummaryTask(task) {
    if (!task) return;
    if (busy) { setTip('正在完成上一次操作，请稍后再试'); return; }
    if (task.chatSig && getCurrentChatSignature() !== task.chatSig) {
      openResultModal({
        ok: false,
        task,
        canRetry: false,
        headline: '总结未执行',
        subline: '当前聊天已切换，无法对原聊天执行总结',
        detailLines: [`原总结区间：${task.start}-${task.end} 楼`],
        contentTitle: '',
        contentText: ''
      });
      return;
    }
    busy = true;
    showBgProgress(`正在总结 ${task.start}-${task.end} 楼…`);
    let generatedText = '';
    try {
      const plan = buildSummaryGenerationPlan(task.start, task.end, task.tag, task.promptText);
      const ignoreTxt = plan.hiddenInRangeCount ? `，已忽略 ${plan.hiddenInRangeCount} 层隐藏` : '';
      setTip(`正在总结 ${task.start}-${task.end} 楼（完整原生上下文，有效 ${plan.visibleInRange.length} 层${ignoreTxt}）…`);
      const { replyText, audit } = await runSummaryViaGenerate(plan);
      generatedText = replyText;
      if (task.chatSig && getCurrentChatSignature() !== task.chatSig) {
        openResultModal({
          ok: false,
          task,
          canRetry: false,
          headline: '总结已生成但未插入',
          subline: '等待期间检测到你切换了聊天窗口，为避免串台已取消插入楼层',
          detailLines: [`原总结区间：${task.start}-${task.end} 楼`, '可在下方展开复制本次已生成的总结内容。'],
          contentTitle: '已生成的总结内容（未插入）',
          contentText: replyText
        });
        return;
      }
      const viewportAnchor = task.shouldJump ? null : captureViewportAnchor();
      const { insertedFloorId, insertedAtEnd } = await placeSummaryAtTargetFloor(task.targetFloor, replyText);
      refreshChatFloorStats();
      let viewRestoreNote = '';
      if (task.shouldJump) {
        const nearStart = Math.max(0, insertedFloorId - task.nearRadius);
        const nearEnd = insertedFloorId + task.nearRadius;
        await showRange(nearStart, nearEnd, insertedFloorId, `附近 ${nearStart}-${nearEnd} 楼`);
        viewRestoreNote = `已切换为只看附近楼层视图并定位到第 ${insertedFloorId} 层（点击面板「恢复全部」可查看完整聊天与最新状态栏）。`;
      } else {
        const restored = await restoreViewportOrFallbackLatest(viewportAnchor, insertedFloorId);
        if (restored.mode === 'anchor') viewRestoreNote = '已无感插入总结楼层并保持当前屏幕阅读位置不变。';
        else if (restored.mode === 'latest') viewRestoreNote = `未能定位原阅读楼层，已兜底定位至最新第 ${restored.floorId} 层。`;
      }
      const detailLines = [];
      if (audit?.summary) detailLines.push(audit.summary);
      if (insertedAtEnd) {
        const depth0 = inspectMaxDepthZeroDisplayRegexes();
        if (depth0.length) {
          const names = depth0.slice(0, 4).map(r => `「${r.name}」`).join('、') + (depth0.length > 4 ? ` 等 ${depth0.length} 个` : '');
          detailLines.push(`提示：检测到仅限深度 0 生效的显示正则 ${names}。因总结插在末尾已占据深度 0，原最新楼层现为深度 1；若状态栏未显示，可将对应正则最大深度调为 ≥ 1。`);
        }
      }
      if (viewRestoreNote) detailLines.push(viewRestoreNote);
      setTip(`已在第 ${insertedFloorId} 层插入 ${task.start}-${task.end} 楼总结${audit?.ok ? '' : ' · ⚠️ 请核对标签'}`);
      openResultModal({
        ok: true,
        task,
        canRetry: false,
        insertedFloorId,
        headline: `总结成功 · 已插入第 ${insertedFloorId} 层`,
        subline: `总结区间：${task.start}-${task.end} 楼（有效 ${plan.visibleInRange.length} 层${plan.hiddenInRangeCount ? `，忽略 ${plan.hiddenInRangeCount} 隐藏` : ''} · 标签 <${task.tag}>）`,
        detailLines,
        contentTitle: '总结生成内容',
        contentText: replyText
      });
    } catch (err) {
      const errMsg = err?.message || '请检查 API 连接、密钥或预设配置';
      const fallbackRaw = generatedText || (typeof err?.rawReplyText === 'string' ? err.rawReplyText : '');
      setTip(`总结失败：${errMsg}`);
      openResultModal({
        ok: false,
        task,
        canRetry: !/已全部隐藏|没有有效楼层/.test(errMsg),
        headline: `总结失败（${task.start}-${task.end} 楼）`,
        subline: errMsg,
        detailLines: ['未写入任何楼层。可检查隐藏状态、API 设置或调整提示词后再试。'],
        contentTitle: generatedText ? '已生成的总结内容（插楼失败未写入）' : (fallbackRaw ? '接口返回的异常内容' : '错误详情'),
        contentText: fallbackRaw || errMsg
      });
    } finally {
      hideBgProgress();
      capturingSummaryRun = null;
      busy = false;
    }
  }

  $('.rfj-sum-open').addEventListener('click', openSummaryModal);
  if (sumLastBtn) sumLastBtn.addEventListener('click', openLastActualSnapshotModal);
  sumRangeInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); openSummaryModal(); } });
  modalClearBtn.addEventListener('click', () => { modalTextarea.value = ''; sumCfg.customPrompt = ''; saveSumCfg(); modalTextarea.focus(); });
  modalCancelBtn.addEventListener('click', closeSummaryModal);
  modalBackdrop.addEventListener('click', e => { if (e.target === modalBackdrop) closeSummaryModal(); });
  resCollapseBtn.addEventListener('click', () => { setResultCollapsed(resCollapseEl.classList.contains('rfj-res-expanded')); });
  resCopyBtn.addEventListener('click', async () => {
    const ok = await copyTextSafe(resContentEl.textContent || '');
    const old = resCopyBtn.textContent;
    resCopyBtn.textContent = ok ? '已复制' : '复制失败';
    win.setTimeout(() => { if (resCopyBtn) resCopyBtn.textContent = old; }, 1400);
  });
  resXBtn.addEventListener('click', closeResultModal);
  resCloseBtn.addEventListener('click', closeResultModal);
  resRetryBtn.addEventListener('click', () => {
    const task = currentResultState?.task || lastSummaryTask;
    if (!task) return;
    closeResultModal();
    executeSummaryTask(task);
  });
  resEditRetryBtn.addEventListener('click', () => {
    const task = currentResultState?.task || lastSummaryTask;
    closeResultModal();
    if (task) openSummaryModalWithTask(task);
  });
  resSnapshotBtn.addEventListener('click', () => {
    closeResultModal();
    openLastActualSnapshotModal();
  });
  resJumpBtn.addEventListener('click', async () => {
    const fid = currentResultState?.insertedFloorId;
    closeResultModal();
    if (Number.isSafeInteger(fid)) {
      clearRange(false);
      await jump(fid);
    }
  });
  modePlannedBtn.addEventListener('click', async () => {
    if (activeSummaryRange) {
      try { await renderPlannedPreview(); }
      catch (err) { setTip(`预览失败：${err?.message || '无法构建预览数据'}`); }
    }
  });
  modeActualBtn.addEventListener('click', () => { if (lastActualSummarySnapshot) renderActualSnapshotPreview(); });
  previewSearchInput.addEventListener('input', () => applyPreviewSearchHighlight(previewSearchInput.value));
  previewSearchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (previewHitMarks.length) focusPreviewHit(e.shiftKey ? previewHitIndex - 1 : previewHitIndex + 1);
      else applyPreviewSearchHighlight(previewSearchInput.value);
    }
  });
  previewSearchClearBtn.addEventListener('click', () => { previewSearchInput.value = ''; applyPreviewSearchHighlight(''); previewSearchInput.focus(); });
  previewPrevBtn.addEventListener('click', () => focusPreviewHit(previewHitIndex - 1));
  previewNextBtn.addEventListener('click', () => focusPreviewHit(previewHitIndex + 1));
  modalPreviewBtn.addEventListener('click', async () => {
    if (!activeSummaryRange) return;
    try { await renderPlannedPreview(); }
    catch (err) { setTip(`预览失败：${err?.message || '无法构建预览数据'}`); }
  });
  modalConfirmBtn.addEventListener('click', async () => {
    if (!activeSummaryRange || busy) return;
    syncSumCfgFromControls();
    const { start, end, targetFloor } = activeSummaryRange;
    const tag = getEffectiveSummaryTag();
    const promptText = getEffectiveSummaryPrompt(tag);
    const task = {
      start,
      end,
      targetFloor,
      tag,
      promptText,
      shouldJump: !!sumCfg.jumpToSummary,
      nearRadius: sumCfg.nearbyN,
      chatSig: getCurrentChatSignature()
    };
    lastSummaryTask = task;
    closeSummaryModal();
    await executeSummaryTask(task);
  });

  rangeClearBtn.addEventListener('click', () => clearRange(true));
  $('.rfj-go').addEventListener('click', jumpOrRangeFromInput);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); jumpOrRangeFromInput(); } });
  $('.rfj-vis-hide').addEventListener('click', () => setFloorsHiddenState(true));
  $('.rfj-vis-show').addEventListener('click', () => setFloorsHiddenState(false));
  visInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); setFloorsHiddenState(true); } });
  $('.rfj-latest').addEventListener('click', () => { clearRange(false); const last = lastMessageId(); if (last < 0) { setTip('当前没有可跳转楼层'); return; } jump(last); });

  // ==================== 酒馆事件监听（延后至终态注入 + 单通道绑定） ====================
  const eventSubs = [];
  const evSource = getEventSource();
  const evs = getEventTypes();

  function bindTavernEvent(evName, fn, makeLast = false) {
    if (!evName) return;
    try {
      if (makeLast) {
        if (typeof eventMakeLast === 'function') { eventSubs.push(eventMakeLast(evName, fn)); return; }
        if (typeof win.eventMakeLast === 'function') { eventSubs.push(win.eventMakeLast(evName, fn)); return; }
      }
      if (typeof eventOn === 'function') { eventSubs.push(eventOn(evName, fn)); return; }
      if (typeof win.eventOn === 'function') { eventSubs.push(win.eventOn(evName, fn)); return; }
      if (evSource && typeof evSource.on === 'function') {
        evSource.on(evName, fn);
        eventSubs.push({ stop: () => { try { evSource.off(evName, fn); } catch (_) {} } });
      }
    } catch (_) {}
  }

  const handlePromptEvent = (data, evName, shouldInject) => {
    if (!capturingSummaryRun || !data || typeof data !== 'object' || data.dryRun) return;
    const arr = Array.isArray(data.messages) ? data.messages
      : (Array.isArray(data.chat) ? data.chat
        : (Array.isArray(data.prompt) ? data.prompt : null));
    if (arr && arr.length) {
      if (shouldInject && capturingSummaryRun.plan) {
        const inj = injectTagsIntoMessageList(arr, capturingSummaryRun.plan);
        if (inj.ok && !capturingSummaryRun.injectedAt) {
          capturingSummaryRun.injectedAt = evName;
        }
      }
      capturingSummaryRun.capturedChat = arr.map(x => normalizeCapturedItem(x));
      capturingSummaryRun.captureEvent = evName;
    }
  };

  bindTavernEvent(evs.CHAT_CHANGED, () => {
    const newSig = getCurrentChatSignature();
    const isInternal = Date.now() < internalReloadUntil && (!lastKnownChatSig || !newSig || newSig === lastKnownChatSig);
    lastKnownChatSig = newSig;
    if (isInternal) {
      refreshChatFloorStats();
      return;
    }
    clearRange(false);
    closeSummaryModal();
    closeResultModal();
    capturingSummaryRun = null;
    lastActualSummarySnapshot = loadSnapshotFromSession(newSig);
    updateLastSnapshotBtnUI();
    refreshChatFloorStats();
  });
  bindTavernEvent(evs.MESSAGE_UPDATED, refreshChatFloorStats);
  bindTavernEvent(evs.MESSAGE_DELETED || 'message_deleted', refreshChatFloorStats);
  bindTavernEvent(evs.MESSAGE_SENT, refreshChatFloorStats);
  bindTavernEvent(evs.MESSAGE_RECEIVED, refreshChatFloorStats);
  bindTavernEvent(evs.MORE_MESSAGES_LOADED, refreshChatFloorStats);

  // 早中期事件仅记录快照，避免把标签插进尚未完成外层封装（如 <observed_piece>）的文本中
  bindTavernEvent(evs.CHAT_COMPLETION_PROMPT_READY, d => handlePromptEvent(d, 'CHAT_COMPLETION_PROMPT_READY', false), true);
  bindTavernEvent(evs.GENERATE_AFTER_DATA, d => handlePromptEvent(d, 'GENERATE_AFTER_DATA', false), true);
  // 最终设置就绪阶段（此时正则/预设/扩展封装已全部完成）执行末尾注入；若未覆盖到则由 fetch 层兜底并提升标签
  bindTavernEvent(evs.CHAT_COMPLETION_SETTINGS_READY, d => handlePromptEvent(d, 'CHAT_COMPLETION_SETTINGS_READY', true), true);

  // ==================== 聊天搜索与标签过滤模块 ====================
  const queryInput = $('.rfj-query'), resultBox = $('.rfj-results'), meta = $('.rfj-search-meta'), pageInfo = $('.rfj-search-page-info');
  const FILTER_KEY = 'rain-floor-jump-tags-two-columns-v1';
  const OLD_FILTER_KEY = 'rain-floor-jump-search-filter-v1';
  function canonicalTagName(value) {
    return String(value ?? '').normalize('NFKC')
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/[﹍﹎‗]/g, '_')
      .replace(/^\s*<\s*\/?\s*/, '').replace(/\s*>\s*$/, '')
      .trim().toLowerCase().replace(/\s+/g, '_');
  }
  function parseNames(value) {
    return [...new Set(String(value || '').split(/[,，;；\s]+/).map(canonicalTagName).filter(n => /^[a-z][a-z0-9_:-]*$/i.test(n)))];
  }
  let tagItems = [];
  try {
    const saved = JSON.parse(storage?.getItem(FILTER_KEY) || 'null');
    if (Array.isArray(saved)) {
      tagItems = saved.filter(t => t && typeof t.name === 'string').map(t => ({ name: parseNames(t.name)[0] || '', blocked: !!t.blocked })).filter(t => t.name);
    } else {
      const old = JSON.parse(storage?.getItem(OLD_FILTER_KEY) || 'null');
      if (old) tagItems = parseNames(old.names).map(name => ({ name, blocked: !!old.enabled }));
    }
    tagItems = tagItems.filter((t, i, a) => a.findIndex(o => o.name === t.name) === i);
  } catch (_) {}
  function saveTags() { try { storage?.setItem(FILTER_KEY, JSON.stringify(tagItems)); } catch (_) {} }
  function blockedNames() { return tagItems.filter(t => t.blocked).map(t => t.name); }
  let editingName = null, tagLongTimer = null, suppressTagClick = false;
  const newTag = $('.rfj-new-tag'), editRow = $('.rfj-tag-edit'), editInput = $('.rfj-edit-name');
  function refreshSearchAfterTags() { if (queryInput.value.trim()) doSearch(); else renderResults(); }
  function updateTagUI() {
    $('.rfj-blocked-list').replaceChildren(); $('.rfj-inactive-list').replaceChildren();
    $('.rfj-filter-count').textContent = tagItems.length ? `· ${tagItems.filter(t => t.blocked).length} 排除 / ${tagItems.length} 已存` : '';
    for (const tag of tagItems) {
      const chip = doc.createElement('div'); chip.className = 'rfj-tag-chip';
      const name = doc.createElement('button'); name.type = 'button'; name.className = 'rfj-tag-name'; name.textContent = tag.name; name.title = '点击切换，长按编辑';
      let pressed = false, sX = 0, sY = 0;
      const stop = () => { if (tagLongTimer !== null) { win.clearTimeout(tagLongTimer); tagLongTimer = null; } };
      name.addEventListener('pointerdown', e => {
        if (e.button !== undefined && e.button !== 0) return;
        pressed = false; suppressTagClick = false; sX = e.clientX; sY = e.clientY; stop();
        tagLongTimer = win.setTimeout(() => {
          tagLongTimer = null; pressed = true; suppressTagClick = true; editingName = tag.name;
          editInput.value = tag.name; editRow.classList.add('rfj-editing'); editInput.focus();
        }, 550);
      });
      name.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - sX, e.clientY - sY) > 9) stop(); });
      name.addEventListener('pointerup', stop);
      name.addEventListener('pointercancel', stop);
      name.addEventListener('contextmenu', e => {
        e.preventDefault(); stop(); editingName = tag.name; editInput.value = tag.name;
        editRow.classList.add('rfj-editing'); editInput.focus(); suppressTagClick = true;
      });
      name.addEventListener('click', () => {
        if (pressed || suppressTagClick) { pressed = false; suppressTagClick = false; return; }
        tag.blocked = !tag.blocked; saveTags(); updateTagUI(); refreshSearchAfterTags();
      });
      chip.appendChild(name);
      if (!tag.blocked) {
        const del = doc.createElement('button'); del.type = 'button'; del.className = 'rfj-tag-delete'; del.textContent = '×'; del.setAttribute('aria-label', `删除标签 ${tag.name}`);
        del.addEventListener('click', () => {
          tagItems = tagItems.filter(t => t !== tag);
          if (editingName === tag.name) { editingName = null; editRow.classList.remove('rfj-editing'); }
          saveTags(); updateTagUI(); refreshSearchAfterTags();
        });
        chip.appendChild(del);
      }
      $(tag.blocked ? '.rfj-blocked-list' : '.rfj-inactive-list').appendChild(chip);
    }
  }
  function addTag() {
    const parts = parseNames(newTag.value);
    if (!parts.length) { newTag.focus(); return; }
    for (const name of parts) {
      const old = tagItems.find(t => t.name === name);
      if (old) old.blocked = true; else tagItems.push({ name, blocked: true });
    }
    newTag.value = ''; saveTags(); updateTagUI(); refreshSearchAfterTags();
  }
  $('.rfj-add-tag').addEventListener('click', addTag);
  newTag.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } });
  $('.rfj-filter-toggle').addEventListener('click', () => {
    const container = $('.rfj-filter');
    const open = container.classList.toggle('rfj-filter-open');
    $('.rfj-filter-toggle').setAttribute('aria-expanded', String(open));
    $('.rfj-filter-arrow').textContent = open ? '⌃' : '⌄';
    placePanel();
  });
  function saveEdited() {
    const name = parseNames(editInput.value)[0];
    if (!editingName || !name) { editInput.focus(); return; }
    const current = tagItems.find(t => t.name === editingName);
    if (!current) return;
    if (tagItems.some(t => t !== current && t.name === name)) {
      editInput.setCustomValidity('标签已存在'); editInput.reportValidity(); return;
    }
    editInput.setCustomValidity(''); current.name = name; editingName = null;
    editRow.classList.remove('rfj-editing'); saveTags(); updateTagUI(); refreshSearchAfterTags();
  }
  $('.rfj-edit-save').addEventListener('click', saveEdited);
  editInput.addEventListener('input', () => editInput.setCustomValidity(''));
  editInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveEdited(); } });
  $('.rfj-edit-cancel').addEventListener('click', () => { editingName = null; editRow.classList.remove('rfj-editing'); });
  updateTagUI();

  function stripBlocksDetailed(text, names) {
    const original = String(text ?? '');
    const enabled = new Set(names.map(canonicalTagName).filter(Boolean));
    if (!enabled.size) return { text: original, removed: 0, unclosed: 0, seen: 0 };
    const tokenizer = /`+|<[^<>]{1,160}>|&lt;[^<>]{1,160}?&gt;|＜[^＜＞]{1,160}＞/gi;
    const stacks = new Map();
    const spans = [];
    let codeTicks = 0, seen = 0, token;
    while ((token = tokenizer.exec(original)) !== null) {
      const raw = token[0];
      if (raw[0] === '`') {
        if (codeTicks === 0) {
          const next = original.indexOf(raw, tokenizer.lastIndex);
          if (next !== -1 && (raw.length >= 3 || !original.slice(tokenizer.lastIndex, next).includes('\n'))) codeTicks = raw.length;
        } else if (raw.length === codeTicks) codeTicks = 0;
        continue;
      }
      if (codeTicks) continue;
      const normalized = raw.replace(/^&lt;/i, '<').replace(/&gt;$/i, '>')
        .normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
      const parts = /^<\s*(\/?)\s*([^<>]+?)\s*>$/.exec(normalized);
      if (!parts) continue;
      const closing = !!parts[1];
      const name = canonicalTagName(parts[2].replace(/[﹍﹎‗]/g, '_'));
      if (!enabled.has(name)) continue;
      if (!closing) {
        const stack = stacks.get(name) || [];
        if (stack.length) {
          const lineStart = original.lastIndexOf('\n', token.index - 1) + 1;
          const prefix = original.slice(lineStart, token.index);
          if (!/^\s*$/.test(prefix)) continue;
        }
        seen++;
        stack.push(token.index);
        stacks.set(name, stack);
      } else {
        const stack = stacks.get(name);
        if (!stack?.length) continue;
        const start = stack.pop();
        if (!stack.length) spans.push([start, tokenizer.lastIndex]);
      }
    }
    let unclosed = 0;
    for (const stack of stacks.values()) unclosed += stack.length;
    spans.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
      else merged.push(span.slice());
    }
    let output = '', cursor = 0;
    for (const [start, end] of merged) { output += original.slice(cursor, start); cursor = end; }
    output += original.slice(cursor);
    return { text: output, removed: merged.length, unclosed, seen };
  }

  let searchMode = 'terms', matches = [], page = 0, expandedId = null, rawExpanded = new Set();
  const PAGE_SIZE = 12;
  function snippet(text, term) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '（空消息）';
    const i = clean.toLocaleLowerCase().indexOf(term.toLocaleLowerCase());
    const start = Math.max(0, (i < 0 ? 0 : i) - 38);
    const body = clean.slice(start, start + 115);
    return (start ? '…' : '') + body + (start + 115 < clean.length ? '…' : '');
  }
  function renderResults() {
    const previousScroll = resultBox.scrollTop;
    resultBox.replaceChildren();
    const pages = Math.ceil(matches.length / PAGE_SIZE);
    page = Math.max(0, Math.min(page, Math.max(0, pages - 1)));
    const rows = matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    for (const r of rows) {
      const card = doc.createElement('div'); card.className = 'rfj-result';
      const header = doc.createElement('span'); header.className = 'rfj-result-id'; header.textContent = `第 ${r.id} 楼`;
      const role = doc.createElement('span'); role.className = 'rfj-result-role'; role.textContent = r.role === 'user' ? '用户' : r.role === 'assistant' ? '角色' : '系统';
      const excerpt = doc.createElement('div'); excerpt.className = 'rfj-result-text'; excerpt.textContent = r.preview;
      card.append(header, role, excerpt);
      const actions = doc.createElement('div'); actions.className = 'rfj-result-actions';
      const expand = doc.createElement('button'); expand.type = 'button'; expand.className = 'rfj-btn'; expand.textContent = expandedId === r.id ? '收起全文' : '展开全文';
      const go = doc.createElement('button'); go.type = 'button'; go.className = 'rfj-btn'; go.textContent = '跳转到这楼';
      actions.append(expand, go); card.appendChild(actions);
      if (expandedId === r.id) {
        const full = doc.createElement('div'); full.className = 'rfj-full';
        const isRaw = !blockedNames().length || rawExpanded.has(r.id);
        full.textContent = isRaw ? r.original : r.filtered;
        card.insertBefore(full, actions);
        if (blockedNames().length) {
          const toggle = doc.createElement('button'); toggle.type = 'button'; toggle.className = 'rfj-btn'; toggle.textContent = isRaw ? '查看过滤内容' : '查看完整原文';
          toggle.addEventListener('click', () => { if (isRaw) rawExpanded.delete(r.id); else rawExpanded.add(r.id); renderResults(); });
          actions.insertBefore(toggle, go);
        }
      }
      expand.addEventListener('click', () => { expandedId = expandedId === r.id ? null : r.id; renderResults(); });
      go.addEventListener('click', async () => { closePanel(); await jump(r.id); });
      resultBox.appendChild(card);
    }
    pageInfo.textContent = pages ? `${page + 1} / ${pages}` : '';
    $('.rfj-prev').disabled = page === 0;
    $('.rfj-next').disabled = page >= pages - 1;
    resultBox.scrollTop = previousScroll;
    placePanel();
  }
  function doSearch() {
    const q = queryInput.value.trim();
    if (!q) { matches = []; meta.textContent = '先输入关键词'; renderResults(); return; }
    let messages;
    try {
      messages = readAllChatMessages();
      if (!messages) throw new Error('酒馆助手 getChatMessages 接口不可用');
      if (!Array.isArray(messages)) throw new Error('读取的聊天记录格式不正确');
    } catch (err) { matches = []; meta.textContent = `搜索失败：${err?.message || '无法读取聊天记录'}`; renderResults(); return; }
    const terms = q.split(/\s+/).filter(Boolean).map(t => t.toLocaleLowerCase());
    const phrase = q.toLocaleLowerCase();
    const result = [];
    let removedTotal = 0, unclosedTotal = 0;
    for (const m of messages) {
      const id = Number(m.message_id);
      if (!Number.isSafeInteger(id) || id < 0) continue;
      const original = String(m.message || '');
      const parsed = stripBlocksDetailed(original, blockedNames());
      const shown = parsed.text, lower = shown.toLocaleLowerCase();
      removedTotal += parsed.removed; unclosedTotal += parsed.unclosed;
      const found = searchMode === 'phrase' ? lower.includes(phrase) : terms.every(term => lower.includes(term));
      if (found) result.push({ id, role: m.role, original, filtered: shown, preview: snippet(shown, searchMode === 'phrase' ? q : terms[0]) });
    }
    matches = result; page = 0; expandedId = null; rawExpanded.clear();
    meta.textContent = `找到 ${matches.length} 楼 · ${searchMode === 'phrase' ? '连续匹配' : '多词都包含'} · ${blockedNames().length ? `已过滤 ${removedTotal} 段${unclosedTotal ? ` · ${unclosedTotal} 处未配对已保留` : ''}` : '搜索完整原文'}`;
    renderResults();
  }
  root.querySelectorAll('.rfj-search-mode').forEach(b => b.addEventListener('click', () => {
    searchMode = b.dataset.mode;
    root.querySelectorAll('.rfj-search-mode').forEach(n => n.setAttribute('aria-pressed', String(n.dataset.mode === searchMode)));
    if (queryInput.value.trim()) doSearch();
  }));
  $('.rfj-do-search').addEventListener('click', doSearch);
  queryInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
  $('.rfj-prev').addEventListener('click', () => { if (page > 0) { page--; expandedId = null; renderResults(); } });
  $('.rfj-next').addEventListener('click', () => { if ((page + 1) * PAGE_SIZE < matches.length) { page++; expandedId = null; renderResults(); } });

  const cleanup = () => {
    capturingSummaryRun = null; lastActualSummarySnapshot = null; lastSummaryTask = null;
    cancelLocateCalibration(); hideBgProgress(); closeResultModal();
    if (wandTimer !== null) win.clearInterval(wandTimer);
    if (tagLongTimer !== null) win.clearTimeout(tagLongTimer);
    clearTip(); clearPress(); clearFloorInputs(); closeSummaryModal();
    if (chatObserver) { chatObserver.disconnect(); chatObserver = null; }
    for (const sub of eventSubs) { try { sub?.stop?.(); } catch (_) {} }
    eventSubs.length = 0;
    clearRange(false);
    chat.removeEventListener('wheel', onUserChatScrollAttempt);
    chat.removeEventListener('touchstart', onUserChatScrollAttempt);
    chat.removeEventListener('pointerdown', onUserChatScrollAttempt);
    win.removeEventListener('resize', resize);
    doc.removeEventListener('visibilitychange', visibilityChange);
    win.removeEventListener('pagehide', clearFloorInputs);
    win.removeEventListener('blur', clearFloorInputs);
    if (wandBtn) wandBtn.removeEventListener('click', onWandBtnClick, true);
    doc.removeEventListener('pointerdown', outsidePointer, true);
    win.removeEventListener('pagehide', cleanup);
    doc.getElementById(WAND_ID)?.remove();
    root.remove(); style.remove();
    if (win.__rainFloorJumpCleanup === cleanup) delete win.__rainFloorJumpCleanup;
  };
  win.__rainFloorJumpCleanup = cleanup;
  win.addEventListener('pagehide', cleanup, { once: true });
  console.info('[玩卡助手] 已加载（v2.4.1）');
})();
