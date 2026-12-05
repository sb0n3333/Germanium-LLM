import { useEffect, useState } from "react";
import {
  AudioLines,
  Check,
  Copy,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Play,
} from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { matchesModelType, modelDisplayName } from "../lib/modelNames";
import { useStore } from "../store";
import { Button, cx, Field, IconButton, Input, Select } from "./ui";

async function readAudioFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("could not read the audio file"));
    reader.readAsDataURL(file);
  });
}

export function SpeechStudio() {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);
  const loadModels = useStore((s) => s.loadModels);
  const openSettings = useStore((s) => s.openSettings);
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);

  const openaiProviders = providers.filter((p) => p.kind === "openai");
  const [providerId, setProviderId] = useState(
    openaiProviders[0]?.id ?? "",
  );
  const [mode, setMode] = useState<"tts" | "stt">("tts");

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const [ttsModel, setTtsModel] = useState("");
  const [ttsText, setTtsText] = useState("");
  const [voice, setVoice] = useState("alloy");
  const [ttsBusy, setTtsBusy] = useState(false);
  const [audio, setAudio] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  const [sttModel, setSttModel] = useState("");
  const [sttFile, setSttFile] = useState<{ name: string; data: string } | null>(
    null,
  );
  const [sttBusy, setSttBusy] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [sttError, setSttError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (openaiProviders.length === 0) return;
    if (!providerId || !openaiProviders.some((p) => p.id === providerId)) {
      setProviderId(openaiProviders[0].id);
    }
    // openaiProviders is derived from providers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers, providerId]);

  useEffect(() => {
    if (!ttsModel) return;
    const exists = models.some(
      (m) =>
        m.providerId === providerId &&
        m.enabled &&
        m.modelId === ttsModel &&
        matchesModelType(m, "tts"),
    );
    if (!exists) setTtsModel("");
  }, [models, providerId, ttsModel]);

  useEffect(() => {
    if (!sttModel) return;
    const exists = models.some(
      (m) =>
        m.providerId === providerId &&
        m.enabled &&
        m.modelId === sttModel &&
        matchesModelType(m, "stt"),
    );
    if (!exists) setSttModel("");
  }, [models, providerId, sttModel]);

  const providerModels = models.filter(
    (m) => m.providerId === providerId && m.enabled,
  );
  const ttsModels = providerModels.filter((m) => matchesModelType(m, "tts"));
  const sttModels = providerModels.filter((m) => matchesModelType(m, "stt"));

  const activeProvider = openaiProviders.find((p) => p.id === providerId);
  const canUse = Boolean(activeProvider);

  const generateSpeech = async () => {
    if (!providerId || !ttsText.trim()) return;
    const model = ttsModel || ttsModels[0]?.modelId;
    if (!model) {
      setTtsError(t("speech.noTtsModel"));
      return;
    }
    setTtsBusy(true);
    setTtsError(null);
    setAudio(null);
    try {
      const result = await api.synthesizeSpeech(
        providerId,
        model,
        ttsText.trim(),
        voice,
      );
      setAudio(result.audio);
    } catch (e) {
      setTtsError(String(e));
    } finally {
      setTtsBusy(false);
    }
  };

  const transcribe = async () => {
    if (!providerId || !sttFile) return;
    const model = sttModel || sttModels[0]?.modelId;
    if (!model) {
      setSttError(t("speech.noSttModel"));
      return;
    }
    setSttBusy(true);
    setSttError(null);
    setTranscript("");
    try {
      setTranscript(
        await api.transcribeAudio(
          providerId,
          model,
          sttFile.data,
          sttFile.name,
        ),
      );
    } catch (e) {
      setSttError(String(e));
    } finally {
      setSttBusy(false);
    }
  };

  if (openaiProviders.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <AudioLines size={26} />
        </div>
        <div>
          <p className="text-[14px] font-medium">{t("speech.noProvider")}</p>
          <p className="mt-1 max-w-sm text-[12.5px] text-[var(--text-muted)]">
            {t("speech.noProviderHint")}
          </p>
        </div>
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
        <AudioLines size={16} className="text-[var(--accent)]" />
        <span className="mr-1 text-[13.5px] font-medium">
          {t("speech.title")}
        </span>

        <div className="flex rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] p-0.5">
          {(["tts", "stt"] as const).map((item) => (
            <button
              key={item}
              onClick={() => setMode(item)}
              className={cx(
                "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                mode === item
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--text-faint)] hover:text-[var(--text)]",
              )}
            >
              {t(item === "tts" ? "speech.tts" : "speech.stt")}
            </button>
          ))}
        </div>

        <Select
          value={providerId}
          onChange={(e) => {
            setProviderId(e.target.value);
            setTtsModel("");
            setSttModel("");
            setAudio(null);
            setTranscript("");
          }}
          autoWidth
          minWidth={120}
          maxWidth={200}
          className="shrink-0"
        >
          {openaiProviders.map((provider) => (
            <option key={provider.id} value={provider.id}>
              {provider.name}
            </option>
          ))}
        </Select>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-5 px-5 py-6">
          {!canUse && (
            <p className="text-[12.5px] text-[var(--text-muted)]">
              {t("speech.noProviderHint")}
            </p>
          )}

          {mode === "tts" ? (
            <>
              <Field label={t("speech.model")} hint={t("speech.ttsHint")}>
                <Select
                  value={ttsModel || ttsModels[0]?.modelId || ""}
                  onChange={(e) => setTtsModel(e.target.value)}
                  autoWidth
                  minWidth={180}
                  maxWidth={420}
                  className="shrink-0"
                >
                  {ttsModels.length === 0 && (
                    <option value="">{t("speech.noTtsModel")}</option>
                  )}
                  {ttsModels.map((model) => (
                    <option key={model.id} value={model.modelId}>
                      {modelDisplayName(model.modelId)}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label={t("speech.voice")}>
                <Input
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                  placeholder="alloy"
                  spellCheck={false}
                />
              </Field>

              <Field label={t("speech.text")}>
                <textarea
                  value={ttsText}
                  onChange={(e) => setTtsText(e.target.value)}
                  rows={5}
                  placeholder={t("speech.textPlaceholder")}
                  className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] px-3 py-2 text-sm text-[var(--text)] placeholder:text-[var(--text-faint)] outline-none transition-colors focus:border-[var(--accent)]"
                />
              </Field>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  onClick={() => void generateSpeech()}
                  disabled={ttsBusy || !ttsText.trim()}
                >
                  {ttsBusy ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Play size={15} />
                  )}
                  {ttsBusy ? t("speech.generating") : t("speech.generate")}
                </Button>
                {ttsModels.length === 0 && (
                  <Button size="sm" onClick={() => openSettings("models")}>
                    {t("speech.manageModels")}
                  </Button>
                )}
              </div>

              {ttsError && (
                <p className="break-words text-[12px] text-[var(--danger)]">
                  {ttsError}
                </p>
              )}

              {audio && (
                <div className="surface-raised space-y-3 rounded-xl bg-[var(--bg-elev)] p-3">
                  <audio controls src={audio} className="w-full" />
                  <a
                    href={audio}
                    download="germanium-speech.mp3"
                    className="inline-flex items-center gap-1.5 text-[12px] text-[var(--accent)] hover:underline"
                  >
                    <Download size={14} />
                    {t("speech.download")}
                  </a>
                </div>
              )}
            </>
          ) : (
            <>
              <Field label={t("speech.model")} hint={t("speech.sttHint")}>
                <Select
                  value={sttModel || sttModels[0]?.modelId || ""}
                  onChange={(e) => setSttModel(e.target.value)}
                  autoWidth
                  minWidth={180}
                  maxWidth={420}
                  className="shrink-0"
                >
                  {sttModels.length === 0 && (
                    <option value="">{t("speech.noSttModel")}</option>
                  )}
                  {sttModels.map((model) => (
                    <option key={model.id} value={model.modelId}>
                      {modelDisplayName(model.modelId)}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label={t("speech.audioFile")}>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      setSttFile({
                        name: file.name,
                        data: await readAudioFile(file),
                      });
                      setTranscript("");
                      setSttError(null);
                    }}
                    className="max-w-full text-[12px] text-[var(--text-muted)] file:mr-2 file:rounded-lg file:border file:border-[var(--border)] file:bg-[var(--bg-elev-2)] file:px-3 file:py-1.5 file:text-[12px] file:text-[var(--text)]"
                  />
                  {sttFile && (
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                      <FileAudio size={13} />
                      <span className="max-w-[220px] truncate">
                        {sttFile.name}
                      </span>
                    </span>
                  )}
                </div>
              </Field>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  onClick={() => void transcribe()}
                  disabled={sttBusy || !sttFile}
                >
                  {sttBusy ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Mic size={15} />
                  )}
                  {sttBusy ? t("speech.transcribing") : t("speech.transcribe")}
                </Button>
                {sttModels.length === 0 && (
                  <Button size="sm" onClick={() => openSettings("models")}>
                    {t("speech.manageModels")}
                  </Button>
                )}
              </div>

              {sttError && (
                <p className="break-words text-[12px] text-[var(--danger)]">
                  {sttError}
                </p>
              )}

              {transcript && (
                <div className="surface-raised space-y-2 rounded-xl bg-[var(--bg-elev)] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
                      {t("speech.transcript")}
                    </span>
                    <IconButton
                      onClick={() => {
                        void navigator.clipboard.writeText(transcript);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                      title={t("chat.copy")}
                      className="h-7 w-7"
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </IconButton>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                    {transcript}
                  </p>
                </div>
              )}
            </>
          )}

          <p className="border-t border-[var(--border)] pt-3 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
            {t("speech.hint")}
          </p>
        </div>
      </div>
    </div>
  );
}
