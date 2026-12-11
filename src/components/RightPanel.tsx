import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
  Eraser,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  Gauge,
  GitBranch,
  Globe,
  History,
  ListTodo,
  Loader2,
  Maximize2,
  MessagesSquare,
  Minimize2,
  Play,
  Plus,
  RotateCw,
  Search,
  Settings2,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { api, type Checkpoint, type GitFile, type LspDiagnostic, type PlanItem, type WorkspaceEntry, type WorkspaceHit, type WorkspaceInfo } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { modelDisplayName } from "../lib/modelNames";
import {
  useStore,
  type DockTab,
  type DockTabKind,
} from "../store";
import { Button, cx, IconButton, Input, Select } from "./ui";

function dockTabIcon(kind: DockTabKind): ReactNode {
  switch (kind) {
    case "context":
      return <Gauge size={14} />;
    case "messages":
      return <MessagesSquare size={14} />;
    case "browser":
      return <Globe size={14} />;
    case "terminal":
      return <SquareTerminal size={14} />;
    case "file":
      return <FileText size={14} />;
    case "files":
      return <FolderTree size={14} />;
    case "checkpoints":
      return <History size={14} />;
    case "git":
      return <GitBranch size={14} />;
    case "plan":
      return <ListTodo size={14} />;
    case "problems":
      return <AlertTriangle size={14} />;
  }
}

/// Shared right-hand dock shell. 0.2.0 turns the old Context panel into a
/// tabbed, resizable dock with dynamic tabs, a new-tab menu and fullscreen.
export function DockShell({
  children,
}: {
  children: (tab: DockTab) => ReactNode;
}) {
  const { t } = useI18n();
  const tabs = useStore((s) => s.dockTabs);
  const activeId = useStore((s) => s.activeDockTab);
  const setActive = useStore((s) => s.setActiveDockTab);
  const closeTab = useStore((s) => s.closeDockTab);
  const openTab = useStore((s) => s.openDockTab);
  const fullscreen = useStore((s) => s.dockFullscreen);
  const toggleFullscreen = useStore((s) => s.toggleDockFullscreen);
  const width = useStore((s) => s.contextWidth);
  const setWidth = useStore((s) => s.setContextWidth);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    useStore.getState().setDockOverlayOpen(menuOpen);
    return () => useStore.getState().setDockOverlayOpen(false);
  }, [menuOpen]);

  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0] ?? null;

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  const startResize = (event: ReactPointerEvent) => {
    if (fullscreen) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = width;
    const onMove = (moveEvent: PointerEvent) => {
      setWidth(startWidth - (moveEvent.clientX - startX));
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      handle.removeEventListener("lostpointercapture", onUp);
      if (handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
    };
    // Capture the pointer: the native browser webview can otherwise swallow
    // pointerup while the splitter is dragged over it.
    handle.setPointerCapture(pointerId);
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
    handle.addEventListener("lostpointercapture", onUp);
  };

  const tabLabel = (tab: DockTab): string => {
    if (tab.kind === "browser") {
      if (tab.title) return tab.title;
      if (tab.url) {
        try {
          return new URL(tab.url).host || tab.url;
        } catch {
          return tab.url;
        }
      }
      return t("dock.kind.browser");
    }
    if (tab.kind === "file" && tab.path) {
      return tab.path.split(/[\\/]/).pop() || tab.path;
    }
    if (tab.title) return tab.title;
    return t(`dock.kind.${tab.kind}`);
  };

  const pickFile = async () => {
    setMenuOpen(false);
    const selected = await openFileDialog({
      multiple: false,
      directory: false,
      title: t("dock.openFile"),
    });
    if (typeof selected === "string") {
      openTab("file", {
        path: selected,
        title: selected.split(/[\\/]/).pop() ?? selected,
      });
    }
  };

  return (
    <div
      className={cx(
        "dock-in flex shrink-0 flex-col",
        fullscreen
          ? "fixed inset-0 z-40 border-0 bg-[var(--bg)]"
          : "relative border-l border-[var(--border)] bg-[var(--bg-elev)]",
      )}
      style={
        fullscreen
          ? undefined
          : ({
              width,
              maxWidth: "52vw",
              "--panel-width": `${width}px`,
            } as CSSProperties)
      }
    >
      {!fullscreen && (
        <div
          onPointerDown={startResize}
          onDoubleClick={() => setWidth(340)}
          className="group absolute left-0 top-0 z-10 flex h-full w-2.5 -translate-x-1 cursor-col-resize items-center justify-center"
          title={t("dock.resize")}
        >
          <span className="h-full w-0.5 bg-transparent transition-colors group-hover:bg-[var(--accent)]/50 group-active:bg-[var(--accent)]" />
        </div>
      )}
      <div className="flex h-[52px] shrink-0 items-center gap-1 border-b border-[var(--border)] px-2">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              onMouseDown={(event) => {
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event) => {
                if (event.button === 1 && tab.kind !== "context") {
                  event.preventDefault();
                  closeTab(tab.id);
                }
              }}
              className={cx(
                "group flex h-8 min-w-0 shrink-0 items-center gap-1 rounded-md pl-2 pr-1 text-[12px] transition-colors",
                tab.id === active?.id
                  ? "bg-[var(--bg-elev-2)] text-[var(--text)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
              )}
            >
              <button
                onClick={() => setActive(tab.id)}
                className="flex min-w-0 items-center gap-1.5"
                title={tabLabel(tab)}
              >
                {dockTabIcon(tab.kind)}
                <span className="max-w-[140px] truncate">{tabLabel(tab)}</span>
              </button>
              {tab.kind !== "context" && (
                <button
                  onClick={() => closeTab(tab.id)}
                  className="ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                  title={t("dock.closeTab")}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="relative" ref={menuRef}>
          <IconButton
            onClick={() => setMenuOpen((value) => !value)}
            className="h-7 w-7"
            title={t("dock.newTab")}
          >
            <Plus size={15} />
          </IconButton>
          {menuOpen && (
            <div className="panel-in absolute right-0 top-9 z-50 w-48 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] py-1 shadow-xl">
              {(
                [
                  ["context", t("dock.kind.context")],
                  ["messages", t("dock.kind.messages")],
                  ["files", t("dock.kind.files")],
                  ["checkpoints", t("dock.kind.checkpoints")],
                  ["git", t("dock.kind.git")],
                  ["plan", t("dock.kind.plan")],
                  ["problems", t("dock.kind.problems")],
                  ["browser", t("dock.kind.browser")],
                  ["terminal", t("dock.kind.terminal")],
                ] as [DockTabKind, string][]
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  onClick={() => {
                    setMenuOpen(false);
                    openTab(kind);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                >
                  {dockTabIcon(kind)}
                  {label}
                </button>
              ))}
              <div className="my-1 h-px bg-[var(--border)]" />
              <button
                onClick={() => void pickFile()}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                <FolderOpen size={14} />
                {t("dock.openFile")}
              </button>
            </div>
          )}
        </div>

        <IconButton
          onClick={toggleFullscreen}
          className="h-7 w-7"
          title={fullscreen ? t("dock.exitFullscreen") : t("dock.fullscreen")}
        >
          {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </IconButton>
        <IconButton
          onClick={() => {
            useStore.getState().setRightPanelOpen(false);
            if (fullscreen) toggleFullscreen();
          }}
          className="h-7 w-7"
          title={t("context.close")}
        >
          <X size={15} />
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {active ? children(active) : null}
      </div>
    </div>
  );
}

function previewText(content: string): string {
  // Normalising a multi-megabyte message on every render is pointless: only
  // the first line or two can ever be shown.
  return content.slice(0, 800).replace(/\s+/g, " ").trim().slice(0, 220);
}

function timeLabel(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/// Compact list of every message in the active chat, filterable and clickable.
export function MessagesPanel() {
  const { t } = useI18n();
  const messages = useStore((s) => s.messages);
  const streaming = useStore((s) => s.streaming);
  const activeId = useStore((s) => s.activeId);
  const profile = useStore((s) => s.profile);
  const pendingMessageId = useStore((s) => s.pendingMessageId);
  const jumpToMessage = useStore((s) => s.jumpToMessage);

  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter((m) => {
      const model = modelDisplayName(m.model ?? "");
      return (
        m.content.toLowerCase().includes(q) ||
        model.toLowerCase().includes(q) ||
        (m.model ?? "").toLowerCase().includes(q)
      );
    });
  }, [messages, query]);

  // Previews are derived from the messages only; streaming tokens must not
  // re-normalise every message several times per second.
  const previews = useMemo(() => {
    const map = new Map<string, string>();
    for (const message of messages) {
      map.set(message.id, previewText(message.content));
    }
    return map;
  }, [messages]);

  const streamingHere = streaming?.conversationId === activeId;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-[var(--border)] p-3">
        <div className="relative">
          <Search
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("messages.filter")}
            className="h-8 pl-8 text-[12.5px]"
          />
        </div>
        <p className="mt-1.5 px-0.5 text-[10.5px] text-[var(--text-faint)]">
          {t("messages.count", {
            shown: filtered.length,
            total: messages.length,
          })}
        </p>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {filtered.map((message) => {
          const isUser = message.role === "user";
          const label = isUser
            ? profile.name.trim() || t("messages.you")
            : message.role === "system"
              ? t("messages.system")
              : modelDisplayName(message.model ?? "") || t("messages.assistant");
          const modelId = !isUser && message.role === "assistant" ? message.model : null;
          return (
            <button
              key={message.id}
              onClick={() => void jumpToMessage(message.conversationId, message.id)}
              className={cx(
                "group flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors",
                pendingMessageId === message.id
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                  : "border-transparent hover:border-[var(--border)] hover:bg-[var(--bg-hover)]",
              )}
            >
              <span
                className={cx(
                  "mt-0.5 h-7 w-7 shrink-0 rounded-md text-center text-[11px] font-semibold leading-7",
                  isUser
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "bg-[var(--bg-elev-2)] text-[var(--text-muted)]",
                )}
              >
                {(label.trim()[0] ?? "?").toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="truncate text-[12px] font-medium text-[var(--text)]">
                    {label}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[10px] text-[var(--text-faint)]">
                    {timeLabel(message.createdAt)}
                  </span>
                </span>
                {modelId && (
                  <span
                    className="block truncate font-mono text-[10px] text-[var(--text-faint)]"
                    title={modelId}
                  >
                    {modelId}
                  </span>
                )}
                <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-[var(--text-muted)]">
                  {previews.get(message.id) || t("messages.empty")}
                </span>
              </span>
            </button>
          );
        })}

        {streamingHere && (
          <div className="rounded-lg border border-dashed border-[var(--border)] px-2 py-1.5">
            <span className="text-[12px] font-medium text-[var(--text-muted)]">
              {t("messages.assistant")}
            </span>
            <span className="mt-0.5 line-clamp-2 block text-[11.5px] text-[var(--text-faint)]">
              {previewText(streaming?.text ?? "") || t("messages.streaming")}
            </span>
          </div>
        )}

        {filtered.length === 0 && !streamingHere && (
          <div className="px-3 py-10 text-center text-[12px] text-[var(--text-faint)]">
            {messages.length === 0
              ? t("messages.none")
              : t("messages.noMatches")}
          </div>
        )}
      </div>
    </div>
  );
}

type TerminalLine = {
  id: number;
  kind: "in" | "out" | "err" | "info";
  text: string;
};

// Terminal buffers survive tab switches inside one app session. Persistent
// PTY sessions arrive with the 0.2.2 Agent Workspace.
const terminalBuffers = new Map<string, TerminalLine[]>();
const terminalCwds = new Map<string, string>();
const terminalHistories = new Map<string, string[]>();
let terminalLineId = 1;

function pushTerminalLine(
  lines: TerminalLine[],
  kind: TerminalLine["kind"],
  text: string,
): TerminalLine[] {
  return [...lines, { id: terminalLineId++, kind, text }];
}

export function LegacyTerminalPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const [lines, setLines] = useState<TerminalLine[]>(
    () =>
      terminalBuffers.get(tab.id) ?? [
        {
          id: terminalLineId++,
          kind: "info",
          text: t("dock.terminal.intro"),
        },
      ],
  );
  const [cwd, setCwd] = useState(() => terminalCwds.get(tab.id) ?? "");
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    terminalBuffers.set(tab.id, lines);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, tab.id]);

  useEffect(() => {
    terminalCwds.set(tab.id, cwd);
  }, [cwd, tab.id]);

  const append = (kind: TerminalLine["kind"], text: string) => {
    const parts = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    setLines((prev) => {
      let next = prev;
      for (const part of parts) {
        if (part === "" && parts.length > 1) continue;
        next = pushTerminalLine(next, kind, part);
      }
      return next;
    });
  };

  const run = async () => {
    const command = input.trim();
    if (!command || running) return;
    setInput("");
    setRunning(true);
    const history = terminalHistories.get(tab.id) ?? [];
    terminalHistories.set(tab.id, [...history, command]);
    setHistoryIndex(-1);
    setLines((prev) =>
      pushTerminalLine(
        pushTerminalLine(prev, "in", `${cwd || ">"} ${command}`),
        "info",
        "",
      ),
    );
    try {
      const result = await api.terminalRun(command, cwd.trim() || null);
      if (result.cwd) setCwd(result.cwd);
      if (result.stdout) append("out", result.stdout);
      if (result.stderr) append("err", result.stderr);
      append(
        "info",
        t("dock.terminal.exit", {
          code: result.code,
          ms: result.durationMs,
        }),
      );
    } catch (error) {
      append("err", String(error));
    } finally {
      setRunning(false);
      inputRef.current?.focus();
    }
  };

  const moveHistory = (direction: number) => {
    const history = terminalHistories.get(tab.id) ?? [];
    if (history.length === 0) return;
    const next = Math.min(
      history.length,
      Math.max(-1, (historyIndex < 0 ? history.length : historyIndex) + direction),
    );
    setHistoryIndex(next === history.length ? -1 : next);
    setInput(next === history.length ? "" : history[next] ?? "");
  };

  const clear = () => {
    setLines([]);
    terminalBuffers.delete(tab.id);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-2 py-1.5">
        <SquareTerminal size={14} className="text-[var(--text-faint)]" />
        <Input
          value={cwd}
          onChange={(event) => setCwd(event.target.value)}
          placeholder={t("dock.terminal.cwd")}
          className="h-7 flex-1 font-mono text-[11px]"
          title={t("dock.terminal.cwdHint")}
        />
        <IconButton
          onClick={clear}
          className="h-7 w-7"
          title={t("dock.terminal.clear")}
        >
          <Eraser size={14} />
        </IconButton>
      </div>

      <div
        ref={scrollRef}
        onMouseDown={() => inputRef.current?.focus()}
        className="min-h-0 flex-1 overflow-y-auto bg-[var(--code-bg)] px-3 py-2 font-mono text-[11.5px] leading-relaxed"
      >
        {lines.map((line) => (
          <div
            key={line.id}
            className={cx(
              "whitespace-pre-wrap break-words",
              line.kind === "in" && "text-[var(--accent)]",
              line.kind === "out" && "text-[var(--text)]",
              line.kind === "err" && "text-[var(--danger)]",
              line.kind === "info" && "text-[var(--text-faint)]",
            )}
          >
            {line.text || "\u00a0"}
          </div>
        ))}
        {running && (
          <div className="flex items-center gap-1.5 text-[var(--text-faint)]">
            <Loader2 size={12} className="animate-spin" />
            {t("dock.terminal.running")}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 border-t border-[var(--border)] p-2">
        <span className="shrink-0 font-mono text-[12px] text-[var(--accent)]">
          {">"}
        </span>
        <Input
          ref={inputRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void run();
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              moveHistory(-1);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              moveHistory(1);
            }
          }}
          placeholder={t("dock.terminal.placeholder")}
          className="h-8 flex-1 font-mono text-[12px]"
          disabled={running}
        />
        <IconButton
          onClick={() => void run()}
          disabled={running || !input.trim()}
          className="h-8 w-8"
          title={t("dock.terminal.run")}
        >
          <Play size={14} />
        </IconButton>
      </div>
    </div>
  );
}

const FILE_PREVIEW_LIMIT = 5000;

export function FileViewerPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const updateTab = useStore((s) => s.updateDockTab);
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const path = tab.path ?? "";

  const load = async (target: string) => {
    if (!target) {
      setContent(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setContent(await api.readTextFile(target));
    } catch (err) {
      setContent(null);
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(tab.path ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.path]);

  const pick = async () => {
    const selected = await openFileDialog({
      multiple: false,
      directory: false,
      title: t("dock.openFile"),
    });
    if (typeof selected !== "string") return;
    updateTab(tab.id, {
      path: selected,
      title: selected.split(/[\\/]/).pop() ?? selected,
    });
  };

  const lines = content?.replace(/\r\n/g, "\n").split("\n") ?? [];
  const shown = lines.slice(0, FILE_PREVIEW_LIMIT);
  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!tab.line || content === null) return;
    const target = Math.min(tab.line, shown.length);
    const node = lineRefs.current[target];
    if (!node) return;
    const frame = requestAnimationFrame(() => {
      node.scrollIntoView({ block: "center" });
      node.classList.add("bg-[var(--accent-soft)]");
      window.setTimeout(() => node.classList.remove("bg-[var(--accent-soft)]"), 1800);
    });
    return () => cancelAnimationFrame(frame);
  }, [content, tab.line, shown.length]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
        <button
          onClick={() => void pick()}
          className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]"
          title={path || t("dock.file.noPath")}
        >
          {path || t("dock.file.noPath")}
        </button>
        {content !== null && (
          <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">
            {t("dock.file.lines", {
              n: lines.length,
              chars: content.length,
            })}
          </span>
        )}
        <IconButton
          onClick={() => void load(path)}
          disabled={!path || loading}
          className="h-7 w-7"
          title={t("dock.file.reload")}
        >
          <RotateCw size={14} className={loading ? "animate-spin" : undefined} />
        </IconButton>
        <IconButton
          onClick={() => void pick()}
          className="h-7 w-7"
          title={t("dock.openFile")}
        >
          <FolderOpen size={14} />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-[var(--code-bg)]">
        {error && (
          <div className="m-3 rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] p-3 text-[12px] text-[var(--danger)]">
            {error}
          </div>
        )}
        {!error && content === null && !loading && (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-[12px] text-[var(--text-faint)]">
            <FileText size={22} />
            <p>{t("dock.file.empty")}</p>
            <button
              onClick={() => void pick()}
              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
            >
              {t("dock.openFile")}
            </button>
          </div>
        )}
        {content !== null && (
          <div className="flex min-w-full font-mono text-[11.5px] leading-relaxed">
            <div className="shrink-0 select-none border-r border-[var(--border)] bg-[var(--bg-elev)]/40 px-2 py-2 text-right text-[var(--text-faint)]">
              {shown.map((_, index) => (
                <div key={index}>{index + 1}</div>
              ))}
            </div>
            <div className="min-w-0 flex-1 px-3 py-2 text-[var(--text)]">
              {shown.map((line, index) => (
                <div
                  key={index}
                  ref={(node) => {
                    lineRefs.current[index + 1] = node;
                  }}
                  className="whitespace-pre transition-colors"
                >
                  {line || "\u00a0"}
                </div>
              ))}
            </div>
          </div>
        )}
        {content !== null && lines.length > FILE_PREVIEW_LIMIT && (
          <div className="border-t border-[var(--border)] px-3 py-2 text-[11px] text-[var(--text-faint)]">
            {t("dock.file.truncated", { n: FILE_PREVIEW_LIMIT })}
          </div>
        )}
      </div>
      {path && (
        <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] px-2 py-1.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-faint)]">
            {path}
          </span>
          <IconButton
            onClick={() => void revealItemInDir(path)}
            className="h-7 w-7"
            title={t("dock.file.reveal")}
          >
            <ExternalLink size={13} />
          </IconButton>
        </div>
      )}
    </div>
  );
}

export type BrowserSearchEngine = "duckduckgo" | "google" | "yandex";

type BrowserSettings = {
  startPage: string;
  search: BrowserSearchEngine;
  theme: boolean;
};

const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  startPage: "https://duckduckgo.com/",
  search: "duckduckgo",
  theme: true,
};

function loadBrowserSettings(): BrowserSettings {
  try {
    const raw = localStorage.getItem("germanium.browser.settings");
    if (!raw) return DEFAULT_BROWSER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<BrowserSettings>;
    return {
      startPage: parsed.startPage || DEFAULT_BROWSER_SETTINGS.startPage,
      search:
        parsed.search === "google" || parsed.search === "yandex"
          ? parsed.search
          : "duckduckgo",
      theme: parsed.theme !== false,
    };
  } catch {
    return DEFAULT_BROWSER_SETTINGS;
  }
}

function saveBrowserSettings(settings: BrowserSettings) {
  localStorage.setItem("germanium.browser.settings", JSON.stringify(settings));
}

function searchUrl(engine: BrowserSearchEngine, query: string): string {
  const encoded = encodeURIComponent(query);
  switch (engine) {
    case "google":
      return `https://www.google.com/search?q=${encoded}`;
    case "yandex":
      return `https://yandex.ru/search/?text=${encoded}`;
    default:
      return `https://duckduckgo.com/?q=${encoded}`;
  }
}

function normalizeAddress(input: string, settings: BrowserSettings): string {
  const text = input.trim();
  if (!text) return settings.startPage;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text.startsWith("about:")) {
    return text;
  }
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#]|$)/i.test(text)) {
    return `http://${text}`;
  }
  if (/^[^\s]+\.[a-z]{2,}([/:?#].*)?$/i.test(text)) {
    return `https://${text}`;
  }
  return searchUrl(settings.search, text);
}

function browserLabel(tabId: string): string {
  return `browser_${tabId}`;
}

const BROWSER_THEME_SCRIPT = `(() => {
  if (document.getElementById('__germanium_theme')) return;
  const style = document.createElement('style');
  style.id = '__germanium_theme';
  style.textContent = [
    '::selection{background:rgba(154,161,168,.35)!important}',
    '::-webkit-scrollbar{width:10px;height:10px}',
    '::-webkit-scrollbar-thumb{background:rgba(110,116,124,.75);border-radius:6px;border:2px solid transparent;background-clip:content-box}',
    '::-webkit-scrollbar-thumb:hover{background:rgba(140,146,154,.9);background-clip:content-box}',
    '::-webkit-scrollbar-track{background:transparent}',
  ].join('');
  (document.head || document.documentElement).appendChild(style);
})();`;

export function BrowserPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const updateTab = useStore((s) => s.updateDockTab);
  const label = browserLabel(tab.id);
  const hostRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState(tab.url ?? "");
  const [currentUrl, setCurrentUrl] = useState(tab.url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<BrowserSettings>(loadBrowserSettings);
  const settingsRefValue = useRef(settings);
  settingsRefValue.current = settings;
  const themedUrlRef = useRef("");
  const appSettingsOpen = useStore((s) => s.settingsOpen);
  const chatSettingsOpen = useStore((s) => Boolean(s.chatSettingsId));
  const dockOverlayOpen = useStore((s) => s.dockOverlayOpen);

  useEffect(() => {
    if (!ready) return;
    const hidden =
      appSettingsOpen || chatSettingsOpen || dockOverlayOpen || settingsOpen;
    void api
      .browserSetVisible(label, !hidden)
      .catch(() => undefined);
  }, [
    appSettingsOpen,
    chatSettingsOpen,
    dockOverlayOpen,
    settingsOpen,
    ready,
    label,
  ]);

  const applyTheme = (target: string) => {
    if (!target || themedUrlRef.current === target) return;
    themedUrlRef.current = target;
    void api
      .browserEval(
        label,
        settingsRefValue.current.theme
          ? BROWSER_THEME_SCRIPT
          : "document.getElementById('__germanium_theme')?.remove();",
      )
      .catch(() => undefined);
  };

  useEffect(() => {
    let cancelled = false;
    const startUrl = tab.url || settingsRefValue.current.startPage;
    const rect = hostRef.current?.getBoundingClientRect();
    // `getBoundingClientRect()` already returns viewport pixels: the root is
    // CSS-scaled, but the rect is measured after that transform. Tauri's
    // LogicalPosition is in the same DIP space, so the values are used as-is.
    // Dividing by `uiScale` here shifted the webview left and up whenever the
    // interface scale was not 100%.
    const bounds = rect
      ? {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        }
      : { x: 0, y: 0, width: 10, height: 10 };
    void api
      .browserCreate(label, startUrl, bounds)
      .then(async (state) => {
        if (cancelled) return;
        const resolved = state.url || startUrl;
        setCurrentUrl(resolved);
        setAddress(resolved);
        setReady(true);
        await api.browserSetVisible(label, true).catch(() => undefined);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      });
    return () => {
      cancelled = true;
      void api.browserSetVisible(label, false).catch(() => undefined);
    };
    // The webview is created once per dock tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label]);

  useEffect(() => {
    if (!ready) return;
    const el = hostRef.current;
    if (!el) return;
    let frame = 0;
    let last = "";
    const apply = () => {
      frame = 0;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const next = {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      };
      // The webview is a separate native child window: it does not follow CSS
      // layout. A moved panel (sidebar drag, dock resize, fullscreen toggle,
      // open/close animation) keeps its size, so ResizeObserver never fires and
      // the webview used to stay behind, floating over the chat.
      const key = [next.x, next.y, next.width, next.height]
        .map((value) => Math.round(value))
        .join(",");
      if (key === last) return;
      last = key;
      void api.browserSetBounds(label, next).catch(() => undefined);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    apply();
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    window.addEventListener("resize", schedule);
    // Position drift without a size change is invisible to ResizeObserver, so
    // the rect is also compared on a short timer.
    const drift = window.setInterval(apply, 250);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.clearInterval(drift);
    };
  }, [ready, label]);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const pull = async () => {
      try {
        const state = await api.browserState(label);
        if (!alive || !state.url) return;
        setCurrentUrl(state.url);
        if (document.activeElement !== inputRef.current) {
          setAddress(state.url);
        }
        const live = useStore
          .getState()
          .dockTabs.find((entry) => entry.id === tab.id);
        if (live && live.url !== state.url) {
          let title = state.url;
          try {
            title = new URL(state.url).host || state.url;
          } catch {
            // keep raw url
          }
          updateTab(tab.id, { url: state.url, title });
        }
        applyTheme(state.url);
      } catch {
        // the webview may still be initialising
      }
    };
    void pull();
    const timer = window.setInterval(() => void pull(), 900);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, label, tab.id]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [settingsOpen]);

  const commitSettings = (patch: Partial<BrowserSettings>) => {
    const next = { ...settingsRefValue.current, ...patch };
    setSettings(next);
    saveBrowserSettings(next);
    if ("theme" in patch) {
      themedUrlRef.current = "";
      applyTheme(currentUrl);
    }
  };

  const go = (raw: string) => {
    const url = normalizeAddress(raw, settingsRefValue.current);
    setAddress(url);
    setError(null);
    void api
      .browserNavigate(label, url)
      .then(() => setCurrentUrl(url))
      .catch((err) => setError(String(err)));
  };

  const reload = () => {
    void api.browserReload(label).catch((err) => setError(String(err)));
  };

  const back = () => {
    void api.browserBack(label).catch(() => undefined);
  };

  const forward = () => {
    void api.browserForward(label).catch(() => undefined);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 py-1.5">
        <IconButton onClick={back} className="h-7 w-7" title={t("dock.browser.back")}>
          <ArrowLeft size={14} />
        </IconButton>
        <IconButton
          onClick={forward}
          className="h-7 w-7"
          title={t("dock.browser.forward")}
        >
          <ArrowRight size={14} />
        </IconButton>
        <IconButton
          onClick={reload}
          className="h-7 w-7"
          title={t("dock.browser.reload")}
        >
          <RotateCw size={14} />
        </IconButton>
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            go(address);
            inputRef.current?.blur();
          }}
        >
          <Input
            ref={inputRef}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            onFocus={(event) => event.target.select()}
            placeholder={t("dock.browser.address")}
            spellCheck={false}
            className="h-7 font-mono text-[11.5px]"
          />
        </form>
        <IconButton
          onClick={() => void openUrl(currentUrl || settings.startPage)}
          disabled={!currentUrl}
          className="h-7 w-7"
          title={t("dock.browser.external")}
        >
          <ExternalLink size={14} />
        </IconButton>
        <div className="relative" ref={settingsRef}>
          <IconButton
            onClick={() => setSettingsOpen((value) => !value)}
            className={cx("h-7 w-7", settingsOpen && "text-[var(--accent)]")}
            title={t("dock.browser.settings")}
          >
            <Settings2 size={14} />
          </IconButton>
          {settingsOpen && (
            <div className="panel-in absolute right-0 top-9 z-50 w-64 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] p-3 text-[12px] shadow-xl">
              <label className="block space-y-1">
                <span className="text-[var(--text-muted)]">
                  {t("dock.browser.startPage")}
                </span>
                <Input
                  value={settings.startPage}
                  onChange={(event) =>
                    commitSettings({ startPage: event.target.value })
                  }
                  className="h-7 font-mono text-[11px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[var(--text-muted)]">
                  {t("dock.browser.searchEngine")}
                </span>
                <select
                  value={settings.search}
                  onChange={(event) =>
                    commitSettings({
                      search: event.target.value as BrowserSearchEngine,
                    })
                  }
                  className="h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg-elev-2)] px-2 text-[11.5px] text-[var(--text)]"
                >
                  <option value="duckduckgo">DuckDuckGo</option>
                  <option value="google">Google</option>
                  <option value="yandex">Yandex</option>
                </select>
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">
                  {t("dock.browser.theme")}
                </span>
                <input
                  type="checkbox"
                  checked={settings.theme}
                  onChange={(event) =>
                    commitSettings({ theme: event.target.checked })
                  }
                />
              </label>
              <button
                onClick={() => {
                  commitSettings({
                    startPage: DEFAULT_BROWSER_SETTINGS.startPage,
                    search: DEFAULT_BROWSER_SETTINGS.search,
                    theme: true,
                  });
                }}
                className="w-full rounded-md border border-[var(--border)] px-2 py-1 text-left text-[11.5px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              >
                {t("dock.browser.reset")}
              </button>
              <button
                onClick={() => {
                  if (window.confirm(t("dock.browser.clearConfirm"))) {
                    void api.browserClearProfile().catch(() => undefined);
                  }
                }}
                className="flex w-full items-center gap-1.5 rounded-md border border-[var(--border)] px-2 py-1 text-left text-[11.5px] text-[var(--danger)] hover:border-[var(--danger)]"
              >
                <Trash2 size={12} />
                {t("dock.browser.clear")}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {error && (
          <div className="absolute inset-x-3 top-3 z-10 rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] p-3 text-[12px] text-[var(--danger)] shadow">
            {error}
          </div>
        )}
        <div ref={hostRef} className="h-full w-full bg-[var(--bg)]" />
        {!ready && !error && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[var(--text-faint)]">
            <Loader2 size={18} className="animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
}

function entryDepth(relative: string): number {
  return Math.max(0, relative.split("/").length - 1);
}

export function FilesPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const openTab = useStore((s) => s.openDockTab);
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [hits, setHits] = useState<WorkspaceHit[] | null>(null);
  const [query, setQuery] = useState("");
  const [contentSearch, setContentSearch] = useState(true);
  const [globalRoot, setGlobalRoot] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (conversationId: string | null) => {
    if (!conversationId) {
      setInfo(null);
      setEntries([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await api.workspaceGet(conversationId);
      setInfo(next);
      if (next.exists) {
        setEntries(await api.workspaceList(conversationId, null, 6));
      } else {
        setEntries([]);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setHits(null);
    setQuery("");
    void load(activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tab.id]);

  // Lightweight filesystem watcher: poll the tree while the tab is visible so
  // external edits and patches show up without a manual refresh.
  useEffect(() => {
    if (!activeId) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      void (async () => {
        try {
          const info = await api.workspaceGet(activeId);
          if (info.exists) {
            setEntries(await api.workspaceList(activeId, null, 6));
          }
        } catch {
          // keep the last tree on transient errors
        }
      })();
    }, 5000);
    return () => window.clearInterval(id);
  }, [activeId]);

  const pickRoot = async () => {
    const selected = await openFileDialog({
      directory: true,
      multiple: false,
      title: t("workspace.choose"),
    });
    if (typeof selected !== "string") return;
    try {
      const next = await api.workspaceSetRoot(
        activeId,
        selected,
        globalRoot,
      );
      setInfo(next);
      if (activeId) setEntries(await api.workspaceList(activeId, null, 6));
      setHits(null);
      setError(null);
    } catch (err) {
      setError(String(err));
    }
  };

  const pickWsl = async () => {
    try {
      const roots = await api.workspaceWslRoots();
      const selected = await openFileDialog({
        directory: true,
        multiple: false,
        title: t("workspace.wsl"),
        defaultPath: roots[0],
      });
      if (typeof selected !== "string") return;
      const next = await api.workspaceSetRoot(activeId, selected, globalRoot);
      setInfo(next);
      if (activeId) setEntries(await api.workspaceList(activeId, null, 6));
      setHits(null);
      setError(null);
    } catch (err) {
      setError(String(err));
    }
  };

  const search = async () => {
    if (!activeId || !query.trim()) {
      setHits(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setHits(
        await api.workspaceSearch(activeId, query, contentSearch, 120),
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const openFile = (path: string) => {
    openTab("file", {
      path,
      title: path.split(/[\\/]/).pop() ?? path,
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2 border-b border-[var(--border)] p-2">
        <div className="flex items-center gap-1.5">
          <span
            className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]"
            title={info?.root ?? t("workspace.none")}
          >
            {info?.root ?? t("workspace.none")}
          </span>
          <IconButton
            onClick={() => void load(activeId)}
            disabled={!activeId || loading}
            className="h-7 w-7"
            title={t("workspace.refresh")}
          >
            <RotateCw size={13} className={loading ? "animate-spin" : undefined} />
          </IconButton>
          <IconButton
            onClick={() => void pickRoot()}
            disabled={!activeId}
            className="h-7 w-7"
            title={t("workspace.choose")}
          >
            <FolderOpen size={14} />
          </IconButton>
          <IconButton
            onClick={() => void pickWsl()}
            disabled={!activeId}
            className="h-7 w-7"
            title={t("workspace.wsl")}
          >
            <Folder size={14} />
          </IconButton>
        </div>
        <div className="flex items-center gap-1.5">
          <label className="flex cursor-pointer items-center gap-1 text-[10.5px] text-[var(--text-faint)]">
            <input
              type="checkbox"
              checked={globalRoot}
              onChange={(event) => setGlobalRoot(event.target.checked)}
              className="h-3 w-3"
            />
            {t("workspace.global")}
          </label>
          <form
            className="min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              void search();
            }}
          >
            <Input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (!event.target.value.trim()) setHits(null);
              }}
              placeholder={t("workspace.search")}
              className="h-7 text-[11.5px]"
            />
          </form>
          <label className="flex cursor-pointer items-center gap-1 whitespace-nowrap text-[10.5px] text-[var(--text-faint)]">
            <input
              type="checkbox"
              checked={contentSearch}
              onChange={(event) => setContentSearch(event.target.checked)}
              className="h-3 w-3"
            />
            {t("workspace.inContent")}
          </label>
        </div>
        {error && <p className="text-[11px] text-[var(--danger)]">{error}</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-auto py-1">
        {!info?.exists && !loading && (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-[12px] text-[var(--text-faint)]">
            <FolderTree size={22} />
            <p>{t("workspace.empty")}</p>
            <button
              onClick={() => void pickRoot()}
              disabled={!activeId}
              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
            >
              {t("workspace.choose")}
            </button>
          </div>
        )}

        {hits !== null && (
          <div className="space-y-0.5 px-1">
            <p className="px-2 py-1 text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
              {t("workspace.results", { n: hits.length })}
            </p>
            {hits.map((hit, index) => (
              <button
                key={`${hit.path}-${hit.line ?? 0}-${index}`}
                onClick={() => openFile(hit.path)}
                className="flex w-full items-start gap-1.5 rounded-md px-2 py-1 text-left hover:bg-[var(--bg-hover)]"
                title={hit.path}
              >
                <FileText size={12} className="mt-0.5 shrink-0 text-[var(--text-faint)]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                    {hit.relative}
                    {hit.line ? `:${hit.line}` : ""}
                  </span>
                  <span className="block truncate text-[11px] text-[var(--text-faint)]">
                    {hit.preview}
                  </span>
                </span>
              </button>
            ))}
            {hits.length === 0 && (
              <p className="px-2 py-3 text-[11.5px] text-[var(--text-faint)]">
                {t("workspace.noResults")}
              </p>
            )}
          </div>
        )}

        {hits === null &&
          info?.exists &&
          entries.map((entry) => {
            const depth = entryDepth(entry.relative);
            return (
              <button
                key={entry.path}
                onClick={() => {
                  if (!entry.isDir) openFile(entry.path);
                }}
                className={cx(
                  "flex w-full items-center gap-1.5 rounded-md py-0.5 pr-2 text-left",
                  entry.isDir
                    ? "cursor-default text-[var(--text-muted)]"
                    : "text-[var(--text)] hover:bg-[var(--bg-hover)]",
                )}
                style={{ paddingLeft: 8 + depth * 12 }}
                title={entry.relative}
              >
                {entry.isDir ? (
                  <Folder size={12} className="shrink-0 text-[var(--text-faint)]" />
                ) : (
                  <FileText size={12} className="shrink-0 text-[var(--text-faint)]" />
                )}
                <span className="min-w-0 flex-1 truncate text-[11.5px]">
                  {entry.name}
                </span>
                {!entry.isDir && (
                  <span className="shrink-0 font-mono text-[9.5px] text-[var(--text-faint)]">
                    {entry.size > 1024
                      ? `${Math.round(entry.size / 1024)}K`
                      : entry.size}
                  </span>
                )}
              </button>
            );
          })}
      </div>
    </div>
  );
}

export function CheckpointsPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const [items, setItems] = useState<Checkpoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = async (conversationId: string | null) => {
    if (!conversationId) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      setItems(await api.checkpointsList(conversationId));
      setMessage(null);
    } catch (err) {
      setMessage(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tab.id]);

  const restore = async (id: string, relative?: string) => {
    if (!activeId) return;
    try {
      const count = await api.checkpointsRestore(activeId, id, relative ?? null);
      setMessage(t("checkpoints.restored", { n: count }));
      void load(activeId);
    } catch (err) {
      setMessage(String(err));
    }
  };

  const remove = async (id: string) => {
    if (!activeId) return;
    try {
      await api.checkpointsDelete(activeId, id);
      void load(activeId);
    } catch (err) {
      setMessage(String(err));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <History size={14} className="text-[var(--text-faint)]" />
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-muted)]">
          {t("checkpoints.title")}
        </span>
        <IconButton
          onClick={() => void load(activeId)}
          disabled={!activeId || loading}
          className="h-7 w-7"
          title={t("workspace.refresh")}
        >
          <RotateCw size={13} className={loading ? "animate-spin" : undefined} />
        </IconButton>
      </div>

      {message && (
        <div className="border-b border-[var(--border)] px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
          {message}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {items.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center text-[12px] text-[var(--text-faint)]">
            <History size={22} />
            <p>{t("checkpoints.empty")}</p>
          </div>
        )}
        <div className="space-y-1.5">
          {items.map((item) => (
            <details
              key={item.id}
              className="group rounded-lg border border-[var(--border)] bg-[var(--bg-elev)]"
            >
              <summary className="flex cursor-pointer list-none items-center gap-2 px-2 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-medium text-[var(--text)]">
                    {item.label}
                  </span>
                  <span className="block text-[10px] text-[var(--text-faint)]">
                    {new Date(item.createdAt).toLocaleString()} ·{" "}
                    {t("checkpoints.files", { n: item.files.length })}
                  </span>
                </span>
                <button
                  onClick={(event) => {
                    event.preventDefault();
                    void restore(item.id);
                  }}
                  className="shrink-0 rounded-md border border-[var(--border)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                  title={t("checkpoints.restoreAll")}
                >
                  {t("checkpoints.restore")}
                </button>
                <button
                  onClick={(event) => {
                    event.preventDefault();
                    void remove(item.id);
                  }}
                  className="shrink-0 text-[var(--text-faint)] hover:text-[var(--danger)]"
                  title={t("checkpoints.delete")}
                >
                  <Trash2 size={12} />
                </button>
              </summary>
              <div className="space-y-0.5 border-t border-[var(--border)] p-1.5">
                {item.files.map((file) => (
                  <div
                    key={`${item.id}-${file.relative}`}
                    className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)]"
                  >
                    <FileText
                      size={11}
                      className="shrink-0 text-[var(--text-faint)]"
                    />
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]"
                      title={file.path}
                    >
                      {file.relative}
                    </span>
                    <button
                      onClick={() => void restore(item.id, file.relative)}
                      className="shrink-0 text-[10px] text-[var(--accent)] hover:underline"
                      title={t("checkpoints.restoreFile")}
                    >
                      {t("checkpoints.restore")}
                    </button>
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}

export function PlanPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const [items, setItems] = useState<PlanItem[]>([]);
  const [draft, setDraft] = useState("");

  const load = async () => {
    if (!activeId) return;
    try {
      setItems(await api.planGet(activeId));
    } catch {
      setItems([]);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tab.id]);

  const commit = (next: PlanItem[]) => {
    setItems(next);
    if (activeId) void api.planSet(activeId, next).catch(() => undefined);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <ListTodo size={14} className="text-[var(--text-faint)]" />
        <span className="flex-1 text-[12px] text-[var(--text-muted)]">
          {t("plan.title")}
        </span>
        <IconButton onClick={() => void load()} className="h-7 w-7" title={t("workspace.refresh")}>
          <RotateCw size={13} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {items.map((item, index) => (
          <div key={index} className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-[var(--bg-hover)]">
            <input
              type="checkbox"
              checked={item.done}
              onChange={(e) =>
                commit(items.map((x, i) => (i === index ? { ...x, done: e.target.checked } : x)))
              }
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span className={cx("min-w-0 flex-1 text-[12px]", item.done && "line-through text-[var(--text-faint)]")}>
              {item.text}
            </span>
            <button
              onClick={() => commit(items.filter((_, i) => i !== index))}
              className="text-[var(--text-faint)] hover:text-[var(--danger)]"
            >
              <X size={12} />
            </button>
          </div>
        ))}
        {items.length === 0 && (
          <p className="px-2 py-6 text-center text-[12px] text-[var(--text-faint)]">
            {t("plan.empty")}
          </p>
        )}
      </div>
      <form
        className="flex shrink-0 items-center gap-1.5 border-t border-[var(--border)] p-2"
        onSubmit={(event) => {
          event.preventDefault();
          const text = draft.trim();
          if (!text) return;
          commit([...items, { text, done: false }]);
          setDraft("");
        }}
      >
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t("plan.add")}
          className="h-8 text-[12px]"
        />
        <IconButton type="submit" className="h-8 w-8">
          <Plus size={14} />
        </IconButton>
      </form>
    </div>
  );
}

export function GitPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const [files, setFiles] = useState<GitFile[]>([]);
  const [branch, setBranch] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [verify, setVerify] = useState("");
  const [output, setOutput] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!activeId) return;
    setBusy(true);
    try {
      const [status, info, cmd] = await Promise.all([
        api.gitStatus(activeId),
        api.gitBranches(activeId),
        api.verifyGet(activeId),
      ]);
      setFiles(status);
      setBranches(info.branches);
      setBranch(info.current);
      setVerify(cmd);
      setOutput(null);
    } catch (err) {
      setOutput(String(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tab.id]);

  const act = async (fn: () => Promise<unknown>) => {
    if (!activeId) return;
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (err) {
      setOutput(String(err));
    } finally {
      setBusy(false);
    }
  };

  const showDiff = async (path: string, staged: boolean) => {
    if (!activeId) return;
    setSelectedFile(path);
    setBusy(true);
    try {
      setDiff(await api.gitDiff(activeId, path, staged));
    } catch (err) {
      setDiff(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
        <GitBranch size={14} className="text-[var(--text-faint)]" />
        <Select
          value={branch}
          onChange={(event) => {
            const next = event.target.value;
            if (activeId && next && next !== branch) {
              void act(() => api.gitCheckout(activeId, next));
            }
          }}
          className="h-7 text-[11px]"
          autoWidth
          minWidth={90}
          maxWidth={180}
        >
          {(branches.length ? branches : [branch]).filter(Boolean).map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </Select>
        <Button
          size="sm"
          variant="ghost"
          disabled={!files.length || busy}
          onClick={() => void act(() => api.gitStage(activeId!, files.map((file) => file.path)))}
        >
          {t("git.stageAll")}
        </Button>
        <IconButton onClick={() => void load()} className="h-7 w-7" title={t("workspace.refresh")}>
          <RotateCw size={13} className={busy ? "animate-spin" : undefined} />
        </IconButton>
        <span className="ml-auto text-[10.5px] text-[var(--text-faint)]">{files.length} changed</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {files.map((file) => (
          <div key={file.path} className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)]">
            <span className="w-5 shrink-0 font-mono text-[10px] text-[var(--text-faint)]">
              {file.index}{file.worktree}
            </span>
            <button
              onClick={() => void showDiff(file.path, file.index !== " " && file.worktree === " ")}
              className="min-w-0 flex-1 truncate text-left font-mono text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
              title={file.path}
            >
              {file.path}
            </button>
            {file.worktree === " " ? (
              <button onClick={() => void act(() => api.gitUnstage(activeId!, [file.path]))} className="text-[10px] text-[var(--accent)]">
                unstage
              </button>
            ) : (
              <button onClick={() => void act(() => api.gitStage(activeId!, [file.path]))} className="text-[10px] text-[var(--accent)]">
                stage
              </button>
            )}
            <button onClick={() => void act(() => api.gitRestore(activeId!, file.path))} className="text-[10px] text-[var(--danger)]" title="restore">
              undo
            </button>
          </div>
        ))}
        {files.length === 0 && (
          <p className="px-2 py-4 text-center text-[11.5px] text-[var(--text-faint)]">clean</p>
        )}
        {diff !== null && (
          <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--code-bg)] p-2">
            <div className="mb-1 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[var(--text-muted)]">{selectedFile}</span>
              <button
                onClick={() => { setDiff(null); setSelectedFile(null); }}
                className="text-[10px] text-[var(--text-faint)] hover:text-[var(--text)]"
              >
                {t("git.close")}
              </button>
            </div>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[var(--text)]">{diff || "—"}</pre>
          </div>
        )}
      </div>
      <div className="shrink-0 space-y-1.5 border-t border-[var(--border)] p-2">
        <div className="flex gap-1.5">
          <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t("git.commitMessage")} className="h-8 text-[11.5px]" />
          <Button size="sm" disabled={!message.trim() || busy} onClick={() => void act(async () => { await api.gitCommit(activeId!, message); setMessage(""); })}>
            {t("git.commit")}
          </Button>
        </div>
        <div className="flex gap-1.5">
          <Input value={verify} onChange={(e) => setVerify(e.target.value)} onBlur={() => { if (activeId) void api.verifySet(activeId, verify).catch(() => undefined); }} placeholder={t("verify.command")} className="h-8 text-[11.5px]" />
          <Button size="sm" variant="subtle" disabled={!verify.trim() || busy} onClick={() => void act(async () => { const r = await api.verifyRun(activeId!); setOutput(`exit ${r.code} · ${r.durationMs} ms\n${r.stdout}${r.stderr}`); })}>
            {t("verify.run")}
          </Button>
        </div>
        {output && (
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-[var(--code-bg)] p-2 font-mono text-[10.5px] text-[var(--text-muted)]">{output}</pre>
        )}
      </div>
    </div>
  );
}

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;

export function TerminalPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const [output, setOutput] = useState("");
  const [input, setInput] = useState("");
  const [cwd, setCwd] = useState("");
  const [ready, setReady] = useState(false);
  const termRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const writeQueue = useRef<Promise<void>>(Promise.resolve());
  const id = `pty_${tab.id}`;

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | null = null;
    void (async () => {
      let root: string | null = null;
      try {
        if (activeId) {
          const info = await api.workspaceGet(activeId);
          root = info.root;
        }
      } catch {
        root = null;
      }
      if (!alive) return;
      setCwd(root ?? "");
      try {
        await api.ptyOpen(id, root);
        if (!alive) return;
        setReady(true);
        unlisten = await listen<{ id: string; data: string }>(
          "pty://output",
          (event) => {
            if (event.payload.id !== id) return;
            setOutput((prev) => (prev + event.payload.data).slice(-200000));
          },
        );
        if (!alive) unlisten();
      } catch (err) {
        setOutput(String(err));
      }
    })();
    return () => {
      alive = false;
      if (unlisten) unlisten();
      // Sessions live in AppState until closed; without this the shell keeps
      // running after the tab is closed or switched away.
      void api.ptyClose(id).catch(() => undefined);
    };
  }, [activeId, id]);

  useEffect(() => {
    const el = termRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [output]);

  useEffect(() => {
    if (ready) inputRef.current?.focus();
  }, [ready]);

  const send = (data: string) => {
    writeQueue.current = writeQueue.current
      .then(() => api.ptyWrite(id, data))
      .catch(() => undefined);
    inputRef.current?.focus();
  };

  const clean = output.replace(ANSI_RE, "").replace(/\r/g, "");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-2 py-1.5">
        <SquareTerminal size={14} className="text-[var(--text-faint)]" />
        <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]" title={cwd}>
          {cwd || t("dock.terminal.cwd")}
        </span>
        <IconButton onClick={() => send("\x03")} className="h-7 w-7" title="Ctrl+C">
          <X size={13} />
        </IconButton>
        <IconButton
          onClick={() => {
            void api.ptyClose(id).then(() => api.ptyOpen(id, cwd || null)).catch(() => undefined);
            setOutput("");
          }}
          className="h-7 w-7"
          title={t("dock.terminal.clear")}
        >
          <RotateCw size={13} />
        </IconButton>
      </div>
      <div
        ref={termRef}
        onMouseDown={() => inputRef.current?.focus()}
        className="min-h-0 flex-1 overflow-y-auto bg-[var(--code-bg)] px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[var(--text)]"
      >
        <pre className="whitespace-pre-wrap break-words">{clean || (ready ? "" : t("dock.terminal.running"))}</pre>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 border-t border-[var(--border)] p-2">
        <span className="shrink-0 font-mono text-[12px] text-[var(--accent)]">{">"}</span>
        <Input
          ref={inputRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              send(input + "\r");
              setInput("");
            }
          }}
          placeholder={t("dock.terminal.placeholder")}
          className="h-8 flex-1 font-mono text-[12px]"
        />
      </div>
    </div>
  );
}

type Problem = { file: string; line: number; message: string };

export function ProblemsPanel({ tab }: { tab: DockTab }) {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const openTab = useStore((s) => s.openDockTab);
  const [problems, setProblems] = useState<Problem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState("rust");
  const [lspOn, setLspOn] = useState(false);
  const [lspDiags, setLspDiags] = useState<LspDiagnostic[]>([]);

  // The server outlives the panel: derive the state instead of assuming it is
  // off. Otherwise "Start" silently kills a running server and reopens files.
  useEffect(() => {
    if (!activeId) {
      setLspOn(false);
      return;
    }
    let alive = true;
    void api
      .lspStatus(activeId)
      .then((running) => {
        if (alive) setLspOn(running);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [activeId]);

  const refreshLsp = async () => {
    if (!activeId) return;
    try {
      setLspDiags(await api.lspDiagnostics(activeId));
    } catch (err) {
      setError(String(err));
    }
  };

  const startLsp = async () => {
    if (!activeId) return;
    setBusy(true);
    setError(null);
    try {
      await api.lspStart(activeId, language);
      setLspOn(true);
      const entries = await api.workspaceList(activeId, null, 6);
      const extensions: Record<string, string[]> = {
        rust: ["rs"],
        typescript: ["ts", "tsx", "js", "jsx"],
        python: ["py"],
      };
      const allowed = extensions[language] ?? [];
      for (const entry of entries.filter((e) => !e.isDir).slice(0, 60)) {
        if (allowed.some((ext) => entry.relative.toLowerCase().endsWith(`.${ext}`))) {
          await api.lspOpen(activeId, entry.relative).catch(() => undefined);
        }
      }
      await refreshLsp();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const stopLsp = async () => {
    if (!activeId) return;
    await api.lspStop(activeId).catch(() => undefined);
    setLspOn(false);
    setLspDiags([]);
  };

  const run = async () => {
    if (!activeId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.verifyRun(activeId);
      const text = `${result.stdout}\n${result.stderr}`;
      const found: Problem[] = [];
      const re = /^(.*?\.[A-Za-z0-9]+):(\d+):(?:\d+:)?\s*(.*)$/gm;
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) && found.length < 500) {
        found.push({ file: match[1].trim(), line: Number(match[2]), message: match[3].trim() });
      }
      setProblems(found);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setProblems(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tab.id]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-2 py-1.5">
        <AlertTriangle size={14} className="text-[var(--text-faint)]" />
        <span className="flex-1 text-[12px] text-[var(--text-muted)]">{t("problems.title")}</span>
        <Button size="sm" onClick={() => void run()} disabled={!activeId || busy}>
          {busy ? t("dock.terminal.running") : t("verify.run")}
        </Button>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
        <Select value={language} onChange={(e) => setLanguage(e.target.value)} className="h-7 text-[11px]" autoWidth minWidth={110}>
          <option value="rust">Rust (rust-analyzer)</option>
          <option value="typescript">TypeScript</option>
          <option value="python">Python (pylsp)</option>
          <option value="custom">Custom</option>
        </Select>
        <Button size="sm" variant={lspOn ? "danger" : "subtle"} disabled={!activeId || busy} onClick={() => void (lspOn ? stopLsp() : startLsp())}>
          {lspOn ? t("problems.lspStop") : t("problems.lspStart")}
        </Button>
        {lspOn && (
          <Button size="sm" variant="ghost" onClick={() => void refreshLsp()}>
            {t("workspace.refresh")}
          </Button>
        )}
      </div>
      {error && <p className="border-b border-[var(--border)] px-3 py-1.5 text-[11px] text-[var(--danger)]">{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {lspOn && lspDiags.length === 0 && (
          <p className="px-2 py-6 text-center text-[12px] text-[var(--text-faint)]">
            {t("problems.lspEmpty")}
          </p>
        )}
        {lspOn && lspDiags.map((diag, index) => (
          <button
            key={`lsp-${index}`}
            onClick={() => openTab("file", { path: diag.path, title: diag.path.split(/[\\/]/).pop() ?? diag.path, line: diag.line })}
            className="flex w-full items-start gap-2 rounded-md px-2 py-1 text-left hover:bg-[var(--bg-hover)]"
            title={`${diag.path}:${diag.line}:${diag.character}`}
          >
            <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">
              {diag.line}:{diag.character}
            </span>
            <span className={cx("min-w-0 flex-1 text-[11px]", diag.severity === 1 ? "text-[var(--danger)]" : "text-[var(--text)]")}>
              {diag.message}
            </span>
            <span className="max-w-[120px] shrink-0 truncate font-mono text-[10px] text-[var(--text-faint)]">
              {diag.path.split(/[\\/]/).pop()}
            </span>
          </button>
        ))}
        {!lspOn && problems === null && !busy && (
          <p className="px-2 py-6 text-center text-[12px] text-[var(--text-faint)]">{t("problems.hint")}</p>
        )}
        {!lspOn && problems?.length === 0 && (
          <p className="px-2 py-6 text-center text-[12px] text-[var(--text-faint)]">{t("problems.none")}</p>
        )}
        {!lspOn && problems?.map((problem, index) => (
          <button
            key={index}
            onClick={() => {
              if (problem.file) openTab("file", { path: problem.file, title: problem.file.split(/[\\/]/).pop() ?? problem.file, line: problem.line });
            }}
            className="flex w-full items-start gap-2 rounded-md px-2 py-1 text-left hover:bg-[var(--bg-hover)]"
          >
            <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">{problem.line}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-[10.5px] text-[var(--text-muted)]">{problem.file}</span>
              <span className="block text-[11px] text-[var(--text)]">{problem.message}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
