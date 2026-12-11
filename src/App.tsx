import { lazy, Suspense, useEffect, useState } from "react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  AlertTriangle,
  ClipboardPaste,
  Copy,
  PanelLeftOpen,
  ExternalLink,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  Settings,
  SquareDashedMousePointer,
  Trash2,
  X,
} from "lucide-react";
import { ContextMenu, type ContextMenuItem } from "./components/ContextMenu";
import { Sidebar } from "./components/Sidebar";
import type { Message } from "./lib/api";
import { api } from "./lib/api";
import { useI18n } from "./lib/i18n";
import { modelDisplayName } from "./lib/modelNames";
import { useStore, type ToolStepPayload, type ThemeColors } from "./store";

const ChatView = lazy(() =>
  import("./components/ChatView").then((m) => ({ default: m.ChatView })),
);
const ImageStudio = lazy(() =>
  import("./components/ImageStudio").then((m) => ({ default: m.ImageStudio })),
);
const SpeechStudio = lazy(() =>
  import("./components/SpeechStudio").then((m) => ({
    default: m.SpeechStudio,
  })),
);
const TasksView = lazy(() =>
  import("./components/TasksView").then((m) => ({ default: m.TasksView })),
);
const DecisionStudio = lazy(() =>
  import("./components/DecisionStudio").then((m) => ({
    default: m.DecisionStudio,
  })),
);
const VideoStudio = lazy(() =>
  import("./components/VideoStudio").then((m) => ({ default: m.VideoStudio })),
);
const ChatSettingsModal = lazy(() =>
  import("./components/ChatSettingsModal").then((m) => ({
    default: m.ChatSettingsModal,
  })),
);

const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({
    default: m.SettingsModal,
  })),
);

const THEME_VARS: Record<keyof ThemeColors, string> = {
  bg: "--bg",
  sidebar: "--bg-sidebar",
  elev: "--bg-elev",
  elev2: "--bg-elev-2",
  hover: "--bg-hover",
  border: "--border",
  borderStrong: "--border-strong",
  text: "--text",
  textMuted: "--text-muted",
  textFaint: "--text-faint",
  accent: "--accent",
  accentSoft: "--accent-soft",
  accentText: "--accent-text",
  bubbleUser: "--bubble-user",
  codeBg: "--code-bg",
  surfaceHighlight: "--surface-highlight",
  shadowPanel: "--shadow-panel",
};


type DeltaPayload = { requestId: string; delta: string };
type DonePayload = {
  requestId: string;
  message: Message;
  cancelled: boolean;
};
type PhasePayload = { requestId: string; phase: string };

type ErrorPayload = { requestId: string; error: string };
type ReasoningPayload = { requestId: string; delta: string };
type BackgroundPayload = {
  conversationId: string;
  id: string;
  name: string;
  status: string;
  output: string;
  command: string;
  startedAt: number;
};
type ToolRequestPayload = {
  requestId: string;
  callId: string;
  name: string;
  arguments: string;
};
type ToolResultPayload = ToolStepPayload;

export default function App() {
  const { t } = useI18n();
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const bootstrap = useStore((s) => s.bootstrap);
  const ready = useStore((s) => s.ready);
  const theme = useStore((s) => s.theme);
  const stylePack = useStore((s) => s.stylePack);
  const aeroBlur = useStore((s) => s.aeroBlur);
  const aeroTint = useStore((s) => s.aeroTint);
  const view = useStore((s) => s.view);
  const uiScale = useStore((s) => s.uiScale);
  const customTheme = useStore((s) => s.customTheme);
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useStore((s) => s.toggleSidebar);
  const integrations = useStore((s) => s.integrations);
  const activeConversation = useStore(
    (s) => s.conversations.find((c) => c.id === s.activeId) ?? null,
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      for (const cssVar of Object.values(THEME_VARS)) {
        root.style.removeProperty(cssVar);
      }

      if (theme === "custom") {
        root.dataset.theme = "custom";
        for (const [key, cssVar] of Object.entries(THEME_VARS)) {
          root.style.setProperty(
            cssVar,
            customTheme[key as keyof ThemeColors],
          );
        }
        return;
      }

      const systemDark = window.matchMedia(
        "(prefers-color-scheme: dark)",
      ).matches;
      root.dataset.theme =
        theme === "system" ? (systemDark ? "dark" : "light") : theme;
    };
    apply();
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme, customTheme]);

  useEffect(() => {
    document.documentElement.dataset.style = stylePack;
    document.documentElement.style.setProperty("--aero-blur", `${aeroBlur}px`);
    document.documentElement.style.setProperty("--aero-tint", aeroTint);
  }, [stylePack, aeroBlur, aeroTint]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const store = useStore.getState();
      if (event.key === "Escape" && store.dockFullscreen) {
        event.preventDefault();
        store.toggleDockFullscreen();
        return;
      }
      if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) {
        return;
      }
      if (store.settingsOpen) return;
      const key = event.key.toLowerCase();
      if (key === "r") {
        event.preventDefault();
        store.openDockTab("context");
      } else if (key === "b") {
        event.preventDefault();
        store.openDockTab("browser");
      } else if (key === "t") {
        event.preventDefault();
        store.openDockTab("terminal");
      } else if (key === "p") {
        event.preventDefault();
        void openFileDialog({
          multiple: false,
          directory: false,
          title: t("dock.openFile"),
        }).then((selected) => {
          if (typeof selected !== "string") return;
          useStore.getState().openDockTab("file", {
            path: selected,
            title: selected.split(/[\\/]/).pop() ?? selected,
          });
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [t]);

  useEffect(() => {
    const copy = (text: string) => {
      if (!text) return;
      void writeText(text).catch(() => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
      });
    };
    const paste = async () => {
      let text = "";
      try {
        text = await readText();
      } catch {
        text = (await navigator.clipboard?.readText().catch(() => "")) ?? "";
      }
      if (!text) return;
      document.execCommand("insertText", false, text);
    };

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const target = event.target as HTMLElement | null;
      if (target?.closest("[role='menu']")) return;
      const selection = window.getSelection()?.toString() ?? "";
      const store = useStore.getState();
      const items: ContextMenuItem[] = [];

      const editable = target?.closest(
        "input, textarea, [contenteditable='true']",
      ) as HTMLElement | null;
      if (editable) {
        const field = editable as
          | HTMLInputElement
          | HTMLTextAreaElement;
        const selected =
          typeof field.selectionStart === "number"
            ? field.value.slice(
                field.selectionStart,
                field.selectionEnd ?? field.selectionStart,
              )
            : selection;
        items.push(
          {
            id: "undo",
            label: t("menu.undo"),
            icon: <RotateCcw size={14} />,
            onClick: () => document.execCommand("undo"),
          },
          {
            id: "redo",
            label: t("menu.redo"),
            icon: <RotateCw size={14} />,
            onClick: () => document.execCommand("redo"),
          },
          {
            id: "cut",
            label: t("menu.cut"),
            icon: <Scissors size={14} />,
            separatorBefore: true,
            onClick: () => {
              copy(selected);
              document.execCommand("delete");
            },
          },
          {
            id: "copy",
            label: t("menu.copy"),
            icon: <Copy size={14} />,
            onClick: () => copy(selected),
          },
          {
            id: "paste",
            label: t("menu.paste"),
            icon: <ClipboardPaste size={14} />,
            onClick: () => void paste(),
          },
          {
            id: "select-all",
            label: t("menu.selectAll"),
            icon: <SquareDashedMousePointer size={14} />,
            separatorBefore: true,
            onClick: () => {
              if (typeof field.select === "function") field.select();
              else document.execCommand("selectAll");
            },
          },
        );
      } else {
        if (selection.trim()) {
          items.push(
            {
              id: "copy-selection",
              label: t("menu.copy"),
              icon: <Copy size={14} />,
              onClick: () => copy(selection),
            },
            {
              id: "select-all",
              label: t("menu.selectAll"),
              icon: <SquareDashedMousePointer size={14} />,
              onClick: () => document.execCommand("selectAll"),
            },
          );
        }
        const link = target?.closest("a[href]") as HTMLAnchorElement | null;
        if (link?.href) {
          items.push(
            {
              id: "open-link",
              label: t("menu.openLink"),
              icon: <ExternalLink size={14} />,
              separatorBefore: items.length > 0,
              onClick: () => void openUrl(link.href),
            },
            {
              id: "copy-link",
              label: t("menu.copyLink"),
              icon: <Copy size={14} />,
              onClick: () => copy(link.href),
            },
          );
        }
        const messageEl = target?.closest(
          "[data-context-message]",
        ) as HTMLElement | null;
        const messageId = messageEl?.dataset.contextMessage;
        const message = messageId
          ? store.messages.find((m) => m.id === messageId)
          : undefined;
        if (message) {
          items.push(
            {
              id: "copy-message",
              label: t("menu.copyText"),
              icon: <Copy size={14} />,
              separatorBefore: items.length > 0,
              onClick: () => copy(message.content),
            },
            {
              id: "copy-markdown",
              label: t("menu.copyMarkdown"),
              icon: <Copy size={14} />,
              disabled: message.role === "user",
              onClick: () => copy(message.content),
            },
          );
          if (message.role === "user") {
            items.push({
              id: "edit-message",
              label: t("menu.editMessage"),
              icon: <Pencil size={14} />,
              onClick: () =>
                window.dispatchEvent(
                  new CustomEvent("germanium:edit-message", {
                    detail: message.id,
                  }),
                ),
            });
          }
        }
        const convEl = target?.closest(
          "[data-context-conversation]",
        ) as HTMLElement | null;
        const convId = convEl?.dataset.contextConversation;
        const conv = convId
          ? store.conversations.find((c) => c.id === convId)
          : undefined;
        if (conv) {
          items.push(
            {
              id: "rename",
              label: t("nav.rename"),
              icon: <Pencil size={14} />,
              separatorBefore: items.length > 0,
              onClick: () => {
                const name = window.prompt(t("nav.rename"), conv.title);
                if (name?.trim()) {
                  void store.renameConversation(conv.id, name.trim());
                }
              },
            },
            {
              id: "pin",
              label: conv.pinned ? t("nav.unpin") : t("nav.pin"),
              icon: conv.pinned ? <PinOff size={14} /> : <Pin size={14} />,
              onClick: () =>
                void store.setConversationPinned(conv.id, !conv.pinned),
            },
            {
              id: "delete",
              label: t("nav.delete"),
              icon: <Trash2 size={14} />,
              danger: true,
              separatorBefore: true,
              onClick: () => {
                if (window.confirm(`${t("nav.delete")}?`)) {
                  void store.removeConversation(conv.id);
                }
              },
            },
          );
        }
      }

      if (items.length === 0) {
        items.push(
          {
            id: "new-chat",
            label: t("nav.newChat"),
            icon: <Plus size={14} />,
            onClick: () => void store.newConversation(),
          },
          {
            id: "settings",
            label: t("nav.settings"),
            icon: <Settings size={14} />,
            separatorBefore: true,
            onClick: () => store.openSettings("general"),
          },
        );
      }

      setMenu({ x: event.clientX, y: event.clientY, items });
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, [t]);

  useEffect(() => {
    if (!integrations.discordEnabled) return;
    void api
      .updateDiscordPresence(
        activeConversation?.mode ?? "dialog",
        modelDisplayName(activeConversation?.model ?? ""),
        view,
      )
      .catch(() => undefined);
  }, [
    integrations.discordEnabled,
    integrations.discordPrivacy,
    integrations.discordClientId,
    activeConversation?.mode,
    activeConversation?.model,
    view,
  ]);

  useEffect(() => {
    const unlisten: UnlistenFn[] = [];
    let cancelled = false;

    // Tokens arrive dozens of times per second. Rendering on every one of them
    // re-parses the growing markdown and starves clicks (stop, new chat), so
    // the store is updated at most every 40 ms instead.
    const pendingStream = new Map<
      string,
      { text: string; reasoning: string }
    >();
    let streamTimer = 0;
    const flushStream = () => {
      streamTimer = 0;
      const store = useStore.getState();
      const batch = [...pendingStream];
      pendingStream.clear();
      for (const [requestId, chunk] of batch) {
        if (chunk.reasoning) store.appendReasoning(requestId, chunk.reasoning);
        if (chunk.text) store.appendDelta(requestId, chunk.text);
      }
    };
    const queueStream = (
      requestId: string,
      kind: "text" | "reasoning",
      value: string,
    ) => {
      const entry = pendingStream.get(requestId) ?? {
        text: "",
        reasoning: "",
      };
      entry[kind] += value;
      pendingStream.set(requestId, entry);
      if (!streamTimer) streamTimer = window.setTimeout(flushStream, 40);
    };

    const attach = async () => {
      // Register one by one: a single rejection must not drop the listeners
      // that already registered (they would never be removed on unmount).
      const handlers: (() => Promise<UnlistenFn>)[] = [
        () =>
          listen<DeltaPayload>("chat://delta", (e) =>
            queueStream(e.payload.requestId, "text", e.payload.delta),
          ),
        () =>
          listen<ReasoningPayload>("chat://reasoning", (e) =>
            queueStream(e.payload.requestId, "reasoning", e.payload.delta),
          ),
        () =>
          listen<ToolRequestPayload>("chat://tool-request", (e) =>
            useStore.getState().setPendingTool({
              callId: e.payload.callId,
              name: e.payload.name,
              arguments: e.payload.arguments,
            }),
          ),
        () =>
          listen<ToolResultPayload>("chat://tool-result", (e) =>
            useStore.getState().addToolStep(e.payload),
          ),
        () =>
          listen<DonePayload>("chat://done", (e) => {
            flushStream();
            useStore
              .getState()
              .finishStream(
                e.payload.requestId,
                e.payload.message,
                e.payload.cancelled,
              );
          }),
        () =>
          listen<PhasePayload>("chat://phase", (e) =>
            useStore.getState().setPhase(e.payload.requestId, e.payload.phase),
          ),
        () =>
          listen<ErrorPayload>("chat://error", (e) => {
            flushStream();
            useStore.getState().failStream(e.payload.requestId, e.payload.error);
          }),
        () =>
          listen<BackgroundPayload>("chat://background", (e) => {
            const store = useStore.getState();
            store.upsertBackgroundJob(e.payload);
            if (e.payload.status !== "running") {
              const done = e.payload.status === "done";
              const preview = e.payload.output.trim().split("\n")[0] ?? "";
              store.setNotice(
                `${e.payload.name}: ${done ? "готово" : e.payload.status}${
                  preview ? ` — ${preview.slice(0, 120)}` : ""
                }`,
              );
            }
          }),
        () =>
          listen<{ url: string }>("browser://open", (e) => {
            const store = useStore.getState();
            const existing = store.dockTabs.find((tab) => tab.kind === "browser");
            if (existing) {
              store.setActiveDockTab(existing.id);
              void api.browserNavigate(`browser_${existing.id}`, e.payload.url);
            } else {
              store.openDockTab("browser", { url: e.payload.url });
            }
          }),
        () =>
          listen<{ url: string }>("browser://navigate", (e) => {
            const store = useStore.getState();
            const existing = store.dockTabs.find((tab) => tab.kind === "browser");
            if (existing) {
              void api.browserNavigate(`browser_${existing.id}`, e.payload.url);
            } else {
              store.openDockTab("browser", { url: e.payload.url });
            }
          }),
      ];

      for (const register of handlers) {
        try {
          const fn = await register();
          if (cancelled) {
            fn();
          } else {
            unlisten.push(fn);
          }
        } catch (error) {
          console.error("failed to attach a chat listener", error);
        }
      }
    };

    void attach().catch((error) =>
      console.error("failed to attach chat listeners", error),
    );
    return () => {
      cancelled = true;
      if (streamTimer) window.clearTimeout(streamTimer);
      unlisten.forEach((f) => f());
    };
  }, []);

  return (
    <div
      className="relative flex overflow-hidden"
      style={{
        transform: `scale(${uiScale})`,
        transformOrigin: "top left",
        width: `${100 / uiScale}%`,
        height: `${100 / uiScale}%`,
      }}
    >
      <Sidebar />
      {sidebarCollapsed && (
        <button
          onClick={toggleSidebar}
          title="Show sidebar"
          className="surface-raised absolute left-3 top-3 z-30 flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-elev)] text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
        >
          <PanelLeftOpen size={16} />
        </button>
      )}
      <Suspense fallback={null}>
        <div key={view} className="view-in flex min-w-0 flex-1">
          {view === "image" ? (
            <ImageStudio />
          ) : view === "speech" ? (
            <SpeechStudio />
          ) : view === "tasks" ? (
            <TasksView />
          ) : view === "decision" ? (
            <DecisionStudio />
          ) : view === "video" ? (
            <VideoStudio />
          ) : (
            <ChatView />
          )}
        </div>
        <SettingsModal />
        <ChatSettingsModal />
      </Suspense>
      <ErrorToast />
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          scale={uiScale}
          onClose={() => setMenu(null)}
        />
      )}
      {!ready && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[var(--bg)]">
          <div className="flex items-center gap-2.5 text-[var(--text-muted)]">
            <img
              src="/logo.png"
              alt=""
              className="h-9 w-9 animate-pulse object-contain"
              draggable={false}
            />
            Germanium
          </div>
        </div>
      )}
    </div>
  );
}

function ErrorToast() {
  const { t } = useI18n();
  const error = useStore((s) => s.error);
  const clearError = useStore((s) => s.clearError);

  useEffect(() => {
    if (!error) return;
    const id = setTimeout(clearError, 8000);
    return () => clearTimeout(id);
  }, [error, clearError]);

  if (!error) return null;

  const text =
    error === "select_model"
      ? t("chat.placeholderDisabled")
      : error.includes("no_provider") || error.includes("no_model")
        ? t("chat.placeholderDisabled")
        : error;

  return (
    <div className="fade-in surface-raised fixed bottom-5 left-1/2 z-[60] flex max-w-[560px] -translate-x-1/2 items-start gap-2.5 rounded-xl bg-[var(--bg-elev)] px-4 py-3 text-[12.5px]">
      <AlertTriangle
        size={16}
        className="mt-0.5 shrink-0 text-[var(--danger)]"
      />
      <span className="min-w-0 break-words text-[var(--text)]">{text}</span>
      <button
        onClick={clearError}
        className="ml-1 shrink-0 text-[var(--text-faint)] hover:text-[var(--text)]"
      >
        <X size={14} />
      </button>
    </div>
  );
}
