import type {
  CapturedRequestInfo,
  PreviewSection,
  SummaryAuditReport,
  SummaryGenerationPlan,
} from '../types';
import { clampNumber } from './utils';
import {
  auditSummarySections,
  buildCapturedSections,
  detectApiErrorReply,
  installTemporaryFetchTap,
  readAllChatMessagesSafe,
} from './summary-tags';
import { buildFullPromptSections } from './summary-preview';
import { waitForChatDomSettled } from './floor';

export interface SummaryExecutionResult {
  replyText: string;
  audit: SummaryAuditReport;
  snapshot: CapturedRequestInfo;
}

let activeCapturingRun: any = null;

export function getActiveCapturingRun() {
  return activeCapturingRun;
}

export function setActiveCapturingRun(run: any) {
  activeCapturingRun = run;
}

export async function runSummaryViaGenerate(
  plan: SummaryGenerationPlan,
): Promise<SummaryExecutionResult> {
  const genFn = typeof generate === 'function' ? generate : (window as any).TavernHelper?.generate;
  if (!genFn) {
    throw new Error('未找到酒馆助手的 generate() 接口');
  }

  const runRef = {
    start: plan.start,
    end: plan.end,
    tag: plan.tag,
    promptText: plan.promptText,
    plan,
    capturedChat: null as any,
    captureEvent: null as any,
    capturedFetch: null as any,
    injectedAt: null as any,
    fetchError: null as any,
    toastrError: null as any,
  };
  activeCapturingRun = runRef;
  const restoreFetch = installTemporaryFetchTap(runRef);

  try {
    let rawReply: any;
    try {
      rawReply = await genFn({
        preset_name: 'in_use',
        user_input: plan.promptText,
        should_stream: false,
        should_silence: false,
      });
    } catch (apiErr: any) {
      if (!runRef.fetchError) await new Promise(r => setTimeout(r, 40));
      const baseMsg = apiErr?.message || (typeof apiErr === 'string' ? apiErr : 'API 生成请求失败');
      const extra =
        runRef.fetchError && !baseMsg.includes(runRef.fetchError)
          ? `（${runRef.fetchError}）`
          : runRef.toastrError && !baseMsg.includes(runRef.toastrError)
            ? `（${runRef.toastrError}）`
            : '';
      throw new Error(`${baseMsg}${extra}`);
    }

    const replyText =
      typeof rawReply === 'string'
        ? rawReply.trim()
        : rawReply && typeof rawReply === 'object' && typeof rawReply.content === 'string'
          ? rawReply.content.trim()
          : '';

    if (!runRef.fetchError) await new Promise(r => setTimeout(r, 40));
    const detectedErr = detectApiErrorReply(replyText, runRef);
    if (detectedErr) {
      const err = new Error(detectedErr);
      (err as any).rawReplyText = replyText;
      throw err;
    }

    const capFetch = runRef.capturedFetch;
    const capChat = runRef.capturedChat;
    const capEvent = runRef.captureEvent;
    let sections: PreviewSection[];
    let sourceLabel: string;
    let noteText = '';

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
    const pad = (n: number) => String(n).padStart(2, '0');
    const snapshot: CapturedRequestInfo = {
      start: plan.start,
      end: plan.end,
      tag: plan.tag,
      promptText: plan.promptText,
      timeStr: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
      sourceLabel,
      noteText,
      sections,
      audit,
    };

    return { replyText, audit, snapshot };
  } finally {
    restoreFetch();
    if (activeCapturingRun === runRef) activeCapturingRun = null;
  }
}

export async function placeSummaryAtTargetFloor(
  targetFloor: number,
  summaryText: string,
): Promise<{ insertedFloorId: number; insertedAtEnd: boolean }> {
  const ctx = SillyTavern.getContext?.();
  const msgs = readAllChatMessagesSafe();
  const validIds = msgs
    .map(m => Number(m?.message_id))
    .filter(n => Number.isSafeInteger(n) && n >= 0);
  const curMaxId = validIds.length ? Math.max(...validIds) : -1;
  const insertAtEnd = curMaxId < 0 || targetFloor > curMaxId;
  const insertedFloorId = insertAtEnd ? curMaxId + 1 : clampNumber(targetFloor, 0, curMaxId);
  const charName = ctx?.name2 || msgs.find(m => m?.role === 'assistant')?.name || '总结';

  const createFn =
    typeof createChatMessages === 'function'
      ? createChatMessages
      : (window as any).TavernHelper?.createChatMessages;

  if (createFn) {
    await createFn(
      [
        {
          role: 'assistant',
          name: charName,
          message: summaryText,
          is_hidden: false,
          extra: { api: 'summary_floor_jump', summary_target_floor: insertedFloorId },
        },
      ],
      {
        insert_before: insertAtEnd ? 'end' : insertedFloorId,
        refresh: 'all',
      },
    );
    await waitForChatDomSettled(insertedFloorId, 1200);
    return { insertedFloorId, insertedAtEnd: insertAtEnd };
  }

  if (Array.isArray(ctx?.chat)) {
    const insertIdx = clampNumber(insertedFloorId, 0, ctx.chat.length);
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
      extra: { api: 'summary_floor_jump', summary_target_floor: insertedFloorId },
    });
    if (typeof ctx.saveChat === 'function') await ctx.saveChat();
    else if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional();
    if (typeof ctx.reloadCurrentChat === 'function') await ctx.reloadCurrentChat();
    else if (typeof (window as any).writeChatMessages === 'function') {
      await (window as any).writeChatMessages([], { refresh: 'all' });
    } else if (typeof ctx.clearChat === 'function' && typeof ctx.printMessages === 'function') {
      ctx.clearChat();
      await ctx.printMessages();
    }
    await waitForChatDomSettled(insertedFloorId, 1200);
    return { insertedFloorId, insertedAtEnd: insertAtEnd };
  }

  throw new Error('当前环境不支持将总结内容插入至指定楼层');
}
