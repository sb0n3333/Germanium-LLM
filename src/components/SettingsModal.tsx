import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { open as openFileDialog, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Check,
  Copy,
  Database,
  Gamepad2,
  KeyRound,
  Loader2,
  Music4,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import {
  api,
  type AssistantPreset,
  type KnowledgeBase,
  type KnowledgeSource,
  type McpServerConfig,
  type McpToolInfo,
  type Memory,
  type Model,
  type PluginInfo,
  type Provider,
  type SkillInfo,
} from "../lib/api";
import { APP_NAME, APP_VERSION, DEVELOPER } from "../lib/appInfo";
import { LOCALES, useI18n, type LocaleSetting } from "../lib/i18n";
import {
  matchesModelType,
  modelCategory,
  modelDisplayName,
} from "../lib/modelNames";
import { MODEL_ROLES, findRoleTarget, roleModels } from "../lib/modelRoles";
import { PROVIDER_LOGOS, vendorFromModel } from "../lib/providerLogos";
import {
  PROVIDER_TEMPLATES,
  templateForProvider,
  uniqueProviderName,
  type ProviderTemplate,
} from "../lib/providerTemplates";
import {
  THEME_PRESETS,
  UI_SCALES,
  useStore,
  type ConfirmMode,
  type StylePack,
  type Theme,
  type ThemeColors,
  type WallpaperFit,
} from "../store";
import { VendorLogo } from "./VendorLogo";
import { ModelEditModal } from "./ModelEditModal";
import {
  Button,
  cx,
  Field,
  IconButton,
  Input,
  Modal,
  ModalHeader,
  Select,
  Textarea,
} from "./ui";

export function SettingsModal() {
  const { t } = useI18n();
  const open = useStore((s) => s.settingsOpen);
  const tab = useStore((s) => s.settingsTab);
  const openSettings = useStore((s) => s.openSettings);
  const close = useStore((s) => s.closeSettings);

  const tabs = [
    { id: "general", label: t("settings.general") },
    { id: "providers", label: t("settings.providers") },
    { id: "models", label: t("models.title") },
    { id: "assistants", label: t("assistants.title") },
    { id: "prompts", label: t("prompts.title") },
    { id: "skills", label: t("skills.title") },
    { id: "plugins", label: t("plugins.title") },
    { id: "knowledge", label: t("knowledge.title") },
    { id: "integrations", label: t("settings.integrations") },
    { id: "tools", label: t("settings.tools") },
  ] as const;

  return (
    <Modal open={open} onClose={close}>
      <ModalHeader title={t("settings.title")} onClose={close} />
      <div className="flex min-h-[440px] flex-1 overflow-hidden">
        <nav className="w-[180px] shrink-0 space-y-1 border-r border-[var(--border)] p-2">
          {tabs.map((item) => (
            <button
              key={item.id}
              onClick={() => openSettings(item.id)}
              className={cx(
                "flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] transition-colors",
                tab === item.id
                  ? "bg-[var(--bg-hover)] text-[var(--text)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
              )}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="flex-1 overflow-y-auto p-5">
          {tab === "general" && <GeneralTab />}
          {tab === "providers" && <ProvidersTab />}
          {tab === "models" && <ModelsTab />}
          {tab === "assistants" && <AssistantsTab />}
          {tab === "prompts" && <PromptsTab />}
          {tab === "skills" && <SkillsTab />}
          {tab === "plugins" && <PluginsTab />}
          {tab === "knowledge" && <KnowledgeTab />}
          {tab === "integrations" && <IntegrationsTab />}
          {tab === "tools" && <ToolsTab />}
        </div>
      </div>
    </Modal>
  );
}

async function readAvatarFile(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("could not read the image"));
    reader.readAsDataURL(file);
  });

  const img = new Image();
  img.src = url;
  await img.decode();

  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return url;

  const side = Math.min(img.width, img.height);
  const sx = (img.width - side) / 2;
  const sy = (img.height - side) / 2;
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL("image/png");
}

async function readWallpaperFile(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("could not read the image"));
    reader.readAsDataURL(file);
  });
  if (file.type === "image/gif") return url;

  const img = new Image();
  img.src = url;
  await img.decode();

  const maxSide = 2560;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return url;
  ctx.drawImage(img, 0, 0, width, height);
  const jpeg = canvas.toDataURL("image/jpeg", 0.88);
  return jpeg.length < url.length ? jpeg : url;
}

const WALLPAPER_FITS: WallpaperFit[] = ["fill", "fit", "stretch", "center", "tile"];

function GeneralTab() {
  const { t, setting, setLocale } = useI18n();
  const theme = useStore((s) => s.theme);
  const chatWallpaper = useStore((s) => s.chatWallpaper);
  const chatWallpaperFit = useStore((s) => s.chatWallpaperFit);
  const setChatWallpaper = useStore((s) => s.setChatWallpaper);
  const setChatWallpaperFit = useStore((s) => s.setChatWallpaperFit);
  const wallpaperRef = useRef<HTMLInputElement>(null);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const setTheme = useStore((s) => s.setTheme);
  const stylePack = useStore((s) => s.stylePack);
  const setStylePack = useStore((s) => s.setStylePack);
  const aeroBlur = useStore((s) => s.aeroBlur);
  const setAeroBlur = useStore((s) => s.setAeroBlur);
  const aeroTint = useStore((s) => s.aeroTint);
  const setAeroTint = useStore((s) => s.setAeroTint);
  const uiScale = useStore((s) => s.uiScale);
  const setUiScale = useStore((s) => s.setUiScale);
  const profile = useStore((s) => s.profile);
  const setProfileName = useStore((s) => s.setProfileName);
  const setProfileAvatar = useStore((s) => s.setProfileAvatar);
  const globalPrompt = useStore((s) => s.globalPrompt);
  const saveGlobalPrompt = useStore((s) => s.saveGlobalPrompt);
  const [promptDraft, setPromptDraft] = useState(globalPrompt);
  const [promptMode, setPromptMode] = useState("full");
  const [promptContext, setPromptContext] = useState(true);
  const avatarRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPromptDraft(globalPrompt);
  }, [globalPrompt]);

  useEffect(() => {
    void api
      .getPromptPolicy()
      .then((policy) => {
        setPromptMode(policy.mode);
        setPromptContext(policy.context);
      })
      .catch(() => undefined);
  }, []);

  const themes: { value: Theme; label: string }[] = [
    { value: "dark", label: t("settings.themeDark") },
    { value: "light", label: t("settings.themeLight") },
    { value: "milk", label: t("settings.themeMilk") },
    { value: "system", label: t("settings.themeSystem") },
    { value: "custom", label: t("settings.themeCustom") },
  ];

  const stylePacks: { value: StylePack; label: string }[] = [
    { value: "flat", label: t("settings.styleFlat") },
    { value: "aero", label: t("settings.styleAero") },
    { value: "ios6", label: t("settings.styleIos6") },
    { value: "hybrid-aero", label: t("settings.styleHybridAero") },
    { value: "hybrid-ios", label: t("settings.styleHybridIos") },
  ];

  return (
    <div className="max-w-md space-y-6">
      <div className="space-y-3">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("profile.title")}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("profile.hint")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {profile.avatar ? (
            <img
              src={profile.avatar}
              alt=""
              className="h-12 w-12 rounded-xl object-cover"
            />
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--bg-elev-2)] text-[16px] font-semibold text-[var(--text-muted)]">
              {(profile.name.trim() || t("chat.you")).slice(0, 1).toUpperCase()}
            </div>
          )}
          <input
            ref={avatarRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                setProfileAvatar(await readAvatarFile(file));
              } catch {
                // ignore unreadable files
              }
            }}
          />
          <Button size="sm" onClick={() => avatarRef.current?.click()}>
            {t("profile.chooseAvatar")}
          </Button>
          {profile.avatar && (
            <Button size="sm" onClick={() => setProfileAvatar(null)}>
              {t("common.remove")}
            </Button>
          )}
        </div>

        <Field label={t("profile.nickname")}>
          <Input
            value={profile.name}
            onChange={(e) => setProfileName(e.target.value)}
            placeholder={t("profile.nicknamePlaceholder")}
            maxLength={40}
          />
        </Field>
      </div>

      <Field label={t("settings.language")}>
        <Select
          value={setting}
          onChange={(e) => setLocale(e.target.value as LocaleSetting)}
        >
          {LOCALES.map((l) => (
            <option key={l.value} value={l.value}>
              {l.value === "system" ? t("settings.languageSystem") : l.label}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={t("settings.theme")}>
        <div className="flex flex-wrap gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-1">
          {themes.map((item) => (
            <button
              key={item.value}
              onClick={() => setTheme(item.value)}
              className={cx(
                "rounded-md px-3 py-1.5 text-[13px] transition-colors",
                theme === item.value
                  ? "bg-[var(--bg-elev)] text-[var(--text)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </Field>

      <Field label={t("settings.chatWallpaper")} hint={t("settings.chatWallpaperHint")}>
        <div className="space-y-2">
          <input
            ref={wallpaperRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setWallpaperError(null);
              try {
                const data = await readWallpaperFile(file);
                setChatWallpaper(data);
              } catch {
                setWallpaperError(t("settings.wallpaperError"));
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => wallpaperRef.current?.click()}>
              {t("settings.chooseWallpaper")}
            </Button>
            {chatWallpaper && (
              <Button size="sm" onClick={() => setChatWallpaper(null)}>
                {t("common.remove")}
              </Button>
            )}
            {chatWallpaper && (
              <div
                className="h-9 w-16 shrink-0 rounded-md border border-[var(--border)] bg-cover bg-center"
                style={{ backgroundImage: `url("${chatWallpaper}")` }}
              />
            )}
          </div>
          {chatWallpaper && (
            <Field label={t("settings.wallpaperFit")}>
              <Select
                value={chatWallpaperFit}
                onChange={(e) => setChatWallpaperFit(e.target.value as WallpaperFit)}
              >
                {WALLPAPER_FITS.map((fit) => (
                  <option key={fit} value={fit}>
                    {t(`settings.wallpaperFit.${fit}`)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {wallpaperError && (
            <p className="text-[11.5px] text-[var(--danger)]">{wallpaperError}</p>
          )}
        </div>
      </Field>

      <Field label={t("settings.style")} hint={t("settings.styleHint")}>
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-1">
          {stylePacks.map((item) => (
            <button
              key={item.value}
              onClick={() => setStylePack(item.value)}
              className={cx(
                "rounded-md px-2.5 py-1.5 text-left text-[12px] leading-tight transition-colors",
                stylePack === item.value
                  ? "bg-[var(--bg-elev)] text-[var(--text)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </Field>

      {(stylePack === "aero" || stylePack === "hybrid-aero") && (
        <Field label={t("aero.title")} hint={t("aero.hint")}>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <span className="w-24 shrink-0">{t("aero.blur")}</span>
              <input
                type="range"
                min={0}
                max={40}
                value={aeroBlur}
                onChange={(e) => setAeroBlur(Number(e.target.value))}
                className="flex-1 accent-[var(--accent)]"
              />
              <span className="w-10 shrink-0 text-right font-mono">{aeroBlur}px</span>
            </label>
            <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <span className="w-24 shrink-0">{t("aero.tint")}</span>
              <input
                type="color"
                value={aeroTint}
                onChange={(e) => setAeroTint(e.target.value)}
                className="h-7 w-12 cursor-pointer rounded border border-[var(--border)] bg-transparent"
              />
              <span className="font-mono text-[11px]">{aeroTint}</span>
            </label>
          </div>
        </Field>
      )}

      {theme === "custom" && <ThemeEditor />}

      <Field label={t("settings.scale")}>
        <Select
          value={String(uiScale)}
          onChange={(e) => setUiScale(Number(e.target.value))}
        >
          {UI_SCALES.map((scale) => (
            <option key={scale} value={String(scale)}>
              {Math.round(scale * 100)}%
            </option>
          ))}
        </Select>
      </Field>

      <div className="space-y-2 border-t border-[var(--border)] pt-4">
        <Field label={t("settings.customPrompt")}>
          <Textarea
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            rows={5}
            placeholder={t("settings.customPromptPlaceholder")}
          />
        </Field>
        <p className="text-[11.5px] leading-relaxed text-[var(--text-faint)]">
          {t("settings.customPromptHint")}
        </p>
        <Field label={t("prompt.mode")}>
          <Select
            value={promptMode}
            onChange={(e) => {
              const value = e.target.value;
              setPromptMode(value);
              void api.setPromptPolicy(value, promptContext);
            }}
          >
            <option value="full">{t("prompt.modeFull")}</option>
            <option value="noBase">{t("prompt.modeNoBase")}</option>
            <option value="custom">{t("prompt.modeCustom")}</option>
          </Select>
        </Field>
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={promptContext}
            onChange={(e) => {
              setPromptContext(e.target.checked);
              void api.setPromptPolicy(promptMode, e.target.checked);
            }}
            className="h-3.5 w-3.5 accent-[var(--accent)]"
          />
          {t("prompt.includeContext")}
        </label>
        <p className="text-[11.5px] leading-relaxed text-[var(--text-faint)]">
          {t("prompt.modeHint")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            onClick={() => void saveGlobalPrompt(promptDraft)}
            disabled={promptDraft.trim() === globalPrompt.trim()}
          >
            {t("common.save")}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setPromptDraft("");
              void saveGlobalPrompt("");
            }}
            disabled={!globalPrompt}
          >
            {t("settings.resetPrompt")}
          </Button>
        </div>
      </div>

      <DataSection />

      <div className="border-t border-[var(--border)] pt-4 text-[12px] leading-relaxed text-[var(--text-faint)]">
        <p>{t("settings.dataHint")}</p>
        <div className="mt-4 space-y-1">
          <div className="flex justify-between gap-4">
            <span>{t("settings.about")}</span>
            <span className="text-[var(--text-muted)]">
              {APP_NAME} {APP_VERSION}
            </span>
          </div>
          <div className="flex justify-between gap-4">
            <span>{t("settings.developer")}</span>
            <span className="text-[var(--text-muted)]">{DEVELOPER}</span>
          </div>
          <div>
            {t("settings.alpha")} · {t("settings.aiAssist")}
          </div>
        </div>
      </div>
    </div>
  );
}

function DataSection() {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const conversations = useStore((s) => s.conversations);
  const refreshConversations = useStore((s) => s.refreshConversations);
  const selectConversation = useStore((s) => s.selectConversation);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const active = conversations.find((c) => c.id === activeId) ?? null;
  const safeName = (active?.title ?? "germanium-chat")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .slice(0, 60);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setStatus(null);
    try {
      await task();
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  };

  const exportChat = (format: "markdown" | "json") =>
    run(async () => {
      if (!active) return;
      const content = await api.exportConversation(active.id, format);
      const path = await saveFileDialog({
        defaultPath: `${safeName}.${format === "json" ? "json" : "md"}`,
        filters: [
          format === "json"
            ? { name: "JSON", extensions: ["json"] }
            : { name: "Markdown", extensions: ["md", "markdown"] },
        ],
      });
      if (!path) return;
      await api.writeTextFile(path, content);
      setStatus(t("data.exported"));
    });

  const importChat = () =>
    run(async () => {
      const path = await openFileDialog({
        multiple: false,
        filters: [
          { name: "Chat export", extensions: ["json", "md", "markdown"] },
          { name: "JSON", extensions: ["json"] },
          { name: "Markdown", extensions: ["md", "markdown"] },
        ],
      });
      if (typeof path !== "string") return;
      const raw = await api.readTextFile(path);
      const conv = await api.importConversation(raw);
      await refreshConversations();
      await selectConversation(conv.id);
      setStatus(t("data.imported"));
    });

  const backup = () =>
    run(async () => {
      const path = await saveFileDialog({
        defaultPath: `germanium-backup-${new Date().toISOString().slice(0, 10)}.db`,
        filters: [{ name: "SQLite", extensions: ["db", "sqlite", "sqlite3"] }],
      });
      if (!path) return;
      await api.backupDatabase(path);
      setStatus(t("data.backedUp"));
    });

  const restore = () =>
    run(async () => {
      const path = await openFileDialog({
        multiple: false,
        filters: [{ name: "SQLite", extensions: ["db", "sqlite", "sqlite3"] }],
      });
      if (typeof path !== "string") return;
      if (!window.confirm(t("data.restoreConfirm"))) return;
      await api.stageDatabaseRestore(path);
      setStatus(t("data.restoreStaged"));
      await api.restartApp();
    });

  return (
    <div className="space-y-3 border-t border-[var(--border)] pt-4">
      <div>
        <h3 className="text-[13.5px] font-medium">{t("data.title")}</h3>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
          {t("data.hint")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => void exportChat("markdown")}
          disabled={busy || !active}
        >
          {t("data.exportMarkdown")}
        </Button>
        <Button
          size="sm"
          onClick={() => void exportChat("json")}
          disabled={busy || !active}
        >
          {t("data.exportJson")}
        </Button>
        <Button size="sm" onClick={() => void importChat()} disabled={busy}>
          {t("data.import")}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void backup()} disabled={busy}>
          {t("data.backup")}
        </Button>
        <Button
          size="sm"
          variant="danger"
          onClick={() => void restore()}
          disabled={busy}
        >
          {t("data.restore")}
        </Button>
      </div>
      {status && (
        <p className="break-words text-[11.5px] text-[var(--text-muted)]">
          {status}
        </p>
      )}
    </div>
  );
}

type PresetTools = {
  webSearch: boolean;
  sandbox: boolean;
  mcp: boolean;
  readUrl: boolean;
  host: boolean;
  memory: boolean;
  gui: boolean;
  skills: boolean;
};

const PRESET_TOOL_KEYS: (keyof PresetTools)[] = [
  "webSearch",
  "sandbox",
  "mcp",
  "readUrl",
  "host",
  "memory",
  "gui",
  "skills",
];

function parsePresetTools(raw: string | null): PresetTools {
  const defaults: PresetTools = {
    webSearch: true,
    sandbox: true,
    mcp: true,
    readUrl: true,
    host: true,
    memory: false,
    gui: false,
    skills: true,
  };
  if (!raw) return defaults;
  try {
    const value = JSON.parse(raw) as Partial<PresetTools>;
    return {
      webSearch: value.webSearch ?? defaults.webSearch,
      sandbox: value.sandbox ?? defaults.sandbox,
      mcp: value.mcp ?? defaults.mcp,
      readUrl: value.readUrl ?? defaults.readUrl,
      host: value.host ?? defaults.host,
      memory: value.memory ?? defaults.memory,
      gui: value.gui ?? defaults.gui,
      skills: value.skills ?? defaults.skills,
    };
  } catch {
    return defaults;
  }
}

function AssistantsTab() {
  const { t } = useI18n();
  const assistants = useStore((s) => s.assistants);
  const deleteAssistant = useStore((s) => s.deleteAssistant);
  const setDefaultAssistant = useStore((s) => s.setDefaultAssistant);
  const [editing, setEditing] = useState<AssistantPreset | "new" | null>(null);

  if (editing) {
    return (
      <AssistantEditor
        preset={editing === "new" ? null : editing}
        onClose={() => setEditing(null)}
      />
    );
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("assistants.title")}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("assistants.hint")}
          </p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setEditing("new")}>
          <Plus size={14} />
          {t("assistants.new")}
        </Button>
      </div>

      <div className="space-y-2">
        {assistants.map((preset) => (
          <div
            key={preset.id}
            className="flex items-start gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-3"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-elev)] text-[14px]">
              {preset.avatar || preset.name.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-medium">
                  {preset.name}
                </span>
                {preset.isDefault && (
                  <span className="rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--text-faint)]">
                    {t("assistants.default")}
                  </span>
                )}
              </div>
              <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                {preset.description || preset.systemPrompt || t("assistants.noPrompt")}
              </p>
              <p className="mt-1 font-mono text-[10.5px] text-[var(--text-faint)]">
                {preset.model ||
                  (preset.providerId ? preset.providerId : t("assistants.inherit"))}
                {preset.temperature != null
                  ? ` · temp ${preset.temperature}`
                  : ""}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-1">
              {!preset.isDefault && (
                <Button
                  size="sm"
                  onClick={() => void setDefaultAssistant(preset.id)}
                >
                  {t("assistants.makeDefault")}
                </Button>
              )}
              <Button size="sm" onClick={() => setEditing(preset)}>
                {t("common.edit")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  if (window.confirm(`${t("assistants.delete")}?`)) {
                    void deleteAssistant(preset.id);
                  }
                }}
              >
                <Trash2 size={13} />
              </Button>
            </div>
          </div>
        ))}
        {assistants.length === 0 && (
          <p className="rounded-lg border border-dashed border-[var(--border)] p-6 text-center text-[12px] text-[var(--text-faint)]">
            {t("assistants.empty")}
          </p>
        )}
      </div>
    </div>
  );
}

function AssistantEditor({
  preset,
  onClose,
}: {
  preset: AssistantPreset | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const saveAssistant = useStore((s) => s.saveAssistant);

  const [name, setName] = useState(preset?.name ?? "");
  const [description, setDescription] = useState(preset?.description ?? "");
  const [avatar, setAvatar] = useState(preset?.avatar ?? "");
  const [systemPrompt, setSystemPrompt] = useState(preset?.systemPrompt ?? "");
  const [providerId, setProviderId] = useState(preset?.providerId ?? "");
  const [model, setModel] = useState(preset?.model ?? "");
  const [temperature, setTemperature] = useState(
    preset?.temperature != null ? String(preset.temperature) : "",
  );
  const [reasoning, setReasoning] = useState(preset?.reasoningEffort ?? "");
  const [tools, setTools] = useState<PresetTools>(
    parsePresetTools(preset?.toolsJson ?? null),
  );
  const [knowledgeBaseId, setKnowledgeBaseId] = useState(
    preset?.knowledgeBaseId ?? "",
  );
  const [bases, setBases] = useState<KnowledgeBase[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api
      .listKnowledgeBases()
      .then(setBases)
      .catch(() => undefined);
  }, []);

  const chatModels = useMemo(
    () =>
      models.filter(
        (item) =>
          item.enabled &&
          matchesModelType(item, "chat") &&
          (!providerId || item.providerId === providerId),
      ),
    [models, providerId],
  );

  const save = async () => {
    if (!name.trim()) {
      setError(t("assistants.nameRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    const parsedTemperature = temperature.trim()
      ? Number(temperature.replace(",", "."))
      : null;
    if (parsedTemperature != null && Number.isNaN(parsedTemperature)) {
      setError(t("assistants.temperatureInvalid"));
      setBusy(false);
      return;
    }
    const saved = await saveAssistant({
      id: preset?.id ?? null,
      name: name.trim(),
      description: description.trim(),
      avatar: avatar.trim() || null,
      systemPrompt,
      providerId: providerId || null,
      model: model || null,
      temperature:
        parsedTemperature == null
          ? null
          : Math.min(2, Math.max(0, parsedTemperature)),
      reasoningEffort: reasoning || null,
      toolsJson: JSON.stringify(tools),
      knowledgeBaseId: knowledgeBaseId || null,
    });
    setBusy(false);
    if (saved) onClose();
  };

  return (
    <div className="max-w-xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[13.5px] font-medium">
          {preset ? t("assistants.edit") : t("assistants.new")}
        </h3>
        <Button size="sm" onClick={onClose}>
          {t("common.back")}
        </Button>
      </div>

      <div className="grid grid-cols-[1fr_90px] gap-2">
        <Field label={t("assistants.name")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t("assistants.avatar")}>
          <Input
            value={avatar}
            onChange={(e) => setAvatar(e.target.value)}
            placeholder="✦"
            maxLength={4}
          />
        </Field>
      </div>

      <Field label={t("assistants.description")}>
        <Input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>

      <Field label={t("assistants.systemPrompt")}>
        <Textarea
          rows={6}
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          placeholder={t("assistants.systemPromptPlaceholder")}
        />
      </Field>

      <div className="grid grid-cols-2 gap-2">
        <Field label={t("assistants.provider")}>
          <Select
            value={providerId}
            onChange={(e) => {
              setProviderId(e.target.value);
              setModel("");
            }}
            className="w-full"
          >
            <option value="">{t("assistants.inherit")}</option>
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("assistants.model")}>
          <Select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full"
          >
            <option value="">{t("assistants.inherit")}</option>
            {chatModels.map((item) => (
              <option key={item.id} value={item.modelId}>
                {modelDisplayName(item.modelId)}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field
          label={t("assistants.temperature")}
          hint={t("assistants.temperatureHint")}
        >
          <Input
            value={temperature}
            onChange={(e) => setTemperature(e.target.value)}
            placeholder="0.7"
            inputMode="decimal"
          />
        </Field>
        <Field label={t("assistants.reasoning")}>
          <Select
            value={reasoning}
            onChange={(e) => setReasoning(e.target.value)}
            className="w-full"
          >
            <option value="">{t("assistants.inherit")}</option>
            <option value="minimal">minimal</option>
            <option value="low">low</option>
            <option value="medium">medium</option>
            <option value="high">high</option>
          </Select>
        </Field>
      </div>

      <Field label={t("assistants.knowledge")}>
        <Select
          value={knowledgeBaseId}
          onChange={(e) => setKnowledgeBaseId(e.target.value)}
          className="w-full"
        >
          <option value="">{t("assistants.inherit")}</option>
          {bases.map((base) => (
            <option key={base.id} value={base.id}>
              {base.name}
            </option>
          ))}
        </Select>
      </Field>

      <div>
        <p className="mb-1.5 text-[12.5px] font-medium text-[var(--text-muted)]">
          {t("assistants.tools")}
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          {PRESET_TOOL_KEYS.map((key) => (
            <label
              key={key}
              className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]"
            >
              <input
                type="checkbox"
                checked={tools[key]}
                onChange={(e) =>
                  setTools((previous) => ({
                    ...previous,
                    [key]: e.target.checked,
                  }))
                }
                className="h-4 w-4 accent-[var(--accent)]"
              />
              {t(`tools.${key}`)}
            </label>
          ))}
        </div>
      </div>

      {error && <p className="text-[12px] text-[var(--danger)]">{error}</p>}

      <div className="flex gap-2">
        <Button variant="primary" onClick={() => void save()} disabled={busy}>
          {t("common.save")}
        </Button>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

function SkillsTab() {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    try {
      setSkills(await api.listSkills(activeId));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    void reload();
    setOpenId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const openFolder = async (source: string) => {
    setBusy(true);
    try {
      await api.openSkillsFolder(source, activeId);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const preview = async (skill: SkillInfo) => {
    if (openId === skill.id) {
      setOpenId(null);
      return;
    }
    try {
      setContent(await api.readSkill(skill.id, activeId));
      setOpenId(skill.id);
    } catch (e) {
      setError(String(e));
    }
  };

  const remove = async (skill: SkillInfo) => {
    setBusy(true);
    try {
      await api.deleteSkill(skill.id, skill.source, activeId);
      if (openId === skill.id) setOpenId(null);
      await reload();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <h3 className="text-[13.5px] font-medium">{t("skills.title")}</h3>
        <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
          {t("skills.hint")}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void openFolder("global")} disabled={busy}>
          {t("skills.openGlobal")}
        </Button>
        <Button onClick={() => void openFolder("project")} disabled={busy}>
          {t("skills.openProject")}
        </Button>
        <Button onClick={() => void reload()} disabled={busy}>
          <RefreshCw size={14} /> {t("skills.refresh")}
        </Button>
      </div>

      {error && <p className="text-[12px] text-[var(--danger)]">{error}</p>}

      {skills.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-4 text-[12px] text-[var(--text-faint)]">
          {t("skills.empty")}
        </p>
      ) : (
        <div className="space-y-1.5">
          {skills.map((skill) => (
            <div
              key={`${skill.source}:${skill.id}`}
              className="rounded-lg border border-[var(--border)] px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void preview(skill)}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="text-[13px] text-[var(--text)]">
                    {skill.name}
                  </span>
                  <span className="ml-2 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] text-[var(--text-faint)]">
                    {skill.source === "project"
                      ? t("skills.project")
                      : t("skills.global")}
                  </span>
                  <p className="mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]">
                    {skill.description || skill.id}
                  </p>
                </button>
                <IconButton
                  onClick={() => void remove(skill)}
                  title={t("common.delete")}
                  disabled={busy}
                >
                  <Trash2 size={14} />
                </IconButton>
              </div>
              <p className="mt-1 truncate text-[10.5px] text-[var(--text-faint)]">
                {skill.path}
              </p>
              {openId === skill.id && (
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--code-bg)] p-2 font-mono text-[11px] text-[var(--text-muted)]">
                  {content}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PluginsTab() {
  const { t } = useI18n();
  const activeId = useStore((s) => s.activeId);
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    try {
      setPlugins(await api.listPlugins(activeId));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const openFolder = async (source: string) => {
    setBusy(true);
    try {
      await api.openPluginsFolder(source, activeId);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (plugin: PluginInfo, enabled: boolean) => {
    setBusy(true);
    try {
      setPlugins(await api.setPluginEnabled(plugin.id, enabled, activeId));
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <h3 className="text-[13.5px] font-medium">{t("plugins.title")}</h3>
        <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
          {t("plugins.hint")}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void openFolder("global")} disabled={busy}>
          {t("plugins.openGlobal")}
        </Button>
        <Button onClick={() => void openFolder("project")} disabled={busy}>
          {t("plugins.openProject")}
        </Button>
        <Button onClick={() => void reload()} disabled={busy}>
          <RefreshCw size={14} /> {t("skills.refresh")}
        </Button>
      </div>

      {error && <p className="text-[12px] text-[var(--danger)]">{error}</p>}

      {plugins.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-4 text-[12px] text-[var(--text-faint)]">
          {t("plugins.empty")}
        </p>
      ) : (
        <div className="space-y-1.5">
          {plugins.map((plugin) => (
            <label
              key={`${plugin.source}:${plugin.id}`}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--border)] px-3 py-2"
            >
              <input
                type="checkbox"
                checked={plugin.enabled}
                onChange={(event) => void toggle(plugin, event.target.checked)}
                disabled={busy}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span className="min-w-0 flex-1">
                <span className="text-[13px] text-[var(--text)]">
                  {plugin.name}
                </span>
                {plugin.version && (
                  <span className="ml-1.5 text-[11px] text-[var(--text-faint)]">
                    v{plugin.version}
                  </span>
                )}
                <span className="ml-2 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] text-[var(--text-faint)]">
                  {plugin.source === "project"
                    ? t("skills.project")
                    : t("skills.global")}
                </span>
                <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                  {plugin.description || plugin.id}
                </p>
                <p className="mt-0.5 truncate text-[10.5px] text-[var(--text-faint)]">
                  {plugin.path}
                </p>
              </span>
              <span className="shrink-0 text-[10.5px] text-[var(--text-faint)]">
                {t("plugins.serverCount", { count: plugin.servers })}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function PromptsTab() {
  const { t } = useI18n();
  const templates = useStore((s) => s.promptTemplates);
  const savePromptTemplate = useStore((s) => s.savePromptTemplate);
  const deletePromptTemplate = useStore((s) => s.deletePromptTemplate);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const startNew = () => {
    setEditingId("new");
    setTitle("");
    setBody("");
  };

  const startEdit = (id: string) => {
    const template = templates.find((item) => item.id === id);
    if (!template) return;
    setEditingId(id);
    setTitle(template.title);
    setBody(template.body);
  };

  const save = async () => {
    if (!title.trim() || !body.trim()) return;
    setBusy(true);
    const saved = await savePromptTemplate({
      id: editingId === "new" ? null : editingId,
      title: title.trim(),
      body,
    });
    setBusy(false);
    if (saved) setEditingId(null);
  };

  if (editingId) {
    return (
      <div className="max-w-xl space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[13.5px] font-medium">
            {editingId === "new" ? t("prompts.new") : t("prompts.edit")}
          </h3>
          <Button size="sm" onClick={() => setEditingId(null)}>
            {t("common.back")}
          </Button>
        </div>
        <Field label={t("prompts.name")}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label={t("prompts.body")}>
          <Textarea
            rows={10}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t("prompts.bodyPlaceholder")}
          />
        </Field>
        <div className="flex gap-2">
          <Button
            variant="primary"
            onClick={() => void save()}
            disabled={busy || !title.trim() || !body.trim()}
          >
            {t("common.save")}
          </Button>
          <Button onClick={() => setEditingId(null)}>{t("common.cancel")}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("prompts.title")}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("prompts.hint")}
          </p>
        </div>
        <Button size="sm" variant="primary" onClick={startNew}>
          <Plus size={14} />
          {t("prompts.new")}
        </Button>
      </div>
      <div className="space-y-2">
        {templates.map((template) => (
          <div
            key={template.id}
            className="flex items-start gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-3"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-medium">
                {template.title}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                {template.body}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button size="sm" onClick={() => startEdit(template.id)}>
                {t("common.edit")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  if (window.confirm(`${t("prompts.delete")}?`)) {
                    void deletePromptTemplate(template.id);
                  }
                }}
              >
                <Trash2 size={13} />
              </Button>
            </div>
          </div>
        ))}
        {templates.length === 0 && (
          <p className="rounded-lg border border-dashed border-[var(--border)] p-6 text-center text-[12px] text-[var(--text-faint)]">
            {t("prompts.empty")}
          </p>
        )}
      </div>
    </div>
  );
}

function withAlpha(hex: string, alpha: number) {
  const raw = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return hex;
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const THEME_TOKENS: { key: keyof ThemeColors; labelKey: string }[] = [
  { key: "bg", labelKey: "theme.bg" },
  { key: "sidebar", labelKey: "theme.sidebar" },
  { key: "elev", labelKey: "theme.panel" },
  { key: "elev2", labelKey: "theme.panelAlt" },
  { key: "hover", labelKey: "theme.hover" },
  { key: "border", labelKey: "theme.border" },
  { key: "borderStrong", labelKey: "theme.borderStrong" },
  { key: "text", labelKey: "theme.text" },
  { key: "textMuted", labelKey: "theme.textMuted" },
  { key: "textFaint", labelKey: "theme.textFaint" },
  { key: "accent", labelKey: "theme.accent" },
  { key: "accentText", labelKey: "theme.accentText" },
  { key: "bubbleUser", labelKey: "theme.bubble" },
  { key: "codeBg", labelKey: "theme.code" },
];

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-2 py-1.5 text-[11.5px] text-[var(--text-muted)]">
      <span className="min-w-0 truncate">{label}</span>
      <span className="flex shrink-0 items-center gap-1.5">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-6 w-8 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0"
        />
        <span className="w-[62px] font-mono text-[10.5px] text-[var(--text-faint)]">
          {value}
        </span>
      </span>
    </label>
  );
}

function ThemeEditor() {
  const { t } = useI18n();
  const customTheme = useStore((s) => s.customTheme);
  const setCustomTheme = useStore((s) => s.setCustomTheme);
  const resetCustomTheme = useStore((s) => s.resetCustomTheme);
  const [mode, setMode] = useState<"simple" | "full">("simple");

  const setAccent = (accent: string) =>
    setCustomTheme({ accent, accentSoft: withAlpha(accent, 0.18) });

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elev-2)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium">
          {t("settings.customTheme")}
        </span>
        <div className="flex rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] p-0.5">
          {(["simple", "full"] as const).map((value) => (
            <button
              key={value}
              onClick={() => setMode(value)}
              className={cx(
                "rounded-md px-2.5 py-1 text-[11.5px] transition-colors",
                mode === value
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--text-faint)] hover:text-[var(--text)]",
              )}
            >
              {t(value === "simple" ? "settings.simple" : "settings.full")}
            </button>
          ))}
        </div>
      </div>

      {mode === "simple" ? (
        <div className="space-y-3">
          <Field label={t("settings.basePreset")}>
            <Select
              value=""
              onChange={(e) => {
                const preset = e.target.value as keyof typeof THEME_PRESETS;
                if (preset && THEME_PRESETS[preset]) {
                  setCustomTheme({ ...THEME_PRESETS[preset] });
                }
              }}
            >
              <option value="">—</option>
              <option value="milk">Milk</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </Select>
          </Field>
          <ColorField
            label={t("settings.accent")}
            value={customTheme.accent}
            onChange={setAccent}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {THEME_TOKENS.map(({ key, labelKey }) => (
            <ColorField
              key={key}
              label={t(labelKey)}
              value={customTheme[key]}
              onChange={(value) =>
                key === "accent"
                  ? setAccent(value)
                  : setCustomTheme({ [key]: value })
              }
            />
          ))}
        </div>
      )}

      <div className="flex justify-end">
        <Button size="sm" onClick={resetCustomTheme}>
          {t("settings.resetTheme")}
        </Button>
      </div>
    </div>
  );
}

function parseHeaderLines(raw: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index <= 0) continue;
    const name = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (name) headers[name] = value;
  }
  return headers;
}

function MemoryRow({
  memory,
  onSaved,
  onDeleted,
}: {
  memory: Memory;
  onSaved: (memory: Memory) => void;
  onDeleted: (id: string) => void;
}) {
  const { t } = useI18n();
  const [content, setContent] = useState(memory.content);
  const [tags, setTags] = useState(memory.tags.join(", "));
  const [pinned, setPinned] = useState(memory.pinned);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setContent(memory.content);
    setTags(memory.tags.join(", "));
    setPinned(memory.pinned);
  }, [memory]);

  const save = async () => {
    if (!content.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateMemory(
        memory.id,
        content.trim(),
        tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
        pinned,
      );
      if (updated) onSaved(updated);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteMemory(memory.id);
      onDeleted(memory.id);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-[var(--border)] px-3 py-2">
      <Textarea
        rows={2}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        className="text-[12px]"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder={t("memory.tagsPlaceholder")}
          className="h-8 flex-1 text-[11.5px]"
          spellCheck={false}
        />
        <label className="flex shrink-0 items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={pinned}
            onChange={(e) => setPinned(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          {t("memory.pin")}
        </label>
        <Button size="sm" onClick={() => void save()} disabled={busy || !content.trim()}>
          {t("common.save")}
        </Button>
        <Button
          size="sm"
          variant="danger"
          onClick={() => void remove()}
          disabled={busy}
        >
          {t("memory.delete")}
        </Button>
      </div>
      {error && (
        <p className="break-words text-[11px] text-[var(--danger)]">{error}</p>
      )}
    </div>
  );
}

function ToolsTab() {
  const { t } = useI18n();
  const confirmMode = useStore((s) => s.confirmMode);
  const setConfirmMode = useStore((s) => s.setConfirmMode);
  const toolSettings = useStore((s) => s.toolSettings);
  const saveToolSettings = useStore((s) => s.saveToolSettings);
  const toolMode = useStore((s) => s.toolMode);
  const setToolMode = useStore((s) => s.setToolMode);
  const searchConfig = useStore((s) => s.searchConfig);
  const saveSearchConfig = useStore((s) => s.saveSearchConfig);
  const sandboxConfig = useStore((s) => s.sandboxConfig);
  const saveSandboxConfig = useStore((s) => s.saveSandboxConfig);
  const hostConfig = useStore((s) => s.hostConfig);
  const saveHostConfig = useStore((s) => s.saveHostConfig);
  const mcpServers = useStore((s) => s.mcpServers);
  const saveMcpServers = useStore((s) => s.saveMcpServers);

  const [provider, setProvider] = useState(searchConfig.provider);
  const [searchKey, setSearchKey] = useState("");
  const [searxngUrl, setSearxngUrl] = useState(searchConfig.searxngUrl);
  const [yandexFolder, setYandexFolder] = useState(searchConfig.folderId);
  const [busy, setBusy] = useState<"idle" | "saving" | "testing">("idle");
  const [testText, setTestText] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [sandboxEnabled, setSandboxEnabled] = useState(sandboxConfig.enabled);
  const [sandboxDistro, setSandboxDistro] = useState(sandboxConfig.distro);
  const [sandboxWorkspace, setSandboxWorkspace] = useState(
    sandboxConfig.workspace,
  );
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [sandboxResult, setSandboxResult] = useState<string | null>(null);

  const [hostEnabled, setHostEnabled] = useState(hostConfig.enabled);
  const [hostFolders, setHostFolders] = useState<string[]>(hostConfig.folders);
  const [hostFolderDraft, setHostFolderDraft] = useState("");
  const [hostBusy, setHostBusy] = useState(false);
  const [hostResult, setHostResult] = useState<string | null>(null);

  const [memories, setMemories] = useState<Memory[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memoryTags, setMemoryTags] = useState("");
  const [memoryPinned, setMemoryPinned] = useState(false);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryResult, setMemoryResult] = useState<string | null>(null);

  const [mcpDraft, setMcpDraft] = useState({
    name: "",
    transport: "stdio" as McpServerConfig["transport"],
    url: "",
    headers: "",
    command: "",
    args: "",
  });
  const [mcpBusy, setMcpBusy] = useState<string | null>(null);
  const [mcpMessage, setMcpMessage] = useState<string | null>(null);
  const [mcpTools, setMcpTools] = useState<Record<string, McpToolInfo[]>>({});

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

  const toggleGlobalTool = (key: keyof typeof global, value: boolean) => {
    const next = { ...global, [key]: value };
    void saveToolSettings(next);
  };

  useEffect(() => {
    setProvider(searchConfig.provider);
    setSearxngUrl(searchConfig.searxngUrl);
    setYandexFolder(searchConfig.folderId);
  }, [searchConfig.provider, searchConfig.searxngUrl, searchConfig.folderId]);

  useEffect(() => {
    setSandboxEnabled(sandboxConfig.enabled);
    setSandboxDistro(sandboxConfig.distro);
    setSandboxWorkspace(sandboxConfig.workspace);
  }, [
    sandboxConfig.enabled,
    sandboxConfig.distro,
    sandboxConfig.workspace,
  ]);

  useEffect(() => {
    setHostEnabled(hostConfig.enabled);
    setHostFolders(hostConfig.folders);
  }, [hostConfig.enabled, hostConfig.folders]);

  const addHostFolder = () => {
    const value = hostFolderDraft.trim().replace(/^"|"$/g, "");
    if (!value) return;
    if (!hostFolders.some((folder) => folder.toLowerCase() === value.toLowerCase())) {
      setHostFolders([...hostFolders, value]);
    }
    setHostFolderDraft("");
  };

  const runHostTest = async () => {
    setHostBusy(true);
    setHostResult(null);
    try {
      await saveHostConfig(hostEnabled, hostFolders);
      setHostResult(await api.testHostConfig());
    } catch (e) {
      setHostResult(String(e));
    } finally {
      setHostBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void api
      .listMemories()
      .then((items) => {
        if (!cancelled) setMemories(items);
      })
      .catch(() => {
        // memory may be empty or unavailable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const parseTags = (value: string) =>
    value
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);

  const addMemoryEntry = async () => {
    const content = memoryDraft.trim();
    if (!content) return;
    setMemoryBusy(true);
    setMemoryResult(null);
    try {
      const saved = await api.addMemory(
        content,
        parseTags(memoryTags),
        memoryPinned,
      );
      setMemories((items) => [saved, ...items]);
      setMemoryDraft("");
      setMemoryTags("");
      setMemoryPinned(false);
      setMemoryResult(t("memory.saved"));
    } catch (e) {
      setMemoryResult(String(e));
    } finally {
      setMemoryBusy(false);
    }
  };

  const clearAllMemories = async () => {
    if (!window.confirm(t("memory.clearConfirm"))) return;
    setMemoryBusy(true);
    setMemoryResult(null);
    try {
      await api.clearMemories();
      setMemories([]);
      setMemoryResult(t("memory.cleared"));
    } catch (e) {
      setMemoryResult(String(e));
    } finally {
      setMemoryBusy(false);
    }
  };

  const runSandboxTest = async () => {
    setSandboxBusy(true);
    setSandboxResult(null);
    try {
      await saveSandboxConfig(
        sandboxEnabled,
        sandboxDistro,
        sandboxWorkspace,
      );
      setSandboxResult(await api.testSandbox());
    } catch (e) {
      setSandboxResult(String(e));
    } finally {
      setSandboxBusy(false);
    }
  };

  const addMcpServer = async () => {
    const transport = mcpDraft.transport;
    const remote = transport !== "stdio";
    const command = mcpDraft.command.trim();
    const url = mcpDraft.url.trim();
    if (remote ? !url : !command) return;
    const args = mcpDraft.args.trim()
      ? mcpDraft.args.trim().split(/\s+/)
      : [];
    const server: McpServerConfig = {
      id: crypto.randomUUID(),
      name: mcpDraft.name.trim() || (remote ? url : command),
      transport,
      url: remote ? url : "",
      headers: parseHeaderLines(mcpDraft.headers),
      command: remote ? "" : command,
      args: remote ? [] : args,
      env: {},
      enabled: true,
      disabledTools: [],
    };
    setMcpMessage(null);
    await saveMcpServers([...mcpServers, server]);
    setMcpDraft({
      name: "",
      transport: "stdio",
      url: "",
      headers: "",
      command: "",
      args: "",
    });
  };

  const toggleMcpServer = async (id: string) => {
    await saveMcpServers(
      mcpServers.map((server) =>
        server.id === id
          ? { ...server, enabled: !server.enabled }
          : server,
      ),
    );
  };

  const removeMcpServer = async (id: string) => {
    await saveMcpServers(mcpServers.filter((server) => server.id !== id));
  };

  const runMcpTest = async (server: McpServerConfig) => {
    setMcpBusy(server.id);
    setMcpMessage(null);
    try {
      const result = await api.testMcpServer(server);
      setMcpTools((previous) => ({ ...previous, [server.id]: result.tools }));
      const names = result.tools.map((tool) => tool.name).join(", ");
      setMcpMessage(
        `${server.name}: ${result.tools.length} ${
          result.tools.length === 1 ? "tool" : "tools"
        }${names ? ` (${names})` : ""}`,
      );
    } catch (e) {
      setMcpMessage(`${server.name}: ${String(e)}`);
    } finally {
      setMcpBusy(null);
    }
  };

  const toggleMcpTool = async (
    server: McpServerConfig,
    exposedName: string,
  ) => {
    const disabled = server.disabledTools.includes(exposedName)
      ? server.disabledTools.filter((name) => name !== exposedName)
      : [...server.disabledTools, exposedName];
    await saveMcpServers(
      mcpServers.map((item) =>
        item.id === server.id ? { ...item, disabledTools: disabled } : item,
      ),
    );
  };

  const setAllMcpTools = async (server: McpServerConfig, enabled: boolean) => {
    const tools = mcpTools[server.id] ?? [];
    const disabled = enabled ? [] : tools.map((tool) => tool.exposedName);
    await saveMcpServers(
      mcpServers.map((item) =>
        item.id === server.id ? { ...item, disabledTools: disabled } : item,
      ),
    );
  };

  const keyless =
    provider === "duckduckgo" ||
    provider === "searxng" ||
    provider === "bing";
  const canTest =
    provider !== "none" &&
    (keyless
      ? provider !== "searxng" || searxngUrl.trim().length > 0
      : searchConfig.hasKey || searchKey.trim().length > 0);

  const persist = async () => {
    await saveSearchConfig(
      provider,
      keyless ? undefined : searchKey.trim() || undefined,
      provider === "searxng" ? searxngUrl.trim() : undefined,
      provider === "yandex" ? yandexFolder.trim() : undefined,
    );
    setSearchKey("");
  };

  const save = async () => {
    setBusy("saving");
    setTestError(null);
    setTestText(null);
    await persist();
    setBusy("idle");
  };

  const runTest = async () => {
    setBusy("testing");
    setTestText(null);
    setTestError(null);
    try {
      await persist();
      const results = await api.testSearch("Germanium desktop AI client");
      setTestText(t("tools.testOk", { count: results.length }));
    } catch (e) {
      setTestError(String(e));
    } finally {
      setBusy("idle");
    }
  };

  const modes: { value: ConfirmMode; label: string }[] = [
    { value: "always", label: t("settings.confirmAlways") },
    { value: "dangerous", label: t("settings.confirmDangerous") },
    { value: "never", label: t("settings.confirmNever") },
  ];

  return (
    <div className="max-w-md space-y-6">
      <div className="space-y-2">
        <div>
          <h3 className="text-[13.5px] font-medium">
            {t("tools.globalTitle")}
          </h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("tools.globalHint")}
          </p>
        </div>
        {(
          [
            ["webSearch", "tools.webSearch"],
            ["sandbox", "tools.sandbox"],
            ["host", "tools.host"],
            ["memory", "tools.memory"],
            ["gui", "tools.gui"],
            ["skills", "tools.skills"],
            ["mcp", "tools.mcp"],
            ["readUrl", "tools.readUrl"],
          ] as const
        ).map(([key, label]) => (
          <label
            key={key}
            className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-[12.5px]"
          >
            <span>{t(label)}</span>
            <input
              type="checkbox"
              checked={global[key]}
              onChange={(event) =>
                toggleGlobalTool(key, event.target.checked)
              }
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
        ))}
        <Field label={t("tools.mode")}>
          <div className="space-y-2">
            <Select
              value={toolMode}
              onChange={(event) =>
                void setToolMode(event.target.value as "classic" | "stepwise")
              }
              className="w-full"
            >
              <option value="classic">{t("tools.modeClassic")}</option>
              <option value="stepwise">{t("tools.modeStepwise")}</option>
              <option value="opencode">{t("tools.modeOpencode")}</option>
            </Select>
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              {t("tools.modeHint")}
            </p>
          </div>
        </Field>
      </div>

      <div className="space-y-3 border-t border-[var(--border)] pt-4">
        <div>
          <h3 className="text-[13.5px] font-medium">
            {t("tools.searchTitle")}
          </h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("tools.searchHint")}
          </p>
        </div>

        <Field label={t("tools.provider")}>
          <Select
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="none">{t("tools.none")}</option>
            <option value="duckduckgo">
              {t("tools.duckduckgo")}
            </option>
            <option value="yandex">{t("tools.yandex")}</option>
            <option value="searxng">{t("tools.searxng")}</option>
            <option value="tavily">Tavily</option>
            <option value="brave">Brave Search</option>
            <option value="serper">Serper (Google)</option>
          </Select>
        </Field>

        {provider === "yandex" && (
          <Field label={t("tools.yandexFolder")} hint={t("tools.yandexFolderHint")}>
            <Input
              value={yandexFolder}
              onChange={(e) => setYandexFolder(e.target.value)}
              placeholder="b1g..."
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        )}

        {keyless && (
          <p className="rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
            {t("tools.keylessHint")}
          </p>
        )}

        {provider === "searxng" && (
          <Field label={t("tools.searxngUrl")} hint={t("tools.searxngUrlHint")}>
            <Input
              value={searxngUrl}
              onChange={(e) => setSearxngUrl(e.target.value)}
              placeholder="https://searx.example.com"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        )}

        {!keyless && provider !== "none" && (
          <Field
            label={t("tools.searchKey")}
            hint={
              searchConfig.hasKey
                ? t("tools.searchKeySaved")
                : undefined
            }
          >
            <Input
              type="password"
              value={searchKey}
              onChange={(e) => setSearchKey(e.target.value)}
              placeholder={t("tools.searchKeyPlaceholder")}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => void save()}
            disabled={busy !== "idle"}
          >
            {t("common.save")}
          </Button>
          <Button
            size="sm"
            onClick={() => void runTest()}
            disabled={busy !== "idle" || !canTest}
          >
            {busy === "testing" ? t("tools.testing") : t("tools.test")}
          </Button>
        </div>

        {testText && (
          <p className="text-[12px] text-emerald-500">{testText}</p>
        )}
        {testError && (
          <p className="break-words text-[11.5px] text-[var(--danger)]">
            {t("tools.testFail")}: {testError}
          </p>
        )}
      </div>

      <div className="space-y-3 border-t border-[var(--border)] pt-4">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("sandbox.title")}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("sandbox.hint")}
          </p>
        </div>

        {!sandboxConfig.available && (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11.5px] leading-relaxed text-amber-500">
            {t("sandbox.noWsl")}
          </p>
        )}

        <label className="flex items-center gap-2 text-[12.5px]">
          <input
            type="checkbox"
            checked={sandboxEnabled}
            onChange={(e) => setSandboxEnabled(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          {t("sandbox.enable")}
        </label>

        <Field label={t("sandbox.distro")}>
          <Select
            value={sandboxDistro}
            onChange={(e) => setSandboxDistro(e.target.value)}
          >
            {(sandboxConfig.distros.length > 0
              ? sandboxConfig.distros
              : [sandboxDistro || "Ubuntu"]
            ).map((distro) => (
              <option key={distro} value={distro}>
                {distro}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label={t("sandbox.workspace")}
          hint={t("sandbox.workspaceHint")}
        >
          <Input
            value={sandboxWorkspace}
            onChange={(e) => setSandboxWorkspace(e.target.value)}
            placeholder={t("sandbox.workspacePlaceholder")}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => void saveSandboxConfig(
              sandboxEnabled,
              sandboxDistro,
              sandboxWorkspace,
            )}
          >
            {t("common.save")}
          </Button>
          <Button
            size="sm"
            onClick={() => void runSandboxTest()}
            disabled={sandboxBusy || !sandboxWorkspace.trim()}
          >
            {sandboxBusy ? t("sandbox.testing") : t("sandbox.test")}
          </Button>
        </div>

        {sandboxResult && (
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
            {sandboxResult}
          </pre>
        )}
      </div>

      <div className="space-y-3 border-t border-[var(--border)] pt-4">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("host.title")}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("host.hint")}
          </p>
        </div>

        <label className="flex items-center gap-2 text-[12.5px]">
          <input
            type="checkbox"
            checked={hostEnabled}
            onChange={(e) => setHostEnabled(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          {t("host.enable")}
        </label>

        <Field label={t("host.folders")} hint={t("host.foldersHint")}>
          <div className="space-y-2">
            {hostFolders.length === 0 && (
              <p className="text-[11.5px] text-[var(--text-faint)]">
                {t("host.noFolders")}
              </p>
            )}
            {hostFolders.map((folder) => (
              <div
                key={folder}
                className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {folder}
                </span>
                <IconButton
                  onClick={() =>
                    setHostFolders(hostFolders.filter((item) => item !== folder))
                  }
                  title={t("host.removeFolder")}
                  className="h-6 w-6 hover:text-[var(--danger)]"
                >
                  <Trash2 size={13} />
                </IconButton>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <Input
                value={hostFolderDraft}
                onChange={(e) => setHostFolderDraft(e.target.value)}
                placeholder={t("host.folderPlaceholder")}
                spellCheck={false}
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addHostFolder();
                  }
                }}
              />
              <Button
                type="button"
                size="sm"
                onClick={addHostFolder}
                disabled={!hostFolderDraft.trim()}
              >
                <Plus size={14} />
                {t("host.addFolder")}
              </Button>
            </div>
          </div>
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => void saveHostConfig(hostEnabled, hostFolders)}
          >
            {t("common.save")}
          </Button>
          <Button
            size="sm"
            onClick={() => void runHostTest()}
            disabled={hostBusy || hostFolders.length === 0}
          >
            {hostBusy ? t("host.testing") : t("host.test")}
          </Button>
        </div>

        {hostResult && (
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
            {hostResult}
          </pre>
        )}
      </div>

      <div className="space-y-3 border-t border-[var(--border)] pt-4">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("memory.title")}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("memory.hint")}
          </p>
        </div>

        {memories.length === 0 ? (
          <p className="text-[11.5px] text-[var(--text-faint)]">
            {t("memory.empty")}
          </p>
        ) : (
          <div className="space-y-2">
            {memories.map((memory) => (
              <MemoryRow
                key={memory.id}
                memory={memory}
                onSaved={(updated) =>
                  setMemories((items) =>
                    items.map((item) =>
                      item.id === updated.id ? updated : item,
                    ),
                  )
                }
                onDeleted={(id) =>
                  setMemories((items) => items.filter((item) => item.id !== id))
                }
              />
            ))}
          </div>
        )}

        <div className="space-y-2 rounded-lg border border-dashed border-[var(--border)] px-3 py-2">
          <Textarea
            rows={2}
            value={memoryDraft}
            onChange={(e) => setMemoryDraft(e.target.value)}
            placeholder={t("memory.contentPlaceholder")}
            className="text-[12px]"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={memoryTags}
              onChange={(e) => setMemoryTags(e.target.value)}
              placeholder={t("memory.tagsPlaceholder")}
              className="h-8 flex-1 text-[11.5px]"
              spellCheck={false}
            />
            <label className="flex shrink-0 items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
              <input
                type="checkbox"
                checked={memoryPinned}
                onChange={(e) => setMemoryPinned(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              {t("memory.pin")}
            </label>
            <Button
              size="sm"
              onClick={() => void addMemoryEntry()}
              disabled={memoryBusy || !memoryDraft.trim()}
            >
              <Plus size={14} />
              {t("memory.add")}
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => void clearAllMemories()}
              disabled={memoryBusy || memories.length === 0}
            >
              {t("memory.clear")}
            </Button>
          </div>
          {memoryResult && (
            <p className="break-words text-[11.5px] text-[var(--text-muted)]">
              {memoryResult}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-3 border-t border-[var(--border)] pt-4">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("mcp.title")}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("mcp.hint")}
          </p>
        </div>

        <div className="space-y-2">
          {mcpServers.length === 0 && (
            <p className="text-[11.5px] text-[var(--text-faint)]">
              {t("mcp.empty")}
            </p>
          )}
          {mcpServers.map((server) => (
            <div
              key={server.id}
              className="rounded-lg border border-[var(--border)] px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="checkbox"
                  checked={server.enabled}
                  onChange={() => void toggleMcpServer(server.id)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px]">{server.name}</div>
                  <div className="truncate font-mono text-[10.5px] text-[var(--text-faint)]">
                    {server.transport === "stdio"
                      ? `${server.command} ${server.args.join(" ")}`
                      : `${server.transport.toUpperCase()} ${server.url}`}
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={() => void runMcpTest(server)}
                  disabled={mcpBusy === server.id}
                >
                  {mcpBusy === server.id ? t("mcp.testing") : t("mcp.test")}
                </Button>
                <IconButton
                  onClick={() => void removeMcpServer(server.id)}
                  title={t("common.delete")}
                  className="h-7 w-7"
                >
                  <Trash2 size={14} />
                </IconButton>
              </div>

              <div className="mt-2 border-t border-[var(--border)] pt-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--text-faint)]">
                    {t("mcp.tools")}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void setAllMcpTools(server, true)}
                      className="text-[10.5px] text-[var(--accent)] hover:underline"
                    >
                      {t("mcp.toolsAll")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void setAllMcpTools(server, false)}
                      className="text-[10.5px] text-[var(--text-faint)] hover:underline"
                    >
                      {t("mcp.toolsNone")}
                    </button>
                  </div>
                </div>
                {mcpTools[server.id]?.length ? (
                  mcpTools[server.id].map((tool) => (
                    <label
                      key={tool.exposedName}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-1 text-[11.5px] hover:bg-[var(--bg-hover)]"
                      title={tool.description}
                    >
                      <span className="truncate font-mono">
                        {tool.name}
                      </span>
                      <input
                        type="checkbox"
                        checked={
                          !server.disabledTools.includes(tool.exposedName)
                        }
                        onChange={() =>
                          void toggleMcpTool(server, tool.exposedName)
                        }
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                    </label>
                  ))
                ) : (
                  <p className="mt-1 text-[10.5px] text-[var(--text-faint)]">
                    {t("mcp.toolsHint")}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>

        {mcpMessage && (
          <p className="break-words text-[11.5px] text-[var(--text-muted)]">
            {mcpMessage}
          </p>
        )}

        <div className="space-y-2 rounded-lg border border-[var(--border)] p-3">
          <div className="text-[12px] font-medium">{t("mcp.addTitle")}</div>
          <Select
            value={mcpDraft.transport}
            onChange={(e) =>
              setMcpDraft((d) => ({
                ...d,
                transport: e.target.value as McpServerConfig["transport"],
              }))
            }
            title={t("mcp.transport")}
          >
            <option value="stdio">{t("mcp.transportStdio")}</option>
            <option value="http">{t("mcp.transportHttp")}</option>
            <option value="sse">{t("mcp.transportSse")}</option>
          </Select>
          <Input
            value={mcpDraft.name}
            onChange={(e) =>
              setMcpDraft((d) => ({ ...d, name: e.target.value }))
            }
            placeholder={t("mcp.namePlaceholder")}
            autoComplete="off"
            spellCheck={false}
          />
          {mcpDraft.transport === "stdio" ? (
            <>
              <Input
                value={mcpDraft.command}
                onChange={(e) =>
                  setMcpDraft((d) => ({ ...d, command: e.target.value }))
                }
                placeholder={t("mcp.commandPlaceholder")}
                autoComplete="off"
                spellCheck={false}
              />
              <Input
                value={mcpDraft.args}
                onChange={(e) =>
                  setMcpDraft((d) => ({ ...d, args: e.target.value }))
                }
                placeholder={t("mcp.argsPlaceholder")}
                autoComplete="off"
                spellCheck={false}
              />
            </>
          ) : (
            <>
              <Input
                value={mcpDraft.url}
                onChange={(e) =>
                  setMcpDraft((d) => ({ ...d, url: e.target.value }))
                }
                placeholder={t("mcp.urlPlaceholder")}
                autoComplete="off"
                spellCheck={false}
              />
              <textarea
                value={mcpDraft.headers}
                onChange={(e) =>
                  setMcpDraft((d) => ({ ...d, headers: e.target.value }))
                }
                placeholder={t("mcp.headersPlaceholder")}
                spellCheck={false}
                rows={2}
                className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text)] outline-none focus:border-[var(--border-strong)]"
              />
              <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
                {t("mcp.headersHint")}
              </p>
            </>
          )}
          <Button
            size="sm"
            onClick={() => void addMcpServer()}
            disabled={
              mcpDraft.transport === "stdio"
                ? !mcpDraft.command.trim()
                : !mcpDraft.url.trim()
            }
          >
            {t("mcp.add")}
          </Button>
        </div>
      </div>

      <div className="space-y-3 border-t border-[var(--border)] pt-4">
        <div>
          <h3 className="text-[13.5px] font-medium">
            {t("settings.confirmMode")}
          </h3>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("settings.confirmDesc")}
          </p>
        </div>
        <div className="space-y-1.5">
          {modes.map((mode) => (
            <button
              key={mode.value}
              onClick={() => setConfirmMode(mode.value)}
              className={cx(
                "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-[13px] transition-colors",
                confirmMode === mode.value
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]"
                  : "border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]",
              )}
            >
              <span
                className={cx(
                  "flex h-4 w-4 items-center justify-center rounded-full border",
                  confirmMode === mode.value
                    ? "border-[var(--accent)] bg-[var(--accent)]"
                    : "border-[var(--border-strong)]",
                )}
              >
                {confirmMode === mode.value && (
                  <Check size={11} className="text-[var(--accent-text)]" />
                )}
              </span>
              {mode.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function IntegrationsTab() {
  const { t } = useI18n();
  const integrations = useStore((s) => s.integrations);
  const saveIntegrations = useStore((s) => s.saveIntegrations);

  const [discordEnabled, setDiscordEnabled] = useState(
    integrations.discordEnabled,
  );
  const [privacy, setPrivacy] = useState(integrations.discordPrivacy);
  const [clientId, setClientId] = useState(integrations.discordClientId);
  const [aimpEnabled, setAimpEnabled] = useState(integrations.aimpEnabled);
  const [aimpDetected, setAimpDetected] = useState<boolean | null>(null);

  useEffect(() => {
    setDiscordEnabled(integrations.discordEnabled);
    setPrivacy(integrations.discordPrivacy);
    setClientId(integrations.discordClientId);
    setAimpEnabled(integrations.aimpEnabled);
  }, [
    integrations.discordEnabled,
    integrations.discordPrivacy,
    integrations.discordClientId,
    integrations.aimpEnabled,
  ]);

  useEffect(() => {
    if (!aimpEnabled) {
      setAimpDetected(null);
      return;
    }
    let alive = true;
    const check = () => {
      void api
        .aimpStatus()
        .then((status) => alive && setAimpDetected(status.available))
        .catch(() => alive && setAimpDetected(false));
    };
    check();
    const id = window.setInterval(check, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [aimpEnabled]);

  const persist = (
    enabled: boolean,
    nextPrivacy: string,
    id: string,
    aimp: boolean,
  ) => {
    void saveIntegrations(enabled, nextPrivacy, id, aimp);
  };

  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h3 className="text-[13.5px] font-medium">
          {t("settings.integrations")}
        </h3>
        <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
          {t("integrations.hint")}
        </p>
      </div>

      <div className="surface-raised space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elev-2)] p-4">
        <div className="flex items-start gap-2">
          <Gamepad2 size={16} className="mt-0.5 text-[var(--text-muted)]" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium">Discord Rich Presence</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              {t("integrations.discordHint")}
            </p>
          </div>
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 accent-[var(--accent)]"
            checked={discordEnabled}
            onChange={(e) => {
              setDiscordEnabled(e.target.checked);
              persist(e.target.checked, privacy, clientId, aimpEnabled);
            }}
          />
        </div>

        {discordEnabled && (
          <div className="space-y-3 pl-6">
            <Field
              label={t("integrations.clientId")}
              hint={t("integrations.clientIdHint")}
            >
              <Input
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                onBlur={() =>
                  persist(discordEnabled, privacy, clientId.trim(), aimpEnabled)
                }
                placeholder="123456789012345678"
                spellCheck={false}
                autoComplete="off"
              />
            </Field>
            <Field label={t("integrations.privacy")}>
              <Select
                value={privacy}
                onChange={(e) => {
                  setPrivacy(e.target.value as typeof privacy);
                  persist(
                    discordEnabled,
                    e.target.value,
                    clientId,
                    aimpEnabled,
                  );
                }}
              >
                <option value="status">{t("integrations.privacyStatus")}</option>
                <option value="mode">{t("integrations.privacyMode")}</option>
                <option value="model">{t("integrations.privacyModel")}</option>
              </Select>
            </Field>
          </div>
        )}
      </div>

      <div className="surface-raised space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elev-2)] p-4">
        <div className="flex items-start gap-2">
          <Music4 size={16} className="mt-0.5 text-[var(--text-muted)]" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium">AIMP</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              {t("integrations.aimpHint")}
            </p>
          </div>
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 accent-[var(--accent)]"
            checked={aimpEnabled}
            onChange={(e) => {
              setAimpEnabled(e.target.checked);
              persist(discordEnabled, privacy, clientId, e.target.checked);
            }}
          />
        </div>
        {aimpEnabled && (
          <p className="pl-6 text-[11.5px] text-[var(--text-faint)]">
            {aimpDetected === null
              ? t("integrations.aimpChecking")
              : aimpDetected
                ? t("integrations.aimpDetected")
                : t("integrations.aimpMissing")}
          </p>
        )}
      </div>
    </div>
  );
}

function KnowledgeTab() {  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const modelRoles = useStore((s) => s.modelRoles);
  const fileRef = useRef<HTMLInputElement>(null);

  const [bases, setBases] = useState<KnowledgeBase[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [name, setName] = useState("");
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const [textName, setTextName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const embeddingModels = models.filter(
    (m) => m.enabled && matchesModelType(m, "embedding"),
  );
  const selected = bases.find((b) => b.id === selectedId) ?? null;

  const load = async () => {
    try {
      setBases(await api.listKnowledgeBases());
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!providerId) {
      const target = findRoleTarget(models, modelRoles, "embedding");
      if (target) {
        setProviderId(target.providerId);
        setModel(target.model);
      } else if (embeddingModels[0]) {
        setProviderId(embeddingModels[0].providerId);
        setModel(embeddingModels[0].modelId);
      }
    }
  }, [models, modelRoles, embeddingModels, providerId]);

  useEffect(() => {
    if (!selectedId) {
      setSources([]);
      return;
    }
    void api
      .listKnowledgeSources(selectedId)
      .then(setSources)
      .catch((e) => setError(String(e)));
  }, [selectedId, bases]);

  const create = async () => {
    if (!name.trim() || !providerId || !model) return;
    setBusy(true);
    setError(null);
    try {
      const base = await api.saveKnowledgeBase({
        name: name.trim(),
        providerId,
        model,
      });
      setName("");
      setSelectedId(base.id);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const removeBase = async (base: KnowledgeBase) => {
    if (!window.confirm(t("knowledge.deleteConfirm"))) return;
    try {
      await api.deleteKnowledgeBase(base.id);
      if (selectedId === base.id) setSelectedId(null);
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const addFile = (file: File | undefined) => {
    if (!file || !selectedId) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const raw = String(reader.result);
        const base64 = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;
        const count = await api.addKnowledgeFile(
          selectedId,
          file.name,
          file.type || "application/octet-stream",
          base64,
        );
        setStatus(t("knowledge.indexed", { count }));
        setSources(await api.listKnowledgeSources(selectedId));
        await load();
      } catch (e) {
        setError(String(e));
      } finally {
        setBusy(false);
      }
    };
    reader.onerror = () => {
      setError(String(reader.error));
      setBusy(false);
    };
    reader.readAsDataURL(file);
  };

  const addText = async () => {
    if (!selectedId || !text.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const count = await api.addKnowledgeText(
        selectedId,
        textName.trim() || t("knowledge.pasted"),
        text,
      );
      setText("");
      setTextName("");
      setStatus(t("knowledge.indexed", { count }));
      setSources(await api.listKnowledgeSources(selectedId));
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const removeSource = async (source: KnowledgeSource) => {
    if (!selectedId) return;
    try {
      await api.deleteKnowledgeSource(selectedId, source.source);
      setSources(await api.listKnowledgeSources(selectedId));
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const providerName = (id: string) =>
    providers.find((p) => p.id === id)?.name ?? id;

  return (
    <div className="space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-[13.5px] font-medium">
          <Database size={15} />
          {t("knowledge.title")}
        </h3>
        <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-[var(--text-muted)]">
          {t("knowledge.hint")}
        </p>
        <p className="mt-1 max-w-xl text-[11px] leading-relaxed text-[var(--text-faint)]">
          {t("knowledge.formatsHint")}
        </p>
      </div>

      {error && (
        <p className="break-words rounded-lg border border-[var(--danger)] px-3 py-2 text-[12px] text-[var(--danger)]">
          {error}
        </p>
      )}

      <div className="surface-raised space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elev-2)] p-3">
        <h4 className="text-[12.5px] font-medium">{t("knowledge.createTitle")}</h4>
        <div className="flex flex-wrap gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("knowledge.namePlaceholder")}
            className="min-w-[150px] flex-1"
          />
          <Select
            value={providerId}
            onChange={(e) => {
              setProviderId(e.target.value);
              const first = embeddingModels.find(
                (m) => m.providerId === e.target.value,
              );
              setModel(first?.modelId ?? "");
            }}
            className="w-[170px]"
          >
            <option value="">{t("knowledge.provider")}</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-[190px]"
          >
            <option value="">{t("knowledge.model")}</option>
            {embeddingModels
              .filter((m) => m.providerId === providerId)
              .map((m) => (
                <option key={m.id} value={m.modelId}>
                  {modelDisplayName(m.modelId)}
                </option>
              ))}
          </Select>
          <Button
            onClick={() => void create()}
            disabled={busy || !name.trim() || !providerId || !model}
          >
            <Plus size={15} />
            {t("knowledge.create")}
          </Button>
        </div>
        {embeddingModels.length === 0 && (
          <p className="text-[11.5px] text-[var(--text-faint)]">
            {t("knowledge.noEmbeddingModels")}
          </p>
        )}
      </div>

      <div className="flex gap-3">
        <div className="w-[210px] shrink-0 space-y-1">
          {bases.length === 0 && (
            <p className="px-2 py-4 text-[12px] text-[var(--text-faint)]">
              {t("knowledge.empty")}
            </p>
          )}
          {bases.map((base) => (
            <button
              key={base.id}
              onClick={() => setSelectedId(base.id)}
              className={cx(
                "flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                base.id === selectedId
                  ? "bg-[var(--bg-hover)] text-[var(--text)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
              )}
            >
              <span className="w-full truncate text-[12.5px]">{base.name}</span>
              <span className="text-[10.5px] text-[var(--text-faint)]">
                {t("knowledge.counts", {
                  sources: base.sourceCount,
                  chunks: base.chunkCount,
                })}
              </span>
            </button>
          ))}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          {!selected && (
            <p className="py-6 text-center text-[12px] text-[var(--text-faint)]">
              {t("knowledge.selectHint")}
            </p>
          )}
          {selected && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{selected.name}</p>
                  <p className="truncate text-[11px] text-[var(--text-faint)]">
                    {providerName(selected.providerId)} · {modelDisplayName(selected.model)}
                  </p>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  className="hidden"
                  accept=".pdf,.docx,.docm,.dotx,.odt,.odp,.xlsx,.xlsm,.xltx,.xltm,.xlsb,.xls,.ods,.pptx,.pptm,.potx,.epub,.rtf,.html,.htm,.xhtml,.txt,.md,.markdown,.mdx,.csv,.tsv,.json,.jsonl,.ndjson,.yaml,.yml,.toml,.ini,.cfg,.conf,.properties,.env,.log,.xml,.svg,.css,.scss,.less,.js,.mjs,.cjs,.jsx,.ts,.tsx,.vue,.svelte,.rs,.py,.pyw,.go,.java,.kt,.kts,.scala,.c,.h,.cc,.cpp,.cxx,.hpp,.hh,.cs,.vb,.rb,.php,.pl,.lua,.r,.swift,.dart,.sh,.bash,.zsh,.fish,.ps1,.psm1,.bat,.cmd,.sql,.graphql,.gql,.proto,.rst,.adoc,.asciidoc,.org,.tex,.latex,.bib,.srt,.vtt,.ass,.ssa,.eml,.mbox,.diff,.patch,.gradle"
                  onChange={(e) => {
                    addFile(e.target.files?.[0]);
                    e.currentTarget.value = "";
                  }}
                />
                <Button size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
                  {busy ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Upload size={14} />
                  )}
                  {t("knowledge.addFile")}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => void removeBase(selected)}
                >
                  <Trash2 size={14} />
                  {t("knowledge.delete")}
                </Button>
              </div>

              {status && (
                <p className="text-[11.5px] text-[var(--accent)]">{status}</p>
              )}

              <div className="space-y-1">
                {sources.map((source) => (
                  <div
                    key={source.source}
                    className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-2.5 py-1.5"
                  >
                    <span className="min-w-0 flex-1 truncate text-[12px]">
                      {source.source}
                    </span>
                    <span className="shrink-0 text-[10.5px] text-[var(--text-faint)]">
                      {t("knowledge.chunks", { count: source.chunks })}
                    </span>
                    <IconButton
                      className="h-6 w-6"
                      onClick={() => void removeSource(source)}
                      title={t("knowledge.delete")}
                    >
                      <Trash2 size={13} />
                    </IconButton>
                  </div>
                ))}
                {sources.length === 0 && (
                  <p className="py-3 text-[11.5px] text-[var(--text-faint)]">
                    {t("knowledge.noSources")}
                  </p>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-dashed border-[var(--border)] p-3">
                <Input
                  value={textName}
                  onChange={(e) => setTextName(e.target.value)}
                  placeholder={t("knowledge.sourceName")}
                />
                <Textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={t("knowledge.pastePlaceholder")}
                  className="min-h-[90px]"
                />
                <Button
                  size="sm"
                  onClick={() => void addText()}
                  disabled={busy || !text.trim()}
                >
                  <Plus size={14} />
                  {t("knowledge.addText")}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ModelRolesSection() {
  const { t } = useI18n();
  const models = useStore((s) => s.models);
  const providers = useStore((s) => s.providers);
  const modelRoles = useStore((s) => s.modelRoles);
  const setModelRole = useStore((s) => s.setModelRole);

  const providerName = (id: string) =>
    providers.find((p) => p.id === id)?.name ?? id;

  return (
    <div className="surface-raised space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elev-2)] p-3">
      <div>
        <h4 className="text-[12.5px] font-medium">{t("roles.title")}</h4>
        <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
          {t("roles.hint")}
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {MODEL_ROLES.map((role) => {
          const options = roleModels(models, role);
          const saved = modelRoles[role.key];
          const value = saved
            ? `${saved.providerId}::${saved.model}`
            : "";
          return (
            <label
              key={role.key}
              className="flex min-w-0 items-center gap-2"
              title={t(`roles.${role.key}Hint`)}
            >
              <span className="w-[132px] shrink-0 text-[12px] text-[var(--text-muted)]">
                {t(`roles.${role.key}`)}
              </span>
              <Select
                value={value}
                onChange={(event) => {
                  const raw = event.target.value;
                  if (!raw) {
                    void setModelRole(role.key, null);
                    return;
                  }
                  const split = raw.indexOf("::");
                  void setModelRole(role.key, {
                    providerId: raw.slice(0, split),
                    model: raw.slice(split + 2),
                  });
                }}
                className="min-w-0 flex-1 text-[12px]"
              >
                <option value="">{t("roles.auto")}</option>
                {options.map((m) => (
                  <option key={m.id} value={`${m.providerId}::${m.modelId}`}>
                    {modelDisplayName(m.modelId)} — {providerName(m.providerId)}
                  </option>
                ))}
              </Select>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function ModelsTab() {  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const refreshModels = useStore((s) => s.refreshModels);
  const addModel = useStore((s) => s.addModel);
  const syncModelContext = useStore((s) => s.syncModelContext);
  const openSettings = useStore((s) => s.openSettings);
  const defaultProvider = useStore((s) => s.defaultProvider);
  const setDefaultProvider = useStore((s) => s.setDefaultProvider);

  const [providerId, setProviderId] = useState(providers[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [newId, setNewId] = useState("");
  const [newKind, setNewKind] = useState("chat");
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!providerId && providers[0]) setProviderId(providers[0].id);
  }, [providers, providerId]);

  if (providers.length === 0) {    return (
      <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-10 text-center">
        <p className="text-[13px] font-medium">{t("providers.empty")}</p>
        <Button
          variant="primary"
          size="sm"
          className="mt-3"
          onClick={() => openSettings("providers")}
        >
          {t("providers.add")}
        </Button>
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const providerModels = models.filter((m) => m.providerId === providerId);
  const list = providerModels.filter(
    (m) =>
      matchesModelType(m, kindFilter) &&
      (!q ||
        m.modelId.toLowerCase().includes(q) ||
        modelDisplayName(m.modelId).toLowerCase().includes(q)),
  );
  const enabledCount = models.filter(
    (m) => m.providerId === providerId && m.enabled,
  ).length;
  const typeCount = (type: string) =>
    providerModels.filter((m) => matchesModelType(m, type)).length;

  const refresh = async () => {
    if (!providerId) return;
    setBusy(true);
    await refreshModels(providerId);
    setBusy(false);
  };

  const add = async () => {
    if (!newId.trim() || !providerId) return;
    await addModel(providerId, newId.trim(), newKind);
    setNewId("");
  };

  const provider = providers.find((p) => p.id === providerId);
  const canSync = Boolean(
    provider?.baseUrl.toLowerCase().includes("proxyapi.ru"),
  );

  const syncContext = async () => {
    if (!providerId) return;
    setSyncing(true);
    await syncModelContext(providerId);
    setSyncing(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[13.5px] font-medium">{t("models.title")}</h3>
          <p className="mt-1 max-w-lg text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t("models.hint")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {canSync && (
            <Button
              size="sm"
              onClick={() => void syncContext()}
              disabled={syncing || !providerId}
              title={t("models.syncHint")}
            >
              {syncing ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Zap size={14} />
              )}
              {t("models.syncContext")}
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => void refresh()}
            disabled={busy || !providerId}
          >
            {busy ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            {busy ? t("models.refreshing") : t("models.refresh")}
          </Button>
        </div>
      </div>

      <ModelRolesSection />

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--border)] px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-medium text-[var(--text)]">
            {t("models.defaultProvider")}
          </p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
            {t("models.defaultProviderHint")}
          </p>
        </div>
        <Select
          value={defaultProvider ?? ""}
          onChange={(event) =>
            void setDefaultProvider(event.target.value || null)
          }
          autoWidth
          minWidth={150}
          maxWidth={240}
          className="shrink-0"
        >
          <option value="">{t("models.defaultProviderAuto")}</option>
          {providers.map((provider) => (
            <option key={provider.id} value={provider.id}>
              {provider.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="flex flex-wrap gap-2">
        <Select
          value={providerId}
          onChange={(e) => setProviderId(e.target.value)}
          className="w-[180px]"
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("models.search")}
          className="min-w-0 flex-1"
        />
        <Select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
          className="w-[150px] shrink-0"
        >
          <option value="all">
            {t("models.all")} ({providerModels.length})
          </option>
          <option value="chat">
            {t("models.chat")} ({typeCount("chat")})
          </option>
          <option value="image">
            {t("models.image")} ({typeCount("image")})
          </option>
          <option value="video">
            {t("models.video")} ({typeCount("video")})
          </option>
          <option value="tts">
            {t("models.tts")} ({typeCount("tts")})
          </option>
          <option value="stt">
            {t("models.stt")} ({typeCount("stt")})
          </option>
          <option value="embedding">
            {t("models.embedding")} ({typeCount("embedding")})
          </option>
          <option value="decision">
            {t("models.decision")} ({typeCount("decision")})
          </option>
          <option value="other">
            {t("models.other")} ({typeCount("other")})
          </option>
        </Select>
      </div>

      <div className="flex flex-wrap gap-2">
        <ModelIdCombobox
          value={newId}
          onChange={setNewId}
          models={providerModels}
          onPick={(model) => setNewKind(modelCategory(model))}
          onSubmit={() => void add()}
          placeholder={t("models.modelId")}
        />
        <Select
          value={newKind}
          onChange={(e) => setNewKind(e.target.value)}
          className="w-[150px]"
        >
          <option value="chat">{t("models.chat")}</option>
          <option value="image">{t("models.image")}</option>
          <option value="video">{t("models.video")}</option>
          <option value="tts">{t("models.tts")}</option>
          <option value="stt">{t("models.stt")}</option>
          <option value="embedding">{t("models.embedding")}</option>
          <option value="decision">{t("models.decision")}</option>
          <option value="other">{t("models.other")}</option>
        </Select>
        <Button onClick={() => void add()} disabled={!newId.trim()}>
          <Plus size={15} />
          {t("models.add")}
        </Button>
      </div>

      <div className="max-h-[330px] space-y-1 overflow-y-auto pr-1">
        {list.length === 0 && (
          <p className="py-8 text-center text-[12.5px] text-[var(--text-faint)]">
            {kindFilter === "all" ? t("models.empty") : t("models.emptyType")}
          </p>
        )}
        {list.map((m) => (
          <ModelRow key={m.id} model={m} />
        ))}
      </div>

      <p className="border-t border-[var(--border)] pt-2 text-[11.5px] text-[var(--text-faint)]">
        {t("models.enabledCount", { count: enabledCount })}
      </p>
    </div>
  );
}

const MODEL_TYPES = [
  "chat",
  "image",
  "video",
  "tts",
  "stt",
  "embedding",
  "decision",
  "other",
] as const;

function ModelIdCombobox({
  value,
  onChange,
  models,
  onPick,
  onSubmit,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  models: Model[];
  onPick: (model: Model) => void;
  onSubmit: () => void;
  placeholder: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const query = value.trim().toLowerCase();
  const suggestions = useMemo(() => {
    const ranked = models
      .map((model) => ({
        model,
        id: model.modelId.toLowerCase(),
        name: modelDisplayName(model.modelId).toLowerCase(),
      }))
      .filter((item) => !query || item.id.includes(query) || item.name.includes(query))
      .sort((a, b) => {
        const aPrefix = query && a.id.startsWith(query) ? 0 : 1;
        const bPrefix = query && b.id.startsWith(query) ? 0 : 1;
        return aPrefix - bPrefix || a.model.modelId.localeCompare(b.model.modelId);
      });
    return ranked.slice(0, 8).map((item) => item.model);
  }, [models, query]);

  useEffect(() => {
    setHighlight(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const pick = (model: Model) => {
    onChange(model.modelId);
    onPick(model);
    setOpen(false);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setHighlight((index) =>
        Math.min(index + 1, Math.max(0, suggestions.length - 1)),
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      setHighlight((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (open && suggestions[highlight]) pick(suggestions[highlight]);
      else onSubmit();
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Tab" && open && suggestions[highlight]) {
      event.preventDefault();
      pick(suggestions[highlight]);
    }
  };

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1">
      <Input
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        className="w-full font-mono text-[12.5px]"
      />
      {open && suggestions.length > 0 && (
        <div className="surface-raised absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl bg-[var(--bg-elev)] p-1">
          {suggestions.map((model, index) => (
            <button
              key={model.id}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(model)}
              onMouseEnter={() => setHighlight(index)}
              className={cx(
                "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                index === highlight
                  ? "bg-[var(--bg-hover)]"
                  : "hover:bg-[var(--bg-hover)]",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] text-[var(--text)]">
                  {modelDisplayName(model.modelId)}
                </span>
                <span className="block truncate font-mono text-[10px] text-[var(--text-faint)]">
                  {model.modelId}
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-[var(--text-faint)]">
                {t(`models.${modelCategory(model)}`)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ModelRow({ model }: { model: Model }) {
  const { t } = useI18n();
  const setModelEnabled = useStore((s) => s.setModelEnabled);
  const removeModel = useStore((s) => s.removeModel);
  const updateModelKind = useStore((s) => s.updateModelKind);
  const [editOpen, setEditOpen] = useState(false);

  const isChat = matchesModelType(model, "chat");

  return (
    <div className="rounded-lg border border-[var(--border)]">
      <div className="flex items-center gap-2.5 px-3 py-1.5">
        <VendorLogo vendor={vendorFromModel(model.modelId)} className="h-5 w-5" />
        <input
          type="checkbox"
          checked={model.enabled}
          onChange={(e) => void setModelEnabled(model.id, e.target.checked)}
          className="h-3.5 w-3.5 accent-[var(--accent)]"
        />
        <button
          className="min-w-0 flex-1 text-left"
          onClick={() => setEditOpen(true)}
          disabled={!isChat}
          title={model.modelId}
        >
          <span className="block truncate text-[12.5px] text-[var(--text)]">
            {model.displayName?.trim() || modelDisplayName(model.modelId)}
          </span>
          {model.displayName?.trim() ? (
            <span className="block truncate font-mono text-[10px] text-[var(--text-faint)]">
              {model.modelId}
            </span>
          ) : (
            modelDisplayName(model.modelId) !== model.modelId && (
              <span className="block truncate font-mono text-[10px] text-[var(--text-faint)]">
                {model.modelId}
              </span>
            )
          )}
        </button>
        <Select
          value={modelCategory(model)}
          onChange={(e) => void updateModelKind(model.id, e.target.value)}
          className={cx(
            "h-6 w-[108px] shrink-0 rounded-full py-0 pl-5 pr-1.5 text-[10px] font-medium",
            modelCategory(model) === "image"
              ? "border-0 bg-amber-500/15 text-amber-500"
              : modelCategory(model) === "chat"
                ? "border-0 bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-0 bg-[var(--bg-elev-2)] text-[var(--text-faint)]",
          )}
          title={t("models.modelType")}
        >
          {MODEL_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`models.${type}`)}
            </option>
          ))}
        </Select>
        {isChat && (
          <IconButton
            onClick={() => setEditOpen(true)}
            title={t("modelEdit.title")}
            className="h-6 w-6"
          >
            <Settings2 size={14} />
          </IconButton>
        )}
        <IconButton
          onClick={() => void removeModel(model.id)}
          title={t("common.delete")}
          className="h-6 w-6 hover:text-[var(--danger)]"
        >
          <Trash2 size={13} />
        </IconButton>
      </div>

      <ModelEditModal
        model={editOpen ? model : null}
        onClose={() => setEditOpen(false)}
      />
    </div>
  );
}

type ProviderEditing =
  | { mode: "new" }
  | { mode: "edit"; provider: Provider }
  | { mode: "duplicate"; provider: Provider };

function ProviderMark({ logo, size = 18 }: { logo?: string; size?: number }) {
  const src = logo ? PROVIDER_LOGOS[logo] : undefined;
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="shrink-0 object-contain"
      />
    );
  }
  return <KeyRound size={size - 3} />;
}

function ProvidersTab() {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const removeProvider = useStore((s) => s.removeProvider);
  const [editing, setEditing] = useState<ProviderEditing | null>(null);

  if (editing) {
    return (
      <ProviderForm
        mode={editing.mode}
        provider={editing.mode === "new" ? null : editing.provider}
        onDone={() => setEditing(null)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-[13.5px] font-medium">
            {t("settings.providers")}
          </h3>
          <p className="mt-1 text-[12px] text-[var(--text-muted)]">
            {t("providers.hint")}
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          onClick={() => setEditing({ mode: "new" })}
        >
          <Plus size={15} />
          {t("providers.add")}
        </Button>
      </div>

      {providers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-10 text-center">
          <p className="text-[13px] font-medium">{t("providers.empty")}</p>
          <p className="mt-1 text-[12px] text-[var(--text-muted)]">
            {t("providers.emptyHint")}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {providers.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-3 rounded-xl border border-[var(--border)] px-3 py-2.5"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-elev-2)] text-[var(--text-muted)]">
                <ProviderMark logo={templateForProvider(p)?.logo} />
              </div>
              <button
                className="min-w-0 flex-1 text-left"
                onClick={() => setEditing({ mode: "edit", provider: p })}
              >
                <div className="truncate text-[13px] font-medium">{p.name}</div>
                <div className="truncate text-[11.5px] text-[var(--text-faint)]">
                  {p.baseUrl}
                </div>
              </button>
              <span className="shrink-0 rounded-full bg-[var(--bg-elev-2)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-faint)]">
                {p.kind === "anthropic"
                  ? "Anthropic"
                  : p.kind === "gemini"
                    ? "Gemini"
                    : p.kind === "vertex"
                      ? "Vertex AI"
                      : "OpenAI"}
              </span>
              <span
                className={cx(
                  "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                  p.hasKey
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "bg-[var(--bg-elev-2)] text-[var(--text-faint)]",
                )}
              >
                {p.hasKey
                  ? p.kind === "vertex"
                    ? t("providers.vertexConfigured")
                    : t("providers.keySaved")
                  : p.kind === "vertex"
                    ? t("providers.vertexNoAccount")
                    : t("providers.noKey")}
              </span>
              <IconButton
                onClick={() => setEditing({ mode: "duplicate", provider: p })}
                title={t("providers.duplicate")}
              >
                <Copy size={15} />
              </IconButton>
              <IconButton
                onClick={() => {
                  if (window.confirm(t("providers.deleteConfirm"))) {
                    void removeProvider(p.id);
                  }
                }}
                title={t("providers.delete")}
                className="hover:text-[var(--danger)]"
              >
                <Trash2 size={15} />
              </IconButton>
            </div>
          ))}
        </div>
      )}

      <p className="border-t border-[var(--border)] pt-3 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
        {t("providers.afterHint")}
      </p>
    </div>
  );
}

const PROVIDER_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  vertex: "https://us-central1-aiplatform.googleapis.com",
};

function ProviderForm({
  mode,
  provider,
  onDone,
}: {
  mode: "new" | "edit" | "duplicate";
  provider: Provider | null;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const saveProvider = useStore((s) => s.saveProvider);

  const initialTemplate = provider ? templateForProvider(provider) : undefined;
  const [templateId, setTemplateId] = useState<string | undefined>(
    initialTemplate?.id,
  );
  const [showTemplates, setShowTemplates] = useState(mode !== "edit");
  const [name, setName] = useState(() => {
    if (mode === "duplicate" && provider) {
      return uniqueProviderName(
        providers.map((item) => item.name),
        provider.name,
      );
    }
    return provider?.name ?? "";
  });
  const [kind, setKind] = useState(provider?.kind ?? "openai");
  const [baseUrl, setBaseUrl] = useState(
    provider?.baseUrl ?? PROVIDER_BASE_URLS.openai,
  );
  const [apiKey, setApiKey] = useState("");
  const [vertexProject, setVertexProject] = useState("");
  const [vertexLocation, setVertexLocation] = useState("us-central1");
  const [vertexJson, setVertexJson] = useState("");
  const [vertexFileName, setVertexFileName] = useState("");
  const [hasStoredAccount, setHasStoredAccount] = useState(false);
  const serviceAccountInput = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<{
    state: "idle" | "testing" | "ok" | "error";
    text?: string;
  }>({ state: "idle" });

  const isVertex = kind === "vertex";

  useEffect(() => {
    if (provider?.kind !== "vertex") return;
    let cancelled = false;
    void api
      .getVertexConfig(provider.id)
      .then((config) => {
        if (cancelled || !config) return;
        setVertexProject(config.project);
        setVertexLocation(config.location);
        setVertexFileName(config.filename);
        setHasStoredAccount(config.hasServiceAccount);
      })
      .catch(() => {
        // the provider may not have a service account yet
      });
    return () => {
      cancelled = true;
    };
  }, [provider]);

  const onServiceAccountFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        type?: string;
        project_id?: string;
      };
      if (parsed.type && parsed.type !== "service_account") {
        throw new Error(t("providers.vertexInvalid"));
      }
      setVertexJson(text);
      setVertexFileName(file.name);
      setHasStoredAccount(true);
      if (parsed.project_id) setVertexProject(String(parsed.project_id));
      setTest({ state: "idle" });
    } catch (e) {
      setTest({ state: "error", text: String(e) });
    }
  };

  const template = PROVIDER_TEMPLATES.find((item) => item.id === templateId);

  const applyTemplate = (item: ProviderTemplate) => {
    if (mode === "edit" && !window.confirm(t("providers.templateConfirm"))) {
      return;
    }
    setKind(item.kind);
    setBaseUrl(item.baseUrl);
    if (mode !== "edit") {
      setName(
        uniqueProviderName(
          providers.map((existing) => existing.name),
          item.name,
        ),
      );
    }
    setTemplateId(item.id);
    setShowTemplates(false);
    setTest({ state: "idle" });
  };

  const changeKind = (next: string) => {
    const previousDefault = PROVIDER_BASE_URLS[kind];
    setKind(next);
    if (!baseUrl.trim() || baseUrl === previousDefault) {
      setBaseUrl(PROVIDER_BASE_URLS[next] ?? "");
    }
    setTemplateId(undefined);
  };

  const runTest = async () => {
    if (!isVertex && !baseUrl.trim()) return;
    setTest({ state: "testing" });
    try {
      const models = await api.testProvider({
        id: provider?.id,
        name: name.trim() || "probe",
        kind,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        vertex: isVertex
          ? {
              serviceAccountJson: vertexJson.trim() || undefined,
              location: vertexLocation.trim() || undefined,
            }
          : undefined,
      });
      setTest({
        state: "ok",
        text: t("providers.testOk", { count: models.length }),
      });
    } catch (e) {
      setTest({ state: "error", text: String(e) });
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (!isVertex && !baseUrl.trim()) return;
    if (isVertex && !vertexJson.trim() && !hasStoredAccount) return;
    setSaving(true);
    await saveProvider({
      id: mode === "duplicate" ? undefined : provider?.id,
      name: name.trim(),
      kind,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim() || undefined,
      vertex: isVertex
        ? {
            serviceAccountJson: vertexJson.trim() || undefined,
            location: vertexLocation.trim() || "us-central1",
          }
        : undefined,
    });
    setSaving(false);
    onDone();
  };

  const title =
    mode === "edit"
      ? t("providers.edit")
      : mode === "duplicate"
        ? t("providers.duplicateTitle")
        : t("providers.add");

  return (
    <form onSubmit={(e) => void submit(e)} className="max-w-md space-y-4">
      <h3 className="text-[13.5px] font-medium">{title}</h3>

      {showTemplates ? (
        <div className="space-y-2">
          <p className="text-[12px] text-[var(--text-muted)]">
            {t("providers.chooseTemplate")}
          </p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {PROVIDER_TEMPLATES.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => applyTemplate(item)}
                className={cx(
                  "flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors",
                  templateId === item.id
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] hover:bg-[var(--bg-hover)]",
                )}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bg-elev-2)] text-[var(--text-muted)]">
                  <ProviderMark logo={item.logo} size={16} />
                </span>
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text)]">
                  {item.name}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-1.5">
          <span className="min-w-0 truncate text-[12px] text-[var(--text-muted)]">
            {template ? template.name : t("providers.customTemplate")}
          </span>
          <Button
            type="button"
            size="sm"
            onClick={() => setShowTemplates(true)}
          >
            <RefreshCw size={14} />
            {t("providers.changeTemplate")}
          </Button>
        </div>
      )}

      <Field label={t("providers.name")}>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("providers.namePlaceholder")}
          autoFocus={!showTemplates}
        />
      </Field>

      <Field label={t("providers.kind")}>
        <Select value={kind} onChange={(e) => changeKind(e.target.value)}>
          <option value="openai">OpenAI-compatible</option>
          <option value="anthropic">Anthropic</option>
          <option value="gemini">Google Gemini</option>
          <option value="vertex">Google Vertex AI</option>
        </Select>
      </Field>

      {isVertex ? (
        <>
          <Field
            label={t("providers.vertexServiceAccount")}
            hint={t("providers.vertexHint")}
          >
            <input
              ref={serviceAccountInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void onServiceAccountFile(e.target.files?.[0])}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => serviceAccountInput.current?.click()}
              >
                <KeyRound size={14} />
                {t("providers.vertexChooseFile")}
              </Button>
              <span className="min-w-0 truncate text-[11.5px] text-[var(--text-faint)]">
                {vertexFileName ||
                  (hasStoredAccount
                    ? t("providers.vertexConfigured")
                    : t("providers.vertexNoAccount"))}
              </span>
            </div>
          </Field>

          <Field label={t("providers.vertexProject")}>
            <Input
              value={vertexProject}
              readOnly
              placeholder="my-project"
              spellCheck={false}
            />
          </Field>

          <Field label={t("providers.vertexLocation")}>
            <Input
              value={vertexLocation}
              onChange={(e) => setVertexLocation(e.target.value)}
              placeholder="us-central1"
              spellCheck={false}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label={t("providers.baseUrl")}>
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={PROVIDER_BASE_URLS[kind] ?? t("providers.baseUrlPlaceholder")}
              spellCheck={false}
            />
          </Field>

          <Field
            label={t("providers.apiKey")}
            hint={
              template && !template.needsKey
                ? t("providers.noKeyNeeded")
                : t("providers.keyHint")
            }
          >
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                template && !template.needsKey
                  ? t("providers.apiKeyOptional")
                  : t("providers.apiKeyPlaceholder")
              }
              spellCheck={false}
              autoComplete="off"
            />
            {template?.docsUrl && (
              <a
                href={template.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block text-[11.5px] text-[var(--accent)] hover:underline"
              >
                {t("providers.getKey")}
              </a>
            )}
          </Field>
        </>
      )}

      <div className="space-y-2">
        <Button
          type="button"
          size="sm"
          onClick={() => void runTest()}
          disabled={test.state === "testing" || (!isVertex && !baseUrl.trim())}
        >
          {test.state === "testing" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Zap size={14} />
          )}
          {test.state === "testing"
            ? t("providers.testing")
            : t("providers.test")}
        </Button>
        {test.state === "ok" && (
          <p className="text-[12px] text-emerald-500">{test.text}</p>
        )}
        {test.state === "error" && (
          <p className="break-words text-[11.5px] text-[var(--danger)]">
            {t("providers.testFail")}: {test.text}
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] pt-4">
        <Button type="button" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button
          type="submit"
          variant="primary"
          disabled={saving || (isVertex && !vertexJson.trim() && !hasStoredAccount)}
        >
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}
