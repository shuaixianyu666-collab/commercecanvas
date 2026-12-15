"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, RotateCcw, Send, Sparkles, Square, Wand2, X } from "lucide-react";
import { z } from "zod";
import {
  cleanPromptChatText,
  mapVisionSceneToPromptScene,
  PROMPT_SCENE_META,
  promptChatRequestSchema,
  promptChatStreamMessageSchema,
} from "./prompt-chat-contract";
import type { BriefDraft, PromptChatRequest } from "./prompt-chat-contract";
import type { SceneType } from "./vision-contract";

export interface PromptChatPanelProps {
  brief: string;
  category?: string;
  onApplyDraft: (draft: BriefDraft) => void;
  onClose: () => void;
  open: boolean;
  productId?: string;
  productName?: string;
  sellingPoints?: string[];
  sourceCardId?: string;
  visionScene: SceneType;
}

interface ChatMessage {
  content: string;
  draft?: BriefDraft;
  error?: string;
  id: string;
  role: "user" | "assistant";
}

const errorBodySchema = z.object({ error: z.string().optional() });

const STARTER_PROMPTS = [
  "帮我结合当前商品卖点，润色成亚马逊纯白底主图要求",
  "设计一组自然居家生活场景图的构图、布光与道具方案",
  "帮我规划适合欧美社媒种草的高质感海报画面描述",
];

const createSessionId = () => `commerce-prompt-${crypto.randomUUID()}`;

const readPromptChatStream = async function* readPromptChatStream(
  body: ReadableStream<Uint8Array>,
  isCurrent: () => boolean,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (isCurrent()) {
      const { done, value } = await reader.read();
      if (!isCurrent()) {
        return;
      }
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (!isCurrent()) {
          return;
        }
        if (line.trim()) {
          yield promptChatStreamMessageSchema.parse(JSON.parse(line));
        }
      }
      if (done) {
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => null);
    reader.releaseLock();
  }
};

const extractServerError = async (response: Response) => {
  const parsed = errorBodySchema.safeParse(await response.json().catch(() => null));
  if (parsed.success && parsed.data.error) {
    return parsed.data.error;
  }
  if (response.status === 503) {
    return "提示词助手服务端尚未配置，请联系管理员配置 AgentArts 提示词智能体。";
  }
  if (response.status === 401) {
    return "登录状态已过期，请刷新页面重新登录。";
  }
  return `请求失败（HTTP ${response.status}），请稍后重试。`;
};

const buildRequestPayload = ({
  brief,
  category,
  isFirstTurn,
  message,
  productId,
  productName,
  sellingPoints,
  sessionId,
  visionScene,
}: {
  brief: string;
  category?: string;
  isFirstTurn: boolean;
  message: string;
  productId?: string;
  productName?: string;
  sellingPoints?: string[];
  sessionId: string;
  visionScene: SceneType;
}): PromptChatRequest => {
  const points = sellingPoints?.map((item) => item.trim()).filter(Boolean);
  return promptChatRequestSchema.parse({
    category: category?.trim() || undefined,
    current_brief: brief.trim() ? brief : undefined,
    is_first_turn: isFirstTurn,
    message,
    product_id: productId?.trim() || undefined,
    product_name: productName?.trim() || undefined,
    scene_type: mapVisionSceneToPromptScene(visionScene),
    selling_points: points && points.length > 0 ? points : undefined,
    session_id: sessionId,
  });
};

const DraftCard = ({
  applied,
  draft,
  onApply,
}: {
  applied: boolean;
  draft: BriefDraft;
  onApply: () => void;
}) => {
  const sceneMeta = draft.scene_type ? PROMPT_SCENE_META[draft.scene_type] : undefined;
  return (
    <div className="cc-chat-draft-card">
      <div className="cc-chat-draft-head">
        <span className="cc-chat-draft-title">
          <Sparkles size={12} />
          可回填建议草稿
        </span>
        {sceneMeta && (
          <span className="cc-chat-scene-badge" title={sceneMeta.description}>
            {sceneMeta.label}
          </span>
        )}
      </div>
      {sceneMeta && <p className="cc-chat-scene-desc">{sceneMeta.description}</p>}
      <p className="cc-chat-draft-brief">{draft.brief}</p>
      <button
        type="button"
        className={applied ? "cc-ghost-btn cc-pill-btn cc-wide" : "cc-primary cc-pill-btn cc-wide"}
        onClick={onApply}
      >
        {applied ? <Check size={13} /> : <Wand2 size={13} />}
        {applied ? "已填入创作要求（可再次填入）" : "一键填入创作要求"}
      </button>
    </div>
  );
};

interface SendTurnContext {
  assistantId: string;
  isCurrent: () => boolean;
  payload: PromptChatRequest;
  setBusy: (value: boolean) => void;
  setFirstTurnDone: () => void;
  setStatus: (value: string) => void;
  signal: AbortSignal;
  updateAssistant: (patch: Partial<ChatMessage>) => void;
}

const runPromptChatTurn = async ({
  assistantId,
  isCurrent,
  payload,
  setBusy,
  setFirstTurnDone,
  setStatus,
  signal,
  updateAssistant,
}: SendTurnContext) => {
  let rawText = "";
  let receivedAny = false;
  try {
    const response = await fetch("/api/commerce/prompt-chat", {
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal,
    });
    if (!isCurrent()) {
      return;
    }
    if (!response.ok) {
      const reason = await extractServerError(response);
      updateAssistant({ error: reason });
      setStatus("");
      setBusy(false);
      return;
    }
    if (!response.body) {
      updateAssistant({ error: "未收到提示词助手响应流，请重试。" });
      setStatus("");
      setBusy(false);
      return;
    }
    for await (const event of readPromptChatStream(response.body, isCurrent)) {
      if (!isCurrent()) {
        return;
      }
      if (event.event_type === "status") {
        setStatus(event.content);
      } else if (event.event_type === "text") {
        receivedAny = true;
        rawText += event.content;
        updateAssistant({ content: cleanPromptChatText(rawText) });
      } else if (event.event_type === "draft") {
        receivedAny = true;
        updateAssistant({ draft: event.draft });
      } else if (event.event_type === "error") {
        updateAssistant({ error: event.content });
        setStatus("");
        setBusy(false);
        return;
      } else if (event.event_type === "done") {
        if (receivedAny) {
          setFirstTurnDone();
        }
        setStatus("");
        setBusy(false);
        return;
      }
    }
    if (isCurrent()) {
      if (receivedAny) {
        setFirstTurnDone();
      }
      setStatus("");
      setBusy(false);
    }
  } catch {
    if (isCurrent()) {
      updateAssistant({ error: `连接中断或超时（${assistantId.slice(0, 8)}），请重试。` });
      setStatus("");
      setBusy(false);
    }
  }
};

const PromptChatSession = ({
  brief,
  category,
  onApplyDraft,
  onClose,
  open,
  productId,
  productName,
  sellingPoints,
  visionScene,
}: PromptChatPanelProps) => {
  const [isFirstTurn, setIsFirstTurn] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [appliedId, setAppliedId] = useState<string | null>(null);

  const sessionIdRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);

  const cancelActive = useCallback(() => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useLayoutEffect(() => cancelActive, [cancelActive]);

  useEffect(() => {
    if (feedRef.current && (messages.length > 0 || status.length > 0)) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [messages, status]);

  if (!open) {
    return null;
  }

  const resetChat = () => {
    cancelActive();
    sessionIdRef.current = null;
    setIsFirstTurn(true);
    setMessages([]);
    setInput("");
    setBusy(false);
    setStatus("");
    setAppliedId(null);
  };

  const stopGeneration = () => {
    cancelActive();
    setBusy(false);
    setStatus("已停止本次回复。");
  };

  const sendMessage = (rawMessage: string) => {
    const trimmed = rawMessage.trim();
    if (!trimmed || busy || trimmed.length > 2000) {
      return;
    }
    cancelActive();
    const requestId = requestIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const isCurrent = () => requestId === requestIdRef.current && !controller.signal.aborted;

    const userId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    setInput("");
    setBusy(true);
    setStatus("正在连接提示词助手…");
    setMessages((previous) => [
      ...previous,
      { content: trimmed, id: userId, role: "user" },
      { content: "", id: assistantId, role: "assistant" },
    ]);

    const activeSessionId = sessionIdRef.current ?? createSessionId();
    sessionIdRef.current = activeSessionId;

    const payload = buildRequestPayload({
      brief,
      category,
      isFirstTurn,
      message: trimmed,
      productId,
      productName,
      sellingPoints,
      sessionId: activeSessionId,
      visionScene,
    });

    const updateAssistant = (patch: Partial<ChatMessage>) => {
      setMessages((previous) =>
        previous.map((item) => (item.id === assistantId ? { ...item, ...patch } : item)),
      );
    };

    const run = async () => {
      await runPromptChatTurn({
        assistantId,
        isCurrent,
        payload,
        setBusy,
        setFirstTurnDone: () => setIsFirstTurn(false),
        setStatus,
        signal: controller.signal,
        updateAssistant,
      });
    };
    run();
  };

  const currentSceneLabel = PROMPT_SCENE_META[mapVisionSceneToPromptScene(visionScene)].label;

  return (
    <section className="cc-chat-island" aria-label="AI 沟通生图要求">
      <div className="cc-chat-aura" aria-hidden="true" />
      <header className="cc-chat-head">
        <div className="cc-chat-title-group">
          <span className="cc-chat-icon">
            <Sparkles size={15} />
          </span>
          <div>
            <strong>AI 沟通生图要求</strong>
            <span className="cc-chat-subtitle">
              {productName ? `${productName} · ${currentSceneLabel}` : `通用拍摄顾问 · ${currentSceneLabel}`}
            </span>
          </div>
        </div>
        <div className="cc-chat-head-actions">
          <button
            type="button"
            className="cc-island-close"
            onClick={resetChat}
            title="清空对话并开启新会话"
            aria-label="清空对话并开启新会话"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="cc-island-close"
            onClick={onClose}
            aria-label="关闭 AI 沟通面板"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <div ref={feedRef} className="cc-chat-feed">
        {messages.length === 0 ? (
          <div className="cc-chat-empty">
            <p className="cc-chat-empty-lead">
              告诉我你想怎么拍，我会通过多轮追问帮你打磨成可直接生图的专业简报（不会直接消耗生图额度）。
            </p>
            <div className="cc-chat-starters">
              {STARTER_PROMPTS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  className="cc-chat-starter-chip"
                  disabled={busy}
                  onClick={() => sendMessage(starter)}
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((item) => (
            <div
              key={item.id}
              className={item.role === "user" ? "cc-chat-msg is-user" : "cc-chat-msg is-assistant"}
            >
              {item.content && <div className="cc-chat-bubble">{item.content}</div>}
              {item.role === "assistant" && !item.content && !item.error && !item.draft && busy && (
                <div className="cc-chat-bubble is-thinking">正在构思拍摄建议…</div>
              )}
              {item.error && (
                <div className="cc-task cc-vision-error" role="alert">
                  {item.error}
                </div>
              )}
              {item.draft && (
                <DraftCard
                  applied={appliedId === item.id}
                  draft={item.draft}
                  onApply={() => {
                    if (item.draft) {
                      onApplyDraft(item.draft);
                      setAppliedId(item.id);
                    }
                  }}
                />
              )}
            </div>
          ))
        )}
      </div>

      {status && (
        <output className={busy ? "cc-busy-surface is-streaming cc-chat-status" : "cc-busy-surface cc-chat-status"}>
          {status}
        </output>
      )}

      <form
        className="cc-chat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          sendMessage(input);
        }}
      >
        <textarea
          rows={2}
          maxLength={2000}
          disabled={busy}
          value={input}
          placeholder="描述想突出的卖点、使用场景、风格或光线…（Enter 发送）"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              sendMessage(input);
            }
          }}
        />
        <div className="cc-chat-composer-foot">
          <span className="cc-chat-counter">{input.trim().length} / 2000</span>
          {busy ? (
            <button
              type="button"
              className="cc-ghost-btn cc-pill-btn cc-chat-send-btn"
              onClick={stopGeneration}
            >
              <Square size={12} />
              停止
            </button>
          ) : (
            <button
              type="submit"
              className="cc-primary cc-pill-btn cc-chat-send-btn"
              disabled={!input.trim()}
            >
              <Send size={12} />
              发送
            </button>
          )}
        </div>
      </form>
    </section>
  );
};

// Switching product cards remounts the session with a fresh session_id and clean history.
export const PromptChatPanel = (props: PromptChatPanelProps) => (
  <PromptChatSession
    key={`${props.productId ?? ""}:${props.sourceCardId ?? ""}`}
    {...props}
  />
);
