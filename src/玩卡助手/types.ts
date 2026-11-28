export const DEFAULT_SUMMARY_TAG = 'floor_summary';
export const PAGE_SIZE = 12;
export const WAND_ITEM_ID = 'rain-floor-jump-wand-item';
export const ROOT_ELEMENT_ID = 'rain-floor-jump-v1';
export const HIDDEN_RANGE_ATTR = 'data-rfj-range-hidden';

export const LEGACY_STORAGE_KEYS = {
  pos: 'rain-floor-jump-pos-v1',
  size: 'rain-floor-jump-size-v1.2',
  sumCfg: 'rain-floor-jump-summary-cfg-v3',
  tags: 'rain-floor-jump-tags-two-columns-v1',
  oldTags: 'rain-floor-jump-search-filter-v1',
  snapshot: 'rain-floor-jump-last-snapshot-v1',
} as const;

export interface FilterTagItem {
  name: string;
  blocked: boolean;
}

export interface RangeBounds {
  start: number;
  end: number;
}

export interface SummaryTask {
  start: number;
  end: number;
  targetFloor: number;
  tag: string;
  promptText: string;
  shouldJump: boolean;
  nearRadius: number;
  chatSig: string;
}

export interface FloorCandidateInfo {
  exactList: string[];
  trimmedList: string[];
  baseTrimmed: string[];
  isEmptyFloor: boolean;
}

export interface VisibleFloorInfo {
  id: number;
  idx: number;
  depth: number;
  role: 'system' | 'assistant' | 'user';
  name: string;
  rawContent: string;
  macroExpanded: string;
  formatted: string;
  formattedAfterQuotes: string;
  inRange: boolean;
  isFirstInRange: boolean;
  isLastInRange: boolean;
  candidates: FloorCandidateInfo;
}

export interface SummaryGenerationPlan {
  start: number;
  end: number;
  tag: string;
  promptText: string;
  preset: Preset | null;
  allVisibleFloors: VisibleFloorInfo[];
  visibleInRange: VisibleFloorInfo[];
  hiddenInRangeCount: number;
  firstRangeFloor: VisibleFloorInfo;
  lastRangeFloor: VisibleFloorInfo;
  firstRangeIdx: number;
  lastRangeIdx: number;
}

export interface PreviewSection {
  kind: string;
  floorId?: number;
  title: string;
  role: string;
  badge: string;
  content: string;
  isRange: boolean;
  openByDefault: boolean;
  /**
   * 可选：显式指定该条目出现在哪些筛选器（'all' | 'preset' | 'worldbook' | 'card' | 'floor' | 'other'）。
   * 不传时按 kind 自动归入 'all' 和对应分类。
   * 典型用途：
   *   - Chat History 合并条目 → ['all', 'preset']
   *   - 按楼号拆开的各楼层 → ['floor']
   *   - 被插件合并进混合消息里的世界书/角色卡，单独抽一份给 ['worldbook'] / ['card'] 筛选看
   */
  visibleIn?: Array<'all' | 'preset' | 'worldbook' | 'card' | 'floor' | 'other'>;
}

export interface AuditResult {
  ok: boolean;
  summary: string;
}

export interface PreviewBundle {
  sourceLabel: string;
  sections: PreviewSection[];
  audit: AuditResult;
  noteText: string;
}

export interface ActualSummarySnapshot extends PreviewBundle {
  start: number;
  end: number;
  tag: string;
  promptText: string;
  timeStr: string;
}

export interface SummaryResultState {
  ok: boolean;
  task?: SummaryTask;
  canRetry?: boolean;
  insertedFloorId?: number;
  headline: string;
  subline: string;
  detailLines?: string[];
  contentTitle?: string;
  contentText?: string;
}

export interface SearchMatchItem {
  id: number;
  role: 'system' | 'assistant' | 'user';
  original: string;
  filtered: string;
  preview: string;
}

export interface FloorStats {
  available: boolean;
  total: number;
  shown: number;
  hidden: number;
  hiddenRanges: string[];
  shownRanges: string[];
  latestId: number;
}

export interface ViewportAnchor {
  origFloorId: number | null;
  offsetTop: number;
  atBottom: boolean;
  rangeSnap: { start: number; end: number; label: string } | null;
}

/** 运行时总结状态（供 store / 组件使用） */
export interface GenerateStatus {
  isGenerating: boolean;
  text: string;
  stage: 'idle' | 'generating' | 'polling' | 'success' | 'error';
  resultText: string;
  hasResult: boolean;
  errorMsg: string;
}

/** 搜索结果条目（UI 使用的扁平结构，含 content 便于直接渲染） */
export interface FloorItem {
  id: number;
  role: 'system' | 'assistant' | 'user';
  content: string;
  preview?: string;
}

/** 抓包审计报告（与 AuditResult 同构，ok=false 即异常） */
export type SummaryAuditReport = AuditResult;

/** 上次实发请求快照 */
export interface CapturedRequestInfo {
  start: number;
  end: number;
  tag: string;
  promptText: string;
  timeStr: string;
  sourceLabel: string;
  noteText: string;
  sections: PreviewSection[];
  audit: SummaryAuditReport;
}
