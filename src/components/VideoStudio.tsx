import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Clapperboard, Download, Film, Loader2, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { matchesModelType } from "../lib/modelNames";
import { findRoleTarget } from "../lib/modelRoles";
import { useStore } from "../store";
import { Button, cx, Field, IconButton, Select, Textarea } from "./ui";
import { ModelPicker } from "./ModelPicker";

const DURATIONS = [4, 5, 8, 10, 15];
const ASPECTS = [
  { value: "16:9", size: "1280x720" },
  { value: "9:16", size: "720x1280" },
  { value: "1:1", size: "1024x1024" },
];

type HistoryItem = {
  file: string;
  prompt: string;
  model: string;
};

export function VideoStudio() {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const modelRoles = useStore((s) => s.modelRoles);
  const openSettings = useStore((s) => s.openSettings);
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);
  const fileRef = useRef<HTMLInputElement>(null);

  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState(5);
  const [aspect, setAspect] = useState("16:9");
  const [image, setImage] = useState<string | null>(null);
  const [imageName, setImageName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<HistoryItem | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);

  useEffect(() => {
    if (providerId) return;
    const target = findRoleTarget(models, modelRoles, "video");
    if (target) {
      setProviderId(target.providerId);
      setModel(target.model);
    } else if (providers[0]) {
      setProviderId(providers[0].id);
    }
  }, [providers, models, modelRoles, providerId]);

  const videoModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.providerId === providerId &&
          m.enabled &&
          matchesModelType(m, "video"),
      ),
    [models, providerId],
  );

  const pickImage = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImage(String(reader.result));
      setImageName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const generate = async () => {
    if (!providerId || !model || !prompt.trim()) return;
    const size = ASPECTS.find((a) => a.value === aspect)?.size ?? "1280x720";
    setBusy(true);
    setError(null);
    try {
      const result = await api.generateVideo(
        providerId,
        model,
        prompt.trim(),
        duration,
        size,
        image ?? undefined,
      );
      const item = { file: result.file, prompt: prompt.trim(), model };
      setCurrent(item);
      setHistory((list) => [item, ...list]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (providers.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Film size={26} />
        </div>
        <p className="max-w-sm text-[13px] text-[var(--text-muted)]">
          {t("chat.addProviderHint")}
        </p>
        <Button variant="primary" onClick={() => openSettings("providers")}>
          {t("providers.add")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header
        className={cx(
          "flex min-h-[52px] shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-1.5",
          sidebarCollapsed && "pl-14",
        )}
      >
        <Clapperboard size={16} className="text-[var(--accent)]" />
        <span className="mr-1 text-[13.5px] font-medium">{t("video.title")}</span>
        <Select
          value={providerId}
          onChange={(e) => {
            setProviderId(e.target.value);
            setModel(null);
          }}
          autoWidth
          minWidth={110}
          maxWidth={200}
          className="shrink-0"
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <ModelPicker
          models={videoModels}
          value={model}
          onChange={setModel}
          placeholder={t("video.selectModel")}
        />
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-5 py-6">
          <Field label={t("video.prompt")}>
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t("video.promptPlaceholder")}
              className="min-h-[110px]"
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("video.duration")}>
              <Select
                value={String(duration)}
                onChange={(e) => setDuration(Number(e.target.value))}
              >
                {DURATIONS.map((value) => (
                  <option key={value} value={value}>
                    {value} {t("video.seconds")}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("video.aspect")}>
              <Select value={aspect} onChange={(e) => setAspect(e.target.value)}>
                {ASPECTS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.value}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label={t("video.startFrame")} hint={t("video.startFrameHint")}>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => pickImage(e.target.files?.[0])}
              />
              <Button onClick={() => fileRef.current?.click()}>
                {t("video.chooseImage")}
              </Button>
              {imageName && (
                <span className="flex min-w-0 items-center gap-1 text-[12px] text-[var(--text-muted)]">
                  <span className="truncate">{imageName}</span>
                  <IconButton
                    className="h-6 w-6"
                    onClick={() => {
                      setImage(null);
                      setImageName("");
                    }}
                  >
                    <X size={13} />
                  </IconButton>
                </span>
              )}
            </div>
          </Field>

          {error && (
            <p className="break-words text-[12px] text-[var(--danger)]">{error}</p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              onClick={() => void generate()}
              disabled={busy || !model || !prompt.trim()}
            >
              {busy ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Sparkles size={15} />
              )}
              {busy ? t("video.generating") : t("video.generate")}
            </Button>
            {videoModels.length === 0 && (
              <button
                className="text-[12px] text-[var(--text-muted)] hover:text-[var(--accent)]"
                onClick={() => openSettings("models")}
              >
                {t("video.noModels")}
              </button>
            )}
          </div>

          {current && (
            <div className="space-y-2">
              <video
                key={current.file}
                src={convertFileSrc(current.file)}
                controls
                className="w-full rounded-xl border border-[var(--border)] bg-black"
              />
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                <span className="min-w-0 truncate">{current.prompt}</span>
                <a
                  href={convertFileSrc(current.file)}
                  download
                  className="ui-btn inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-1.5 text-[12px] text-[var(--text)]"
                >
                  <Download size={14} />
                  {t("video.download")}
                </a>
              </div>
            </div>
          )}

          {!current && !busy && (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-[var(--text-faint)]">
              <Film size={28} />
              <p className="max-w-sm text-[12.5px]">{t("video.emptyHint")}</p>
            </div>
          )}

          {history.length > 1 && (
            <div className="space-y-2 border-t border-[var(--border)] pt-3">
              <h3 className="text-[12.5px] font-medium text-[var(--text-muted)]">
                {t("video.history")}
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {history.map((item) => (
                  <button
                    key={item.file}
                    onClick={() => setCurrent(item)}
                    className={cx(
                      "flex flex-col gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-2 text-left text-[12px] transition-colors hover:border-[var(--border-strong)]",
                      current?.file === item.file && "border-[var(--accent)]",
                    )}
                  >
                    <span className="truncate text-[var(--text)]">{item.prompt}</span>
                    <span className="truncate text-[10.5px] text-[var(--text-faint)]">
                      {item.model}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
