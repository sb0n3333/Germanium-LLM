import { useEffect, useMemo, useState } from "react";
import type { Model } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { modelDisplayName } from "../lib/modelNames";
import { useStore } from "../store";
import { Button, Field, Input, Modal, ModalHeader, cx } from "./ui";

const TYPE_OPTIONS = [
  "chat",
  "image",
  "video",
  "tts",
  "stt",
  "embedding",
  "decision",
  "other",
] as const;

const MODALITIES = ["text", "image", "audio", "video"] as const;

const TOOL_KEYS = [
  "webSearch",
  "sandbox",
  "mcp",
  "readUrl",
  "host",
  "memory",
  "gui",
  "skills",
] as const;

type ToolKey = (typeof TOOL_KEYS)[number];

type Tab = "basic" | "advanced" | "tools";

function csvSet(value: string | null | undefined, fallback = ["text"]): string[] {
  const items = (value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return items.length ? items : fallback;
}

function parseTools(raw: string | null): Record<ToolKey, boolean> {
  const result = Object.fromEntries(
    TOOL_KEYS.map((key) => [key, true]),
  ) as Record<ToolKey, boolean>;
  if (!raw) return result;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    for (const key of TOOL_KEYS) {
      if (typeof value[key] === "boolean") result[key] = value[key] as boolean;
    }
  } catch {
    return result;
  }
  return result;
}

export function ModelEditModal({
  model,
  onClose,
}: {
  model: Model | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const updateModel = useStore((s) => s.updateModel);
  const usdRubRate = useStore((s) => s.usdRubRate);
  const [tab, setTab] = useState<Tab>("basic");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const autoName = useMemo(
    () => modelDisplayName(model?.modelId ?? ""),
    [model?.modelId],
  );

  const [modelId, setModelId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [type, setType] = useState<string>("chat");
  const [inputs, setInputs] = useState<string[]>(["text"]);
  const [outputs, setOutputs] = useState<string[]>(["text"]);
  const [tools, setTools] = useState(true);
  const [reasoning, setReasoning] = useState(true);
  const [context, setContext] = useState("");
  const [maxOutput, setMaxOutput] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [priceOutput, setPriceOutput] = useState("");
  const [priceCache, setPriceCache] = useState("");
  const [toolToggles, setToolToggles] = useState<Record<ToolKey, boolean>>(
    parseTools(null),
  );

  useEffect(() => {
    if (!model) return;
    setTab("basic");
    setError(null);
    setModelId(model.modelId);
    setDisplayName(model.displayName ?? "");
    setType((model.category ?? model.kind ?? "chat").trim() || "chat");
    setInputs(csvSet(model.inputModalities));
    setOutputs(csvSet(model.outputModalities));
    setTools(model.tools);
    setReasoning(model.reasoning);
    setContext(model.contextTokens?.toString() ?? "");
    setMaxOutput(model.maxOutputTokens?.toString() ?? "");
    setPriceInput(model.priceInput?.toString() ?? "");
    setPriceOutput(model.priceOutput?.toString() ?? "");
    setPriceCache(model.priceCacheRead?.toString() ?? "");
    setToolToggles(parseTools(model.toolsJson));
  }, [model]);

  if (!model) return null;

  const toggle = (
    list: string[],
    setList: (value: string[]) => void,
    value: string,
  ) => {
    if (value === "text") return;
    setList(
      list.includes(value)
        ? list.filter((item) => item !== value)
        : [...list, value],
    );
  };

  const numberOrNull = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const rate = usdRubRate && usdRubRate > 1 ? usdRubRate : null;
  const money = (value: string) => {
    const parsed = numberOrNull(value);
    if (parsed == null) return "—";
    return rate
      ? `${(parsed / rate).toFixed(2)} $`
      : `${parsed.toFixed(2)} ₽`;
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await updateModel(model.id, {
        modelId: modelId.trim(),
        displayName: displayName.trim() || null,
        category: type,
        inputModalities: inputs.join(","),
        outputModalities: outputs.join(","),
        tools,
        reasoning,
        contextTokens: numberOrNull(context),
        maxOutputTokens: numberOrNull(maxOutput),
        priceInput: numberOrNull(priceInput),
        priceOutput: numberOrNull(priceOutput),
        priceCacheRead: numberOrNull(priceCache),
        toolsJson: JSON.stringify(toolToggles),
      });
      onClose();
    } catch (e) {
      setError(String(e).replace(/^Error:\s*/i, ""));
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "basic", label: t("modelEdit.tabBasic") },
    { id: "advanced", label: t("modelEdit.tabAdvanced") },
    { id: "tools", label: t("modelEdit.tabTools") },
  ];

  return (
    <Modal open onClose={onClose}>
      <ModalHeader title={t("modelEdit.title")} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        <p className="mb-3 text-[12px] leading-relaxed text-[var(--text-muted)]">
          {t("modelEdit.hint")}
        </p>

        <div className="mb-4 flex gap-1 border-b border-[var(--border)]">
          {tabs.map((item) => (
            <button
              key={item.id}
              className={cx(
                "-mb-px border-b-2 px-3 py-1.5 text-[12.5px] transition-colors",
                tab === item.id
                  ? "border-[var(--accent)] text-[var(--text)]"
                  : "border-transparent text-[var(--text-faint)] hover:text-[var(--text)]",
              )}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === "basic" && (
          <div className="space-y-4">
            <Field label={t("modelEdit.modelId")} hint={t("modelEdit.modelIdHint")}>
              <Input
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="font-mono text-[12px]"
                spellCheck={false}
              />
            </Field>

            <Field
              label={t("modelEdit.displayName")}
              hint={t("modelEdit.displayNameHint")}
            >
              <Input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={autoName}
              />
            </Field>

            <Field label={t("modelEdit.modelType")}>
              <div className="flex flex-wrap gap-1.5">
                {TYPE_OPTIONS.map((option) => (
                  <button
                    key={option}
                    onClick={() => setType(option)}
                    className={cx(
                      "rounded-md border px-2.5 py-1 text-[12px] transition-colors",
                      type === option
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]"
                        : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]",
                    )}
                  >
                    {t(`models.${option}`)}
                  </button>
                ))}
              </div>
            </Field>

            <Field
              label={t("modelEdit.inputModalities")}
              hint={t("modelEdit.inputModalitiesHint")}
            >
              <ModalityChips
                values={inputs}
                onToggle={(value) => toggle(inputs, setInputs, value)}
              />
            </Field>

            <Field
              label={t("modelEdit.outputModalities")}
              hint={t("modelEdit.outputModalitiesHint")}
            >
              <ModalityChips
                values={outputs}
                onToggle={(value) => toggle(outputs, setOutputs, value)}
              />
            </Field>

            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("modelEdit.abilities")}
              </p>
              <AbilityRow
                title={t("modelEdit.toolCalling")}
                hint={t("modelEdit.toolCallingHint")}
                checked={tools}
                onChange={setTools}
              />
              <AbilityRow
                title={t("modelEdit.reasoningOutput")}
                hint={t("modelEdit.reasoningOutputHint")}
                checked={reasoning}
                onChange={setReasoning}
              />
            </div>
          </div>
        )}

        {tab === "advanced" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("models.contextTokens")}>
                <Input
                  type="number"
                  min={0}
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                />
              </Field>
              <Field label={t("models.maxOutput")}>
                <Input
                  type="number"
                  min={0}
                  value={maxOutput}
                  onChange={(e) => setMaxOutput(e.target.value)}
                />
              </Field>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <Field label={t("modelEdit.priceInput")}>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                />
              </Field>
              <Field label={t("modelEdit.priceOutput")}>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={priceOutput}
                  onChange={(e) => setPriceOutput(e.target.value)}
                />
              </Field>
              <Field label={t("modelEdit.priceCacheRead")}>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={priceCache}
                  onChange={(e) => setPriceCache(e.target.value)}
                />
              </Field>
            </div>
            <p className="text-[11.5px] leading-relaxed text-[var(--text-faint)]">
              {t("modelEdit.pricesHint")}
            </p>
            <p className="font-mono text-[11px] text-[var(--text-muted)]">
              {t("modelEdit.pricesApprox", {
                input: money(priceInput),
                output: money(priceOutput),
                cache: money(priceCache),
              })}
            </p>
          </div>
        )}

        {tab === "tools" && (
          <div className="space-y-2">
            <p className="mb-2 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
              {t("modelEdit.builtinToolsHint")}
            </p>
            {TOOL_KEYS.map((key) => (
              <AbilityRow
                key={key}
                title={t(`tools.${key}`)}
                hint={t(`modelEdit.tool.${key}`)}
                checked={toolToggles[key]}
                onChange={(value) =>
                  setToolToggles((previous) => ({ ...previous, [key]: value }))
                }
              />
            ))}
          </div>
        )}

        {error && (
          <p className="mt-3 text-[12px] text-[var(--danger)]">{error}</p>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border)] px-5 py-3">
        <Button variant="primary" onClick={() => void save()} disabled={busy}>
          {t("common.save")}
        </Button>
        <Button onClick={onClose} disabled={busy}>
          {t("common.cancel")}
        </Button>
      </div>
    </Modal>
  );
}

function ModalityChips({
  values,
  onToggle,
}: {
  values: string[];
  onToggle: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-1.5">
      {MODALITIES.map((item) => {
        const active = values.includes(item);
        const locked = item === "text";
        return (
          <button
            key={item}
            disabled={locked}
            onClick={() => onToggle(item)}
            className={cx(
              "rounded-md border px-2.5 py-1 text-[12px] transition-colors",
              active
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]"
                : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]",
              locked && "cursor-default opacity-90",
            )}
          >
            {t(`modelEdit.modality.${item}`)}
          </button>
        );
      })}
    </div>
  );
}

function AbilityRow({
  title,
  hint,
  checked,
  onChange,
}: {
  title: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-[var(--border)] px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] text-[var(--text)]">{title}</span>
        <span className="block text-[11px] leading-relaxed text-[var(--text-faint)]">
          {hint}
        </span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
      />
    </label>
  );
}
