import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  BookOpen,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  FileAudio,
  FileText,
  FileVideo,
  Gauge,
  MessagesSquare,
  Paperclip,
  PanelRight,
  Pencil,
  Plus,
  Send,
  Square,
  Wrench,
  X,
} from "lucide-react";
import {
  api,
  type Attachment,
  type Conversation,
  type Message,
  type ToolStep,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { modelDisplayName, matchesModelType } from "../lib/modelNames";
import { vendorFromModel } from "../lib/providerLogos";
import {
  useActiveConversation,
  useChatModels,
  useStore,
  type QueuedMessage,
  type TimelineItem,
} from "../store";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import {
  BrowserPanel,
  CheckpointsPanel,
  DockShell,
  FilesPanel,
  FileViewerPanel,
  GitPanel,
  MessagesPanel,
  PlanPanel,
  ProblemsPanel,
  TerminalPanel,
} from "./RightPanel";
import { Button, cx, IconButton, Select, Textarea } from "./ui";
import { VendorLogo } from "./VendorLogo";

function useSmoothWords(target: string, active: boolean): string {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);
  const lastTickRef = useRef(0);

  useEffect(() => {
    if (!active) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    if (target.length < shownRef.current.length) {
      shownRef.current = target;
      setShown(target);
      return;
    }

    let raf = 0;
    const step = (now: number) => {
      const cur = shownRef.current;
      if (cur.length < target.length) {
        const remaining = target.length - cur.length;
        // Если накопилось много текста — ускоряемся, иначе печатаем плавно по одному слову каждые ~28 мс
        const interval = remaining > 180 ? 12 : 28;
        if (now - lastTickRef.current >= interval) {
          lastTickRef.current = now;
          let nextIdx = cur.length + 1;
          if (remaining > 250) {
            nextIdx = cur.length + Math.ceil(remaining / 10);
          } else {
            // Ищем конец следующего слова (пробел или перенос строки)
            while (nextIdx < target.length && !/\s/.test(target[nextIdx])) {
              nextIdx++;
            }
            while (nextIdx < target.length && /\s/.test(target[nextIdx])) {
              nextIdx++;
            }
          }
          const next = target.slice(0, nextIdx);
          shownRef.current = next;
          setShown(next);
        }
        raf = window.requestAnimationFrame(step);
      }
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [target, active]);

  return active ? shown : target;
}

const REASONING_LEVELS = ["off", "minimal", "low", "medium", "high"] as const;

export function ChatView() {
  const { t } = useI18n();
  const active = useActiveConversation();
  const messages = useStore((s) => s.messages);
  const streaming = useStore((s) => s.streaming);
  const providers = useStore((s) => s.providers);
  const newConversation = useStore((s) => s.newConversation);
  const openSettings = useStore((s) => s.openSettings);
  const sendMessage = useStore((s) => s.sendMessage);
  const stopStreaming = useStore((s) => s.stopStreaming);
  const pendingTool = useStore((s) => s.pendingTool);
  const queue = useStore((s) => s.queue);
  const removeQueued = useStore((s) => s.removeQueued);
  const clearQueue = useStore((s) => s.clearQueue);
  const compactContext = useStore((s) => s.compactContext);
  const clearCurrent = useStore((s) => s.clearCurrent);
  const setMode = useStore((s) => s.setMode);
  const compacting = useStore((s) => s.compacting);
  const notice = useStore((s) => s.notice);
  const dismissNotice = useStore((s) => s.dismissNotice);
  const rememberFact = useStore((s) => s.rememberFact);
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);
  const showRightPanel = useStore((s) => s.showRightPanel);
  const dockTabs = useStore((s) => s.dockTabs);
  const activeDockTab = useStore((s) => s.activeDockTab);
  const openDockTab = useStore((s) => s.openDockTab);
  const setRightPanelOpen = useStore((s) => s.setRightPanelOpen);
  const pendingMessageId = useStore((s) => s.pendingMessageId);
  const clearPendingMessage = useStore((s) => s.clearPendingMessage);
  const assistants = useStore((s) => s.assistants);
  const applyAssistant = useStore((s) => s.applyAssistant);

  const activeDockKind = dockTabs.find(
    (tab) => tab.id === activeDockTab,
  )?.kind;

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const isStreamingHere = streaming?.conversationId === active?.id;
  const backgroundJobs = useStore((s) => s.backgroundJobs);
  const clearBackgroundJob = useStore((s) => s.clearBackgroundJob);
  const chatBackground = backgroundJobs.filter(
    (job) => job.conversationId === active?.id,
  );
  const runningBackground = chatBackground.filter(
    (job) => job.status === "running",
  );
  const finishedBackground = chatBackground.filter(
    (job) => job.status !== "running",
  );

  // Lazy window over the history: only a slice is mounted, so a long chat does
  // not pay for every bubble on each render. Scrolling up grows the window,
  // scrolling far down releases the older part again.
  const WINDOW_PAGE = 40;
  const WINDOW_SPAN = 120;
  const MESSAGE_ESTIMATE = 120;
  const [windowRange, setWindowRange] = useState({ start: 0, end: 0 });
  const expandUpRef = useRef(false);
  const prevHeightRef = useRef(0);

  const windowStart = Math.min(windowRange.start, messages.length);
  const windowEnd = Math.max(
    windowStart,
    Math.min(windowRange.end || messages.length, messages.length),
  );
  const windowMessages = messages.slice(windowStart, windowEnd);

  useEffect(() => {
    setWindowRange({
      start: Math.max(0, messages.length - WINDOW_PAGE),
      end: messages.length,
    });
  }, [active?.id]);

  useEffect(() => {
    setWindowRange((range) => {
      if (messages.length === 0) return { start: 0, end: 0 };
      if (range.end === 0) return range;
      if (stickRef.current && messages.length > range.end) {
        return { ...range, end: messages.length };
      }
      return range;
    });
  }, [messages.length]);

  // Compensate the scroll position when older messages mount above the
  // viewport, otherwise the text jumps under the cursor.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (expandUpRef.current) {
      expandUpRef.current = false;
      el.scrollTop += el.scrollHeight - prevHeightRef.current;
    }
    prevHeightRef.current = el.scrollHeight;
  });

  const loadOlder = () => {
    const el = scrollRef.current;
    setWindowRange((range) => {
      if (range.start <= 0) return range;
      if (el) prevHeightRef.current = el.scrollHeight;
      expandUpRef.current = true;
      return { ...range, start: Math.max(0, range.start - WINDOW_PAGE) };
    });
  };

  const extendNewer = () => {
    setWindowRange((range) =>
      range.end >= messages.length
        ? range
        : { ...range, end: Math.min(messages.length, range.end + WINDOW_PAGE) },
    );
  };

  const trimNewer = () => {
    setWindowRange((range) =>
      range.end - range.start <= WINDOW_SPAN
        ? range
        : { ...range, end: range.start + WINDOW_SPAN },
    );
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Only follow the stream while the user is pinned to the bottom. Reading
    // back through the history must never be yanked down by a new token.
    if (!stickRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [
    messages.length,
    streaming?.text,
    streaming?.reasoning,
    streaming?.timeline?.length,
  ]);

  useEffect(() => {
    stickRef.current = true;
    setShowJump(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [active?.id]);

  useEffect(() => {
    if (!pendingMessageId) return;
    // Make sure the target is mounted: the lazy window may have released it.
    const index = messages.findIndex((m) => m.id === pendingMessageId);
    if (index >= 0) {
      setWindowRange((range) =>
        index >= range.start && index < range.end
          ? range
          : {
              start: Math.max(0, index - 20),
              end: Math.min(messages.length, index + 20),
            },
      );
    }
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`msg-${pendingMessageId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("msg-flash");
        window.setTimeout(() => el.classList.remove("msg-flash"), 1800);
      }
      clearPendingMessage();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [pendingMessageId, messages, clearPendingMessage]);

  if (!active) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <img
          src="/logo.png"
          alt=""
          className="h-16 w-16 object-contain opacity-95"
          draggable={false}
        />
        <div>
          <h1 className="text-[18px] font-semibold">{t("chat.emptyTitle")}</h1>
          <p className="mt-1 max-w-sm text-[13px] text-[var(--text-muted)]">
            {providers.length === 0
              ? t("chat.addProviderHint")
              : t("chat.emptyHint")}
          </p>
        </div>
        <div className="flex gap-2">
          {providers.length === 0 ? (
            <>
              <Button
                variant="primary"
                onClick={() => openSettings("providers")}
              >
                <Plus size={16} />
                {t("providers.add")}
              </Button>
              <Button onClick={() => void newConversation()}>
                {t("nav.newChat")}
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => void newConversation()}>
              <Plus size={16} />
              {t("nav.newChat")}
            </Button>
          )}
        </div>

        {assistants.length > 0 && (
          <div className="mt-1 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
            {assistants.map((preset) => (
              <button
                key={preset.id}
                onClick={() => void newConversation(preset.id)}
                className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elev)] p-3 text-left transition-colors hover:border-[var(--border-strong)]"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-elev-2)] text-[13px]">
                  {preset.avatar || preset.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px] font-medium">
                    {preset.name}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-[var(--text-muted)]">
                    {preset.description ||
                      preset.systemPrompt ||
                      (preset.model ? modelDisplayName(preset.model) : t("assistants.noPrompt"))}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const canSend = Boolean(active.providerId && active.model);

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
      <header
        className={cx(
          "flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--border)] px-4 py-1.5",
          sidebarCollapsed && "pl-14",
        )}
      >
        <div className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[var(--text-muted)]">
          {active.title}
        </div>
        <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--bg-elev-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
          {t(active.mode === "agent" ? "modes.agent" : "modes.dialog")}
        </span>
        <ModelControls conv={active} />
        <IconButton
          onClick={() => {
            if (showRightPanel && activeDockKind === "context") {
              setRightPanelOpen(false);
            } else {
              openDockTab("context");
            }
          }}
          title={t("context.panel")}
          className={cx(
            "relative",
            showRightPanel && activeDockKind === "context" && "text-[var(--accent)]",
          )}
        >
          <Gauge size={16} />
        </IconButton>
        <IconButton
          onClick={() => {
            if (showRightPanel && activeDockKind === "messages") {
              setRightPanelOpen(false);
            } else {
              openDockTab("messages");
            }
          }}
          title={t("context.tabMessages")}
          className={cx(
            "relative",
            showRightPanel && activeDockKind === "messages" && "text-[var(--accent)]",
          )}
        >
          <MessagesSquare size={16} />
        </IconButton>
        <IconButton
          onClick={() => setRightPanelOpen(!showRightPanel)}
          title={t("dock.toggle")}
          className={cx(
            "relative",
            showRightPanel && "text-[var(--accent)]",
          )}
        >
          <PanelRight size={16} />
        </IconButton>
      </header>

      {notice && (
        <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--accent-soft)] px-4 py-2 text-[12px] text-[var(--text-muted)]">
          <span className="min-w-0 flex-1 break-all">{notice}</span>
          <IconButton onClick={dismissNotice} className="h-6 w-6">
            <X size={13} />
          </IconButton>
        </div>
      )}

      {compacting && (
        <div className="border-b border-[var(--border)] bg-[var(--bg-elev-2)] px-4 py-2 text-center text-[12px] text-[var(--text-muted)]">
          {t("context.compacting")}
        </div>
      )}

      {providers.length === 0 && (
        <div className="border-b border-[var(--border)] bg-[var(--accent-soft)] px-4 py-2 text-center text-[12.5px] text-[var(--text-muted)]">
          {t("chat.noProviders")} —{" "}
          <button
            className="font-medium text-[var(--accent)] hover:underline"
            onClick={() => openSettings("providers")}
          >
            {t("chat.addProviderHint")}
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
          stickRef.current = distance < 120;
          setShowJump(distance > 240);
          if (el.scrollTop < 600) loadOlder();
          else if (distance > el.clientHeight * 2) trimNewer();
          else if (distance < 600) extendNewer();
        }}
        className="relative flex-1 overflow-y-auto"
      >
        <div
          key={active.id}
          className="view-in mx-auto flex max-w-3xl flex-col gap-6 px-5 py-6"
        >
          {windowStart > 0 && (
            <div
              aria-hidden
              style={{ height: windowStart * MESSAGE_ESTIMATE }}
            />
          )}
          {windowMessages.map((m, offset) => {
            const i = windowStart + offset;
            const boundary = active.summaryUpto ?? 0;
            const next = messages[i + 1];
            const showDivider =
              boundary > 0 &&
              m.createdAt <= boundary &&
              (!next || next.createdAt > boundary);
            return (
              <Fragment key={m.id}>
                <div
                  id={`msg-${m.id}`}
                  data-message-id={m.id}
                  data-context-message={m.id}
                  data-context-role={m.role}
                  className="scroll-mt-6 rounded-xl [content-visibility:auto] [contain-intrinsic-size:auto_200px]"
                  onContextMenu={(event) => {
                    // Keep the native menu away; App builds the themed one.
                    event.preventDefault();
                  }}
                >
                  <Bubble
                    message={m}
                    modelName={m.model ?? active.model ?? undefined}
                  />
                </div>
                {showDivider && (
                  <CompactedDivider file={active.summaryFile} />
                )}
              </Fragment>
            );
          })}

          {windowEnd < messages.length && (
            <div
              aria-hidden
              style={{
                height: (messages.length - windowEnd) * MESSAGE_ESTIMATE,
              }}
            />
          )}

          {messages.length === 0 && !isStreamingHere && assistants.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">
                {t("assistants.pick")}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {assistants.map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => void applyAssistant(preset.id)}
                    className={cx(
                      "flex items-start gap-2 rounded-xl border p-3 text-left transition-colors",
                      active.assistantId === preset.id
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border)] bg-[var(--bg-elev)] hover:border-[var(--border-strong)]",
                    )}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-elev-2)] text-[13px]">
                      {preset.avatar || preset.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px] font-medium">
                        {preset.name}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-[var(--text-muted)]">
                        {preset.description ||
                          preset.systemPrompt ||
                          (preset.model
                            ? modelDisplayName(preset.model)
                            : t("assistants.noPrompt"))}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {isStreamingHere && (
            <Bubble
              role="assistant"
              content={streaming?.text ?? ""}
              thinking={streaming?.reasoning || null}
              streaming
              modelName={active.model ?? undefined}
              steps={streaming?.steps ?? []}
              reasoningMs={streaming?.reasoningMs ?? null}
              timeline={streaming?.timeline ?? []}
              phase={streaming?.phase ?? null}
            />
          )}

          {runningBackground.length > 0 && (
            <div className="flex w-fit items-center gap-2 self-start rounded-xl bg-[var(--bg-elev-2)] px-3 py-1.5 text-[12px] text-[var(--text-muted)]">
              <span className="text-[11px] opacity-60">▦</span>
              {t("background.running", { count: runningBackground.length })}
            </div>
          )}

          {finishedBackground.map((job) => (
            <div
              key={job.id}
              className="flex w-fit max-w-full items-baseline gap-1.5 text-[12px]"
            >
              <span className="shrink-0 font-medium text-[var(--accent)]">
                {t("background.done")}
              </span>
              <span className="truncate text-[var(--text-faint)]">
                · {job.command}
              </span>
              <button
                onClick={() => clearBackgroundJob(job.id)}
                className="ml-1 shrink-0 text-[var(--text-faint)] hover:text-[var(--text)]"
                title={t("common.delete")}
              >
                ×
              </button>
            </div>
          ))}
        </div>

        {showJump && (
          <button
            onClick={() => {
              stickRef.current = true;
              setShowJump(false);
              scrollRef.current?.scrollTo({
                top: scrollRef.current.scrollHeight,
                behavior: "smooth",
              });
            }}
            className="sticky bottom-4 left-1/2 ml-auto mr-6 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-elev)] text-[var(--text-muted)] shadow-md hover:text-[var(--text)]"
          >
            <ArrowDown size={16} />
          </button>
        )}
      </div>

      {pendingTool && <ToolConfirmCard key={pendingTool.callId} />}

      <Composer
        conv={active}
        disabled={!canSend}
        streaming={Boolean(isStreamingHere)}
        compacting={compacting}
        queued={
          active
            ? queue.filter((item) => item.conversationId === active.id)
            : []
        }
        onRemoveQueued={removeQueued}
        onClearQueue={clearQueue}
        onSend={(v, files) => {
          stickRef.current = true;
          void sendMessage(v, files);
        }}
        onRemember={(text) => void rememberFact(text)}
        onStop={() => void stopStreaming()}
        onCommand={(command) => {
          if (command === "compact") void compactContext();
          else if (command === "clear") void clearCurrent();
          else if (command === "agent") void setMode("agent");
          else if (command === "dialog") void setMode("dialog");
        }}
      />

      </div>

      {showRightPanel && (
        <DockShell>
          {(tab) => {
            if (tab.kind === "context") {
              return (
                <ContextBody
                  conv={active}
                  messages={messages}
                  streamingText={isStreamingHere ? streaming?.text ?? "" : ""}
                />
              );
            }
            if (tab.kind === "messages") return <MessagesPanel />;
            if (tab.kind === "files") return <FilesPanel tab={tab} />;
            if (tab.kind === "checkpoints") return <CheckpointsPanel tab={tab} />;
            if (tab.kind === "git") return <GitPanel tab={tab} />;
            if (tab.kind === "plan") return <PlanPanel tab={tab} />;
            if (tab.kind === "problems") return <ProblemsPanel tab={tab} />;
            if (tab.kind === "terminal") return <TerminalPanel tab={tab} />;
            if (tab.kind === "file") return <FileViewerPanel tab={tab} />;
            return <BrowserPanel tab={tab} />;
          }}
        </DockShell>
      )}
    </div>
  );
}

function CompactedDivider({ file }: { file: string | null }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3 text-[11.5px] text-[var(--text-faint)]">
      <div className="h-px flex-1 bg-[var(--border)]" />
      <span className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-elev-2)] px-2.5 py-1">
        <ChevronRight size={12} />
        {t("context.compacted")}
        {file && (
          <span className="max-w-[220px] truncate font-mono text-[10.5px] opacity-80">
            {file.split(/[\\/]/).pop()}
          </span>
        )}
      </span>
      <div className="h-px flex-1 bg-[var(--border)]" />
    </div>
  );
}

function estimateTokens(text: string): number {
  let cyrillic = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u0400-\u04FF]/.test(ch)) cyrillic += 1;
    else other += 1;
  }
  return Math.ceil(cyrillic / 2 + other / 4);
}

function ContextBody({
  conv,
  messages,
  streamingText,
}: {
  conv: Conversation;
  messages: Message[];
  streamingText: string;
}) {
  const { t, locale } = useI18n();
  const models = useStore((s) => s.models);
  const usdRubRate = useStore((s) => s.usdRubRate);
  const compactContext = useStore((s) => s.compactContext);
  const compacting = useStore((s) => s.compacting);
  const assistants = useStore((s) => s.assistants);
  const applyAssistant = useStore((s) => s.applyAssistant);
  const clearAssistant = useStore((s) => s.clearAssistant);
  const providers = useStore((s) => s.providers);
  const setTemperature = useStore((s) => s.setTemperature);
  const openSettings = useStore((s) => s.openSettings);
  const saveConversationPrompt = useStore((s) => s.saveConversationPrompt);
  const [prompt, setPrompt] = useState(conv.customPrompt ?? "");
  const [tempDraft, setTempDraft] = useState<number | null>(
    conv.temperature,
  );

  useEffect(() => {
    setTempDraft(conv.temperature);
  }, [conv.id, conv.temperature]);

  useEffect(() => {
    setPrompt(conv.customPrompt ?? "");
  }, [conv.id, conv.customPrompt]);

  const model = models.find(
    (m) => m.providerId === conv.providerId && m.modelId === conv.model,
  );
  const limit = model?.contextTokens ?? null;
  const maxOutput = model?.maxOutputTokens ?? null;

  const lastWithUsage = [...messages]
    .reverse()
    .findIndex((m) => m.inputTokens != null);
  const usageIndex =
    lastWithUsage === -1 ? -1 : messages.length - 1 - lastWithUsage;
  const lastUsage = usageIndex >= 0 ? messages[usageIndex] : null;

  let used = 0;
  if (lastUsage) {
    used = (lastUsage.inputTokens ?? 0) + (lastUsage.outputTokens ?? 0);
    for (const m of messages.slice(usageIndex + 1)) {
      used += estimateTokens(m.content);
      for (const a of m.attachments) {
        used +=
          a.kind === "image"
            ? 800
            : a.kind === "audio"
              ? 1600
              : estimateTokens(a.data);
      }
    }
  } else {
    used += 500; // system prompts and framing
    for (const m of messages) {
      used += estimateTokens(m.content);
      for (const a of m.attachments) {
        used +=
          a.kind === "image"
            ? 800
            : a.kind === "audio"
              ? 1600
              : estimateTokens(a.data);
      }
    }
  }
  if (conv.summary) used += estimateTokens(conv.summary);
  used += estimateTokens(streamingText);

  const billedInput = messages.reduce(
    (total, m) => (m.role === "assistant" ? total + (m.inputTokens ?? 0) : total),
    0,
  );
  const billedOutput = messages.reduce(
    (total, m) => (m.role === "assistant" ? total + (m.outputTokens ?? 0) : total),
    0,
  );
  const priced = Boolean(
    model && (model.priceInput != null || model.priceOutput != null),
  );
  const costRub =
    (billedInput / 1_000_000) * (model?.priceInput ?? 0) +
    (billedOutput / 1_000_000) * (model?.priceOutput ?? 0);
  const useUsd = locale !== "ru-RU" && (usdRubRate ?? 0) > 1;
  const convert = (rub: number) =>
    useUsd ? rub / (usdRubRate as number) : rub;
  const fmtMoney = (rub: number) => {
    const value = convert(rub);
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: useUsd ? "USD" : "RUB",
      maximumFractionDigits:
        Math.abs(value) > 0 && Math.abs(value) < 0.01 ? 4 : 2,
    }).format(value);
  };

  const percent = limit && limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const remaining = limit ? Math.max(0, limit - used) : null;
  const exact = Boolean(lastUsage);
  const barColor =
    percent > 90
      ? "var(--danger)"
      : percent > 70
        ? "#e0a23a"
        : "var(--accent)";

  const fmt = (n: number) =>
    n >= 1_000_000
      ? `${(n / 1_000_000).toFixed(2)}M`
      : n >= 1000
        ? `${(n / 1000).toFixed(1)}K`
        : String(n);

  const providerKind = providers.find((p) => p.id === conv.providerId)?.kind;
  const effectiveTemperature =
    tempDraft == null
      ? null
      : providerKind === "anthropic"
        ? Math.min(1, tempDraft)
        : tempDraft;
  const reasoningOn = (conv.reasoningEffort ?? "off") !== "off";
  const commitTemperature = (value: number | null) => {
    setTempDraft(value);
    void setTemperature(value);
  };

  const temperaturePresets: { value: number; key: string }[] = [
    { value: 0.1, key: "context.temperaturePrecise" },
    { value: 0.7, key: "context.temperatureBalanced" },
    { value: 1.0, key: "context.temperatureCreative" },
  ];

  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-[12.5px]">
        <div>
          <div className="mb-1.5 flex items-baseline justify-between">
            <span className="text-[var(--text-muted)]">
              {t("context.used")}
            </span>
            <span className="font-mono text-[12px]">
              {exact ? "" : "≈ "}
              {fmt(used)}
              {limit ? ` / ${fmt(limit)}` : ""}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-elev-3)]">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${limit ? percent : 0}%`, background: barColor }}
            />
          </div>
          <div className="mt-1.5 flex justify-between text-[11px] text-[var(--text-faint)]">
            <span>{limit ? `${percent.toFixed(1)}%` : t("context.noLimit")}</span>
            {remaining != null && (
              <span>{t("context.remaining", { n: fmt(remaining) })}</span>
            )}
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-3">
          <Row label={t("context.model")} value={modelDisplayName(conv.model ?? "") || "—"} />
          <Row
            label={t("context.mode")}
            value={t(conv.mode === "agent" ? "modes.agent" : "modes.dialog")}
          />
          <Row
            label={t("context.interactive")}
            value={limit ? fmt(limit) : t("context.notSet")}
          />
          <Row
            label={t("context.maxOutput")}
            value={maxOutput ? fmt(maxOutput) : t("context.notSet")}
          />
          <Row
            label={t("context.history")}
            value={String(messages.length)}
          />
          <Row
            label={t("context.cost")}
            value={priced ? `≈ ${fmtMoney(costRub)}` : t("context.notSet")}
          />
        </div>

        {priced && (
          <p className="-mt-2 text-[10.5px] leading-relaxed text-[var(--text-faint)]">
            {t("context.costHint", {
              input: fmtMoney(model?.priceInput ?? 0),
              output: fmtMoney(model?.priceOutput ?? 0),
            })}
          </p>
        )}

        <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
              {t("context.temperature")}
            </span>
            <span className="font-mono text-[12px]">
              {effectiveTemperature == null
                ? t("context.temperatureDefault")
                : effectiveTemperature.toFixed(1)}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={2}
            step={0.1}
            value={tempDraft ?? 0.7}
            onChange={(e) => setTempDraft(Number(e.target.value))}
            onPointerUp={() => {
              if (tempDraft != null) commitTemperature(tempDraft);
            }}
            onKeyUp={() => {
              if (tempDraft != null) commitTemperature(tempDraft);
            }}
            className="w-full accent-[var(--accent)] disabled:opacity-40"
            aria-label={t("context.temperature")}
          />
          <div className="flex flex-wrap gap-1.5">
            {temperaturePresets.map((preset) => (
              <button
                key={preset.value}
                onClick={() => commitTemperature(preset.value)}
                className={cx(
                  "rounded-full border px-2 py-0.5 text-[10.5px] transition-colors",
                  tempDraft === preset.value
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] text-[var(--text-faint)] hover:text-[var(--text)]",
                )}
              >
                {t(preset.key)} · {preset.value.toFixed(1)}
              </button>
            ))}
            <button
              onClick={() => commitTemperature(null)}
              className={cx(
                "rounded-full border px-2 py-0.5 text-[10.5px] transition-colors",
                tempDraft == null
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] text-[var(--text-faint)] hover:text-[var(--text)]",
              )}
            >
              {t("context.temperatureDefault")}
            </button>
          </div>
          {providerKind === "anthropic" && tempDraft != null && tempDraft > 1 && (
            <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
              {t("context.temperatureAnthropic")}
            </p>
          )}
          {reasoningOn && (
            <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
              {t("context.temperatureReasoning")}
            </p>
          )}
        </div>

        <div>
          <div className="mb-1 text-[11.5px] font-medium text-[var(--text-muted)]">
            {t("context.compaction")}
          </div>
          {conv.summaryFile ? (
            <p className="break-all font-mono text-[10.5px] text-[var(--text-faint)]">
              {conv.summaryFile}
            </p>
          ) : (
            <p className="text-[11.5px] text-[var(--text-faint)]">
              {t("context.noCompaction")}
            </p>
          )}
          <Button
            size="sm"
            className="mt-2 w-full"
            onClick={() => void compactContext()}
            disabled={compacting || messages.length === 0}
          >
            {compacting ? t("context.compacting") : t("context.compactNow")}
          </Button>
        </div>

        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
              {t("assistants.preset")}
            </span>
            <button
              onClick={() => openSettings("assistants")}
              className="text-[11px] text-[var(--accent)] hover:underline"
            >
              {t("assistants.manage")}
            </button>
          </div>
          <Select
            value={conv.assistantId ?? ""}
            onChange={(e) => {
              if (e.target.value) void applyAssistant(e.target.value);
              else void clearAssistant();
            }}
            className="h-8 w-full text-[12px]"
          >
            <option value="">{t("assistants.none")}</option>
            {assistants.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <div className="mb-1 text-[11.5px] font-medium text-[var(--text-muted)]">
            {t("context.promptTitle")}
          </div>
          <p className="mb-2 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
            {t("context.promptHint")}
          </p>
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={4}
            placeholder={t("context.promptPlaceholder")}
            className="text-[12px]"
          />
          <Button
            size="sm"
            className="mt-2 w-full"
            onClick={() => void saveConversationPrompt(prompt)}
            disabled={prompt.trim() === (conv.customPrompt ?? "")}
          >
            {t("context.promptSave")}
          </Button>
        </div>

        <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
          {t("context.hint")}
        </p>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-[var(--text-faint)]">{label}</span>
      <span className={cx("truncate text-right", mono && "font-mono text-[11px]")}>
        {value}
      </span>
    </div>
  );
}

function ModelControls({ conv }: { conv: Conversation }) {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const setModel = useStore((s) => s.setModel);
  const chatModels = useChatModels(conv.providerId);

  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <Select
        value={conv.providerId ?? ""}
        onChange={(e) => {
          const providerId = e.target.value || null;
          const next =
            models.find(
              (m) =>
                m.providerId === providerId &&
                matchesModelType(m, "chat") &&
                m.enabled,
            )?.modelId ?? null;
          void setModel(providerId, next);
        }}
        className="shrink-0"
        autoWidth
        minWidth={130}
        maxWidth={230}
        title={t("chat.provider")}
      >
        <option value="">{t("chat.selectProvider")}</option>
        {providers.map((provider) => (
          <option key={provider.id} value={provider.id}>
            {provider.name}
          </option>
        ))}
      </Select>
      {conv.model && (
        <VendorLogo
          vendor={vendorFromModel(conv.model)}
          className="h-6 w-6"
        />
      )}
      <ModelPicker
        models={chatModels}
        value={conv.model}
        onChange={(modelId) => void setModel(conv.providerId, modelId)}
        placeholder={t("chat.selectModel")}
        title={t("chat.model")}
      />
    </div>
  );
}

function ReasoningControl({ conv }: { conv: Conversation }) {
  const { t } = useI18n();
  const models = useStore((s) => s.models);
  const setReasoning = useStore((s) => s.setReasoning);
  const caps = models.find(
    (m) => m.providerId === conv.providerId && m.modelId === conv.model,
  );
  const supportsReasoning = caps?.reasoning ?? true;
  const reasoning = conv.reasoningEffort ?? "off";

  return (
    <Select
      value={reasoning}
      onChange={(e) => void setReasoning(e.target.value)}
      className="shrink-0"
      autoWidth
      minWidth={110}
      maxWidth={190}
      title={t("chat.reasoning")}
      disabled={!supportsReasoning}
    >
      {REASONING_LEVELS.map((level) => (
        <option key={level} value={level}>
          {t(`reasoning.${level}`)}
        </option>
      ))}
    </Select>
  );
}

const TOOL_SWITCHES = [
  { key: "webSearch", label: "tools.webSearch" },
  { key: "sandbox", label: "tools.sandbox" },
  { key: "host", label: "tools.host" },
  { key: "memory", label: "tools.memory" },
  { key: "gui", label: "tools.gui" },
  { key: "skills", label: "tools.skills" },
  { key: "mcp", label: "tools.mcp" },
  { key: "readUrl", label: "tools.readUrl" },
] as const;

type ToolSwitchKey = (typeof TOOL_SWITCHES)[number]["key"];

function MemoryToggle({ conv }: { conv: Conversation }) {
  const { t } = useI18n();
  const toolSettings = useStore((s) => s.toolSettings);
  const setConversationToolState = useStore(
    (s) => s.setConversationToolState,
  );
  const overrides = useMemo(() => {
    if (!conv.toolState) return {} as { memory?: boolean };
    try {
      return JSON.parse(conv.toolState) as { memory?: boolean };
    } catch {
      return {} as { memory?: boolean };
    }
  }, [conv.toolState]);
  const enabled = overrides.memory ?? toolSettings?.memory ?? false;

  return (
    <IconButton
      onClick={() => {
        const next = { ...overrides, memory: !enabled };
        void setConversationToolState(conv.id, JSON.stringify(next));
      }}
      title={enabled ? t("tools.memoryOn") : t("tools.memoryOff")}
      style={{
        color: enabled ? "var(--accent)" : "var(--text-faint)",
        backgroundColor: enabled ? "var(--accent-soft)" : undefined,
      }}
    >
      <Brain size={16} />
    </IconButton>
  );
}

function ToolSwitches({ conv }: { conv: Conversation }) {
  const { t } = useI18n();
  const toolSettings = useStore((s) => s.toolSettings);
  const setConversationToolState = useStore(
    (s) => s.setConversationToolState,
  );
  const openSettings = useStore((s) => s.openSettings);
  const [open, setOpen] = useState(false);

  const overrides = useMemo<Partial<Record<ToolSwitchKey, boolean>>>(() => {
    if (!conv.toolState) return {};
    try {
      return JSON.parse(conv.toolState) as Partial<Record<ToolSwitchKey, boolean>>;
    } catch {
      return {};
    }
  }, [conv.toolState]);

  const global = toolSettings ?? {
    webSearch: true,
    sandbox: true,
    mcp: true,
    readUrl: true,
    host: true,
    memory: false,
    gui: false,
    skills: true,
  };

  const enabled = (key: ToolSwitchKey) =>
    overrides[key] ?? global[key] ?? true;

  const toggle = (key: ToolSwitchKey, value: boolean) => {
    const next = { ...overrides, [key]: value };
    void setConversationToolState(conv.id, JSON.stringify(next));
  };

  return (
    <div className="relative">
      <IconButton
        onClick={() => setOpen((value) => !value)}
        title={t("tools.chatTitle")}
        className={cx(open && "text-[var(--accent)]")}
      >
        <Wrench size={16} />
      </IconButton>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="surface-raised absolute bottom-full right-0 z-40 mb-1 w-64 rounded-xl bg-[var(--bg-elev)] p-2">
            <div className="flex items-center justify-between px-1.5 pb-1">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                {t("tools.chatTitle")}
              </span>
              <button
                type="button"
                onClick={() => void setConversationToolState(conv.id, null)}
                className="text-[10.5px] text-[var(--accent)] hover:underline"
              >
                {t("tools.reset")}
              </button>
            </div>
            {TOOL_SWITCHES.map(({ key, label }) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 text-[12px] hover:bg-[var(--bg-hover)]"
              >
                <span className="truncate">{t(label)}</span>
                <input
                  type="checkbox"
                  checked={enabled(key)}
                  onChange={(event) => toggle(key, event.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
              </label>
            ))}
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                openSettings("tools");
              }}
              className="mt-1 w-full rounded-lg border border-[var(--border)] px-2 py-1.5 text-left text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              {t("tools.configure")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function backgroundable(name: string): boolean {
  return name === "run_shell" || name === "host_run";
}

function ToolConfirmCard() {
  const { t } = useI18n();
  const tool = useStore((s) => s.pendingTool);
  const confirmTool = useStore((s) => s.confirmPendingTool);

  if (!tool) return null;

  let pretty = tool.arguments;
  try {
    pretty = JSON.stringify(JSON.parse(tool.arguments), null, 2);
  } catch {
    // keep raw arguments
  }

  return (
    <div className="shrink-0 border-t border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-3">
      <div
        className="mx-auto max-w-3xl rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-elev)] p-3"
        style={{
          boxShadow:
            "inset 0 1px 0 var(--surface-highlight), 0 18px 36px -26px var(--shadow-panel)",
        }}
      >
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--text)]">
          <Wrench size={14} className="text-[var(--accent)]" />
          {t("tools.requestTitle", { name: tool.name })}
        </div>
        <pre className="mt-2 max-h-[160px] overflow-auto rounded-lg border border-[var(--border)] bg-[var(--code-bg)] p-2 text-[11.5px] text-[var(--text-muted)]">
          {pretty}
        </pre>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button size="sm" onClick={() => void confirmTool("deny")}>
            {t("tools.deny")}
          </Button>
          {backgroundable(tool.name) && (
            <Button
              size="sm"
              variant="subtle"
              onClick={() => void confirmTool("background")}
            >
              {t("tools.background")}
            </Button>
          )}
          <Button size="sm" variant="subtle" onClick={() => void confirmTool("session")}>
            {t("tools.alwaysSession")}
          </Button>
          <Button size="sm" variant="subtle" onClick={() => void confirmTool("project")}>
            {t("tools.alwaysProject")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void confirmTool("allow")}
          >
            {t("tools.allow")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function toolLabel(name: string, t: (key: string) => string): string {
  if (name.startsWith("mcp__")) {
    const rest = name.split("__").slice(2).join("__");
    return rest || name;
  }
  return t(`steps.tool.${name}`);
}

function ReasoningBlock({
  thinking,
  reasoningMs,
  startedAt,
}: {
  thinking: string;
  reasoningMs: number | null;
  startedAt?: number | null;
}) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const live = reasoningMs == null && startedAt != null;
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [live]);

  const seconds =
    reasoningMs != null
      ? reasoningMs / 1000
      : startedAt != null
        ? Math.max(0, (now - startedAt) / 1000)
        : null;
  const heading =
    seconds != null
      ? t("chat.thoughtFor", { n: Math.max(1, Math.round(seconds)) })
      : t("steps.thought");

  return (
    <details className="rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-2">
      <summary className="flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-muted)]">
        <Clock size={12} />
        {heading}
        {live && (
          <span className="ml-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]" />
        )}
      </summary>
      <div className="mt-2 whitespace-pre-wrap text-[12px] leading-relaxed text-[var(--text-muted)]">
        {thinking}
      </div>
    </details>
  );
}

function DiffLines({ lines }: { lines: string[] }) {
  return (
    <pre className="mt-1.5 max-h-64 overflow-auto rounded-md border border-[var(--border)] bg-[var(--code-bg)] p-2 font-mono text-[10.5px] leading-[1.5]">
      {lines.map((line, index) => (
        <div
          key={index}
          className={cx(
            "whitespace-pre-wrap break-all",
            line.startsWith("+")
              ? "text-emerald-500"
              : line.startsWith("-")
                ? "text-red-500"
                : "text-[var(--text-muted)]",
          )}
        >
          {line || " "}
        </div>
      ))}
    </pre>
  );
}

function StepRow({ step }: { step: ToolStep }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const isFile = step.name === "host_write_file" || step.name === "host_edit_file";
  const label = toolLabel(step.name, t);
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] px-2.5 py-1.5">
      <div className="flex items-center gap-2">
        {isFile ? <FileText size={12} /> : <Wrench size={12} />}
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text)]">
          {label}
        </span>
        {step.denied && (
          <span className="rounded-full border border-[var(--danger)]/50 px-1.5 py-0.5 text-[9.5px] text-[var(--danger)]">
            {t("steps.denied")}
          </span>
        )}
        {step.diff && (
          <span className="shrink-0 font-mono text-[10px]">
            <span className="text-emerald-500">+{step.diff.added}</span>{" "}
            <span className="text-red-500">−{step.diff.removed}</span>
          </span>
        )}
        <button
          onClick={() => setOpen((value) => !value)}
          className="shrink-0 text-[10px] text-[var(--text-faint)] hover:text-[var(--text)]"
        >
          {open ? t("steps.hide") : t("steps.details")}
        </button>
      </div>
      {open && (
        <div className="mt-1.5 space-y-1">
          {step.args && (
            <p className="break-all font-mono text-[10px] text-[var(--text-faint)]">
              {step.args}
            </p>
          )}
          {step.diff ? (
            <DiffLines lines={step.diff.lines} />
          ) : (
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--border)] bg-[var(--code-bg)] p-2 font-mono text-[10px] text-[var(--text-muted)]">
              {step.output || "—"}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function Timeline({ items, live }: { items: TimelineItem[]; live: boolean }) {
  if (items.length === 0) return null;
  return (
    <div className="mb-3 flex flex-col gap-1.5">
      {items.map((item, index) => {
        if (item.kind === "reasoning") {
          return (
            <ReasoningBlock
              key={index}
              thinking={item.text}
              reasoningMs={item.durationMs}
              startedAt={item.startedAt}
            />
          );
        }
        if (item.kind === "text") {
          return (
            <div
              key={index}
              className={cx(
                "text-[14px] leading-[1.6]",
                live && index === items.length - 1 && "stream-live",
              )}
            >
              <Markdown content={item.text} />
            </div>
          );
        }
        return <StepRow key={index} step={item.step} />;
      })}
    </div>
  );
}

/// Text items stay inline; every run of tool/thought items between them becomes
/// one collapsible line, so a long agent turn does not bury the answer.
type TimelineGroup =
  | { kind: "text"; item: Extract<TimelineItem, { kind: "text" }> }
  | { kind: "steps"; items: TimelineItem[] };

function groupTimeline(items: TimelineItem[]): TimelineGroup[] {
  const groups: TimelineGroup[] = [];
  for (const item of items) {
    if (item.kind === "text") {
      groups.push({ kind: "text", item });
      continue;
    }
    const last = groups[groups.length - 1];
    if (last && last.kind === "steps") {
      last.items.push(item);
    } else {
      groups.push({ kind: "steps", items: [item] });
    }
  }
  return groups;
}

function TimelineGroup({
  items,
  live,
}: {
  items: TimelineItem[];
  live: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const tools = items.filter((item) => item.kind === "tool").length;
  const thoughts = items.filter((item) => item.kind === "reasoning").length;
  const parts: string[] = [];
  if (tools === 1) parts.push(t("steps.toolOne"));
  else if (tools > 1) parts.push(t("steps.toolsCount", { count: tools }));
  if (thoughts === 1) parts.push(t("steps.thoughtOne"));
  else if (thoughts > 1)
    parts.push(t("steps.thoughtsCount", { count: thoughts }));
  if (live) {
    return <Timeline items={items} live />;
  }
  return (
    <div>
      <button
        onClick={() => setOpen((value) => !value)}
        className="flex w-fit items-center gap-1 rounded-lg border border-transparent px-1.5 py-0.5 text-[10.5px] text-[var(--text-faint)] opacity-80 transition-colors hover:border-[var(--border)] hover:bg-[var(--bg-elev)] hover:text-[var(--text-muted)] hover:opacity-100"
      >
        <span className="text-[9px]">{open ? "▾" : "▸"}</span>
        {parts.join(" · ")}
      </button>
      {open && (
        <div className="mt-1.5">
          <Timeline items={items} live={false} />
        </div>
      )}
    </div>
  );
}

/// Older messages stored one reasoning blob plus tool steps. Rebuild the same
/// vertical shape so saved replies look identical to live ones.
function messageTimeline(
  steps: ToolStep[],
  thinking: string | null,
  reasoningMs: number | null,
): TimelineItem[] {
  const ordered = steps.some(
    (step) => step.kind === "reasoning" || step.kind === "text",
  );
  if (ordered) {
    return steps.map((step): TimelineItem => {
      if (step.kind === "reasoning") {
        return {
          kind: "reasoning",
          text: step.output,
          startedAt: null,
          durationMs: step.durationMs ?? null,
        };
      }
      if (step.kind === "text") {
        return { kind: "text", text: step.output };
      }
      return { kind: "tool", step };
    });
  }
  const items: TimelineItem[] = [];
  if (thinking?.trim()) {
    items.push({
      kind: "reasoning",
      text: thinking,
      startedAt: null,
      durationMs: reasoningMs,
    });
  }
  for (const step of steps) items.push({ kind: "tool", step });
  return items;
}

function BubbleInner({
  message,
  role,
  content,
  thinking,
  attachments,
  streaming = false,
  modelName,
  steps,
  timeline,
  reasoningMs,
  phase = null,
}: {
  message?: Message;
  role?: "user" | "assistant" | "system";
  content?: string;
  thinking?: string | null;
  attachments?: Attachment[];
  streaming?: boolean;
  modelName?: string;
  steps?: ToolStep[];
  timeline?: TimelineItem[];
  reasoningMs?: number | null;
  phase?: string | null;
}) {
  const { t } = useI18n();
  const profile = useStore((s) => s.profile);
  const activeStream = useStore((s) => s.streaming != null);
  const editingId = useStore((s) => s.editingId);
  const draft = useStore((s) =>
    message ? s.editDrafts[message.id] : undefined,
  );
  const startEditing = useStore((s) => s.startEditing);
  const setEditDraft = useStore((s) => s.setEditDraft);
  const setEditAttachments = useStore((s) => s.setEditAttachments);
  const editAttachments = useStore((s) =>
    message ? s.editAttachments[message.id] : undefined,
  );
  const cancelEditing = useStore((s) => s.cancelEditing);
  const sendEditedMessage = useStore((s) => s.sendEditedMessage);
  const switchBranch = useStore((s) => s.switchBranch);
  const [copied, setCopied] = useState(false);
  const [editAction, setEditAction] = useState<"branch" | "fork">("branch");
  const editFileRef = useRef<HTMLInputElement>(null);

  const actualRole = message?.role ?? role ?? "assistant";
  const rawContent = message?.content ?? content ?? ""; const actualContent = useSmoothWords(rawContent, streaming);
  const actualThinking = message?.thinking ?? thinking ?? null;
  const actualAttachments = message?.attachments ?? attachments ?? [];
  const actualSteps = steps ?? message?.steps ?? [];
  const actualReasoningMs =
    reasoningMs !== undefined ? reasoningMs : message?.reasoningMs ?? null;

  const timelineItems = useMemo(
    () =>
      streaming && timeline && timeline.length > 0
        ? timeline
        : messageTimeline(actualSteps, actualThinking, actualReasoningMs),
    [streaming, timeline, actualSteps, actualThinking, actualReasoningMs],
  );
  const timelineHasText = timelineItems.some((item) => item.kind === "text");
  const timelineGroups = groupTimeline(timelineItems);

  const isUser = actualRole === "user";

  const isEditing = Boolean(message && isUser && editingId === message.id);
  const editText = draft ?? message?.content ?? "";
  const editFiles = editAttachments ?? [];
  const models = useStore((s) => s.models);
  const providers = useStore((s) => s.providers);
  const conversations = useStore((s) => s.conversations);
  const conversation = conversations.find(
    (c) => c.id === message?.conversationId,
  );
  const providerKind =
    providers.find((p) => p.id === conversation?.providerId)?.kind ?? "openai";
  const inputModalities = (() => {
    const model = models.find(
      (m) =>
        m.providerId === conversation?.providerId &&
        m.modelId === conversation?.model,
    );
    return model?.inputModalities
      ? model.inputModalities
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  })();
  const editBlocked = editFiles.some((item) => Boolean(item.error));
  const canEdit = Boolean(message && isUser && !activeStream);

  // The custom context menu opens the inline editor for the right user message.
  useEffect(() => {
    if (!message || !canEdit) return;
    const onEdit = (event: Event) => {
      if ((event as CustomEvent<string>).detail === message.id) {
        startEditing(message.id, message.content);
      }
    };
    window.addEventListener("germanium:edit-message", onEdit);
    return () => window.removeEventListener("germanium:edit-message", onEdit);
  }, [message, canEdit, startEditing]);

  // Keep the early return after every hook so the hook order stays stable.
  if (actualRole === "system") return null;

  const commitEdit = () => {
    if (
      !message ||
      (!editText.trim() && editFiles.length === 0) ||
      activeStream ||
      editBlocked
    )
      return;
    void sendEditedMessage(message.id, editText, editAction, editFiles);
  };

  const displayName = profile.name.trim() || t("chat.you");
  const initial = displayName.slice(0, 1).toUpperCase();

  const metrics = (() => {
    if (isUser || streaming || !message) return null;
    const input = message.inputTokens;
    const output = message.outputTokens;
    const duration = message.durationMs;
    if (input == null && output == null && duration == null) return null;
    let speed: number | null = null;
    if (output != null && output > 0 && duration != null && duration > 0) {
      const generation = Math.max(1, duration - (message.ttftMs ?? 0));
      speed = output / (generation / 1000);
    }
    return { input, output, duration, speed };
  })();

  const formatCount = (value: number) => {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K`;
    return String(value);
  };

  const formatDuration = (ms: number) => {
    const seconds = ms / 1000;
    if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
  };

  const formatSpeed = (value: number) =>
    value >= 100 ? String(Math.round(value)) : value.toFixed(1);

  return (
    <div className={cx("group flex gap-3", isUser && "flex-row-reverse")}>
      {isUser && (
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--bg-elev-2)] text-[12px] font-semibold text-[var(--text-muted)]">
          {profile.avatar ? (
            <img
              src={profile.avatar}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            initial
          )}
        </div>
      )}

      <div
        className={cx(
          "flex min-w-0 flex-col",
          isUser ? "max-w-[82%]" : "flex-1",
        )}
      >
        {isUser ? (
          <div className="mb-1 flex items-center justify-end gap-1 text-[11px] font-medium text-[var(--text-faint)]">
            {message &&
              !isEditing &&
              canEdit &&
              (message.branchCount ?? 1) <= 1 && (
                <IconButton
                  onClick={() => startEditing(message.id, message.content)}
                  title={t("chat.edit")}
                  className="h-5 w-5 opacity-0 transition-opacity group-hover:opacity-100"
                >
                  <Pencil size={12} />
                </IconButton>
              )}
            <span className="truncate">{displayName}</span>
          </div>
        ) : (
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
            {modelName ? (
              <>
                <VendorLogo
                  vendor={vendorFromModel(modelName)}
                  className="h-4 w-4"
                />
                <span className="truncate" title={modelName}>
                  {modelDisplayName(modelName)}
                </span>
              </>
            ) : (
              <span>Germanium</span>
            )}
          </div>
        )}

        <div
          className={
            isUser
              ? "ui-bubble-user min-w-0 rounded-2xl rounded-tr-sm bg-[var(--bubble-user)] px-3.5 py-2"
              : ""
          }
        >
        {!isEditing && actualAttachments.length > 0 && (
          <div className={cx("mb-2 flex flex-wrap gap-2", isUser && "justify-end")}>
            {actualAttachments.map((a, i) =>
              a.kind === "image" ? (
                <img
                  key={i}
                  src={a.data}
                  alt={a.name}
                  className="max-h-44 max-w-[220px] rounded-lg border border-[var(--border)] object-cover"
                />
              ) : a.kind === "audio" ? (
                <audio
                  key={i}
                  controls
                  src={a.data}
                  className="max-w-[260px]"
                />
              ) : (
                <span
                  key={i}
                  title={
                    a.error
                      ? a.error
                      : documentWarnings(a.warnings, t) || a.name
                  }
                  className={cx(
                    "inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px]",
                    a.error
                      ? "border-[var(--danger)]/50 text-[var(--danger)]"
                      : "border-[var(--border)] bg-[var(--bg-elev-2)] text-[var(--text-muted)]",
                  )}
                >
                  <FileText size={13} />
                  {a.format && (
                    <span className="rounded bg-[var(--bg-elev)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--text-faint)]">
                      {a.format}
                    </span>
                  )}
                  <span className="truncate">{a.name}</span>
                  {a.kind === "text" && a.error ? (
                    <span className="whitespace-nowrap text-[10px]">
                      {t("documents.failed")}
                    </span>
                  ) : a.kind === "text" && a.chars ? (
                    <span className="whitespace-nowrap text-[10px] text-[var(--text-faint)]">
                      {a.chars.toLocaleString()}
                      {a.pages
                        ? ` · ${a.pages} ${t("documents.pagesShort")}`
                        : ""}
                    </span>
                  ) : null}
                </span>
              ),
            )}
          </div>
        )}

        {!isUser && timelineItems.length > 0 && (
          <div className="mb-1 flex flex-col gap-1.5">
            {timelineGroups.map((group, index) =>
              group.kind === "text" ? (
                <div key={index} className="text-[14px] leading-[1.6]">
                  <Markdown content={group.item.text} />
                </div>
              ) : (
                <TimelineGroup
                  key={index}
                  items={group.items}
                  live={streaming && index === timelineGroups.length - 1}
                />
              ),
            )}
          </div>
        )}

        {isEditing ? (
          <div>
            <AttachmentChips
              items={editFiles}
              onRemove={(i) =>
                message &&
                setEditAttachments(
                  message.id,
                  editFiles.filter((_, j) => j !== i),
                )
              }
            />
            <textarea
              // Focusing a controlled textarea in WebView2 puts the caret at
              // the start; the editor is always opened to append, so the caret
              // is placed at the end once, on mount.
              ref={(node) => {
                if (!node || node.dataset.caretPlaced === "1") return;
                node.dataset.caretPlaced = "1";
                node.focus();
                const end = node.value.length;
                node.setSelectionRange(end, end);
              }}
              value={editText}
              onChange={(e) => message && setEditDraft(message.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  cancelEditing();
                } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  commitEdit();
                }
              }}
              rows={Math.min(10, Math.max(2, editText.split("\n").length))}
              className="w-full resize-none bg-transparent text-[14px] leading-[1.6] text-[var(--text)] outline-none"
            />
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <input
                ref={editFileRef}
                type="file"
                multiple
                className="hidden"
                accept={ATTACHMENT_ACCEPT}
                onChange={async (e) => {
                  const files = e.target.files;
                  e.target.value = "";
                  if (!message || !files || files.length === 0) return;
                  const read = await readAttachments(files);
                  if (read.length === 0) return;
                  const current =
                    useStore.getState().editAttachments[message.id] ?? [];
                  setEditAttachments(
                    message.id,
                    annotateAttachments(
                      [...current, ...read],
                      inputModalities,
                      providerKind,
                      t,
                    ),
                  );
                }}
              />
              <button
                onClick={() => editFileRef.current?.click()}
                title={t("chat.attach")}
                className="flex items-center gap-1 text-[11.5px] text-[var(--text-faint)] hover:text-[var(--text)]"
              >
                <Paperclip size={13} />
                {t("chat.attach")}
              </button>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                <Select
                  value={editAction}
                  onChange={(e) =>
                    setEditAction(e.target.value as "branch" | "fork")
                  }
                  autoWidth
                  className="h-7 text-[12px]"
                  title={t("chat.editActionHint")}
                >
                  <option value="branch">{t("chat.editBranch")}</option>
                  <option value="fork">{t("chat.editFork")}</option>
                </Select>
                <Button size="sm" onClick={cancelEditing}>
                  {t("chat.editCancel")}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={commitEdit}
                  disabled={
                    (!editText.trim() && editFiles.length === 0) ||
                    Boolean(activeStream) ||
                    editBlocked
                  }
                >
                  {t("chat.editSend")}
                </Button>
              </div>
            </div>
          </div>
        ) : isUser ? (
          <div className="min-w-0 whitespace-pre-wrap break-words text-[14px] leading-[1.6] [overflow-wrap:anywhere]">
            {actualContent}
          </div>
        ) : actualContent && (!streaming || !timelineHasText) ? (
          <div className={streaming ? "stream-live" : ""}><Markdown content={actualContent} /></div>
        ) : streaming ? (
          timelineHasText ? null : phase ? (
            <span className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]" />
              {t(`chat.phase.${phase}`) === `chat.phase.${phase}`
                ? phase
                : t(`chat.phase.${phase}`)}
            </span>
          ) : (
            <TypingDots />
          )
        ) : (
          // A persisted message can legitimately have no text (a cancelled turn
          // or a reply that only used tools). Never show a typing indicator for
          // it: it would spin forever, including after a restart.
          <span className="text-[12px] text-[var(--text-faint)]">
            {t("chat.emptyReply")}
          </span>
        )}

        {streaming && (actualContent || timelineHasText) && (
          <span className="cursor-blink ml-0.5 inline-block" />
        )}

        {!isUser && actualContent && !streaming && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-faint)]">
            {metrics && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
                {metrics.input != null && (
                  <span title={t("chat.metricsInput")}>
                    ↑ {formatCount(metrics.input)}
                  </span>
                )}
                {metrics.output != null && (
                  <span title={t("chat.metricsOutput")}>
                    ↓ {formatCount(metrics.output)}
                  </span>
                )}
                {metrics.speed != null && (
                  <span title={t("chat.metricsSpeed")}>
                    {formatSpeed(metrics.speed)} tok/s
                  </span>
                )}
                {metrics.duration != null && (
                  <span title={t("chat.metricsDuration")}>
                    {formatDuration(metrics.duration)}
                  </span>
                )}
              </div>
            )}
            <IconButton
              onClick={() => {
                void navigator.clipboard.writeText(actualContent);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              title={t("chat.copy")}
              className="h-6 w-6 opacity-0 transition-opacity group-hover:opacity-100"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </IconButton>
          </div>
        )}

        </div>

        {isUser && message && !isEditing && message.branchCount > 1 && (
          <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-[var(--text-faint)]">
            <IconButton
              onClick={() => void switchBranch(message.id, -1)}
              title={t("chat.branchPrev")}
              className="h-6 w-6"
              disabled={Boolean(activeStream)}
            >
              <ChevronLeft size={13} />
            </IconButton>
            <span className="font-mono">
              {message.branchIndex + 1}/{message.branchCount}
            </span>
            <IconButton
              onClick={() => void switchBranch(message.id, 1)}
              title={t("chat.branchNext")}
              className="h-6 w-6"
              disabled={Boolean(activeStream)}
            >
              <ChevronRight size={13} />
            </IconButton>
            {canEdit && (
              <IconButton
                onClick={() => startEditing(message.id, message.content)}
                title={t("chat.edit")}
                className="h-6 w-6 opacity-0 transition-opacity group-hover:opacity-100"
              >
                <Pencil size={13} />
              </IconButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const Bubble = memo(BubbleInner);

function TypingDots() {
  return (
    <div className="flex items-center gap-1 py-1.5">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--text-faint)]"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  );
}

async function readAttachments(files: ArrayLike<File>): Promise<Attachment[]> {
  const out: Attachment[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const isDocument = isDocumentFile(file);
    const isVideo =
      file.type.startsWith("video/") ||
      /\.(mp4|m4v|webm|mov|mkv|avi)$/i.test(file.name);    const limit = isVideo
      ? VIDEO_ATTACHMENT_LIMIT
      : isDocument
        ? 20 * 1024 * 1024
        : 12 * 1024 * 1024;
    if (file.size > limit) {
      // Silent drops used to make "nothing happens" bugs impossible to explain.
      out.push({
        name: file.name,
        mime: file.type || "application/octet-stream",
        kind: isVideo ? "video" : "text",
        data: "",
        error: `Attachment is larger than ${Math.round(limit / (1024 * 1024))} MB`,
      });
      continue;
    }
    if (file.type.startsWith("image/")) {
      const data = await readFileAsDataUrl(file);
      out.push({
        name: file.name,
        mime: file.type,
        kind: "image",
        data,
      });
    } else if (isVideo && !file.type.startsWith("audio/")) {
      const data = await readFileAsDataUrl(file);
      out.push({
        name: file.name,
        mime: file.type || "video/mp4",
        kind: "video",
        data,
      });
    } else if (
      file.type.startsWith("audio/") ||
      /\.(mp3|wav|m4a|aac|ogg|oga|opus|webm|flac)$/i.test(file.name)
    ) {
      const data = await readFileAsDataUrl(file);
      out.push({
        name: file.name,
        mime: file.type || "audio/mpeg",
        kind: "audio",
        data,
      });
    } else if (isDocument) {
      const data = await readFileAsDataUrl(file);
      try {
        const document = await api.extractDocument(file.name, file.type, data);
        out.push({
          name: file.name,
          mime: file.type || "application/octet-stream",
          kind: "text",
          data: document.text,
          format: document.format.toUpperCase(),
          pages: document.pages ?? undefined,
          chars: document.chars,
          truncated: document.truncated,
          warnings: document.warnings,
        });
      } catch (error) {
        out.push({
          name: file.name,
          mime: file.type || "application/octet-stream",
          kind: "text",
          data: "",
          error: String(error),
        });
      }
    } else if (
      file.type.startsWith("text/") ||
      /\.(txt|md|markdown|json|csv|log|ya?ml|xml|html|css|js|ts|tsx|jsx|py|rs|go|java|c|cpp|h|sh|ps1)$/i.test(
        file.name,
      )
    ) {
      const text = await file.text();
      out.push({
        name: file.name,
        mime: file.type || "text/plain",
        kind: "text",
        data: text,
      });
    }
  }
  return out;
}

/// Mark attachments the selected model cannot accept. The composer blocks
/// sending while any chip carries an error, so an unsupported file never
/// reaches the prompt and the model cannot describe something it never got.
function annotateAttachments(
  items: Attachment[],
  inputModalities: string[],
  providerKind: string,
  t: (key: string) => string,
): Attachment[] {
  return items.map((item) => {
    if (item.error || item.kind === "text") return item;
    if (
      inputModalities.length > 0 &&
      !inputModalities.includes(item.kind as string)
    ) {
      const key =
        item.kind === "video"
          ? "chat.videoUnsupported"
          : item.kind === "audio"
            ? "chat.audioUnsupported"
            : "chat.imageUnsupported";
      return { ...item, error: t(key) };
    }
    // OpenAI-compatible endpoints only take mp3 and wav audio.
    if (
      item.kind === "audio" &&
      providerKind !== "gemini" &&
      providerKind !== "vertex" &&
      !/^audio\/(mpeg|mp3|x-wav|wav|wave)$/i.test(item.mime)
    ) {
      return { ...item, error: t("chat.audioFormatUnsupported") };
    }
    return item;
  });
}

const DOCUMENT_EXTENSIONS = /\.(pdf|docx|odt|xlsx|xlsm|pptx|epub|rtf)$/i;
const DOCUMENT_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/epub+zip",
  "application/rtf",
  "text/rtf",
]);

function isDocumentFile(file: File): boolean {
  return DOCUMENT_EXTENSIONS.test(file.name) || DOCUMENT_MIMES.has(file.type);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

function documentWarnings(
  warnings: string[] | undefined,
  t: (key: string) => string,
): string {
  if (!warnings || warnings.length === 0) return "";
  return warnings
    .map((code) => {
      if (code === "scanned") return t("documents.warnScanned");
      if (code === "truncated") return t("documents.warnTruncated");
      if (code === "empty") return t("documents.warnEmpty");
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

const ATTACHMENT_ACCEPT =
  "image/*,audio/*,video/*,text/*,.md,.markdown,.json,.csv,.log,.yml,.yaml,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.sh,.ps1,.pdf,.docx,.odt,.xlsx,.xlsm,.pptx,.epub,.rtf,.mp4,.m4v,.webm,.mov,.mkv,.avi,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac";

// Inline data URLs travel inside the request, so video is capped far below
// what the file dialog would happily let you pick.
const VIDEO_ATTACHMENT_LIMIT = 15 * 1024 * 1024;

const ATTACHMENT_TEXT_LIMIT = 500_000;

// Text characters across the attachments. Images and audio are carried as
// base64 data URLs, so counting their raw length would make a few photos look
// like half a million characters of prompt.
function attachmentTextChars(items: Attachment[]): number {
  return items.reduce(
    (sum, item) =>
      sum + (item.kind === "text" ? item.chars ?? item.data.length : 0),
    0,
  );
}

function AttachmentChips({
  items,
  onRemove,
  showLimit = true,
}: {
  items: Attachment[];
  onRemove?: (index: number) => void;
  showLimit?: boolean;
}) {
  const { t } = useI18n();
  if (items.length === 0) return null;
  return (
    <>
      <div className="mb-2 flex flex-wrap gap-2">
        {items.map((a, i) => (
          <span
            key={`${a.name}-${i}`}
            title={
              a.error ? a.error : documentWarnings(a.warnings, t) || a.name
            }
            className={cx(
              "flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px]",
              a.error
                ? "border-[var(--danger)]/50 text-[var(--danger)]"
                : "border-[var(--border)] text-[var(--text-muted)]",
            )}
          >
            {a.kind === "image" ? (
              <img
                src={a.data}
                alt={a.name}
                className="h-5 w-5 rounded object-cover"
              />
            ) : a.kind === "audio" ? (
              <FileAudio size={13} />
            ) : a.kind === "video" ? (
              <FileVideo size={13} />
            ) : (
              <FileText size={13} />
            )}
            {a.format && (
              <span className="rounded bg-[var(--bg-elev)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--text-faint)]">
                {a.format}
              </span>
            )}
            <span className="max-w-[160px] truncate">{a.name}</span>
            {a.kind === "text" && a.error ? (
              <span className="whitespace-nowrap text-[10px]">
                {t("documents.failed")}
              </span>
            ) : a.kind === "text" && a.chars ? (
              <span className="whitespace-nowrap text-[10px] text-[var(--text-faint)]">
                {a.chars.toLocaleString()}
                {a.pages ? ` · ${a.pages} ${t("documents.pagesShort")}` : ""}
              </span>
            ) : null}
            {onRemove ? (
              <button
                onClick={() => onRemove(i)}
                title={t("chat.removeAttachment")}
                className="text-[var(--text-faint)] hover:text-[var(--danger)]"
              >
                <X size={12} />
              </button>
            ) : null}
          </span>
        ))}
      </div>
      {showLimit && attachmentTextChars(items) > ATTACHMENT_TEXT_LIMIT ? (
        <p className="mb-2 text-[11px] text-amber-500">
          {t("documents.messageLimit")}
        </p>
      ) : null}
    </>
  );
}

type SlashCommand = "compact" | "clear" | "agent" | "dialog" | "remember" | "prompts";

const SLASH_COMMANDS: SlashCommand[] = [
  "compact",
  "clear",
  "agent",
  "dialog",
  "remember",
  "prompts",
];

function Composer({
  conv,
  disabled,
  streaming,
  compacting,
  queued,
  onRemoveQueued,
  onClearQueue,
  onSend,
  onRemember,
  onStop,
  onCommand,
}: {
  conv: Conversation;
  disabled: boolean;
  streaming: boolean;
  compacting: boolean;
  queued: QueuedMessage[];
  onRemoveQueued: (id: string) => void;
  onClearQueue: () => void;
  onSend: (value: string, attachments: Attachment[]) => void;
  onRemember: (text: string) => void;
  onStop: () => void;
  onCommand: (command: SlashCommand) => void;
}) {
  const { t } = useI18n();
  const promptTemplates = useStore((s) => s.promptTemplates);
  const models = useStore((s) => s.models);
  const providers = useStore((s) => s.providers);
  const [value, setValue] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const providerKind =
    providers.find((provider) => provider.id === conv.providerId)?.kind ?? "openai";
  const inputModalities = (() => {
    const model = models.find(
      (m) => m.providerId === conv.providerId && m.modelId === conv.model,
    );
    return model?.inputModalities
      ? model.inputModalities
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  })();
  // Flag attachments the selected model cannot take, so an unsupported file is
  // stopped in the composer instead of reaching the prompt.
  const annotate = (items: Attachment[]): Attachment[] =>
    annotateAttachments(items, inputModalities, providerKind, t);
  const annotateRef = useRef(annotate);
  annotateRef.current = annotate;
  const blocked = attachments.some((item) => Boolean(item.error));
  const [selected, setSelected] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const addFiles = async (files: ArrayLike<File>) => {
    const next = annotateRef.current(await readAttachments(files));
    if (next.length > 0) {
      setAttachments((previous) => [...previous, ...next]);
    }
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const slashQuery = value.startsWith("/")
    ? value.slice(1).split(/\s/)[0].toLowerCase()
    : null;
  const promptMode = /^\/prompts(?:\s|$)/i.test(value);
  const promptQuery = promptMode
    ? value.replace(/^\/prompts\s*/i, "").trim().toLowerCase()
    : "";
  const promptMatches = promptMode
    ? promptTemplates.filter((template) =>
        template.title.toLowerCase().includes(promptQuery),
      )
    : [];
  const promptOpen = promptMode && !disabled && !streaming;
  const slashOpen =
    slashQuery !== null && !disabled && !streaming && !promptMode;
  const matches = slashOpen
    ? SLASH_COMMANDS.filter((c) => c.startsWith(slashQuery))
    : [];
  const activeIndex = Math.min(selected, Math.max(0, matches.length - 1));

  const insertTemplate = (body: string) => {
    setValue(body);
    setSelected(0);
    ref.current?.focus();
  };

  const runCommand = (command: SlashCommand) => {
    if (command === "prompts") {
      setValue("/prompts ");
      setSelected(0);
      ref.current?.focus();
      return;
    }
    setValue("");
    setSelected(0);
    onCommand(command);
  };

  const submit = () => {
    if (disabled) return;
    // Unsupported attachments would be dropped by the backend, which used to
    // make the model describe a file it never received. Block instead.
    if (attachments.some((item) => item.error)) return;
    const trimmed = value.trim();
    if (promptOpen) {
      if (promptMatches.length > 0) {
        insertTemplate(promptMatches[activeIndex]?.body ?? promptMatches[0].body);
      }
      return;
    }
    const remember = trimmed.match(/^\/remember\s+([\s\S]+)$/i);
    if (remember) {
      onRemember(remember[1].trim());
      setValue("");
      setSelected(0);
      return;
    }
    if (slashOpen && matches.length > 0) {
      if (matches[activeIndex] === "remember") {
        setValue("/remember ");
        return;
      }
      runCommand(matches[activeIndex]);
      return;
    }
    if (!trimmed && attachments.length === 0) return;
    onSend(trimmed, attachments);
    setValue("");
    setAttachments([]);
  };

  useEffect(() => {
    // File drops are handled at the window level so the file lands in the
    // composer no matter where it is released (messages, sidebar, dock).
    const hasFiles = (event: DragEvent) =>
      Boolean(event.dataTransfer?.types.includes("Files"));
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault();
      setDragging(false);
      void readAttachments(event.dataTransfer.files).then((next) => {
        const items = annotateRef.current(next);
        if (items.length > 0) {
          setAttachments((previous) => [...previous, ...items]);
        }
      });
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return (
    <div
      className="relative shrink-0 border-t border-[var(--border)] bg-[var(--bg)] px-3 py-3"
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-1 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)] text-[12.5px] font-medium text-[var(--accent)]">
          {t("chat.dropFiles")}
        </div>
      )}
      <div className="mx-auto max-w-3xl">
        {promptOpen && (
          <div className="surface-raised mb-2 overflow-hidden rounded-xl bg-[var(--bg-elev)]">
            <div className="border-b border-[var(--border)] px-3 py-1.5 text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
              {t("prompts.title")}
            </div>
            {promptMatches.map((template, i) => (
              <button
                key={template.id}
                onMouseEnter={() => setSelected(i)}
                onClick={() => insertTemplate(template.body)}
                className={cx(
                  "flex w-full items-start gap-3 px-3 py-2 text-left transition-colors",
                  i === activeIndex
                    ? "bg-[var(--accent-soft)]"
                    : "hover:bg-[var(--bg-hover)]",
                )}
              >
                <span className="w-[110px] shrink-0 truncate text-[12px] font-medium text-[var(--accent)]">
                  {template.title}
                </span>
                <span className="line-clamp-2 min-w-0 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  {template.body}
                </span>
              </button>
            ))}
            {promptMatches.length === 0 && (
              <p className="px-3 py-3 text-[11.5px] text-[var(--text-faint)]">
                {t("prompts.empty")}
              </p>
            )}
          </div>
        )}
        {slashOpen && matches.length > 0 && (
          <div className="surface-raised mb-2 overflow-hidden rounded-xl bg-[var(--bg-elev)]">
            <div className="border-b border-[var(--border)] px-3 py-1.5 text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
              {t("slash.title")}
            </div>
            {matches.map((command, i) => (
              <button
                key={command}
                onMouseEnter={() => setSelected(i)}
                onClick={() => {
                  if (command === "remember") {
                    setValue("/remember ");
                    return;
                  }
                  runCommand(command);
                }}
                className={cx(
                  "flex w-full items-start gap-3 px-3 py-2 text-left transition-colors",
                  i === activeIndex
                    ? "bg-[var(--accent-soft)]"
                    : "hover:bg-[var(--bg-hover)]",
                )}
              >
                <span className="w-[86px] shrink-0 font-mono text-[12px] text-[var(--accent)]">
                  /{command}
                </span>
                <span className="min-w-0 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  {t(`slash.${command}`)}
                </span>
              </button>
            ))}
          </div>
        )}
        {queued.length > 0 && (
          <div className="mb-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-2">
            <div className="mb-1 flex items-center justify-between text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
              <span>{t("queue.title", { count: queued.length })}</span>
              <button
                onClick={onClearQueue}
                className="normal-case tracking-normal hover:text-[var(--danger)]"
              >
                {t("queue.clear")}
              </button>
            </div>
            <div className="space-y-1">
              {queued.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-2 text-[12px] text-[var(--text-muted)]"
                >
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                    {item.content ||
                      item.attachments.map((a) => a.name).join(", ")}
                  </span>
                  <button
                    onClick={() => onRemoveQueued(item.id)}
                    className="mt-0.5 shrink-0 text-[var(--text-faint)] hover:text-[var(--danger)]"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <AttachmentChips
          items={attachments}
          onRemove={(i) =>
            setAttachments((prev) => prev.filter((_, j) => j !== i))
          }
        />
        {blocked && (
          <p className="mb-2 text-[11px] font-medium text-[var(--danger)]">
            {t("chat.blockedAttachments")}
          </p>
        )}

        <div className="surface-raised flex flex-col gap-1 rounded-2xl bg-[var(--bg-elev)] p-2 pl-1.5 transition-colors focus-within:border-[var(--border-strong)]">
          <div className="flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            className="hidden"
            accept={ATTACHMENT_ACCEPT}
            onChange={async (e) => {
              if (!e.target.files) return;
              await addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <IconButton
            onClick={() => fileRef.current?.click()}
            disabled={disabled}
            title={t("chat.attach")}
            className="mb-0.5"
          >
            <Paperclip size={17} />
          </IconButton>

          <IconButton
            onClick={() => runCommand("prompts")}
            disabled={disabled}
            title={t("prompts.insert")}
            className="mb-0.5"
          >
            <BookOpen size={17} />
          </IconButton>

          <textarea
            ref={ref}
            rows={1}
            value={value}
            disabled={disabled}
            onChange={(e) => setValue(e.target.value)}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData?.items ?? [])
                .filter((item) => item.kind === "file")
                .map((item) => item.getAsFile())
                .filter((file): file is File => Boolean(file));
              if (files.length > 0) {
                e.preventDefault();
                void addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (promptOpen) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSelected(
                    promptMatches.length > 0
                      ? (activeIndex + 1) % promptMatches.length
                      : 0,
                  );
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSelected(
                    promptMatches.length > 0
                      ? (activeIndex - 1 + promptMatches.length) %
                          promptMatches.length
                      : 0,
                  );
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setValue("");
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                  return;
                }
              }
              if (slashOpen && matches.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSelected((activeIndex + 1) % matches.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSelected(
                    (activeIndex - 1 + matches.length) % matches.length,
                  );
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setValue("");
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  runCommand(matches[activeIndex]);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              disabled
                ? t("chat.placeholderDisabled")
                : compacting
                  ? t("context.compacting")
                  : streaming
                    ? t("chat.placeholderQueue")
                    : t("chat.placeholder")
            }
            className="max-h-[200px] flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-[1.5] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] disabled:cursor-not-allowed"
          />
          <div className="flex shrink-0 items-center gap-1.5">
            {streaming && (
              <Button variant="danger" onClick={onStop} className="shrink-0">
                <Square size={14} />
                {t("chat.stop")}
              </Button>
            )}
            {(!streaming || value.trim() || attachments.length > 0) && (
              <Button
                variant="primary"
                onClick={submit}
                disabled={
                  disabled ||
                  compacting ||
                  (!value.trim() && attachments.length === 0)
                }
                className="shrink-0"
              >
                <Send size={15} />
                {streaming ? t("chat.queue") : t("chat.send")}
              </Button>
            )}
          </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)]/60 px-1 pt-1.5">
            <ReasoningControl conv={conv} />
            <div className="ml-auto flex items-center gap-1.5">
              <MemoryToggle conv={conv} />
              <ToolSwitches conv={conv} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
