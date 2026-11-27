<script setup lang="ts">
import { ref, computed } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import { placeSummaryAtTargetFloor } from '../core/summary-runner';

const runtime = useRuntimeStore();
const activeView = ref<'result' | 'snapshot'>('result');
const targetFloorInput = ref('');
const isInserting = ref(false);

const snapshot = computed(() => runtime.lastCapturedRequest);
const audit = computed(() => snapshot.value?.audit);

async function handleInsertFloor() {
  const target = parseInt(targetFloorInput.value.trim(), 10);
  const text = runtime.summaryStatus.resultText;
  if (!text) {
    toastr?.warning?.('总结内容为空，无法插入');
    return;
  }
  isInserting.value = true;
  try {
    const res = await placeSummaryAtTargetFloor(isNaN(target) ? 999999 : target, text);
    toastr?.success?.(`已成功将总结插入至楼层 #${res.insertedFloorId}`);
    runtime.isResultModalOpen = false;
  } catch (err: any) {
    toastr?.error?.(`插入楼层失败: ${err?.message || err}`);
  } finally {
    isInserting.value = false;
  }
}

function handleCopyResult() {
  if (!runtime.summaryStatus.resultText) return;
  navigator.clipboard.writeText(runtime.summaryStatus.resultText);
  toastr?.success?.('总结结果已复制到剪贴板');
}
</script>

<template>
  <div
    v-if="runtime.isResultModalOpen"
    class="fixed inset-0 z-[100000] flex items-center justify-center p-3 bg-black/75 backdrop-blur-sm"
  >
    <div class="w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden text-slate-100">
      <!-- 弹窗顶栏 -->
      <div class="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-900/90">
        <div class="flex items-center gap-2">
          <span class="text-base font-semibold">📊 总结生成结果与实发审查</span>
          <span v-if="snapshot" class="text-xs px-2 py-0.5 rounded bg-cyan-950 text-cyan-400 border border-cyan-800/60">
            {{ snapshot.timeStr }}
          </span>
        </div>
        <button
          class="text-slate-400 hover:text-white p-1 rounded-lg text-lg transition-colors"
          @click="runtime.isResultModalOpen = false"
        >
          ✕
        </button>
      </div>

      <!-- 视图切换栏 -->
      <div class="flex border-b border-slate-800 bg-slate-950/40 px-4 pt-2 gap-4 text-xs font-medium">
        <button
          class="pb-2 border-b-2 transition-colors"
          :class="activeView === 'result' ? 'border-cyan-500 text-cyan-400' : 'border-transparent text-slate-400 hover:text-slate-300'"
          @click="activeView = 'result'"
        >
          生成的总结文本
        </button>
        <button
          class="pb-2 border-b-2 transition-colors flex items-center gap-1.5"
          :class="activeView === 'snapshot' ? 'border-cyan-500 text-cyan-400' : 'border-transparent text-slate-400 hover:text-slate-300'"
          @click="activeView = 'snapshot'"
        >
          <span>完整实发抓包审计</span>
          <span
            v-if="audit"
            class="text-[10px] px-1.5 py-0.2 rounded font-mono"
            :class="audit.hasError ? 'bg-rose-900 text-rose-300' : 'bg-emerald-900 text-emerald-300'"
          >
            {{ audit.hasError ? '异常' : '正常' }}
          </span>
        </button>
      </div>

      <!-- 内容区 -->
      <div class="p-4 flex-1 overflow-y-auto space-y-3.5 text-xs">
        <!-- 总结文本视图 -->
        <div v-if="activeView === 'result'" class="space-y-3">
          <div class="flex justify-between items-center">
            <span class="text-slate-400">生成的回复内容：</span>
            <button
              class="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-xs transition-colors border border-slate-700"
              @click="handleCopyResult"
            >
              📋 复制文本
            </button>
          </div>
          <div class="p-3 bg-slate-950/70 rounded-lg border border-slate-800 text-slate-200 leading-relaxed font-sans whitespace-pre-wrap select-text max-h-[360px] overflow-y-auto">
            {{ runtime.summaryStatus.resultText || '（无返回内容）' }}
          </div>

          <!-- 插入楼层功能条 -->
          <div class="pt-2 border-t border-slate-800/80 flex items-center gap-2">
            <span class="text-slate-400 shrink-0">插入到指定楼层:</span>
            <input
              v-model="targetFloorInput"
              type="number"
              placeholder="留空默认插在最新末尾"
              class="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
            />
            <button
              class="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white font-medium rounded-lg transition-colors"
              :disabled="isInserting"
              @click="handleInsertFloor"
            >
              {{ isInserting ? '插入中...' : '确认插入' }}
            </button>
          </div>
        </div>

        <!-- 抓包审计视图 -->
        <div v-else-if="activeView === 'snapshot'" class="space-y-3">
          <div v-if="!snapshot" class="py-8 text-center text-slate-500">
            暂无实发抓包记录
          </div>
          <div v-else class="space-y-3">
            <div class="p-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-[11px] text-slate-300 space-y-1">
              <div>抓包来源: <span class="text-cyan-400">{{ snapshot.sourceLabel }}</span></div>
              <div>抓包说明: <span class="text-slate-400">{{ snapshot.noteText }}</span></div>
              <div v-if="audit?.summary" class="font-mono font-semibold pt-1" :class="audit.hasError ? 'text-rose-400' : 'text-emerald-400'">
                {{ audit.summary }}
              </div>
            </div>

            <!-- 分段列表 -->
            <div class="space-y-2">
              <div
                v-for="(sec, idx) in snapshot.sections"
                :key="idx"
                class="p-2.5 rounded-lg border text-[11px] space-y-1 transition-all"
                :class="sec.isRange ? 'bg-cyan-950/30 border-cyan-700/60' : 'bg-slate-950/40 border-slate-800'"
              >
                <div class="flex justify-between items-center text-slate-400">
                  <span class="font-medium text-slate-200">[{{ idx + 1 }}] {{ sec.title }}</span>
                  <span class="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px]">{{ sec.badge }}</span>
                </div>
                <div class="text-slate-300 font-mono text-[10.5px] line-clamp-4 hover:line-clamp-none transition-all cursor-pointer whitespace-pre-wrap select-text">
                  {{ sec.content }}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
