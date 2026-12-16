import { useEffect, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { api, type PermissionEntry } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useStore } from "../store";
import { Button, cx, IconButton, Input, Select, Textarea } from "./ui";

const TOOLS = [
  ["webSearch", "tools.webSearch"],
  ["sandbox", "tools.sandbox"],
  ["host", "tools.host"],
  ["memory", "tools.memory"],
  ["gui", "tools.gui"],
  ["skills", "tools.skills"],
  ["mcp", "tools.mcp"],
  ["readUrl", "tools.readUrl"],
] as const;

const REASONING = ["off", "minimal", "low", "medium", "high"] as const;

export function ChatSettingsModal() {
  const { t } = useI18n();
  const id = useStore((s) => s.chatSettingsId);
  const close = useStore((s) => s.closeChatSettings);
  const conv = useStore((s) =>
    s.conversations.find((item) => item.id === s.chatSettingsId) ?? null,
  );
  const assistants = useStore((s) => s.assistants);
  const folders = useStore((s) => s.folders);
  const providers = useStore((s) => s.providers);
  const toolSettings = useStore((s) => s.toolSettings);
  const setMode = useStore((s) => s.setMode);
  const setTemperature = useStore((s) => s.setTemperature);
  const applyAssistant = useStore((s) => s.applyAssistant);
  const clearAssistant = useStore((s) => s.clearAssistant);
  const setConversationKnowledge = useStore((s) => s.setConversationKnowledge);
  const setConversationToolState = useStore((s) => s.setConversationToolState);
  const setConversationFolder = useStore((s) => s.setConversationFolder);
  const setConversationTags = useStore((s) => s.setConversationTags);
  const setReasoning = useStore((s) => s.setReasoning);

  const [bases, setBases] = useState<{ id: string; name: string }[]>([]);
  const [basesOpen, setBasesOpen] = useState(false);
  const [tags, setTags] = useState("");
  const [temp, setTemp] = useState<number | null>(null);
  const [permissions, setPermissions] = useState<PermissionEntry[]>([]);
  const [policy, setPolicy] = useState<{ mode: string; context: string }>({
    mode: "",
    context: "",
  });
  const [promptDraft, setPromptDraft] = useState(conv?.customPrompt ?? "");

  const reloadPermissions = async () => {
    if (!id) return;
    try {
      setPermissions(await api.listPermissions(id));
    } catch {
      setPermissions([]);
    }
  };

  useEffect(() => {
    void reloadPermissions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const reloadBases = async () => {
    try {
      const list = await api.listKnowledgeBases();
      setBases(list.map((b) => ({ id: b.id, name: b.name })));
    } catch {
      // Keep the previous list if the refresh fails.
    }
  };

  useEffect(() => {
    setBasesOpen(false);
    if (!id) return;
    void reloadBases();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    setTags(conv?.tags.join(", ") ?? "");
    setTemp(conv?.temperature ?? null);
  }, [conv?.id, conv?.tags, conv?.temperature]);

  useEffect(() => {
    if (!id) return;
    void api
      .getConversationPromptPolicy(id)
      .then((value) =>
        setPolicy({
          mode: value.mode ?? "",
          context: value.context == null ? "" : value.context ? "1" : "0",
        }),
      )
      .catch(() => undefined);
  }, [id]);

  useEffect(() => {
    setPromptDraft(conv?.customPrompt ?? "");
  }, [conv?.id, conv?.customPrompt]);

  if (!id || !conv) return null;

  const savePrompt = async () => {
    await api.setConversationPrompt(conv.id, promptDraft);
    void useStore.getState().refreshConversations();
  };

  const savePolicy = (next: { mode: string; context: string }) => {
    setPolicy(next);
    void api.setConversationPromptPolicy(
      id,
      next.mode || null,
      next.context === "" ? null : next.context === "1",
    );
  };

  let overrides: Record<string, boolean> = {};
  try {
    overrides = conv.toolState ? JSON.parse(conv.toolState) : {};
  } catch {
    overrides = {};
  }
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
  const providerKind = providers.find((p) => p.id === conv.providerId)?.kind;
  const effectiveTemp =
    temp == null ? null : providerKind === "anthropic" ? Math.min(1, temp) : temp;

  const toggleTool = (key: string, value: boolean) => {
    void setConversationToolState(
      conv.id,
      JSON.stringify({ ...overrides, [key]: value }),
    );
  };

  const selectedBases =
    conv.knowledgeBaseIds && conv.knowledgeBaseIds.length > 0
      ? conv.knowledgeBaseIds
      : conv.knowledgeBaseId
        ? [conv.knowledgeBaseId]
        : [];
  const toggleBase = (baseId: string, checked: boolean) => {
    const next = checked
      ? Array.from(new Set([...selectedBases, baseId]))
      : selectedBases.filter((value) => value !== baseId);
    void setConversationKnowledge(conv.id, next);
  };
  const setAllBases = (checked: boolean) => {
    void setConversationKnowledge(
      conv.id,
      checked ? bases.map((base) => base.id) : [],
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="backdrop-in absolute inset-0 bg-black/50" onClick={close} />
      <div className="modal-in surface-raised-strong relative flex max-h-[86vh] w-full max-w-lg flex-col rounded-2xl border border-[var(--border)] bg-[var(--bg-elev)]">
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <h2 className="min-w-0 flex-1 truncate text-[14px] font-medium">
            {t("chatSettings.title")} — {conv.title || t("nav.untitled")}
          </h2>
          <IconButton onClick={close} title={t("common.close")}>
            <X size={16} />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[12.5px]">
          <section className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
              {t("context.mode")}
            </p>
            <div className="flex gap-1.5">
              {(["dialog", "agent"] as const).map((mode) => (
                <Button
                  key={mode}
                  size="sm"
                  variant={conv.mode === mode ? "primary" : "subtle"}
                  onClick={() => void setMode(mode)}
                >
                  {t(mode === "agent" ? "modes.agent" : "modes.dialog")}
                </Button>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("prompt.mode")}
              </span>
              <Select
                value={policy.mode}
                onChange={(e) =>
                  savePolicy({ ...policy, mode: e.target.value })
                }
                className="w-full"
              >
                <option value="">{t("prompt.inherit")}</option>
                <option value="full">{t("prompt.modeFull")}</option>
                <option value="noBase">{t("prompt.modeNoBase")}</option>
                <option value="custom">{t("prompt.modeCustom")}</option>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("prompt.custom")}
              </span>
              <Textarea
                value={promptDraft}
                onChange={(e) => setPromptDraft(e.target.value)}
                rows={4}
                placeholder={t("prompt.customPlaceholder")}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => void savePrompt()}
                disabled={
                  promptDraft.trim() === (conv.customPrompt ?? "").trim()
                }
              >
                {t("common.save")}
              </Button>
              <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-[var(--text-faint)]">
                {t("prompt.customHint")}
              </p>
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("prompt.includeContext")}
              </span>
              <Select
                value={policy.context}
                onChange={(e) =>
                  savePolicy({ ...policy, context: e.target.value })
                }
                className="w-full"
              >
                <option value="">{t("prompt.inherit")}</option>
                <option value="1">{t("prompt.contextOn")}</option>
                <option value="0">{t("prompt.contextOff")}</option>
              </Select>
            </label>
            <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
              {t("prompt.modeHint")}
            </p>
          </section>

          <section className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("assistants.preset")}
              </span>
              <Select
                value={conv.assistantId ?? ""}
                onChange={(e) => {
                  if (e.target.value) void applyAssistant(e.target.value);
                  else void clearAssistant();
                }}
                className="w-full"
              >
                <option value="">{t("assistants.none")}</option>
                {assistants.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("chat.reasoning")}
              </span>
              <Select
                value={conv.reasoningEffort ?? "off"}
                onChange={(e) => void setReasoning(e.target.value)}
                className="w-full"
              >
                {REASONING.map((level) => (
                  <option key={level} value={level}>
                    {t(`reasoning.${level}`)}
                  </option>
                ))}
              </Select>
            </label>
          </section>

          <section className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("context.temperature")}
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {effectiveTemp == null
                  ? t("context.temperatureDefault")
                  : effectiveTemp.toFixed(1)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={2}
              step={0.1}
              value={effectiveTemp ?? 0.7}
              onChange={(e) => setTemp(Number(e.target.value))}
              onPointerUp={() => {
                if (temp != null) void setTemperature(temp);
              }}
              className="w-full accent-[var(--accent)]"
            />
            <div className="flex flex-wrap gap-1.5">
              {[
                [0.1, "context.temperaturePrecise"],
                [0.7, "context.temperatureBalanced"],
                [1.0, "context.temperatureCreative"],
              ].map(([value, key]) => (
                <Button
                  key={key as string}
                  size="sm"
                  variant={effectiveTemp === value ? "primary" : "subtle"}
                  onClick={() => {
                    setTemp(value as number);
                    void setTemperature(value as number);
                  }}
                >
                  {t(key as string)}
                </Button>
              ))}
              <Button
                size="sm"
                variant={temp == null ? "primary" : "subtle"}
                onClick={() => {
                  setTemp(null);
                  void setTemperature(null);
                }}
              >
                {t("context.temperatureDefault")}
              </Button>
            </div>
          </section>

          <section className="space-y-1">
            <p className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
              {t("tools.chatTitle")}
            </p>
            <div className="grid grid-cols-2 gap-1">
              {TOOLS.map(([key, label]) => {
                const active =
                  overrides[key] ?? (global as Record<string, boolean>)[key] ?? true;
                return (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text-muted)]"
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(e) => toggleTool(key, e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    {t(label)}
                  </label>
                );
              })}
            </div>
          </section>

          <section className="space-y-1">
            <div className="flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("tools.permissionsTitle")}
              </p>
              {permissions.length > 0 && (
                <button
                  onClick={() => {
                    void api.clearSessionPermissions(id).then(reloadPermissions);
                  }}
                  className="text-[10.5px] text-[var(--text-faint)] hover:text-[var(--text)]"
                >
                  {t("tools.permissionsClearSession")}
                </button>
              )}
            </div>
            {permissions.length === 0 && (
              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                {t("tools.permissionsHint")}
              </p>
            )}
            <div className="space-y-1">
              {permissions.map((entry) => (
                <div
                  key={`${entry.scope}-${entry.tool}`}
                  className="flex items-center gap-2 rounded-md border border-[var(--border)] px-2 py-1"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {entry.tool}
                  </span>
                  <span className="text-[10px] uppercase tracking-wide text-[var(--text-faint)]">
                    {entry.scope === "project" ? t("tools.permissionProject") : t("tools.permissionSession")}
                  </span>
                  <button
                    onClick={() => {
                      void api
                        .revokePermission(id, entry.tool, entry.scope)
                        .then(reloadPermissions);
                    }}
                    className="text-[10.5px] text-[var(--danger)]"
                  >
                    {t("tools.permissionsRevoke")}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-1.5">
            <span className="block text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
              {t("knowledge.attach")}
            </span>
            <button
              type="button"
              aria-expanded={basesOpen}
              onClick={() => {
                if (!basesOpen) void reloadBases();
                setBasesOpen((open) => !open);
              }}
              className="ui-select flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-2.5 py-1.5 text-left text-[12px] text-[var(--text)]"
            >
              <span
                className={cx(
                  "min-w-0 flex-1 truncate",
                  selectedBases.length === 0 && "text-[var(--text-faint)]",
                )}
              >
                {selectedBases.length === 0
                  ? t("knowledge.noneSelected")
                  : bases
                      .filter((base) => selectedBases.includes(base.id))
                      .map((base) => base.name)
                      .join(", ") ||
                    t("knowledge.selectedCount", {
                      count: selectedBases.length,
                    })}
              </span>
              {selectedBases.length > 0 && (
                <span className="shrink-0 rounded-full bg-[var(--bg-hover)] px-1.5 text-[10.5px] text-[var(--text-faint)]">
                  {selectedBases.length}
                </span>
              )}
              <ChevronDown
                size={14}
                className={cx(
                  "shrink-0 text-[var(--text-faint)] transition-transform",
                  basesOpen && "rotate-180",
                )}
              />
            </button>
            {basesOpen && (
              <div className="surface-raised space-y-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-1.5">
                {bases.length > 0 && (
                  <div className="flex items-center justify-between gap-2 px-1">
                    <button
                      type="button"
                      onClick={() => setAllBases(true)}
                      className="text-[10.5px] text-[var(--accent)] hover:underline"
                    >
                      {t("knowledge.selectAll")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllBases(false)}
                      className="text-[10.5px] text-[var(--text-faint)] hover:text-[var(--text)]"
                    >
                      {t("knowledge.clearSelection")}
                    </button>
                  </div>
                )}
                <div className="max-h-52 space-y-0.5 overflow-y-auto">
                  {bases.map((base) => {
                    const checked = selectedBases.includes(base.id);
                    return (
                      <label
                        key={base.id}
                        className={cx(
                          "flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-[11.5px]",
                          checked
                            ? "border-[var(--accent)] text-[var(--text)]"
                            : "border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)]",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            toggleBase(base.id, e.target.checked)
                          }
                          className="h-3.5 w-3.5 accent-[var(--accent)]"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {base.name}
                        </span>
                      </label>
                    );
                  })}
                  {bases.length === 0 && (
                    <p className="px-2 py-2 text-[11.5px] text-[var(--text-faint)]">
                      {t("knowledge.empty")}
                    </p>
                  )}
                </div>
              </div>
            )}
            <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
              {t("knowledge.attachHint")}
            </p>
          </section>

          <section className="grid grid-cols-2 gap-2 border-t border-[var(--border)] pt-3">
            <label className="space-y-1">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("nav.folder")}
              </span>
              <Select
                value={conv.folderId ?? ""}
                onChange={(e) =>
                  void setConversationFolder(conv.id, e.target.value || null)
                }
                className="w-full"
              >
                <option value="">{t("nav.noFolder")}</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("nav.tags")}
              </span>
              <Input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                onBlur={() =>
                  void setConversationTags(
                    conv.id,
                    tags.split(",").map((tag) => tag.trim()).filter(Boolean),
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    void setConversationTags(
                      conv.id,
                      tags.split(",").map((tag) => tag.trim()).filter(Boolean),
                    );
                  }
                }}
                placeholder={t("nav.tagsPlaceholder")}
                className="h-8 text-[12px]"
              />
            </label>
          </section>
        </div>
      </div>
    </div>
  );
}
