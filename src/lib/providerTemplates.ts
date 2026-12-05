export type ProviderKind = "openai" | "anthropic" | "gemini" | "vertex";

type TemplateKind = ProviderKind;

export type ProviderTemplate = {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  /** Key in PROVIDER_LOGOS, when a vendor logo is available. */
  logo?: string;
  /** Where the user can create an API key. */
  docsUrl?: string;
  /** Local runtimes do not need an API key. */
  needsKey: boolean;
};

export const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  {
    id: "openai",
    name: "OpenAI",
    kind: "openai",
    baseUrl: "https://api.openai.com/v1",
    logo: "openai",
    docsUrl: "https://platform.openai.com/api-keys",
    needsKey: true,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    kind: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    logo: "anthropic",
    docsUrl: "https://console.anthropic.com/settings/keys",
    needsKey: true,
  },
  {
    id: "gemini",
    name: "Google Gemini",
    kind: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    logo: "google",
    docsUrl: "https://aistudio.google.com/apikey",
    needsKey: true,
  },
  {
    id: "vertex",
    name: "Google Vertex AI",
    kind: "vertex",
    baseUrl: "https://us-central1-aiplatform.googleapis.com",
    logo: "google",
    docsUrl: "https://console.cloud.google.com/iam-admin/serviceaccounts",
    needsKey: false,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    kind: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    logo: "deepseek",
    docsUrl: "https://platform.deepseek.com/api_keys",
    needsKey: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    docsUrl: "https://openrouter.ai/keys",
    needsKey: true,
  },
  {
    id: "proxyapi",
    name: "ProxyAPI",
    kind: "openai",
    baseUrl: "https://api.proxyapi.ru/v1",
    docsUrl: "https://proxyapi.ru/keys",
    needsKey: true,
  },
  {
    id: "groq",
    name: "Groq",
    kind: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    docsUrl: "https://console.groq.com/keys",
    needsKey: true,
  },
  {
    id: "mistral",
    name: "Mistral",
    kind: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    logo: "mistralai",
    docsUrl: "https://console.mistral.ai/api-keys",
    needsKey: true,
  },
  {
    id: "xai",
    name: "xAI",
    kind: "openai",
    baseUrl: "https://api.x.ai/v1",
    logo: "x-ai",
    docsUrl: "https://console.x.ai",
    needsKey: true,
  },
  {
    id: "together",
    name: "Together AI",
    kind: "openai",
    baseUrl: "https://api.together.xyz/v1",
    logo: "togethercomputer",
    docsUrl: "https://api.together.ai/settings/api-keys",
    needsKey: true,
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    kind: "openai",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    logo: "fireworks",
    docsUrl: "https://fireworks.ai/account/api-keys",
    needsKey: true,
  },
  {
    id: "perplexity",
    name: "Perplexity",
    kind: "openai",
    baseUrl: "https://api.perplexity.ai",
    logo: "perplexity",
    docsUrl: "https://www.perplexity.ai/settings/api",
    needsKey: true,
  },
  {
    id: "cerebras",
    name: "Cerebras",
    kind: "openai",
    baseUrl: "https://api.cerebras.ai/v1",
    docsUrl: "https://cloud.cerebras.ai",
    needsKey: true,
  },
  {
    id: "vsegpt",
    name: "VseGPT",
    kind: "openai",
    baseUrl: "https://api.vsegpt.ru/v1",
    docsUrl: "https://vsegpt.ru/User/Keys",
    needsKey: true,
  },
  {
    id: "ollama",
    name: "Ollama",
    kind: "openai",
    baseUrl: "http://localhost:11434/v1",
    needsKey: false,
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    kind: "openai",
    baseUrl: "http://localhost:1234/v1",
    needsKey: false,
  },
  {
    id: "vllm",
    name: "vLLM",
    kind: "openai",
    baseUrl: "http://localhost:8000/v1",
    needsKey: false,
  },
  {
    id: "localai",
    name: "LocalAI",
    kind: "openai",
    baseUrl: "http://localhost:8080/v1",
    needsKey: false,
  },
];

const SUFFIX = /\s+\((\d+)\)$/;

/** Strip a trailing " (N)" that uniqueProviderName adds. */
export function baseProviderName(name: string): string {
  return name.replace(SUFFIX, "").trim() || name.trim();
}

/**
 * Return a name that is not present in `existing`:
 * `OpenAI`, `OpenAI (2)`, `OpenAI (3)`, ...
 */
export function uniqueProviderName(
  existing: ArrayLike<string>,
  name: string,
): string {
  const base = baseProviderName(name);
  const taken = new Set<string>();
  for (let i = 0; i < existing.length; i += 1) {
    taken.add(existing[i].trim().toLowerCase());
  }
  if (!taken.has(base.toLowerCase())) return base;
  let index = 2;
  while (taken.has(`${base} (${index})`.toLowerCase())) index += 1;
  return `${base} (${index})`;
}

/** Match a saved provider against a template by kind and base URL. */
export function templateForProvider(provider: {
  kind: string;
  baseUrl: string;
}): ProviderTemplate | undefined {
  // Vertex endpoints depend on the configured location/project.
  if (provider.kind === "vertex") {
    return PROVIDER_TEMPLATES.find((template) => template.kind === "vertex");
  }
  const url = provider.baseUrl.trim().replace(/\/+$/, "").toLowerCase();
  return PROVIDER_TEMPLATES.find(
    (template) =>
      template.kind === (provider.kind as TemplateKind) &&
      template.baseUrl.replace(/\/+$/, "").toLowerCase() === url,
  );
}
