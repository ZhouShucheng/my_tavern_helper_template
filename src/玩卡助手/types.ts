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
