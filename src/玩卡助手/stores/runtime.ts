import { defineStore } from 'pinia';
import type { CapturedRequestInfo, FloorItem, GenerateStatus, PreviewSection } from '../types';

/**
 * 页面层级：
 *  - 一级页面（home/search/settings）：固定在首页尺寸
 *  - 二级及更低级页面（floor-detail 等）：铺满酒馆内容区（#sheld）
 */
export type PageTab = 'home' | 'search' | 'settings' | 'floor-detail' | 'summary-preview';

export const useRuntimeStore = defineStore('rain-card-runtime', {
  state: () => ({
    // 基础 UI 面板与视图控制
    isPanelOpen: false,
    activeTab: 'home' as PageTab,
    /** 二级页面：当前查看详情的楼层（搜索页“展开全文”进入） */
    detailFloor: null as FloorItem | null,
    
    // 楼层跳转相关
    maxFloorId: 0,
    currentVisibleFloor: 0,
    chatTitle: '',
    /** 区间过滤：只显示 [start,end] 内的楼层（DOM 层面隐藏其余楼层） */
    activeRange: null as { start: number; end: number } | null,
    
    // 搜索相关
    searchQuery: '',
    searchMode: 'content' as 'content' | 'thought' | 'all',
    searchIncludeHidden: false,
    searchResults: [] as FloorItem[],
    
    /** 预览页用的标签（与弹窗同步） */
    summaryTag: '' as string,

    // 总结区间与执行状态
    summaryStartFloor: '' as string,
    summaryEndFloor: '' as string,
    summaryCustomPrompt: '' as string,
    summaryStatus: {
      isGenerating: false,
      text: '就绪',
      stage: 'idle' as 'idle' | 'generating' | 'polling' | 'success' | 'error',
      resultText: '',
      hasResult: false,
      errorMsg: '',
    } as GenerateStatus,
    
    // 上次抓包与预览上下文
    lastCapturedRequest: null as CapturedRequestInfo | null,
    previewSections: [] as PreviewSection[],
    previewNoteText: '',
    isPreviewLoading: false,
    
    // 总结结果确认浮窗
    isResultModalOpen: false,
    isSettingsModalOpen: false,
    // 总结区间弹窗（必须挂在面板外面，否则会被面板的 backdrop-filter 限制定位）
    isSummaryModalOpen: false,
    summaryRange: '',
  }),
  actions: {
    setPanelOpen(open: boolean) {
      this.isPanelOpen = open;
    },
    togglePanel() {
      this.isPanelOpen = !this.isPanelOpen;
    },
    setActiveTab(tab: PageTab) {
      this.activeTab = tab;
    },
    setSummaryStatus(status: Partial<GenerateStatus>) {
      this.summaryStatus = { ...this.summaryStatus, ...status };
    },
    setLastCapturedRequest(req: CapturedRequestInfo | null) {
      this.lastCapturedRequest = req;
    },
    clearCapturedRequest() {
      this.lastCapturedRequest = null;
    },
    setPreview(sections: PreviewSection[], note: string) {
      this.previewSections = sections;
      this.previewNoteText = note;
    },
  },
});
