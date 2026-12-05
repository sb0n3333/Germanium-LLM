import { useEffect, useMemo, useState } from "react";
import { Copy, Loader2, Scale, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { matchesModelType } from "../lib/modelNames";
import { findRoleTarget } from "../lib/modelRoles";
import { useStore } from "../store";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { Button, Field, Select, Textarea } from "./ui";

export function DecisionStudio() {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const modelRoles = useStore((s) => s.modelRoles);
  const chatDefault = useStore((s) => s.chatDefault);

  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState("");
  const [criteria, setCriteria] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (providerId) return;
    const target =
      findRoleTarget(models, modelRoles, "decision") ?? chatDefault ?? null;
    if (target) {
      setProviderId(target.providerId);
      setModel(target.model);
    } else if (providers[0]) {
      setProviderId(providers[0].id);
      const first = models.find(
        (m) => m.providerId === providers[0].id && matchesModelType(m, "chat"),
      );
      setModel(first?.modelId ?? null);
    }
  }, [providers, models, modelRoles, chatDefault, providerId]);

  const chatModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.providerId === providerId &&
          m.enabled &&
          matchesModelType(m, "chat"),
      ),
    [models, providerId],
  );

  const analyze = async () => {
    if (!providerId || !model || !question.trim()) return;
    const list = options
      .split(/\n+/)
      .map((line) => line.replace(/^\s*[-*\d.)]+\s*/, "").trim())
      .filter(Boolean);
    if (list.length < 2) {
      setError(t("decision.needOptions"));
      return;
    }
    setBusy(true);
    setError(null);
    setResult("");
    try {
      const text = await api.analyzeDecision(
        providerId,
        model,
        question.trim(),
        list,
        criteria
          .split(/[,\n;]+/)
          .map((item) => item.trim())
          .filter(Boolean),
      );
      setResult(text);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--border)] px-6">
        <Scale size={18} className="text-[var(--text-muted)]" />
        <h2 className="text-[14px] font-semibold">{t("decision.title")}</h2>
      </div>

      <div className="flex min-h-0 flex-1 overflow-y-auto">
        <div className="w-[380px] shrink-0 space-y-3 border-r border-[var(--border)] p-5">
          <Field label={t("decision.question")}>
            <Textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t("decision.questionPlaceholder")}
              className="min-h-[90px]"
            />
          </Field>
          <Field label={t("decision.options")} hint={t("decision.optionsHint")}>
            <Textarea
              value={options}
              onChange={(e) => setOptions(e.target.value)}
              placeholder={t("decision.optionsPlaceholder")}
              className="min-h-[130px] font-mono text-[12.5px]"
            />
          </Field>
          <Field label={t("decision.criteria")} hint={t("decision.criteriaHint")}>
            <Textarea
              value={criteria}
              onChange={(e) => setCriteria(e.target.value)}
              placeholder={t("decision.criteriaPlaceholder")}
              className="min-h-[70px]"
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("decision.provider")}>
              <Select
                value={providerId}
                onChange={(e) => {
                  setProviderId(e.target.value);
                  const first = models.find(
                    (m) =>
                      m.providerId === e.target.value &&
                      m.enabled &&
                      matchesModelType(m, "chat"),
                  );
                  setModel(first?.modelId ?? null);
                }}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("decision.model")}>
              <ModelPicker
                models={chatModels}
                value={model}
                onChange={setModel}
                placeholder={t("chat.selectModel")}
              />
            </Field>
          </div>

          {error && (
            <p className="break-words text-[12px] text-[var(--danger)]">{error}</p>
          )}

          <Button
            variant="primary"
            onClick={() => void analyze()}
            disabled={busy || !question.trim() || !model}
            className="w-full"
          >
            {busy ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Sparkles size={15} />
            )}
            {t("decision.analyze")}
          </Button>
        </div>

        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          {!result && !busy && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[var(--text-faint)]">
              <Scale size={28} />
              <p className="max-w-sm text-[12.5px] leading-relaxed">
                {t("decision.emptyHint")}
              </p>
            </div>
          )}
          {busy && (
            <div className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
              <Loader2 size={15} className="animate-spin" />
              {t("decision.analyzing")}
            </div>
          )}
          {result && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Button size="sm" onClick={() => void copy()}>
                  <Copy size={14} />
                  {copied ? t("decision.copied") : t("decision.copy")}
                </Button>
              </div>
              <Markdown content={result} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
