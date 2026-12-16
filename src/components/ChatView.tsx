import { Fragment, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  ArrowDown,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
import {
  CONTACT_LOST_EVENT,
  DETACH_EVENT,
  END_EPSILON,
  FOLLOW_EVENT,
  HISTORY_SCROLL_THRESHOLD,
  MIN_OVERFLOW,
  ZOOM_SLACK,
  createFollowState,
  needsEndProbe,
  transitionFollow,
  type FollowEvent,
  type FollowState,
} from "../lib/chatScroll";
import { useDisclosure } from "../lib/chatDisclosure";
import { modelDisplayName, matchesModelType } from "../lib/modelNames";
import { vendorFromModel } from "../lib/providerLogos";
import {
  useActiveConversation,
  useChatModels,
  useStore,
  type QueuedMessage,
  type TimelineItem,
  type WallpaperFit,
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

const REASONING_LEVELS = ["off", "minimal", "low", "medium", "high"] as const;

function chatWallpaperStyle(
  url: string | null,
  fit: WallpaperFit,
): CSSProperties | undefined {
  if (!url) return undefined;
  const base: CSSProperties = {
    backgroundImage: `url("${url.replace(/"/g, "%22")}")`,
    backgroundRepeat: "no-repeat",
    backgroundPosition: "center center",
  };
  switch (fit) {
    case "fit":
      return { ...base, backgroundSize: "contain" };
    case "stretch":
      return { ...base, backgroundSize: "100% 100%" };
    case "center":
      return { ...base, backgroundSize: "auto" };
    case "tile":
      return {
        ...base,
        backgroundRepeat: "repeat",
        backgroundPosition: "left top",
        backgroundSize: "auto",
      };
    case "fill":
    default:
      return { ...base, backgroundSize: "cover" };
  }
}

export function ChatView() {
  const { t } = useI18n();
  const active = useActiveConversation();
  const chatWallpaper = useStore((s) => s.chatWallpaper);
  const chatWallpaperFit = useStore((s) => s.chatWallpaperFit);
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
  const contentRef = useRef<HTMLDivElement>(null);
  const followRef = useRef<FollowState>(createFollowState());
  const [following, setFollowing] = useState(true);
  const [overflowing, setOverflowing] = useState(false);
  const scrollTopRef = useRef(0);
  const maxScrollRef = useRef(0);
  const anchorRef = useRef<{ id: string; offset: number } | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const heightsRef = useRef(new Map<string, number>());
  const heightObserverRef = useRef<ResizeObserver | null>(null);
  const lastTouchYRef = useRef(0);

  const dispatchFollow = useCallback((event: FollowEvent) => {
    const previous = followRef.current;
    const next = transitionFollow(previous, event);
    if (next === previous) return;
    followRef.current = next;
    const was = previous.type === "following";
    const now = next.type === "following";
    if (was !== now) setFollowing(now);
  }, []);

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
  // Only used for messages that have never been laid out yet; mounted messages
  // are measured so the spacers, the scrollbar and the load thresholds match the
  // real content.
  const MESSAGE_ESTIMATE = 120;
  const MESSAGE_GAP = 24;
  const [windowRange, setWindowRange] = useState({ start: 0, end: 0 });
  const expandUpRef = useRef(false);
  const prevHeightRef = useRef(0);

  // A range of {0, 0} means "follow the tail": the window is the last page of
  // the history. It has to be resolved during render, not in an effect:
  // `selectConversation` clears the message list first and fills it afterwards,
  // so an effect would lock in the empty length and mount the whole chat.
  const windowStart =
    windowRange.end === 0
      ? Math.max(0, messages.length - WINDOW_PAGE)
      : Math.min(windowRange.start, messages.length);
  const windowEnd =
    windowRange.end === 0
      ? messages.length
      : Math.max(windowStart, Math.min(windowRange.end, messages.length));
  const windowMessages = messages.slice(windowStart, windowEnd);

  useEffect(() => {
    setWindowRange({ start: 0, end: 0 });
  }, [active?.id]);

  useEffect(() => {
    setWindowRange((range) => {
      if (range.end === 0) return range;
      if (following && messages.length > range.end) {
        return { ...range, end: messages.length };
      }
      return range;
    });
  }, [messages.length, following]);

  // Pin the newest content to the bottom. Only while following: reading back
  // through the history must never be yanked down by a new token.
  const pinToEnd = useCallback(() => {
    const el = scrollRef.current;
    if (!el || followRef.current.type !== "following") return;
    const target = Math.max(0, el.scrollHeight - el.clientHeight);
    if (Math.abs(el.scrollTop - target) > END_EPSILON) {
      el.scrollTop = target;
      scrollTopRef.current = el.scrollTop;
      maxScrollRef.current = target;
    }
  }, []);

  // The furthest offset the browser reaches under page zoom can sit a few
  // pixels short of scrollHeight - clientHeight. Probe by writing the end and
  // restoring when it did not move.
  const atReachableEnd = (el: HTMLDivElement) => {
    const top = el.scrollTop;
    const distance = el.scrollHeight - el.clientHeight - top;
    if (distance <= END_EPSILON) return true;
    if (distance > ZOOM_SLACK) return false;
    el.scrollTop = el.scrollHeight;
    if (el.scrollTop === top) return true;
    el.scrollTop = top;
    return false;
  };

  // The top-most visible message and its offset, so a size change above the
  // viewport can be compensated while detached.
  const captureAnchor = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (followRef.current.type === "following") {
      anchorRef.current = null;
      return;
    }
    const top = el.getBoundingClientRect().top;
    const nodes = el.querySelectorAll<HTMLElement>("[data-message-id]");
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom > top + 0.5) {
        anchorRef.current = {
          id: node.dataset.messageId ?? "",
          offset: rect.top - top,
        };
        return;
      }
    }
    anchorRef.current = null;
  }, []);

  // Compensate the scroll position when older messages mount above the
  // viewport, otherwise the text jumps under the cursor. Reading scrollHeight
  // on every render would force a layout per streamed token, so it only runs
  // for the one render that actually expanded the window.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !expandUpRef.current) return;
    expandUpRef.current = false;
    el.scrollTop += el.scrollHeight - prevHeightRef.current;
    scrollTopRef.current = el.scrollTop;
    maxScrollRef.current = Math.max(0, el.scrollHeight - el.clientHeight);
    captureAnchor();
  });

  const loadOlder = () => {
    const el = scrollRef.current;
    if (windowStart <= 0) return;
    if (el) prevHeightRef.current = el.scrollHeight;
    expandUpRef.current = true;
    setWindowRange({
      start: Math.max(0, windowStart - WINDOW_PAGE),
      end: windowEnd,
    });
  };

  const extendNewer = () => {
    if (windowEnd >= messages.length) return;
    setWindowRange({
      start: windowStart,
      end: Math.min(messages.length, windowEnd + WINDOW_PAGE),
    });
  };

  const trimNewer = () => {
    if (windowEnd - windowStart <= WINDOW_SPAN) return;
    setWindowRange({ start: windowStart, end: windowStart + WINDOW_SPAN });
  };

  // A fresh conversation starts out following, whatever the last one did.
  // Declared before the pinning effect so the state is reset first.
  useLayoutEffect(() => {
    followRef.current = createFollowState();
    setFollowing(true);
    anchorRef.current = null;
    if (settleTimerRef.current != null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      scrollTopRef.current = el.scrollTop;
      maxScrollRef.current = Math.max(0, el.scrollHeight - el.clientHeight);
      setOverflowing(maxScrollRef.current > MIN_OVERFLOW);
    }
    captureAnchor();
  }, [active?.id, captureAnchor]);

  // Pin in the same frame as the content that changed, before paint, so a
  // growing tool run or a streamed token never paints with the view left behind.
  useLayoutEffect(() => {
    if (followRef.current.type === "following") pinToEnd();
  }, [
    active?.id,
    messages.length,
    streaming?.text,
    streaming?.reasoning,
    streaming?.timeline?.length,
    windowStart,
    windowEnd,
    pinToEnd,
  ]);

  // Async growth (font swap, deferred markdown, a diff opening) resizes the
  // content without a render: pin while following, compensate above the anchor
  // while detached.
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const observer = new ResizeObserver(() => {
      const el = scrollRef.current;
      if (!el) return;
      setOverflowing(el.scrollHeight - el.clientHeight > MIN_OVERFLOW);
      if (followRef.current.type === "following") {
        pinToEnd();
        return;
      }
      const anchor = anchorRef.current;
      if (!anchor || !anchor.id) return;
      const node = content.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(anchor.id)}"]`,
      );
      if (!node) return;
      const offset = node.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const delta = offset - anchor.offset;
      if (Math.abs(delta) > END_EPSILON) {
        el.scrollTop = Math.max(0, el.scrollTop + delta);
        scrollTopRef.current = el.scrollTop;
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [active?.id, pinToEnd]);

  useEffect(() => {
    const up = () => dispatchFollow({ type: "pointer.up" });
    const blur = () => dispatchFollow(CONTACT_LOST_EVENT);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", blur);
    };
  }, [dispatchFollow]);

  useEffect(
    () => () => {
      heightObserverRef.current?.disconnect();
      if (settleTimerRef.current != null) {
        window.clearTimeout(settleTimerRef.current);
      }
    },
    [],
  );

  // Measure mounted messages so the spacers of the hidden ones, the scrollbar
  // and the load thresholds reflect real heights rather than a constant guess.
  const observeHeight = useCallback((node: HTMLElement | null) => {
    if (!node) return undefined;
    if (!heightObserverRef.current) {
      heightObserverRef.current = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const id = el.dataset.messageId;
          if (!id) continue;
          const height = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
          if (height > 0) heightsRef.current.set(id, height);
        }
      });
    }
    heightObserverRef.current.observe(node);
    return () => heightObserverRef.current?.unobserve(node);
  }, []);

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
        // Jumping to a message is navigation: the view must stay there even
        // though the turn at the bottom may still be streaming.
        dispatchFollow(DETACH_EVENT);
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("msg-flash");
        window.setTimeout(() => el.classList.remove("msg-flash"), 1800);
      }
      clearPendingMessage();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [pendingMessageId, messages, clearPendingMessage, dispatchFollow]);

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

      <div className="relative flex min-h-0 flex-1">
      <div
        ref={scrollRef}
        data-chat-scroll
        onScroll={(e) => {
          const el = e.currentTarget;
          const scrollTop = el.scrollTop;
          const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
          const previousTop = scrollTopRef.current;
          const previousMaxScroll = maxScrollRef.current;
          scrollTopRef.current = scrollTop;
          maxScrollRef.current = maxScroll;
          dispatchFollow({
            type: "scroll",
            scrollTop,
            previousTop,
            maxScroll,
            previousMaxScroll,
          });
          captureAnchor();
          setOverflowing(maxScroll > MIN_OVERFLOW);
          const state = followRef.current;
          if (state.type === "detached" || maxScroll <= MIN_OVERFLOW) {
            if (scrollTop < HISTORY_SCROLL_THRESHOLD) loadOlder();
            if (state.type === "detached") {
              const distance = maxScroll - scrollTop;
              if (distance > el.clientHeight * 2) trimNewer();
              else if (distance < 600) extendNewer();
            }
          }
          if (state.type === "detached" && state.endPending) {
            if (settleTimerRef.current != null) {
              window.clearTimeout(settleTimerRef.current);
            }
            settleTimerRef.current = window.setTimeout(() => {
              settleTimerRef.current = null;
              const current = scrollRef.current;
              if (!current) return;
              const reached =
                needsEndProbe(followRef.current) && atReachableEnd(current);
              dispatchFollow({
                type: "scroll.settled",
                atReachableEnd: reached,
              });
            }, 120);
          }
        }}
        onWheel={(e) => {
          const el = scrollRef.current;
          if (!el) return;
          dispatchFollow({
            type: "scroll.intent",
            upward: e.deltaY < 0,
            overflow: el.scrollHeight - el.clientHeight > MIN_OVERFLOW,
          });
        }}
        onPointerDown={(e) => {
          // The secondary button opens the context menu and can swallow its
          // release; the middle button stays, as its drag autoscrolls.
          if (e.button === 2) return;
          dispatchFollow({ type: "pointer.down" });
        }}
        onTouchStart={(e) => {
          const touch = e.touches[0];
          if (!touch) return;
          lastTouchYRef.current = touch.clientY;
          dispatchFollow({ type: "touch.start", nested: false });
        }}
        onTouchMove={(e) => {
          const current = e.touches[0]?.clientY;
          if (current == null) return;
          const previous = lastTouchYRef.current;
          lastTouchYRef.current = current;
          // Dragging the content downward reveals earlier messages.
          if (current <= previous) return;
          const el = scrollRef.current;
          dispatchFollow({
            type: "touch.drag",
            overflow: !!el && el.scrollHeight - el.clientHeight > MIN_OVERFLOW,
          });
        }}
        onTouchEnd={() => dispatchFollow({ type: "touch.end" })}
        onTouchCancel={() => dispatchFollow({ type: "touch.end" })}
        className="relative flex-1 overflow-y-auto [overflow-anchor:none]"
        style={chatWallpaperStyle(chatWallpaper, chatWallpaperFit)}
      >
        <div
          ref={contentRef}
          key={active.id}
          className="view-in mx-auto flex max-w-3xl flex-col gap-6 px-5 py-6"
        >
          {windowStart > 0 && (
            <div
              aria-hidden
              style={{
                height: hiddenMessagesHeight(messages, heightsRef.current, 0, windowStart, MESSAGE_ESTIMATE, MESSAGE_GAP),
              }}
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
                  ref={observeHeight}
                  data-message-id={m.id}
                  data-context-message={m.id}
                  data-context-role={m.role}
                  className="scroll-mt-6 rounded-xl"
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
                height: hiddenMessagesHeight(
                  messages,
                  heightsRef.current,
                  windowEnd,
                  messages.length,
                  MESSAGE_ESTIMATE,
                  MESSAGE_GAP,
                ),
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
              conversationId={active.id}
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

      </div>

      {!following && overflowing && (
        <button
          type="button"
          aria-label={t("chat.jumpToLatest")}
          title={t("chat.jumpToLatest")}
          onClick={() => {
            const el = scrollRef.current;
            dispatchFollow(FOLLOW_EVENT);
            if (!el) return;
            if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
              el.scrollTop = el.scrollHeight;
            } else {
              // Glide only the final screen: crossing the whole history smoothly
              // would stream every message through the layout.
              el.scrollTo({
                top: Math.max(el.scrollTop, el.scrollHeight - el.clientHeight * 2),
              });
              el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
            }
          }}
          className="absolute bottom-4 left-1/2 z-10 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-elev)] text-[var(--text-muted)] shadow-md hover:text-[var(--text)]"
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
          // Sending a message returns the view to the newest content.
          dispatchFollow(FOLLOW_EVENT);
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
  const label = t(`steps.tool.${name}`);
  return label === `steps.tool.${name}` ? name : label;
}

/// The buckets a tool call is named by in the collapsed run header and its row
/// title, mirroring opencode's activity groups (read, search, shell, edit,
/// memory, MCP, everything else). The labels live under `steps.group.*`.
type ToolCategory =
  | "reading"
  | "search"
  | "shell"
  | "edit"
  | "memory"
  | "mcp"
  | "other";

function toolCategory(name: string): ToolCategory {
  if (name.startsWith("mcp__")) return "mcp";
  switch (name) {
    case "host_read_file":
    case "workspace_read_file":
    case "browser_read":
    case "read_url":
      return "reading";
    case "web_search":
    case "browser_search":
    case "workspace_search":
    case "workspace_glob":
    case "workspace_list_files":
    case "host_list_files":
    case "browser_tabs":
    case "browser_open":
      return "search";
    case "run_shell":
    case "host_run":
    case "terminal_run":
    case "background_status":
      return "shell";
    case "host_write_file":
    case "host_edit_file":
    case "host_apply_patch":
    case "workspace_edit_file":
    case "workspace_write_file":
    case "patch":
      return "edit";
    case "memory_save":
    case "memory_search":
    case "memory_list":
    case "memory_delete":
      return "memory";
    default:
      return "other";
  }
}

const TOOL_ARG_KEYS = [
  "path",
  "file_path",
  "filePath",
  "command",
  "cmd",
  "query",
  "pattern",
  "url",
  "title",
  "name",
  "prompt",
];

/// One readable fragment of the call's arguments for the row summary: the
/// path, command or query when the arguments are JSON, the first line of the
/// raw string otherwise.
function toolArgPreview(step: ToolStep): string {
  const raw = step.args?.trim() ?? "";
  if (!raw) return "";
  let value = raw;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      for (const key of TOOL_ARG_KEYS) {
        const candidate = parsed[key];
        if (typeof candidate === "string" && candidate.trim()) {
          value = candidate;
          break;
        }
      }
    }
  } catch {
    // Not JSON: show the raw arguments.
  }
  return value.split(/\r?\n/)[0].trim();
}

function formatThoughtDuration(
  t: (key: string, vars?: Record<string, string | number>) => string,
  totalMs: number,
): string {
  const seconds = Math.max(1, Math.round(totalMs / 1000));
  if (seconds < 60) return t("steps.durationSeconds", { n: seconds });
  return t("steps.durationMinutes", {
    m: Math.floor(seconds / 60),
    s: seconds % 60,
  });
}

/// A run of thoughts folded into one row named with how long they took, as in
/// opencode: "Thought 3 s". Opening it shows each thought in turn.
function ThoughtRun({
  items,
  live,
  disclosureKey,
}: {
  items: Extract<TimelineItem, { kind: "reasoning" }>[];
  live: boolean;
  disclosureKey: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useDisclosure(disclosureKey);
  const [now, setNow] = useState(() => Date.now());
  const running =
    live && items.some((item) => item.durationMs == null && item.startedAt != null);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [running]);

  let total = 0;
  let known = true;
  for (const item of items) {
    if (item.durationMs != null) total += item.durationMs;
    else if (item.startedAt != null) total += Math.max(0, now - item.startedAt);
    else {
      known = false;
      break;
    }
  }
  const heading = known
    ? `${t("steps.thought")} ${formatThoughtDuration(t, total)}`
    : t("steps.thought");

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-fit max-w-full items-center gap-1.5 rounded-md py-0.5 text-left text-[12.5px] leading-[1.5] hover:bg-[var(--bg-elev)]"
      >
        <span className={cx("whitespace-nowrap font-semibold text-[var(--text)]", running && "animate-pulse")}>
          {heading}
        </span>
      </button>
      {open && (
        <div className="mt-1.5 space-y-2 pl-0.5">
          {items.map((item, index) => (
            <div
              key={index}
              className="whitespace-pre-wrap text-[12px] leading-relaxed text-[var(--text-muted)]"
            >
              {item.text}
            </div>
          ))}
        </div>
      )}
    </div>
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

/// One tool call inside an opened run: a single line named by its category
/// ("Read nested-rail.ts", "Shell cd ..."), click to show arguments, diff or
/// output in place. No card frame; the vertical rail of the column groups it.
function ToolRow({
  step,
  disclosureKey,
}: {
  step: ToolStep;
  disclosureKey: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useDisclosure(disclosureKey);
  const category = toolCategory(step.name);
  const title =
    category === "other" ? toolLabel(step.name, t) : t(`steps.group.${category}`);
  const preview = toolArgPreview(step);
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-baseline gap-2 rounded-md py-0.5 text-left text-[12.5px] leading-[1.5] hover:bg-[var(--bg-elev)]"
      >
        <span className="shrink-0 font-semibold text-[var(--text)]">{title}</span>
        {preview && (
          <span className="min-w-0 flex-1 truncate font-normal text-[var(--text-muted)]">
            {preview}
          </span>
        )}
        {step.denied && (
          <span className="shrink-0 rounded-full border border-[var(--danger)]/50 px-1.5 py-0.5 text-[9.5px] text-[var(--danger)]">
            {t("steps.denied")}
          </span>
        )}
        {!step.denied &&
          (step.status === "error" || step.status === "failed") && (
            <span className="shrink-0 rounded-full border border-[var(--danger)]/50 px-1.5 py-0.5 text-[9.5px] text-[var(--danger)]">
              {t("steps.error")}
            </span>
          )}
        {!step.denied && step.status === "aborted" && (
          <span className="shrink-0 rounded-full border border-[var(--warning,#d97706)]/50 px-1.5 py-0.5 text-[9.5px] text-[var(--warning,#d97706)]">
            {t("steps.aborted")}
          </span>
        )}
        {!step.denied && step.status === "running" && (
          <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-muted)]">
            {t("steps.running")}
          </span>
        )}
        {step.diff && (
          <span className="shrink-0 font-mono text-[10px]">
            <span className="text-emerald-500">+{step.diff.added}</span>{" "}
            <span className="text-red-500">−{step.diff.removed}</span>
          </span>
        )}
      </button>
      {open && (
        <div className="mt-1 space-y-1">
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

type StepRun =
  | { kind: "thought"; items: Extract<TimelineItem, { kind: "reasoning" }>[]; index: number }
  | { kind: "tool"; item: Extract<TimelineItem, { kind: "tool" }>; index: number }
  | { kind: "text"; item: Extract<TimelineItem, { kind: "text" }>; index: number };

/// A stretch of tool calls and thoughts between two texts, folded into one row
/// named by what it used ("Used 10 Read and Shell"). It reads the same while
/// the turn runs and after it finishes — nothing collapses at the end — and
/// opens into a column beside a vertical rail, with sticky header.
function ToolRun({
  items,
  live,
  baseKey,
}: {
  items: TimelineItem[];
  live: boolean;
  baseKey: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useDisclosure(`context:${baseKey}`);
  const rootRef = useRef<HTMLDivElement>(null);

  const tools = items.filter(
    (item): item is Extract<TimelineItem, { kind: "tool" }> => item.kind === "tool",
  );
  const names: string[] = [];
  for (const item of tools) {
    const category = toolCategory(item.step.name);
    const label =
      category === "other" ? toolLabel(item.step.name, t) : t(`steps.group.${category}`);
    if (!names.includes(label)) names.push(label);
  }
  const joined =
    names.length <= 1
      ? (names[0] ?? "")
      : `${names.slice(0, -1).join(", ")} ${t("steps.and")} ${names[names.length - 1]}`;
  const title = `${t("steps.used")} ${tools.length}${joined ? ` ${joined}` : ""}`;

  const toggle = (next: boolean) => {
    // Collapsing from the stuck header would leave the viewport far below the
    // group, so keep the header in place. Scroll before collapsing because the
    // shorter content would clamp the scroll position first.
    const root = rootRef.current;
    const trigger = root?.querySelector<HTMLElement>('[data-slot="group-trigger"]');
    if (!next && root && trigger) {
      const stuck =
        trigger.getBoundingClientRect().top -
        root.getBoundingClientRect().top -
        (parseFloat(getComputedStyle(trigger).marginTop) || 0);
      if (stuck > 0) {
        const scroller = root.closest<HTMLElement>("[data-chat-scroll]");
        if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollTop - stuck);
      }
    }
    setOpen(next);
  };

  const rows: StepRun[] = [];
  items.forEach((item, index) => {
    if (item.kind === "reasoning") {
      const last = rows[rows.length - 1];
      if (last && last.kind === "thought") last.items.push(item);
      else rows.push({ kind: "thought", items: [item], index });
    } else if (item.kind === "tool") {
      rows.push({ kind: "tool", item, index });
    } else {
      rows.push({ kind: "text", item, index });
    }
  });

  return (
    <div ref={rootRef} className="min-w-0">
      <button
        data-slot="group-trigger"
        type="button"
        aria-expanded={open}
        onClick={() => toggle(!open)}
        className={cx(
          "flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[12.5px] leading-[1.4] transition-colors hover:bg-[var(--bg-elev)]",
          open
            ? "sticky top-0 z-20 -mx-1.5 w-[calc(100%+0.75rem)] bg-[var(--bg)]"
            : "w-fit max-w-full",
        )}
      >
        <span
          className={cx(
            "min-w-0 truncate font-medium text-[var(--text-muted)]",
            live && "animate-pulse",
          )}
        >
          {title}
        </span>
        <ChevronDown
          size={12}
          className={cx(
            "shrink-0 text-[var(--text-faint)] transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <div className="relative ml-3 mt-1 flex flex-col gap-2 pl-3">
          <span
            aria-hidden
            className="pointer-events-none absolute left-0 top-1.5 bottom-1.5 w-px bg-[var(--border)]"
          />
          {rows.map((row) =>
            row.kind === "thought" ? (
              <ThoughtRun
                key={`t${row.index}`}
                items={row.items}
                live={live && row.index + row.items.length >= items.length}
                disclosureKey={`${baseKey}:thought:${row.index}`}
              />
            ) : row.kind === "tool" ? (
              <ToolRow
                key={`s${row.index}`}
                step={row.item.step}
                disclosureKey={`${baseKey}:tool:${row.index}`}
              />
            ) : (
              <div key={`x${row.index}`} className="text-[13.5px] leading-[1.6]">
                <Markdown content={row.item.text} />
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/// Text items stay inline; every run of tool/thought items between them becomes
/// one collapsible row, so a long agent turn does not bury the answer.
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

/// Identity of a run's first item, combined with the message and index so the
/// stored open state names one run and not its position in a remounted slice.
function timelineSignature(item: TimelineItem | undefined): string {
  if (!item) return "0";
  if (item.kind === "reasoning") return `r:${item.text.slice(0, 40)}`;
  if (item.kind === "text") return `x:${item.text.slice(0, 40)}`;
  return `t:${item.step.name}:${item.step.args.slice(0, 60)}`;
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
  conversationId,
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
  conversationId?: string;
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
  const rawContent = message?.content ?? content ?? "";
  // Streaming text arrives many times per second; deferring the markdown parse
  // keeps clicks (stop, new chat) responsive while a long answer is printed.
  const actualContent = useDeferredValue(rawContent);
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
  const disclosurePrefix = `${conversationId ?? message?.conversationId ?? "chat"}:${
    message?.id ?? "live"
  }`;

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
            {timelineGroups.map((group, index) => {
              const live = streaming && index === timelineGroups.length - 1;
              if (group.kind === "text") {
                return (
                  <div
                    key={index}
                    className={cx("text-[14px] leading-[1.6]", live && "stream-live")}
                  >
                    <Markdown content={group.item.text} />
                  </div>
                );
              }
              const baseKey = `${disclosurePrefix}:${index}:${timelineSignature(group.items[0])}`;
              const tools = group.items.filter((item) => item.kind === "tool").length;
              if (tools === 0) {
                const thoughts = group.items.filter(
                  (item): item is Extract<TimelineItem, { kind: "reasoning" }> =>
                    item.kind === "reasoning",
                );
                return (
                  <ThoughtRun
                    key={index}
                    items={thoughts}
                    live={live}
                    disclosureKey={`context:${baseKey}`}
                  />
                );
              }
              return (
                <ToolRun
                  key={index}
                  items={group.items}
                  live={live}
                  baseKey={baseKey}
                />
              );
            })}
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

/// Height of the messages outside the mounted window: measured heights where
/// we have them, the estimate only for messages never laid out yet.
function hiddenMessagesHeight(
  messages: Message[],
  heights: Map<string, number>,
  from: number,
  to: number,
  estimate: number,
  gap: number,
): number {
  let total = 0;
  for (let i = from; i < to; i += 1) {
    total += (heights.get(messages[i].id) ?? estimate) + gap;
  }
  return total;
}

async function readAttachments(files: ArrayLike<File>): Promise<Attachment[]> {
  const out: Attachment[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const isDocument = isDocumentFile(file);
    const isVideo =
      file.type.startsWith("video/") ||
      /\.(mp4|m4v|webm|mov|mkv|avi)$/i.test(file.name);
    // Documents are parsed on the backend and sent as raw bytes, so their size
    // is not limited here. Images, audio and video travel inline inside the
    // model request, which is what those caps protect.
    const limit = isVideo ? VIDEO_ATTACHMENT_LIMIT : 12 * 1024 * 1024;
    if (!isDocument && file.size > limit) {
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
      try {
        const document = await api.extractDocument(file);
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
        console.error("document extraction failed", error);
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
      /\.(txt|text|md|markdown|mdx|json|jsonl|ndjson|csv|tsv|log|ya?ml|toml|ini|cfg|conf|properties|env|xml|svg|html|htm|xhtml|css|scss|less|js|mjs|cjs|ts|tsx|jsx|vue|svelte|py|pyw|rs|go|java|kt|kts|scala|cs|vb|rb|php|pl|lua|r|swift|dart|c|h|cc|cpp|cxx|hpp|hh|sh|bash|zsh|fish|ps1|psm1|bat|cmd|sql|graphql|gql|proto|rst|adoc|asciidoc|org|tex|latex|bib|srt|vtt|ass|ssa|eml|mbox|diff|patch|gradle)$/i.test(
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

const DOCUMENT_EXTENSIONS =
  /\.(pdf|docx|docm|dotx|odt|odp|xlsx|xlsm|xltx|xltm|xlsb|xls|ods|pptx|pptm|potx|epub|rtf|html|htm|xhtml)$/i;
const DOCUMENT_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-word.document.macroenabled.12",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.macroenabled.12",
  "application/vnd.ms-excel",
  "application/vnd.ms-excel.sheet.binary.macroenabled.12",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-powerpoint.presentation.macroenabled.12",
  "application/epub+zip",
  "application/rtf",
  "text/rtf",
  "text/html",
  "application/xhtml+xml",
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
  "image/*,audio/*,video/*,text/*,.md,.markdown,.mdx,.json,.jsonl,.csv,.tsv,.log,.yml,.yaml,.toml,.ini,.cfg,.conf,.properties,.xml,.html,.htm,.xhtml,.css,.scss,.less,.js,.mjs,.cjs,.ts,.tsx,.jsx,.vue,.svelte,.py,.rs,.go,.java,.kt,.cs,.c,.cpp,.h,.hpp,.sh,.bash,.ps1,.bat,.cmd,.sql,.tex,.rst,.srt,.vtt,.pdf,.docx,.docm,.dotx,.odt,.odp,.xlsx,.xlsm,.xltx,.xltm,.xlsb,.xls,.ods,.pptx,.pptm,.potx,.epub,.rtf,.mp4,.m4v,.webm,.mov,.mkv,.avi,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac";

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
              <span
                className="max-w-[220px] truncate text-[10px]"
                title={a.error}
              >
                {a.error.replace(/^Error:\s*/i, "").split("\n")[0]}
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
