import { useMemo } from "react";
import { create } from "zustand";
import {
  api,
  type AssistantInput,
  type AssistantPreset,
  type Attachment,
  type Conversation,
  type DiffStat,
  type Folder,
  type FolderInput,
  type HostConfig,
  type IntegrationsConfig,
  type McpServerConfig,
  type Message,
  type Model,
  type ModelTarget,
  type PromptTemplate,
  type PromptTemplateInput,
  type Provider,
  type SandboxConfig,
  type SearchConfig,
  type ToolSettings,
  type ToolExecutionMode,
  type ToolStep,
} from "./lib/api";
import { matchesModelType } from "./lib/modelNames";
import { findRoleTarget, type ModelRoleKey } from "./lib/modelRoles";

export type Theme = "dark" | "light" | "system" | "milk" | "custom";
export type WallpaperFit = "fill" | "fit" | "stretch" | "center" | "tile";
export type StylePack =
  | "flat"
  | "aero"
  | "ios6"
  | "hybrid-aero"
  | "hybrid-ios";
export type ConfirmMode = "always" | "dangerous" | "never";
export type SettingsTab =
  | "general"
  | "providers"
  | "models"
  | "assistants"
  | "prompts"
  | "skills"
  | "plugins"
  | "knowledge"
  | "integrations"
  | "tools";
export type View = "chat" | "image" | "speech" | "tasks" | "decision" | "video";

/// 0.2.0 right dock. Each dock tab is one view; browser tabs own an isolated
/// embedded WebView2 instance, file tabs show a text file, terminal tabs run
/// commands on the Windows host.
export type DockTabKind =
  | "context"
  | "messages"
  | "browser"
  | "terminal"
  | "file"
  | "files"
  | "checkpoints"
  | "git"
  | "plan"
  | "problems";

export type DockTab = {
  id: string;
  kind: DockTabKind;
  /// Display label. Context/messages use locale labels; browser/file use content.
  title: string | null;
  url: string | null;
  path: string | null;
  /// 1-based target line for diagnostics and search results.
  line: number | null;
};

export function dockTabLabelKind(kind: DockTabKind): string {
  return `dock.kind.${kind}`;
}

export type ThemeColors = {
  bg: string;
  sidebar: string;
  elev: string;
  elev2: string;
  hover: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  bubbleUser: string;
  codeBg: string;
  surfaceHighlight: string;
  shadowPanel: string;
};

export const THEME_PRESETS: Record<"dark" | "light" | "milk", ThemeColors> = {
  dark: {
    bg: "#0d0e10",
    sidebar: "#121316",
    elev: "#17181b",
    elev2: "#1e2023",
    hover: "#26282c",
    border: "#292b2f",
    borderStrong: "#3a3d42",
    text: "#e8e9ea",
    textMuted: "#9a9ea4",
    textFaint: "#6c7076",
    accent: "#9aa1a8",
    accentSoft: "rgba(154,161,168,0.14)",
    accentText: "#111214",
    bubbleUser: "#23262a",
    codeBg: "#0a0b0d",
    surfaceHighlight: "rgba(255,255,255,0.07)",
    shadowPanel: "rgba(0,0,0,0.72)",
  },
  light: {
    bg: "#f4f5f6",
    sidebar: "#eceef0",
    elev: "#ffffff",
    elev2: "#f1f2f4",
    hover: "#e4e6e9",
    border: "#dcdfe3",
    borderStrong: "#c4c8cd",
    text: "#1b1d20",
    textMuted: "#5c6167",
    textFaint: "#8b9097",
    accent: "#5f666e",
    accentSoft: "rgba(95,102,110,0.12)",
    accentText: "#ffffff",
    bubbleUser: "#e6e9ee",
    codeBg: "#f0f2f4",
    surfaceHighlight: "rgba(255,255,255,0.9)",
    shadowPanel: "rgba(20,25,30,0.28)",
  },
  milk: {
    bg: "#f7f2e8",
    sidebar: "#efe7d9",
    elev: "#fffaf1",
    elev2: "#f4ecdf",
    hover: "#e9dfcf",
    border: "#ded2bf",
    borderStrong: "#c6b7a2",
    text: "#2f2a23",
    textMuted: "#6f6558",
    textFaint: "#9b8e7d",
    accent: "#7ba6c9",
    accentSoft: "rgba(123,166,201,0.18)",
    accentText: "#ffffff",
    bubbleUser: "#e6eef6",
    codeBg: "#f1ebdf",
    surfaceHighlight: "rgba(255,255,255,0.85)",
    shadowPanel: "rgba(86,66,38,0.24)",
  },
};

export const DEFAULT_CUSTOM_THEME: ThemeColors = { ...THEME_PRESETS.milk };

export type BackgroundJobInfo = {
  id: string;
  conversationId: string;
  name: string;
  status: string;
  output: string;
  command: string;
  startedAt: number;
};

type Streaming = {
  requestId: string;
  conversationId: string;
  text: string;
  reasoning: string;
  steps: ToolStep[];
  /// Wall-clock start of the reasoning phase, used for the live timer.
  reasoningStartedAt: number | null;
  reasoningMs: number | null;
  /// Non-tool phase shown while the backend works (e.g. "verify").
  phase: string | null;
  reloadOnDone?: boolean;
  /// Ordered reasoning / text / tool entries, used for the live timeline.
  timeline: TimelineItem[];
};

export type TimelineItem =
  | {
      kind: "reasoning";
      text: string;
      startedAt: number | null;
      durationMs: number | null;
    }
  | { kind: "text"; text: string }
  | { kind: "tool"; step: ToolStep };

/// Freeze the duration of the reasoning entry that just ended.
function finalizeTimeline(items: TimelineItem[]): TimelineItem[] {
  const last = items[items.length - 1];
  if (
    last?.kind === "reasoning" &&
    last.durationMs == null &&
    last.startedAt != null
  ) {
    const next = items.slice();
    next[next.length - 1] = {
      ...last,
      durationMs: Math.max(0, Date.now() - last.startedAt),
    };
    return next;
  }
  return items;
}

function appendTimelineText(
  items: TimelineItem[],
  delta: string,
): TimelineItem[] {
  const base = finalizeTimeline(items);
  const last = base[base.length - 1];
  if (last?.kind === "text") {
    const next = base.slice();
    next[next.length - 1] = { ...last, text: last.text + delta };
    return next;
  }
  return [...base, { kind: "text", text: delta }];
}

function appendTimelineReasoning(
  items: TimelineItem[],
  delta: string,
): TimelineItem[] {
  const last = items[items.length - 1];
  if (last?.kind === "reasoning") {
    const next = items.slice();
    next[next.length - 1] = { ...last, text: last.text + delta };
    return next;
  }
  return [
    ...finalizeTimeline(items),
    { kind: "reasoning", text: delta, startedAt: Date.now(), durationMs: null },
  ];
}

export type ToolStepPayload = {
  callId: string;
  name: string;
  arguments: string;
  output: string;
  denied: boolean;
  durationMs: number;
  diff: DiffStat | null;
};

export type PendingTool = {
  callId: string;
  name: string;
  arguments: string;
};

export type QueuedMessage = {
  id: string;
  conversationId: string;
  content: string;
  attachments: Attachment[];
};

type Store = {
  ready: boolean;
  view: View;
  providers: Provider[];
  models: Model[];
  conversations: Conversation[];
  folders: Folder[];
  assistants: AssistantPreset[];
  promptTemplates: PromptTemplate[];
  activeId: string | null;
  messages: Message[];
  streaming: Streaming | null;
  backgroundJobs: BackgroundJobInfo[];
  pendingTool: PendingTool | null;
  queue: QueuedMessage[];
  showRightPanel: boolean;
  dockTabs: DockTab[];
  activeDockTab: string;
  dockFullscreen: boolean;
  pendingMessageId: string | null;
  searchConfig: SearchConfig;
  sandboxConfig: SandboxConfig;
  hostConfig: HostConfig;
  integrations: IntegrationsConfig;
  mcpServers: McpServerConfig[];
  toolSettings: ToolSettings | null;
  toolMode: ToolExecutionMode;
  modelRoles: Record<string, ModelTarget>;
  chatDefault: ModelTarget | null;
  defaultProvider: string | null;
  lastConversationId: string | null;
  chatSettingsId: string | null;
  dockOverlayOpen: boolean;
  usdRubRate: number | null;
  compacting: boolean;
  notice: string | null;
  error: string | null;
  globalPrompt: string;
  editingId: string | null;
  editDrafts: Record<string, string>;
  editAttachments: Record<string, Attachment[]>;

  profile: { name: string; avatar: string | null };
  setProfileName: (name: string) => void;
  setProfileAvatar: (avatar: string | null) => void;

  chatWallpaper: string | null;
  chatWallpaperFit: WallpaperFit;
  setChatWallpaper: (wallpaper: string | null) => void;
  setChatWallpaperFit: (fit: WallpaperFit) => void;

  theme: Theme;
  customTheme: ThemeColors;
  stylePack: StylePack;
  aeroBlur: number;
  aeroTint: string;
  setCustomTheme: (patch: Partial<ThemeColors>) => void;
  resetCustomTheme: () => void;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  contextWidth: number;
  setSidebarWidth: (width: number) => void;
  toggleSidebar: () => void;
  setContextWidth: (width: number) => void;
  uiScale: number;
  confirmMode: ConfirmMode;
  settingsOpen: boolean;
  settingsTab: SettingsTab;

  bootstrap: () => Promise<void>;
  refreshProviders: () => Promise<void>;
  loadModels: () => Promise<void>;
  refreshModels: (providerId: string) => Promise<void>;
  addModel: (providerId: string, modelId: string, kind: string) => Promise<void>;
  removeModel: (id: string) => Promise<void>;
  setModelEnabled: (id: string, enabled: boolean) => Promise<void>;
  updateModelCapabilities: (
    id: string,
    vision: boolean,
    tools: boolean,
    reasoning: boolean,
  ) => Promise<void>;
  updateModel: (id: string, patch: Record<string, unknown>) => Promise<void>;
  updateModelKind: (id: string, kind: string) => Promise<void>;

  loadSearchConfig: () => Promise<void>;
  saveSearchConfig: (
    provider: string,
    apiKey?: string,
    searxngUrl?: string,
    folderId?: string,
  ) => Promise<void>;

  loadSandboxConfig: () => Promise<void>;
  saveSandboxConfig: (
    enabled: boolean,
    distro: string,
    workspace: string,
  ) => Promise<void>;

  loadHostConfig: () => Promise<void>;
  saveHostConfig: (enabled: boolean, folders: string[]) => Promise<void>;

  loadMcpServers: () => Promise<void>;
  saveMcpServers: (servers: McpServerConfig[]) => Promise<void>;
  loadIntegrations: () => Promise<void>;
  saveIntegrations: (
    discordEnabled: boolean,
    discordPrivacy: string,
    discordClientId: string,
    aimpEnabled: boolean,
  ) => Promise<void>;
  loadToolSettings: () => Promise<void>;
  setToolMode: (mode: ToolExecutionMode) => Promise<void>;
  saveToolSettings: (settings: ToolSettings) => Promise<void>;
  setModelRole: (role: ModelRoleKey, target: ModelTarget | null) => Promise<void>;
  setConversationToolState: (
    conversationId: string,
    toolState: string | null,
  ) => Promise<void>;
  setConversationKnowledge: (
    conversationId: string,
    baseIds: string[],
  ) => Promise<void>;

  loadUsdRate: () => Promise<void>;

  setView: (view: View) => void;

  refreshConversations: () => Promise<void>;
  selectConversation: (id: string) => Promise<void>;
  newConversation: (assistantId?: string | null) => Promise<void>;
  removeConversation: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
  setConversationPinned: (id: string, pinned: boolean) => Promise<void>;
  setConversationFolder: (id: string, folderId: string | null) => Promise<void>;
  setConversationTags: (id: string, tags: string[]) => Promise<void>;
  loadFolders: () => Promise<void>;
  saveFolder: (input: FolderInput) => Promise<Folder | null>;
  deleteFolder: (id: string) => Promise<void>;
  loadAssistants: () => Promise<void>;
  saveAssistant: (input: AssistantInput) => Promise<AssistantPreset | null>;
  deleteAssistant: (id: string) => Promise<void>;
  setDefaultAssistant: (id: string) => Promise<void>;
  applyAssistant: (assistantId: string) => Promise<void>;
  clearAssistant: () => Promise<void>;
  setTemperature: (temperature: number | null) => Promise<void>;
  addToolStep: (step: ToolStepPayload) => void;
  loadPromptTemplates: () => Promise<void>;
  savePromptTemplate: (input: PromptTemplateInput) => Promise<PromptTemplate | null>;
  deletePromptTemplate: (id: string) => Promise<void>;
  setRightPanelOpen: (open: boolean) => void;
  setDefaultProvider: (providerId: string | null) => Promise<void>;
  openChatSettings: (id: string) => void;
  closeChatSettings: () => void;
  setDockOverlayOpen: (open: boolean) => void;
  openDockTab: (
    kind: DockTabKind,
    options?: { url?: string; path?: string; title?: string; line?: number },
  ) => void;
  closeDockTab: (id: string) => void;
  setActiveDockTab: (id: string) => void;
  updateDockTab: (id: string, patch: Partial<DockTab>) => void;
  toggleDockFullscreen: () => void;
  jumpToMessage: (conversationId: string, messageId: string) => Promise<void>;
  clearPendingMessage: () => void;
  setModel: (providerId: string | null, model: string | null) => Promise<void>;
  setReasoning: (effort: string | null) => Promise<void>;
  setToolsEnabled: (enabled: boolean) => Promise<void>;
  setMode: (mode: "dialog" | "agent") => Promise<void>;
  clearCurrent: () => Promise<void>;
  compactContext: () => Promise<void>;
  updateModelContext: (
    id: string,
    contextTokens: number | null,
    maxOutputTokens: number | null,
  ) => Promise<void>;
  syncModelContext: (providerId: string) => Promise<number>;
  dismissNotice: () => void;
  setNotice: (text: string) => void;
  upsertBackgroundJob: (job: BackgroundJobInfo) => void;
  clearBackgroundJob: (id: string) => void;
  rememberFact: (content: string) => Promise<void>;
  sendMessage: (content: string, attachments?: Attachment[]) => Promise<void>;
  sendEditedMessage: (
    messageId: string,
    content: string,
    action: "branch" | "fork",
    attachments: Attachment[],
  ) => Promise<void>;
  startEditing: (messageId: string, content: string) => void;
  setEditDraft: (messageId: string, content: string) => void;
  setEditAttachments: (messageId: string, attachments: Attachment[]) => void;
  cancelEditing: () => void;
  switchBranch: (messageId: string, direction: number) => Promise<void>;
  loadGlobalPrompt: () => Promise<void>;
  saveGlobalPrompt: (prompt: string) => Promise<void>;
  saveConversationPrompt: (prompt: string) => Promise<void>;
  stopStreaming: () => Promise<void>;
  removeQueued: (id: string) => void;
  clearQueue: () => void;
  processQueue: () => void;

  appendDelta: (requestId: string, delta: string) => void;
  setPhase: (requestId: string, phase: string) => void;
  appendReasoning: (requestId: string, delta: string) => void;
  setPendingTool: (tool: PendingTool | null) => void;
  confirmPendingTool: (
    decision: "allow" | "deny" | "session" | "project" | "background",
  ) => Promise<void>;
  finishStream: (requestId: string, message: Message, cancelled: boolean) => void;
  failStream: (requestId: string, error: string) => void;

  saveProvider: (input: Parameters<typeof api.saveProvider>[0]) => Promise<void>;
  removeProvider: (id: string) => Promise<void>;

  setTheme: (theme: Theme) => void;
  setStylePack: (style: StylePack) => void;
  setAeroBlur: (value: number) => void;
  setAeroTint: (value: string) => void;
  setUiScale: (scale: number) => void;
  setConfirmMode: (mode: ConfirmMode) => void;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  clearError: () => void;
};

function loadTheme(): Theme {
  const v = localStorage.getItem("germanium.theme");
  return v === "light" || v === "system" || v === "milk" || v === "custom"
    ? v
    : "dark";
}

function loadStylePack(): StylePack {
  const v = localStorage.getItem("germanium.stylePack");
  return v === "aero" ||
    v === "ios6" ||
    v === "hybrid-aero" ||
    v === "hybrid-ios"
    ? v
    : "flat";
}

function loadCustomTheme(): ThemeColors {
  try {
    const raw = localStorage.getItem("germanium.customTheme");
    if (!raw) return { ...DEFAULT_CUSTOM_THEME };
    const parsed = JSON.parse(raw) as Partial<ThemeColors>;
    return { ...DEFAULT_CUSTOM_THEME, ...parsed };
  } catch {
    return { ...DEFAULT_CUSTOM_THEME };
  }
}

const SIDEBAR_MIN = 210;const SIDEBAR_MAX = 380;
const CONTEXT_MIN = 300;
const CONTEXT_MAX = 720;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function loadSidebarWidth(): number {
  const raw = Number(localStorage.getItem("germanium.sidebarWidth"));
  return Number.isFinite(raw) && raw > 0
    ? clamp(raw, SIDEBAR_MIN, SIDEBAR_MAX)
    : 260;
}

function loadSidebarCollapsed(): boolean {
  return localStorage.getItem("germanium.sidebarCollapsed") === "1";
}

function loadContextWidth(): number {
  const raw = Number(localStorage.getItem("germanium.contextWidth"));
  return Number.isFinite(raw) && raw > 0
    ? clamp(raw, CONTEXT_MIN, CONTEXT_MAX)
    : 340;
}

function loadConfirmMode(): ConfirmMode {  const v = localStorage.getItem("germanium.confirmMode");
  return v === "dangerous" || v === "never" ? v : "always";
}

function loadRightPanelOpen(): boolean {
  return localStorage.getItem("germanium.rightPanelOpen") === "1";
}

function dockId(): string {
  return `dock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function newDockTab(
  kind: DockTabKind,
  options?: { url?: string; path?: string; title?: string; line?: number },
): DockTab {
  return {
    id: dockId(),
    kind,
    title: options?.title ?? null,
    url: options?.url ?? null,
    path: options?.path ?? null,
    line: options?.line ?? null,
  };
}

function loadDockTabs(): DockTab[] {
  const raw = localStorage.getItem("germanium.dockTabs");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as DockTab[];
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (tab) =>
            tab &&
            typeof tab.id === "string" &&
            [
              "context",
              "messages",
              "browser",
              "terminal",
              "file",
              "files",
              "checkpoints",
              "git",
              "plan",
              "problems",
            ].includes(tab.kind),
        );
        const normalized: DockTab[] = valid.map((tab) => ({
          id: tab.id,
          kind: tab.kind,
          title: tab.title ?? null,
          url: tab.url ?? null,
          path: tab.path ?? null,
          line: typeof tab.line === "number" ? tab.line : null,
        }));
        // The context tab is always available.
        if (!normalized.some((tab) => tab.kind === "context")) {
          normalized.unshift(newDockTab("context"));
        }
        return normalized;
      }
    } catch {
      // fall through to defaults
    }
  }
  // Migrate the pre-0.2.0 single-tab setting.
  const legacy =
    localStorage.getItem("germanium.rightPanelTab") === "messages"
      ? "messages"
      : "context";
  const tabs = [newDockTab("context")];
  if (legacy === "messages") tabs.push(newDockTab("messages"));
  return tabs;
}

function loadActiveDockTab(tabs: DockTab[]): string {
  const saved = localStorage.getItem("germanium.activeDockTab");
  if (saved && tabs.some((tab) => tab.id === saved)) return saved;
  return tabs[0]?.id ?? "";
}

function persistDock(tabs: DockTab[], active: string, open: boolean) {
  localStorage.setItem("germanium.dockTabs", JSON.stringify(tabs));
  localStorage.setItem("germanium.activeDockTab", active);
  localStorage.setItem("germanium.rightPanelOpen", open ? "1" : "0");
}

export const UI_SCALES = [0.9, 1, 1.1, 1.25, 1.5];

function loadUiScale(): number {
  const raw = Number(localStorage.getItem("germanium.uiScale"));
  return UI_SCALES.includes(raw) ? raw : 1;
}

function loadAeroBlur(): number {
  const stored = localStorage.getItem("germanium.aeroBlur");
  if (stored === null || stored.trim() === "") return 18;
  const raw = Number(stored);
  return Number.isFinite(raw) ? Math.min(40, Math.max(0, Math.round(raw))) : 18;
}

function loadProfile(): { name: string; avatar: string | null } {
  return {
    name: localStorage.getItem("germanium.profileName") ?? "",
    avatar: localStorage.getItem("germanium.profileAvatar") || null,
  };
}

function loadWallpaperFit(): WallpaperFit {
  const stored = localStorage.getItem("germanium.chatWallpaperFit");
  return stored === "fill" ||
    stored === "fit" ||
    stored === "stretch" ||
    stored === "center" ||
    stored === "tile"
    ? stored
    : "fill";
}

function firstChatModel(models: Model[], providerId: string): string | null {
  return (
    models.find(
      (m) =>
        m.providerId === providerId &&
        matchesModelType(m, "chat") &&
        m.enabled,
    )?.modelId ?? null
  );
}

const INITIAL_DOCK_TABS = loadDockTabs();
const INITIAL_ACTIVE_DOCK_TAB = loadActiveDockTab(INITIAL_DOCK_TABS);

/// Monotonic counter for message reloads. A slow `listMessages` from an older
/// request must never overwrite a newer view (it would drop a fresh reply).
let messagesEpoch = 0;

export const useStore = create<Store>((set, get) => ({
  ready: false,
  view: "chat",
  providers: [],
  models: [],
  conversations: [],
  folders: [],
  assistants: [],
  promptTemplates: [],
  activeId: null,
  messages: [],
  streaming: null,
  pendingTool: null,
  queue: [],
  showRightPanel: loadRightPanelOpen(),
  dockTabs: INITIAL_DOCK_TABS,
  activeDockTab: INITIAL_ACTIVE_DOCK_TAB,
  dockFullscreen: localStorage.getItem("germanium.dockFullscreen") === "1",
  pendingMessageId: null,
  searchConfig: {
    provider: "duckduckgo",
    hasKey: false,
    searxngUrl: "",
    folderId: "",
    keyless: true,
    ready: true,
  },
  sandboxConfig: {
    enabled: false,
    distro: "Ubuntu",
    workspace: "",
    available: false,
    distros: [],
    ready: false,
  },
  hostConfig: {
    enabled: false,
    folders: [],
    ready: false,
  },
  integrations: {
    discordEnabled: false,
    discordPrivacy: "status",
    discordClientId: "",
    aimpEnabled: false,
  },
  mcpServers: [],
  toolSettings: null,
  toolMode: "classic",
  modelRoles: {},
  chatDefault: null,
  defaultProvider: null,
  lastConversationId: null,
  chatSettingsId: null,
  dockOverlayOpen: false,
  usdRubRate: null,
  compacting: false,
  notice: null,
  backgroundJobs: [],
  error: null,
  globalPrompt: "",
  editingId: null,
  editDrafts: {},
  editAttachments: {},

  profile: loadProfile(),
  chatWallpaper: localStorage.getItem("germanium.chatWallpaper") || null,
  chatWallpaperFit: loadWallpaperFit(),

  theme: loadTheme(),
  stylePack: loadStylePack(),
  aeroBlur: loadAeroBlur(),
  aeroTint: localStorage.getItem("germanium.aeroTint") || "#7aa7d9",
  customTheme: loadCustomTheme(),
  sidebarWidth: loadSidebarWidth(),
  sidebarCollapsed: loadSidebarCollapsed(),
  contextWidth: loadContextWidth(),
  uiScale: loadUiScale(),
  confirmMode: loadConfirmMode(),
  settingsOpen: false,
  settingsTab: "general",

  bootstrap: async () => {
    try {
      const [
        providers,
        models,
        conversations,
        searchConfig,
        globalPrompt,
        preferences,
        folders,
        assistants,
        promptTemplates,
      ] = await Promise.all([
          api.listProviders(),
          api.listModels(),
          api.listConversations(),
          api.getSearchConfig(),
          api.getCustomPrompt(),
          api.getPreferences(),
          api.listFolders(),
          api.listAssistants(),
          api.listPromptTemplates(),
        ]);
      set({
        providers,
        models,
        conversations,
        searchConfig,
        globalPrompt,
        modelRoles: preferences.modelRoles ?? {},
        chatDefault: preferences.chatDefault ?? null,
        defaultProvider: preferences.defaultProvider ?? null,
        lastConversationId: preferences.lastConversation ?? null,
        folders,
        assistants,
        promptTemplates,
        ready: true,
      });
      void get().loadSandboxConfig();
      void get().loadHostConfig();
      void get().loadMcpServers();
      void get().loadIntegrations();
      void get().loadToolSettings();
      void get().loadUsdRate();
      const restore =
        conversations.find((c) => c.id === preferences.lastConversation) ??
        conversations[0];
      if (restore) {
        await get().selectConversation(restore.id);
      }
    } catch (e) {
      set({ ready: true, error: String(e) });
    }
  },

  refreshProviders: async () => {
    try {
      set({ providers: await api.listProviders() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadModels: async () => {
    try {
      set({ models: await api.listModels() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  refreshModels: async (providerId) => {
    try {
      await api.refreshModels(providerId);
      await get().loadModels();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  addModel: async (providerId, modelId, kind) => {
    try {
      await api.addModel(providerId, modelId, kind);
      await get().loadModels();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  removeModel: async (id) => {
    try {
      await api.deleteModel(id);
      await get().loadModels();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setModelEnabled: async (id, enabled) => {
    try {
      await api.setModelEnabled(id, enabled);
      set({
        models: get().models.map((m) =>
          m.id === id ? { ...m, enabled } : m,
        ),
      });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  updateModelKind: async (id, kind) => {
    try {
      await api.setModelKind(id, kind);
      await get().loadModels();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  updateModelCapabilities: async (id, vision, tools, reasoning) => {
    try {
      await api.updateModelCapabilities(id, vision, tools, reasoning);
      set({
        models: get().models.map((m) =>
          m.id === id ? { ...m, vision, tools, reasoning } : m,
        ),
      });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  updateModel: async (id, patch) => {
    await api.updateModel(id, patch);
    await get().loadModels();
  },

  loadSearchConfig: async () => {
    try {
      set({ searchConfig: await api.getSearchConfig() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveSearchConfig: async (provider, apiKey, searxngUrl, folderId) => {
    try {
      set({
        searchConfig: await api.setSearchConfig(
          provider,
          apiKey,
          searxngUrl,
          folderId,
        ),
      });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadSandboxConfig: async () => {
    try {
      set({ sandboxConfig: await api.getSandboxConfig() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveSandboxConfig: async (enabled, distro, workspace) => {
    try {
      const saved = await api.setSandboxConfig(enabled, distro, workspace);
      set((s) => ({
        sandboxConfig: {
          ...saved,
          available: s.sandboxConfig.available,
          distros: s.sandboxConfig.distros,
        },
      }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadHostConfig: async () => {
    try {
      set({ hostConfig: await api.getHostConfig() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveHostConfig: async (enabled, folders) => {
    try {
      set({ hostConfig: await api.setHostConfig(enabled, folders) });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadMcpServers: async () => {
    try {
      set({ mcpServers: await api.getMcpServers() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveMcpServers: async (servers) => {
    try {
      set({ mcpServers: await api.setMcpServers(servers) });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadIntegrations: async () => {
    try {
      set({ integrations: await api.getIntegrations() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveIntegrations: async (
    discordEnabled,
    discordPrivacy,
    discordClientId,
    aimpEnabled,
  ) => {
    try {
      set({
        integrations: await api.setIntegrations(
          discordEnabled,
          discordPrivacy,
          discordClientId,
          aimpEnabled,
        ),
      });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadToolSettings: async () => {
    try {
      const [settings, mode] = await Promise.all([
        api.getToolSettings(),
        api.getToolMode(),
      ]);
      set({ toolSettings: settings, toolMode: mode });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setToolMode: async (mode) => {
    try {
      set({ toolMode: await api.setToolMode(mode) });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveToolSettings: async (settings) => {
    try {
      set({ toolSettings: await api.setToolSettings(settings) });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setModelRole: async (role, target) => {
    const next = { ...get().modelRoles };
    if (target) next[role] = target;
    else delete next[role];
    set({ modelRoles: next });
    try {
      await api.setModelRoles(next);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setConversationToolState: async (conversationId, toolState) => {
    try {
      const saved = await api.setConversationToolState(
        conversationId,
        toolState,
      );
      set({
        conversations: get().conversations.map((conversation) =>
          conversation.id === conversationId
            ? { ...conversation, toolState: saved }
            : conversation,
        ),
      });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setConversationKnowledge: async (conversationId, baseIds) => {
    try {
      const saved = await api.setConversationKnowledge(conversationId, baseIds);
      set({
        conversations: get().conversations.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                knowledgeBaseIds: saved,
                knowledgeBaseId: saved[0] ?? null,
              }
            : conversation,
        ),
      });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadUsdRate: async () => {
    try {
      const currency = await api.getUsdRubRate();
      if (currency.rate && currency.rate > 0) {
        set({ usdRubRate: currency.rate });
      }
    } catch {
      // Offline or the rate provider is unreachable: prices stay in roubles.
    }
  },

  setView: (view) => set({ view }),

  refreshConversations: async () => {
    try {
      set({ conversations: await api.listConversations() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  selectConversation: async (id) => {
    set({ activeId: id, messages: [], error: null, editingId: null, view: "chat" });
    if (get().lastConversationId !== id) {
      set({ lastConversationId: id });
      void api.setLastConversation(id).catch(() => undefined);
    }
    const epoch = ++messagesEpoch;
    try {
      const messages = await api.listMessages(id);
      if (epoch !== messagesEpoch) return;
      if (get().activeId === id) {
        set({ messages });
        get().processQueue();
      }
    } catch (e) {
      if (epoch === messagesEpoch) set({ error: String(e) });
    }
  },

  newConversation: async (assistantId) => {
    const {
      providers,
      models,
      chatDefault,
      defaultProvider,
      modelRoles,
      assistants,
    } = get();
    try {
      let providerId: string | null = null;
      let model: string | null = null;
      const preset = assistantId
        ? assistants.find((item) => item.id === assistantId) ?? null
        : null;
      if (preset?.providerId) {
        providerId = preset.providerId;
        model =
          preset.model ?? firstChatModel(models, preset.providerId) ?? null;
      }
      const candidates = [
        chatDefault,
        findRoleTarget(models, modelRoles, "main"),
      ];
      const targetValid = (target: ModelTarget | null) =>
        Boolean(
          target &&
            providers.some((p) => p.id === target.providerId) &&
            models.some(
              (m) =>
                m.providerId === target.providerId &&
                m.modelId === target.model &&
                m.enabled &&
                matchesModelType(m, "chat"),
            ),
        );
      if (!providerId) {
        // The global default provider wins for new chats; existing
        // conversations keep whatever provider they were created with.
        const globalProvider =
          defaultProvider &&
          providers.some((p) => p.id === defaultProvider)
            ? defaultProvider
            : null;
        if (globalProvider) {
          providerId = globalProvider;
          const remembered = candidates.find(
            (target) =>
              target?.providerId === globalProvider && targetValid(target),
          );
          model = remembered?.model ?? firstChatModel(models, globalProvider);
        } else {
          for (const target of candidates) {
            if (targetValid(target)) {
              providerId = target!.providerId;
              model = target!.model;
              break;
            }
          }
        }
      }
      if (!providerId) {
        providerId = providers[0]?.id ?? null;
        model = providerId ? firstChatModel(models, providerId) : null;
      }
      const conv = await api.createConversation(
        providerId,
        model,
        assistantId ?? null,
      );
      set((s) => ({
        conversations: [conv, ...s.conversations],
        activeId: conv.id,
        lastConversationId: conv.id,
        messages: [],
        error: null,
        view: "chat",
      }));
      void api.setLastConversation(conv.id).catch(() => undefined);
      if (providerId && model) {
        const target = { providerId, model };
        set({ chatDefault: target });
        void api.setChatDefault(target).catch(() => undefined);
      }
    } catch (e) {
      set({ error: String(e) });
    }
  },

  removeConversation: async (id) => {
    try {
      await api.deleteConversation(id);
      const { activeId, conversations, chatSettingsId } = get();
      const remaining = conversations.filter((c) => c.id !== id);
      set({ conversations: remaining });
      // A dangling id leaves the settings modal invisible but "open", which
      // keeps the embedded browser hidden forever.
      if (chatSettingsId === id) set({ chatSettingsId: null });
      if (activeId === id) {
        set({ activeId: remaining[0]?.id ?? null, messages: [] });
        if (remaining[0]) await get().selectConversation(remaining[0].id);
      }
    } catch (e) {
      set({ error: String(e) });
    }
  },

  renameConversation: async (id, title) => {
    try {
      await api.renameConversation(id, title);
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === id ? { ...c, title } : c,
        ),
      }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setConversationPinned: async (id, pinned) => {
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === id ? { ...c, pinned } : c,
      ),
    }));
    try {
      await api.setConversationPinned(id, pinned);
      await get().refreshConversations();
    } catch (e) {
      set({ error: String(e) });
      await get().refreshConversations();
    }
  },

  setConversationFolder: async (id, folderId) => {
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === id ? { ...c, folderId } : c,
      ),
    }));
    try {
      await api.setConversationFolder(id, folderId);
    } catch (e) {
      set({ error: String(e) });
      await get().refreshConversations();
    }
  },

  setConversationTags: async (id, tags) => {
    try {
      const cleaned = await api.setConversationTags(id, tags);
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === id ? { ...c, tags: cleaned } : c,
        ),
      }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadFolders: async () => {
    try {
      set({ folders: await api.listFolders() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveFolder: async (input) => {
    try {
      const folder = await api.saveFolder(input);
      await get().loadFolders();
      return folder;
    } catch (e) {
      set({ error: String(e) });
      return null;
    }
  },

  deleteFolder: async (id) => {
    try {
      await api.deleteFolder(id);
      await Promise.all([get().loadFolders(), get().refreshConversations()]);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadAssistants: async () => {
    try {
      set({ assistants: await api.listAssistants() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveAssistant: async (input) => {
    try {
      const preset = await api.saveAssistant(input);
      await get().loadAssistants();
      return preset;
    } catch (e) {
      set({ error: String(e) });
      return null;
    }
  },

  deleteAssistant: async (id) => {
    try {
      await api.deleteAssistant(id);
      await Promise.all([get().loadAssistants(), get().refreshConversations()]);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setDefaultAssistant: async (id) => {
    try {
      await api.setDefaultAssistant(id);
      await get().loadAssistants();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  applyAssistant: async (assistantId) => {
    const { activeId } = get();
    if (!activeId) return;
    try {
      const conv = await api.applyAssistant(activeId, assistantId);
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === activeId ? conv : c,
        ),
        notice: "Preset applied.",
      }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  clearAssistant: async () => {
    const { activeId } = get();
    if (!activeId) return;
    try {
      const conv = await api.clearConversationAssistant(activeId);
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === activeId ? conv : c,
        ),
      }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setTemperature: async (temperature) => {
    const { activeId } = get();
    if (!activeId) return;
    const normalized =
      temperature == null
        ? null
        : Math.min(2, Math.max(0, Math.round(temperature * 10) / 10));
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === activeId ? { ...c, temperature: normalized } : c,
      ),
    }));
    try {
      const conv = await api.updateConversationTemperature(
        activeId,
        normalized,
      );
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === activeId ? conv : c,
        ),
      }));
    } catch (e) {
      set({ error: String(e) });
      await get().refreshConversations();
    }
  },

  loadPromptTemplates: async () => {
    try {
      set({ promptTemplates: await api.listPromptTemplates() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  savePromptTemplate: async (input) => {
    try {
      const template = await api.savePromptTemplate(input);
      await get().loadPromptTemplates();
      return template;
    } catch (e) {
      set({ error: String(e) });
      return null;
    }
  },

  deletePromptTemplate: async (id) => {
    try {
      await api.deletePromptTemplate(id);
      await get().loadPromptTemplates();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setRightPanelOpen: (open) => {
    localStorage.setItem("germanium.rightPanelOpen", open ? "1" : "0");
    set({ showRightPanel: open });
  },

  setDefaultProvider: async (providerId) => {
    try {
      await api.setDefaultProvider(providerId);
      set({ defaultProvider: providerId });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  openChatSettings: (id) => set({ chatSettingsId: id }),
  closeChatSettings: () => set({ chatSettingsId: null }),
  setDockOverlayOpen: (open) => set({ dockOverlayOpen: open }),

  openDockTab: (kind, options) => {
    const state = get();
    // Context and Messages are singletons; reopen the existing tab.
    if (kind === "context" || kind === "messages") {
      const existing = state.dockTabs.find((tab) => tab.kind === kind);
      if (existing) {
        persistDock(state.dockTabs, existing.id, true);
        set({ activeDockTab: existing.id, showRightPanel: true });
        return;
      }
    }
    // Reuse a file tab that already points at the same path, updating its line.
    if (kind === "file" && options?.path) {
      const existing = state.dockTabs.find(
        (tab) => tab.kind === "file" && tab.path === options.path,
      );
      if (existing) {
        const tabs = state.dockTabs.map((tab) =>
          tab.id === existing.id
            ? { ...tab, line: options.line ?? null, title: options.title ?? tab.title }
            : tab,
        );
        persistDock(tabs, existing.id, true);
        set({ dockTabs: tabs, activeDockTab: existing.id, showRightPanel: true });
        return;
      }
    }
    const tab = newDockTab(kind, options);
    const tabs = [...state.dockTabs, tab];
    persistDock(tabs, tab.id, true);
    set({ dockTabs: tabs, activeDockTab: tab.id, showRightPanel: true });
  },

  closeDockTab: (id) => {
    const state = get();
    const index = state.dockTabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const target = state.dockTabs[index];
    if (target.kind === "browser") {
      void api.browserClose(`browser_${target.id}`).catch(() => undefined);
    }
    if (target.kind === "context" && state.dockTabs.length === 1) {
      persistDock(state.dockTabs, target.id, false);
      set({ showRightPanel: false });
      return;
    }
    const tabs = state.dockTabs.filter((tab) => tab.id !== id);
    if (tabs.length === 0) {
      persistDock(tabs, "", false);
      set({ dockTabs: tabs, activeDockTab: "", showRightPanel: false });
      return;
    }
    const active =
      state.activeDockTab === id
        ? tabs[Math.min(index, tabs.length - 1)].id
        : state.activeDockTab;
    persistDock(tabs, active, true);
    set({ dockTabs: tabs, activeDockTab: active, showRightPanel: true });
  },

  setActiveDockTab: (id) => {
    const state = get();
    if (!state.dockTabs.some((tab) => tab.id === id)) return;
    persistDock(state.dockTabs, id, true);
    set({ activeDockTab: id, showRightPanel: true });
  },

  updateDockTab: (id, patch) => {
    const state = get();
    const tabs = state.dockTabs.map((tab) =>
      tab.id === id ? { ...tab, ...patch, id: tab.id } : tab,
    );
    persistDock(tabs, state.activeDockTab, state.showRightPanel);
    set({ dockTabs: tabs });
  },

  toggleDockFullscreen: () => {
    const dockFullscreen = !get().dockFullscreen;
    localStorage.setItem(
      "germanium.dockFullscreen",
      dockFullscreen ? "1" : "0",
    );
    set({ dockFullscreen, showRightPanel: true });
  },

  jumpToMessage: async (conversationId, messageId) => {
    if (get().activeId !== conversationId) {
      await get().selectConversation(conversationId);
    }
    set({ pendingMessageId: messageId, view: "chat" });
  },

  clearPendingMessage: () => set({ pendingMessageId: null }),

  setModel: async (providerId, model) => {
    const { activeId, conversations } = get();
    if (!activeId) return;
    set({
      conversations: conversations.map((c) =>
        c.id === activeId ? { ...c, providerId, model } : c,
      ),
    });
    if (providerId && model) {
      const target = { providerId, model };
      set({ chatDefault: target });
      void api.setChatDefault(target).catch(() => undefined);
    }
    try {
      await api.updateConversationModel(activeId, providerId, model);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setReasoning: async (effort) => {
    const { activeId, conversations } = get();
    if (!activeId) return;
    const normalized = effort === "off" ? null : effort;
    set({
      conversations: conversations.map((c) =>
        c.id === activeId ? { ...c, reasoningEffort: normalized } : c,
      ),
    });
    try {
      await api.updateConversationReasoning(activeId, normalized);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setToolsEnabled: async (enabled) => {
    const { activeId, conversations } = get();
    if (!activeId) return;
    set({
      conversations: conversations.map((c) =>
        c.id === activeId ? { ...c, toolsEnabled: enabled } : c,
      ),
    });
    try {
      await api.updateConversationTools(activeId, enabled);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setMode: async (mode) => {
    const { activeId, conversations } = get();
    if (!activeId) return;
    set({
      conversations: conversations.map((c) =>
        c.id === activeId ? { ...c, mode } : c,
      ),
    });
    try {
      await api.updateConversationMode(activeId, mode);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  clearCurrent: async () => {
    const { activeId } = get();
    if (!activeId) return;
    try {
      await api.clearConversation(activeId);
      set({ messages: [], notice: "Conversation cleared." });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  compactContext: async () => {
    const { activeId, messages, compacting } = get();
    if (!activeId || compacting) return;
    if (messages.length === 0) {
      set({ notice: "There are no messages to compact." });
      return;
    }
    set({ compacting: true, error: null, notice: null });
    try {
      const result = await api.compactConversation(activeId);
      const conversations = await api.listConversations();
      const name = result.file.split(/[\\/]/).pop() ?? result.file;
      set({
        conversations,
        compacting: false,
        notice: `Context compacted (${result.messages} messages) → ${name}`,
      });
    } catch (e) {
      set({ compacting: false, error: String(e) });
    }
  },

  updateModelContext: async (id, contextTokens, maxOutputTokens) => {
    try {
      await api.updateModelContext(id, contextTokens, maxOutputTokens);
      set({
        models: get().models.map((m) =>
          m.id === id ? { ...m, contextTokens, maxOutputTokens } : m,
        ),
      });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  syncModelContext: async (providerId) => {
    try {
      const count = await api.syncModelContext(providerId);
      await get().loadModels();
      set({ notice: `Context limits updated for ${count} models.` });
      return count;
    } catch (e) {
      set({ error: String(e) });
      return 0;
    }
  },

  dismissNotice: () => set({ notice: null }),
  setNotice: (text) => set({ notice: text }),
  upsertBackgroundJob: (job) =>
    set((state) => {
      const rest = state.backgroundJobs.filter((item) => item.id !== job.id);
      return { backgroundJobs: [...rest, job] };
    }),
  clearBackgroundJob: (id) =>
    set((state) => ({
      backgroundJobs: state.backgroundJobs.filter((item) => item.id !== id),
    })),

  rememberFact: async (content) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    try {
      await api.addMemory(trimmed, [], false);
      set({ notice: "Memory saved.", error: null });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  sendMessage: async (content, attachments = []) => {
    const trimmed = content.trim();
    if (!trimmed && attachments.length === 0) return;
    const streaming = get().streaming;
    if (streaming) {
      const conversationId = get().activeId ?? streaming.conversationId;
      if (!conversationId) return;
      set((s) => ({
        queue: [
          ...s.queue,
          {
            id: crypto.randomUUID(),
            conversationId,
            content: trimmed,
            attachments,
          },
        ],
      }));
      return;
    }

    let { activeId } = get();
    if (!activeId) {
      await get().newConversation();
      activeId = get().activeId;
    }
    if (!activeId) return;

    const conv = get().conversations.find((c) => c.id === activeId);
    if (!conv?.providerId || !conv.model) {
      set({ error: "select_model" });
      return;
    }

    const requestId = crypto.randomUUID();
    const optimistic: Message = {
      id: `local-${requestId}`,
      conversationId: activeId,
      parentId:
        get().messages[get().messages.length - 1]?.id ??
        conv.activeLeafId ??
        null,
      role: "user",
      content: trimmed,
      thinking: null,
      attachments,
      inputTokens: null,
      outputTokens: null,
      durationMs: null,
      ttftMs: null,
      model: null,
      providerId: null,
      steps: [],
      reasoningMs: null,
      createdAt: Date.now(),
      branchCount: 1,
      branchIndex: 0,
    };

    set((s) => ({
      messages: [...s.messages, optimistic],
      streaming: {
        requestId,
        conversationId: activeId!,
        text: "",
        reasoning: "",
        steps: [],
        timeline: [],
        reasoningStartedAt: null,
        reasoningMs: null,
        phase: null,
      },
      error: null,
    }));

    try {
      await api.sendChat(
        activeId,
        trimmed,
        requestId,
        attachments,
        get().confirmMode,
      );
    } catch (e) {
      set((s) => ({
        streaming:
          s.streaming?.requestId === requestId ? null : s.streaming,
        error: String(e),
      }));
      get().processQueue();
    }
  },

  sendEditedMessage: async (messageId, content, action, attachments) => {
    const trimmed = content.trim();
    if (!trimmed && attachments.length === 0) return;
    const { activeId, messages, conversations, streaming, confirmMode } = get();
    if (!activeId || streaming) return;
    const message = messages.find((m) => m.id === messageId);
    if (!message || message.role !== "user") return;
    const conv = conversations.find((c) => c.id === activeId);
    if (!conv?.providerId || !conv.model) {
      set({ error: "select_model" });
      return;
    }

    const clearDraft = () =>
      set((s) => {
        const editDrafts = { ...s.editDrafts };
        const editAttachments = { ...s.editAttachments };
        delete editDrafts[messageId];
        delete editAttachments[messageId];
        return {
          editDrafts,
          editAttachments,
          editingId: s.editingId === messageId ? null : s.editingId,
        };
      });

    if (action === "fork") {
      try {
        const forked = await api.forkConversation(activeId, messageId);
        clearDraft();
        set((s) => ({
          conversations: [forked, ...s.conversations],
          activeId: forked.id,
          messages: [],
          streaming: null,
          error: null,
          view: "chat",
        }));
        const loaded = await api.listMessages(forked.id);
        if (get().activeId !== forked.id) return;
        set({ messages: loaded });
        await get().sendMessage(trimmed, attachments);
      } catch (e) {
        set({ error: String(e) });
      }
      return;
    }

    const index = messages.findIndex((m) => m.id === messageId);
    if (index < 0) return;
    const requestId = crypto.randomUUID();
    const optimistic: Message = {
      id: `local-${requestId}`,
      conversationId: activeId,
      parentId: message.parentId,
      role: "user",
      content: trimmed,
      thinking: null,
      attachments,
      inputTokens: null,
      outputTokens: null,
      durationMs: null,
      ttftMs: null,
      model: null,
      providerId: null,
      steps: [],
      reasoningMs: null,
      createdAt: Date.now(),
      branchCount: 1,
      branchIndex: 0,
    };
    clearDraft();
    set((s) => ({
      messages: [...s.messages.slice(0, index), optimistic],
      streaming: {
        requestId,
        conversationId: activeId,
        text: "",
        reasoning: "",
        steps: [],
        timeline: [],
        reasoningStartedAt: null,
        reasoningMs: null,
        phase: null,
        reloadOnDone: true,
      },
      error: null,
    }));

    try {
      await api.sendChat(
        activeId,
        trimmed,
        requestId,
        attachments,
        confirmMode,
        message.parentId,
        true,
      );
    } catch (e) {
      set((s) => ({
        streaming:
          s.streaming?.requestId === requestId ? null : s.streaming,
        error: String(e),
      }));
      const id = get().activeId;
      if (id) {
        void get().selectConversation(id).then(() => set({ error: String(e) }));
      }
    }
  },

  startEditing: (messageId, content) => {
    set((s) => {
      const known = s.messages.find((m) => m.id === messageId);
      return {
        editingId: messageId,
        editDrafts:
          s.editDrafts[messageId] !== undefined
            ? s.editDrafts
            : { ...s.editDrafts, [messageId]: content },
        editAttachments:
          s.editAttachments[messageId] !== undefined
            ? s.editAttachments
            : {
                ...s.editAttachments,
                [messageId]: known?.attachments ?? [],
              },
      };
    });
  },

  setEditDraft: (messageId, content) => {
    set((s) => ({
      editDrafts: { ...s.editDrafts, [messageId]: content },
    }));
  },

  setEditAttachments: (messageId, attachments) => {
    set((s) => ({
      editAttachments: { ...s.editAttachments, [messageId]: attachments },
    }));
  },

  cancelEditing: () =>
    set((s) => {
      const editDrafts = { ...s.editDrafts };
      const editAttachments = { ...s.editAttachments };
      if (s.editingId) {
        delete editDrafts[s.editingId];
        delete editAttachments[s.editingId];
      }
      return { editingId: null, editDrafts, editAttachments };
    }),

  switchBranch: async (messageId, direction) => {
    const { activeId } = get();
    if (!activeId) return;
    try {
      const messages = await api.switchBranch(activeId, messageId, direction);
      if (get().activeId === activeId) {
        set({ messages, error: null });
      }
      void get().refreshConversations();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  loadGlobalPrompt: async () => {
    try {
      set({ globalPrompt: await api.getCustomPrompt() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveGlobalPrompt: async (prompt) => {
    try {
      await api.setCustomPrompt(prompt);
      set({ globalPrompt: prompt.trim(), notice: "Prompt saved." });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  saveConversationPrompt: async (prompt) => {
    const { activeId } = get();
    if (!activeId) return;
    const value = prompt.trim();
    try {
      await api.setConversationPrompt(activeId, value);
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === activeId ? { ...c, customPrompt: value || null } : c,
        ),
        notice: "Prompt saved.",
      }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  stopStreaming: async () => {
    const streaming = get().streaming;
    if (!streaming) return;
    try {
      await api.cancelChat(streaming.requestId);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  removeQueued: (id) =>
    set((s) => ({ queue: s.queue.filter((item) => item.id !== id) })),

  clearQueue: () => set({ queue: [] }),

  processQueue: () => {
    const { streaming, activeId, queue } = get();
    if (streaming || !activeId) return;
    const next = queue.find((item) => item.conversationId === activeId);
    if (!next) return;
    set((s) => ({
      queue: s.queue.filter((item) => item.id !== next.id),
    }));
    void get().sendMessage(next.content, next.attachments);
  },

  appendDelta: (requestId, delta) => {
    set((s) => {
      if (s.streaming?.requestId !== requestId) return {};
      const started = s.streaming.reasoningStartedAt;
      return {
        streaming: {
          ...s.streaming,
          text: s.streaming.text + delta,
          timeline: appendTimelineText(s.streaming.timeline, delta),
          reasoningMs:
            s.streaming.reasoningMs ??
            (started != null ? Date.now() - started : null),
        },
      };
    });
  },

  setPhase: (requestId, phase) => {
    set((s) => {
      if (s.streaming?.requestId !== requestId) return {};
      return {
        streaming: { ...s.streaming, phase: phase.trim() ? phase : null },
      };
    });
  },

  appendReasoning: (requestId, delta) => {
    set((s) => {
      if (s.streaming?.requestId !== requestId) return {};
      return {
        streaming: {
          ...s.streaming,
          reasoning: s.streaming.reasoning + delta,
          timeline: appendTimelineReasoning(s.streaming.timeline, delta),
          reasoningStartedAt:
            s.streaming.reasoningStartedAt ?? Date.now(),
        },
      };
    });
  },

  addToolStep: (step) => {
    set((s) => {
      if (!s.streaming) return {};
      const item: ToolStep = {
        kind: "tool",
        name: step.name,
        args: step.arguments,
        output: step.output,
        denied: step.denied,
        durationMs: step.durationMs,
        diff: step.diff,
      };
      return {
        streaming: {
          ...s.streaming,
          steps: [...s.streaming.steps, item],
          timeline: finalizeTimeline([
            ...s.streaming.timeline,
            { kind: "tool", step: item },
          ]),
        },
      };
    });
  },

  setPendingTool: (tool) => set({ pendingTool: tool }),

  confirmPendingTool: async (decision) => {
    const tool = get().pendingTool;
    if (!tool) return;
    set({ pendingTool: null });
    try {
      await api.confirmTool(tool.callId, decision);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  finishStream: (requestId, message, cancelled) => {
    const previous = get().streaming;
    const reload = previous?.requestId === requestId && Boolean(previous.reloadOnDone);
    const targetId = message.conversationId;
    set((s) => {
      if (s.streaming?.requestId !== requestId) return {};
      const append =
        !reload &&
        (message.content.trim().length > 0 || Boolean(message.thinking));
      return {
        streaming: null,
        pendingTool: null,
        messages:
          append && s.activeId === targetId
            ? [...s.messages, message]
            : s.messages,
      };
    });
    void get().refreshConversations();
    if (cancelled) {
      set({ error: null });
    }
    const id = targetId;
    void (async () => {
      if (id) {
        const epoch = ++messagesEpoch;
        try {
          const loaded = await api.listMessages(id);
          if (epoch === messagesEpoch && get().activeId === id) {
            set({ messages: loaded });
          }
        } catch {
          // Keep the locally appended messages if the reload fails.
        }
      }
      get().processQueue();
    })();
  },

  failStream: (requestId, error) => {
    const streaming = get().streaming;
    const reload =
      streaming?.requestId === requestId && Boolean(streaming.reloadOnDone);
    set((s) => ({
      streaming: s.streaming?.requestId === requestId ? null : s.streaming,
      pendingTool:
        s.streaming?.requestId === requestId ? null : s.pendingTool,
      error,
    }));
    void get().refreshConversations();
    // A failed turn must still drain the queue: otherwise queued messages sit
    // in the composer forever with no way to make progress.
    if (streaming?.requestId === requestId && streaming?.conversationId === get().activeId) {
      get().processQueue();
    }
    if (reload) {
      const id = streaming?.conversationId ?? get().activeId;
      if (id) {
        void (async () => {
          const epoch = ++messagesEpoch;
          try {
            const loaded = await api.listMessages(id);
            if (epoch === messagesEpoch && get().activeId === id) {
              set({ messages: loaded });
            }
          } catch {
            // leave messages as they are
          }
          set({ error });
        })();
      }
    }
  },

  saveProvider: async (input) => {
    try {
      await api.saveProvider(input);
    } catch (e) {
      set({ error: String(e) });
    } finally {
      await get().refreshProviders();
    }
  },

  removeProvider: async (id) => {
    try {
      await api.deleteProvider(id);
      const { activeId, conversations } = get();
      const active = conversations.find((c) => c.id === activeId);
      await Promise.all([get().refreshProviders(), get().loadModels()]);
      if (active?.providerId === id && activeId) {
        set({
          conversations: conversations.map((c) =>
            c.id === activeId ? { ...c, providerId: null, model: null } : c,
          ),
        });
      } else {
        await get().refreshConversations();
      }
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setTheme: (theme) => {
    localStorage.setItem("germanium.theme", theme);
    set({ theme });
  },

  setStylePack: (stylePack) => {
    localStorage.setItem("germanium.stylePack", stylePack);
    set({ stylePack });
  },

  setAeroBlur: (value) => {
    const aeroBlur = Math.min(40, Math.max(0, Math.round(value)));
    localStorage.setItem("germanium.aeroBlur", String(aeroBlur));
    set({ aeroBlur });
  },

  setAeroTint: (value) => {
    localStorage.setItem("germanium.aeroTint", value);
    set({ aeroTint: value });
  },

  setCustomTheme: (patch) => {
    set((s) => {
      const customTheme = { ...s.customTheme, ...patch };
      localStorage.setItem("germanium.customTheme", JSON.stringify(customTheme));
      return { customTheme };
    });
  },

  resetCustomTheme: () => {
    const customTheme = { ...DEFAULT_CUSTOM_THEME };
    localStorage.setItem("germanium.customTheme", JSON.stringify(customTheme));
    set({ customTheme });
  },

  setSidebarWidth: (width) => {
    const sidebarWidth = clamp(width, SIDEBAR_MIN, SIDEBAR_MAX);
    localStorage.setItem("germanium.sidebarWidth", String(sidebarWidth));
    set({ sidebarWidth });
  },

  toggleSidebar: () => {
    set((s) => {
      const sidebarCollapsed = !s.sidebarCollapsed;
      localStorage.setItem(
        "germanium.sidebarCollapsed",
        sidebarCollapsed ? "1" : "0",
      );
      return { sidebarCollapsed };
    });
  },

  setContextWidth: (width) => {
    const contextWidth = clamp(width, CONTEXT_MIN, CONTEXT_MAX);
    localStorage.setItem("germanium.contextWidth", String(contextWidth));
    set({ contextWidth });
  },

  setProfileName: (name) => {
    localStorage.setItem("germanium.profileName", name);
    set((s) => ({ profile: { ...s.profile, name } }));
  },

  setProfileAvatar: (avatar) => {
    if (avatar) localStorage.setItem("germanium.profileAvatar", avatar);
    else localStorage.removeItem("germanium.profileAvatar");
    set((s) => ({ profile: { ...s.profile, avatar } }));
  },

  setChatWallpaper: (wallpaper) => {
    if (wallpaper) {
      try {
        localStorage.setItem("germanium.chatWallpaper", wallpaper);
      } catch {
        throw new Error("wallpaper storage full");
      }
    } else {
      localStorage.removeItem("germanium.chatWallpaper");
    }
    set({ chatWallpaper: wallpaper });
  },

  setChatWallpaperFit: (chatWallpaperFit) => {
    localStorage.setItem("germanium.chatWallpaperFit", chatWallpaperFit);
    set({ chatWallpaperFit });
  },

  setUiScale: (scale) => {
    const clamped = UI_SCALES.includes(scale) ? scale : 1;
    localStorage.setItem("germanium.uiScale", String(clamped));
    set({ uiScale: clamped });
  },

  setConfirmMode: (mode) => {
    localStorage.setItem("germanium.confirmMode", mode);
    set({ confirmMode: mode });
  },

  openSettings: (tab = "general") =>
    set({ settingsOpen: true, settingsTab: tab }),
  closeSettings: () => set({ settingsOpen: false }),
  clearError: () => set({ error: null }),
}));

export function useActiveConversation() {
  return useStore((s) =>
    s.conversations.find((c) => c.id === s.activeId) ?? null,
  );
}

export function useChatModels(providerId: string | null) {
  const models = useStore((s) => s.models);
  return useMemo(
    () =>
      providerId
        ? models.filter(
            (m) =>
              m.providerId === providerId &&
              matchesModelType(m, "chat") &&
              m.enabled,
          )
        : [],
    [models, providerId],
  );
}
