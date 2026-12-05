const SPECIAL: Record<string, string> = {
  ai: "AI",
  api: "API",
  asr: "ASR",
  audio: "Audio",
  chat: "Chat",
  claude: "Claude",
  code: "Code",
  coder: "Coder",
  deepseek: "DeepSeek",
  embedding: "Embedding",
  flash: "Flash",
  flux: "FLUX",
  gemini: "Gemini",
  gemma: "Gemma",
  glm: "GLM",
  gpt: "GPT",
  grok: "Grok",
  haiku: "Haiku",
  image: "Image",
  instruct: "Instruct",
  kimi: "Kimi",
  lite: "Lite",
  llama: "Llama",
  llm: "LLM",
  max: "Max",
  mini: "Mini",
  ministral: "Ministral",
  mistral: "Mistral",
  nano: "Nano",
  nova: "Nova",
  ocr: "OCR",
  opus: "Opus",
  phi: "Phi",
  preview: "Preview",
  pro: "Pro",
  qwen: "Qwen",
  reasoning: "Reasoning",
  rerank: "Rerank",
  sdxl: "SDXL",
  sonnet: "Sonnet",
  speech: "Speech",
  stt: "STT",
  thinking: "Thinking",
  transcribe: "Transcribe",
  tts: "TTS",
  turbo: "Turbo",
  ultra: "Ultra",
  video: "Video",
  vision: "Vision",
  vl: "VL",
  vlm: "VLM",
};

function formatToken(token: string): string {
  if (!token) return token;

  const lower = token.toLowerCase();
  if (SPECIAL[lower]) return SPECIAL[lower];

  // qwen3, llama3.1, gemma2, ...
  const prefixed = token.match(/^([A-Za-z]+)(\d.*)$/);
  if (prefixed) {
    const base = SPECIAL[prefixed[1].toLowerCase()];
    if (base) return `${base}${prefixed[2]}`;
  }

  // Parameter sizes: 7b, 72b, 1.5b, 8k.
  if (/^\d+(?:\.\d+)?[bBkKmM]$/.test(token)) {
    return token.slice(0, -1) + token.slice(-1).toUpperCase();
  }

  // Leading digits: 4o, 4.5, 8b, ...
  if (/^\d/.test(token)) return token;

  return token.charAt(0).toUpperCase() + token.slice(1);
}

/// Human-readable model name derived from its API id.
/// `openai/gpt-5.4-mini` -> `GPT-5.4 Mini`.
export function modelDisplayName(modelId: string | null | undefined): string {
  const raw = (modelId ?? "").trim();
  if (!raw) return "";

  const base = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  const tokens = base.split(/[-_:\s]+/).filter(Boolean);
  const name = tokens.map(formatToken).join(" ");
  return name || raw;
}

/// Normalized functional type: category when present, otherwise kind.
export function modelCategory(model: { category?: string | null; kind: string }): string {
  return (model.category ?? "").trim() || model.kind;
}

/// Match a model against a UI type filter. Categories are authoritative when
/// present; kind is the fallback for models added before categories existed.
export function matchesModelType(
  model: { category?: string | null; kind: string },
  type: string,
): boolean {
  if (type === "all") return true;
  return modelCategory(model) === type;
}
