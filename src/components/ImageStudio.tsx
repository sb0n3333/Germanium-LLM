import { useEffect, useRef, useState } from "react";
import {
  Download,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { api, type GeneratedImage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { matchesModelType, modelDisplayName } from "../lib/modelNames";
import { vendorFromModel } from "../lib/providerLogos";
import { useStore } from "../store";
import { Button, cx, Field, IconButton, Input, Select } from "./ui";
import { VendorLogo } from "./VendorLogo";

const SIZES = ["1024x1024", "1536x1024", "1024x1536", "512x512"];
const SIZE_RE = /^\d{2,5}x\d{2,5}$/;
const REFERENCE_MAX_BYTES = 12 * 1024 * 1024;

export function ImageStudio() {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const loadModels = useStore((s) => s.loadModels);
  const openSettings = useStore((s) => s.openSettings);
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const [providerId, setProviderId] = useState(providers[0]?.id ?? "");
  const [model, setModel] = useState("");
  const [customModel, setCustomModel] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState("1024x1024");
  const [customSize, setCustomSize] = useState("1344x768");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedImage | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [referenceName, setReferenceName] = useState("");
  const referenceInput = useRef<HTMLInputElement>(null);

  const imageModels = models.filter(
    (m) =>
      m.providerId === providerId &&
      m.enabled &&
      matchesModelType(m, "image"),
  );

  const effectiveSize = size === "custom" ? customSize.trim() : size;
  const sizeValid = size !== "custom" || SIZE_RE.test(effectiveSize);

  const pickReference = (file: File | undefined) => {
    if (!file) return;
    if (file.size > REFERENCE_MAX_BYTES) {
      setError(t("images.referenceTooLarge"));
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      setReference(String(reader.result));
      setReferenceName(file.name);
    };
    reader.onerror = () => setError(t("images.referenceReadFailed"));
    reader.readAsDataURL(file);
  };

  const generate = async () => {
    if (!providerId || !model.trim() || !prompt.trim() || !sizeValid) return;
    setBusy(true);
    setError(null);
    try {
      const image = await api.generateImage(
        providerId,
        model.trim(),
        prompt.trim(),
        effectiveSize,
        reference ?? undefined,
        reference ? referenceName : undefined,
      );
      setResult(image);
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
          <ImageIcon size={26} />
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
        <ImageIcon size={16} className="text-[var(--accent)]" />
        <span className="mr-1 text-[13.5px] font-medium">
          {t("images.title")}
        </span>

        <Select
          value={providerId}
          onChange={(e) => {
            setProviderId(e.target.value);
            setModel("");
            setCustomModel(false);
            setError(null);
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

        {model && !customModel && (
          <VendorLogo
            vendor={vendorFromModel(model)}
            className="h-6 w-6"
          />
        )}

        {customModel ? (
          <div className="flex min-w-0 items-center gap-1">
            <Input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={t("images.modelPlaceholder")}
              className="w-[250px] min-w-0 flex-1 font-mono text-[12.5px]"
              spellCheck={false}
              autoFocus
            />
            <IconButton
              onClick={() => {
                setCustomModel(false);
                setModel("");
              }}
              title={t("common.cancel")}
            >
              <X size={15} />
            </IconButton>
          </div>
        ) : (
          <Select
            value={model}
            onChange={(e) => {
              const value = e.target.value;
              if (value === "__custom__") {
                setCustomModel(true);
                setModel("");
              } else {
                setModel(value);
              }
            }}
            autoWidth
            minWidth={150}
            maxWidth={320}
            className="shrink-0"
          >
            <option value="">{t("images.selectModel")}</option>
            {imageModels.map((m) => (
              <option key={m.id} value={m.modelId}>
                {modelDisplayName(m.modelId)}
              </option>
            ))}
            {model && !imageModels.some((m) => m.modelId === model) && (
              <option value={model}>{model}</option>
            )}
            <option value="__custom__">{t("images.customModel")}</option>
          </Select>
        )}

        <Select
          value={size}
          onChange={(e) => setSize(e.target.value)}
          autoWidth
          minWidth={100}
          maxWidth={180}
          className="shrink-0"
        >
          {SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
          <option value="custom">{t("images.custom")}</option>
        </Select>

        {size === "custom" && (
          <Input
            value={customSize}
            onChange={(e) => setCustomSize(e.target.value)}
            placeholder={t("images.customSizePlaceholder")}
            className={`w-[130px] font-mono text-[12.5px] ${
              customSize.trim() && !SIZE_RE.test(customSize.trim())
                ? "border-[var(--danger)]"
                : ""
            }`}
            spellCheck={false}
          />
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-5 py-6">
          <Field label={t("images.prompt")}>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t("images.promptPlaceholder")}
              rows={4}
              className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg-elev)] px-3 py-2.5 text-[14px] text-[var(--text)] outline-none transition-colors placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
            />
          </Field>

          <Field label={t("images.reference")} hint={t("images.referenceHint")}>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={referenceInput}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  pickReference(e.target.files?.[0]);
                  e.currentTarget.value = "";
                }}
              />
              <Button onClick={() => referenceInput.current?.click()}>
                <ImagePlus size={15} />
                {t("images.chooseReference")}
              </Button>
              {reference && (
                <span className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elev)] p-1.5 pr-2">
                  <img
                    src={reference}
                    alt={referenceName}
                    className="h-10 w-10 shrink-0 rounded-lg object-cover"
                  />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-muted)]">
                    {referenceName}
                  </span>
                  <IconButton
                    className="h-6 w-6 shrink-0"
                    onClick={() => {
                      setReference(null);
                      setReferenceName("");
                    }}
                    title={t("images.removeReference")}
                  >
                    <X size={13} />
                  </IconButton>
                </span>
              )}
            </div>
          </Field>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              onClick={() => void generate()}
              disabled={
                busy || !model.trim() || !prompt.trim() || !sizeValid
              }
            >
              {busy ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Sparkles size={15} />
              )}
              {busy ? t("images.generating") : t("images.generate")}
            </Button>
            {imageModels.length === 0 && (
              <button
                className="text-[12px] text-[var(--text-muted)] hover:text-[var(--accent)]"
                onClick={() => openSettings("models")}
              >
                {t("images.noImageModels")}
              </button>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
              {error}
            </div>
          )}

          {result && (
            <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-elev)] p-3">
              <img
                src={`data:image/png;base64,${result.b64Json}`}
                alt={prompt}
                className="mx-auto max-h-[520px] rounded-xl object-contain"
              />
              {result.revisedPrompt && (
                <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">
                  {result.revisedPrompt}
                </p>
              )}
              <div className="mt-3 flex justify-end">
                <a
                  href={`data:image/png;base64,${result.b64Json}`}
                  download={`germanium-${Date.now()}.png`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--bg-elev-2)] px-3 text-[12.5px] text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
                >
                  <Download size={14} />
                  {t("images.download")}
                </a>
              </div>
            </div>
          )}

          {!result && !busy && (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border)] px-6 py-16 text-center">
              <ImageIcon size={30} className="text-[var(--text-faint)]" />
              <p className="text-[12.5px] text-[var(--text-faint)]">
                {t("images.emptyHint")}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
