import { defineStore } from 'pinia';
import type { CapturedRequestInfo, FloorItem, GenerateStatus, PreviewSection } from '../types';

export const useRuntimeStore = defineStore('rain-card-runtime', {
  state: () => ({
    // 基础 UI 面板与视图控制
    isPanelOpen: false,
    activeTab: 'floor' as 'floor' | 'search' | 'summary',
    
    // 楼层跳转相关
    maxFloorId: 0,
    currentVisibleFloor: 0,
    chatTitle: '',
    
    // 搜索相关
    searchQuery: '',
    searchMode: 'content' as 'content' | 'thought' | 'all',
    searchIncludeHidden: false,
    searchResults: [] as FloorItem[],
    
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
  }),
  actions: {
    setPanelOpen(open: boolean) {
      this.isPanelOpen = open;
    },
    togglePanel() {
      this.isPanelOpen = !this.isPanelOpen;
    },
    setActiveTab(tab: 'floor' | 'search' | 'summary') {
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
