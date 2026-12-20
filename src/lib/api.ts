import { invoke } from "@tauri-apps/api/core";

export type Provider = {
  id: string;
  name: string;
  kind: string;
  baseUrl: string;
  enabled: boolean;
  hasKey: boolean;
};

export type VertexInput = {
  serviceAccountJson?: string;
  location?: string;
};

export type VertexConfig = {
  project: string;
  location: string;
  filename: string;
  hasServiceAccount: boolean;
};

export type ProviderInput = {
  id?: string;
  name: string;
  kind: string;
  baseUrl: string;
  apiKey?: string;
  vertex?: VertexInput;
};

export type Model = {
  id: string;
  providerId: string;
  modelId: string;
  kind: "chat" | "image" | "other";
  enabled: boolean;
  vision: boolean;
  tools: boolean;
  reasoning: boolean;
  contextTokens: number | null;
  maxOutputTokens: number | null;
  priceInput: number | null;
  priceOutput: number | null;
  priceCacheRead: number | null;
  category: string | null;
  createdAt: number;
  displayName: string | null;
  inputModalities: string;
  outputModalities: string;
  toolsJson: string | null;
};

export type Attachment = {
  name: string;
  mime: string;
  kind: "image" | "text" | "audio" | "video";
  data: string;
  format?: string;
  pages?: number;
  chars?: number;
  truncated?: boolean;
  error?: string;
  warnings?: string[];
};

export type ExtractedDocument = {
  text: string;
  format: string;
  pages: number | null;
  chars: number;
  truncated: boolean;
  warnings: string[];
};

export type Conversation = {
  id: string;
  title: string;
  assistantId: string | null;
  providerId: string | null;
  model: string | null;
  reasoningEffort: string | null;
  toolsEnabled: boolean;
  mode: "dialog" | "agent";
  summary: string | null;
  summaryUpto: number | null;
  summaryUptoId: string | null;
  summaryFile: string | null;
  customPrompt: string | null;
  activeLeafId: string | null;
  toolState: string | null;
  knowledgeBaseId: string | null;
  knowledgeBaseIds: string[];
  pinned: boolean;
  folderId: string | null;
  tags: string[];
  temperature: number | null;
  createdAt: number;
  updatedAt: number;
};

export type Folder = {
  id: string;
  name: string;
  color: string | null;
  position: number;
  createdAt: number;
};

export type FolderInput = {
  id?: string | null;
  name: string;
  color?: string | null;
  position?: number | null;
};

export type AssistantPreset = {
  id: string;
  name: string;
  description: string;
  avatar: string | null;
  systemPrompt: string;
  providerId: string | null;
  model: string | null;
  temperature: number | null;
  reasoningEffort: string | null;
  toolsJson: string | null;
  knowledgeBaseId: string | null;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
};

export type AssistantInput = {
  id?: string | null;
  name: string;
  description: string;
  avatar?: string | null;
  systemPrompt: string;
  providerId?: string | null;
  model?: string | null;
  temperature?: number | null;
  reasoningEffort?: string | null;
  toolsJson?: string | null;
  knowledgeBaseId?: string | null;
};

export type PromptTemplate = {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
};

export type PromptTemplateInput = {
  id?: string | null;
  title: string;
  body: string;
};

export type MessageSearchHit = {
  messageId: string;
  conversationId: string;
  conversationTitle: string;
  role: string;
  model: string | null;
  snippet: string;
  createdAt: number;
};

export type DiffStat = {
  added: number;
  removed: number;
  lines: string[];
};

export type PromptPolicy = { mode: string; context: boolean };
export type ChatPromptPolicy = { mode: string | null; context: boolean | null };

export type ToolStep = {
  kind: string;
  name: string;
  args: string;
  output: string;
  denied: boolean;
  status?: string;
  durationMs: number | null;
  diff: DiffStat | null;
};

export type Message = {
  id: string;
  conversationId: string;
  parentId: string | null;
  role: "user" | "assistant" | "system";
  content: string;
  thinking: string | null;
  attachments: Attachment[];
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number | null;
  ttftMs: number | null;
  model: string | null;
  providerId: string | null;
  steps: ToolStep[];
  reasoningMs: number | null;
  createdAt: number;
  branchCount: number;
  branchIndex: number;
};

export type GeneratedImage = {
  b64Json: string;
  revisedPrompt: string | null;
};

export type GeneratedVideo = {
  file: string;
  mime: string;
};

export type SearchConfig = {
  provider: string;
  hasKey: boolean;
  searxngUrl: string;
  folderId: string;
  keyless: boolean;
  ready: boolean;
};

export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
};

export type CompactResult = {
  summary: string;
  file: string;
  messages: number;
};

export type SandboxConfig = {
  enabled: boolean;
  distro: string;
  workspace: string;
  available: boolean;
  distros: string[];
  ready: boolean;
};

export type HostConfig = {
  enabled: boolean;
  folders: string[];
  ready: boolean;
};

export type Memory = {
  id: string;
  content: string;
  tags: string[];
  sourceConversationId: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
};

export type SkillInfo = {
  id: string;
  name: string;
  description: string;
  source: "global" | "project" | string;
  path: string;
};

export type McpServerConfig = {
  id: string;
  name: string;
  transport: "stdio" | "http" | "sse";
  url: string;
  headers: Record<string, string>;
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
  enabled: boolean;
  disabledTools: string[];
};

export type PluginInfo = {
  id: string;
  source: "global" | "project" | string;
  name: string;
  description: string;
  version: string;
  enabled: boolean;
  path: string;
  servers: number;
};

export type ToolExecutionMode = "classic" | "stepwise" | "opencode";

export type ToolSettings = {
  webSearch: boolean;
  sandbox: boolean;
  mcp: boolean;
  readUrl: boolean;
  host: boolean;
  memory: boolean;
  gui: boolean;
  skills: boolean;
};

export type ToolOverride = {
  webSearch?: boolean;
  sandbox?: boolean;
  mcp?: boolean;
  readUrl?: boolean;
  host?: boolean;
  memory?: boolean;
  gui?: boolean;
  skills?: boolean;
};

export type ModelTarget = {
  providerId: string;
  model: string;
};

export type Preferences = {
  modelRoles: Record<string, ModelTarget>;
  chatDefault: ModelTarget | null;
  defaultProvider: string | null;
  lastConversation: string | null;
};

export type McpToolInfo = {
  server: string;
  exposedName: string;
  name: string;
  description: string;
  inputSchema: unknown;
};

export type McpServerTestResult = {
  tools: McpToolInfo[];
};

export type CurrencyRate = {
  rate: number | null;
  fetchedAt: number;
};

export type SpeechAudio = {
  audio: string;
  mime: string;
};

export type Task = {
  id: string;
  title: string;
  prompt: string;
  providerId: string | null;
  model: string | null;
  scheduleKind: "manual" | "interval" | "daily";
  intervalMinutes: number | null;
  dailyTime: string | null;
  enabled: boolean;
  nextRunAt: number | null;
  createdAt: number;
  updatedAt: number;
  lastStatus: string | null;
  lastRunAt: number | null;
};

export type TaskInput = {
  id?: string | null;
  title: string;
  prompt: string;
  providerId: string | null;
  model: string | null;
  scheduleKind: string;
  intervalMinutes: number | null;
  dailyTime: string | null;
  enabled: boolean;
};

export type TaskRun = {
  id: string;
  taskId: string;
  status: "running" | "done" | "error";
  output: string | null;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
};

export type KnowledgeBase = {
  id: string;
  name: string;
  providerId: string;
  model: string;
  chunkCount: number;
  sourceCount: number;
  createdAt: number;
  updatedAt: number;
};

export type KnowledgeSource = {
  source: string;
  chunks: number;
  chars: number;
};

export type KnowledgeHit = {
  source: string;
  content: string;
  score: number;
  baseId: string;
  baseName: string;
};

export type IntegrationsConfig = {
  discordEnabled: boolean;
  discordPrivacy: "status" | "mode" | "model";
  discordClientId: string;
  aimpEnabled: boolean;
};

export type AimpStatus = {
  available: boolean;
  playing: boolean;
  title: string;
  artist: string;
  positionMs: number;
  durationMs: number;
};

/// File names can contain Cyrillic, so they travel as base64 inside an ASCII
/// header. The backend decodes them back to UTF-8.
function base64Header(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export const api = {
  listProviders: () => invoke<Provider[]>("list_providers"),
  saveProvider: (input: ProviderInput) =>
    invoke<Provider>("save_provider", { input }),
  getVertexConfig: (providerId: string) =>
    invoke<VertexConfig | null>("get_vertex_config", { providerId }),
  testProvider: (input: ProviderInput) =>
    invoke<string[]>("test_provider", { input }),
  deleteProvider: (id: string) => invoke<void>("delete_provider", { id }),
  setApiKey: (providerId: string, apiKey: string) =>
    invoke<boolean>("set_api_key", { providerId, apiKey }),
  hasApiKey: (providerId: string) =>
    invoke<boolean>("has_api_key", { providerId }),

  listModels: (providerId?: string | null, kind?: string | null) =>
    invoke<Model[]>("list_models", {
      providerId: providerId ?? null,
      kind: kind ?? null,
    }),
  refreshModels: (providerId: string) =>
    invoke<Model[]>("refresh_models", { providerId }),
  addModel: (providerId: string, modelId: string, kind: string) =>
    invoke<void>("add_model", { providerId, modelId, kind }),
  setModelKind: (id: string, kind: string) =>
    invoke<void>("set_model_kind", { id, kind }),
  extractDocument: async (file: File) =>
    invoke<ExtractedDocument>(
      "extract_document",
      new Uint8Array(await file.arrayBuffer()),
      {
        headers: {
          "x-file-name": base64Header(file.name),
          "x-file-mime": base64Header(file.type || ""),
        },
      },
    ),
  deleteModel: (id: string) => invoke<void>("delete_model", { id }),
  setModelEnabled: (id: string, enabled: boolean) =>
    invoke<void>("set_model_enabled", { id, enabled }),
  updateModel: (id: string, patch: Record<string, unknown>) =>
    invoke<void>("update_model", { id, patch }),
  updateModelCapabilities: (
    id: string,
    vision: boolean,
    tools: boolean,
    reasoning: boolean,
  ) =>
    invoke<void>("update_model_capabilities", {
      id,
      vision,
      tools,
      reasoning,
    }),

  getSearchConfig: () => invoke<SearchConfig>("get_search_config"),
  setSearchConfig: (
    provider: string,
    apiKey?: string,
    searxngUrl?: string,
    folderId?: string,
  ) =>
    invoke<SearchConfig>("set_search_config", {
      provider,
      apiKey,
      searxngUrl,
      folderId,
    }),
  testSearch: (query: string) =>
    invoke<SearchResult[]>("test_search", { query }),

  getSandboxConfig: () => invoke<SandboxConfig>("get_sandbox_config"),
  setSandboxConfig: (enabled: boolean, distro: string, workspace: string) =>
    invoke<SandboxConfig>("set_sandbox_config", {
      enabled,
      distro,
      workspace,
    }),
  testSandbox: () => invoke<string>("test_sandbox"),

  getHostConfig: () => invoke<HostConfig>("get_host_config"),
  setHostConfig: (enabled: boolean, folders: string[]) =>
    invoke<HostConfig>("set_host_config", { enabled, folders }),
  testHostConfig: () => invoke<string>("test_host_config"),

  listMemories: () => invoke<Memory[]>("list_memories"),
  addMemory: (content: string, tags: string[], pinned: boolean) =>
    invoke<Memory>("add_memory", { content, tags, pinned }),
  updateMemory: (
    id: string,
    content: string,
    tags: string[],
    pinned: boolean,
  ) =>
    invoke<Memory | null>("update_memory", {
      id,
      content,
      tags,
      pinned,
    }),
  deleteMemory: (id: string) => invoke<boolean>("delete_memory", { id }),
  clearMemories: () => invoke<void>("clear_memories"),

  listSkills: (conversationId?: string | null) =>
    invoke<SkillInfo[]>("skills_list", {
      conversationId: conversationId ?? null,
    }),
  readSkill: (id: string, conversationId?: string | null) =>
    invoke<string>("skills_read", {
      id,
      conversationId: conversationId ?? null,
    }),
  openSkillsFolder: (source: string, conversationId?: string | null) =>
    invoke<string>("skills_open_folder", {
      source,
      conversationId: conversationId ?? null,
    }),
  deleteSkill: (
    id: string,
    source: string,
    conversationId?: string | null,
  ) =>
    invoke<void>("skills_delete", {
      id,
      source,
      conversationId: conversationId ?? null,
    }),

  listPlugins: (conversationId?: string | null) =>
    invoke<PluginInfo[]>("plugins_list", {
      conversationId: conversationId ?? null,
    }),
  setPluginEnabled: (
    id: string,
    enabled: boolean,
    conversationId?: string | null,
  ) =>
    invoke<PluginInfo[]>("plugins_set_enabled", {
      id,
      enabled,
      conversationId: conversationId ?? null,
    }),
  openPluginsFolder: (source: string, conversationId?: string | null) =>
    invoke<string>("plugins_open_folder", {
      source,
      conversationId: conversationId ?? null,
    }),

  getMcpServers: () => invoke<McpServerConfig[]>("get_mcp_servers"),
  setMcpServers: (servers: McpServerConfig[]) =>
    invoke<McpServerConfig[]>("set_mcp_servers", { servers }),
  testMcpServer: (server: McpServerConfig) =>
    invoke<McpServerTestResult>("test_mcp_server", { server }),

  getUsdRubRate: () => invoke<CurrencyRate>("get_usd_rub_rate"),

  synthesizeSpeech: (
    providerId: string,
    model: string,
    text: string,
    voice: string,
  ) =>
    invoke<SpeechAudio>("synthesize_speech", {
      providerId,
      model,
      text,
      voice,
    }),
  transcribeAudio: (
    providerId: string,
    model: string,
    audio: string,
    filename: string,
  ) =>
    invoke<string>("transcribe_audio", {
      providerId,
      model,
      audio,
      filename,
    }),

  listConversations: () => invoke<Conversation[]>("list_conversations"),
  createConversation: (
    providerId: string | null,
    model: string | null,
    assistantId?: string | null,
  ) =>
    invoke<Conversation>("create_conversation", {
      providerId,
      model,
      assistantId: assistantId ?? null,
    }),
  deleteConversation: (id: string) =>
    invoke<void>("delete_conversation", { id }),
  renameConversation: (id: string, title: string) =>
    invoke<void>("rename_conversation", { id, title }),
  updateConversationModel: (
    id: string,
    providerId: string | null,
    model: string | null,
  ) => invoke<void>("update_conversation_model", { id, providerId, model }),
  updateConversationReasoning: (id: string, effort: string | null) =>
    invoke<void>("update_conversation_reasoning", { id, effort }),
  updateConversationTools: (id: string, enabled: boolean) =>
    invoke<void>("update_conversation_tools", { id, enabled }),
  updateConversationMode: (id: string, mode: string) =>
    invoke<void>("update_conversation_mode", { id, mode }),
  clearConversation: (id: string) =>
    invoke<void>("clear_conversation", { id }),
  compactConversation: (conversationId: string) =>
    invoke<CompactResult>("compact_conversation", { conversationId }),
  updateModelContext: (
    id: string,
    contextTokens: number | null,
    maxOutputTokens: number | null,
  ) =>
    invoke<void>("update_model_context", {
      id,
      contextTokens,
      maxOutputTokens,
    }),
  syncModelContext: (providerId: string) =>
    invoke<number>("sync_model_context", { providerId }),

  listMessages: (conversationId: string) =>
    invoke<Message[]>("list_messages", { conversationId }),
  sendChat: (
    conversationId: string,
    content: string,
    requestId: string,
    attachments: Attachment[],
    confirmMode: string,
    parentId?: string | null,
    edit?: boolean,
  ) =>
    invoke<void>("send_chat", {
      conversationId,
      content,
      requestId,
      attachments,
      confirmMode,
      parentId: parentId ?? null,
      edit: edit ?? false,
    }),
  cancelChat: (requestId: string) =>
    invoke<void>("cancel_chat", { requestId }),
  confirmTool: (
    callId: string,
    decision: "allow" | "deny" | "session" | "project" | "background",
  ) => invoke<void>("confirm_tool", { callId, decision }),

  listTasks: () => invoke<Task[]>("list_tasks"),
  saveTask: (input: TaskInput) => invoke<Task>("save_task", { input }),
  deleteTask: (id: string) => invoke<void>("delete_task", { id }),
  listTaskRuns: (taskId: string, limit?: number) =>
    invoke<TaskRun[]>("list_task_runs", { taskId, limit: limit ?? null }),
  runTask: (taskId: string) => invoke<string>("run_task", { taskId }),

  listKnowledgeBases: () =>
    invoke<KnowledgeBase[]>("list_knowledge_bases"),
  saveKnowledgeBase: (input: {
    id?: string | null;
    name: string;
    providerId: string;
    model: string;
  }) => invoke<KnowledgeBase>("save_knowledge_base", { input }),
  deleteKnowledgeBase: (id: string) =>
    invoke<void>("delete_knowledge_base", { id }),
  listKnowledgeSources: (baseId: string) =>
    invoke<KnowledgeSource[]>("list_knowledge_sources", { baseId }),
  deleteKnowledgeSource: (baseId: string, source: string) =>
    invoke<void>("delete_knowledge_source", { baseId, source }),
  addKnowledgeText: (baseId: string, source: string, text: string) =>
    invoke<number>("add_knowledge_text", { baseId, source, text }),
  addKnowledgeFile: (
    baseId: string,
    name: string,
    mime: string,
    data: string,
  ) =>
    invoke<number>("add_knowledge_file", { baseId, name, mime, data }),
  searchKnowledge: (baseId: string, query: string, limit?: number) =>
    invoke<KnowledgeHit[]>("search_knowledge", {
      baseId,
      query,
      limit: limit ?? null,
    }),
  setConversationKnowledge: (id: string, baseIds: string[]) =>
    invoke<string[]>("set_conversation_knowledge", { id, baseIds }),

  getIntegrations: () => invoke<IntegrationsConfig>("get_integrations"),
  setIntegrations: (
    discordEnabled: boolean,
    discordPrivacy: string,
    discordClientId: string,
    aimpEnabled: boolean,
  ) =>
    invoke<IntegrationsConfig>("set_integrations", {
      discordEnabled,
      discordPrivacy,
      discordClientId,
      aimpEnabled,
    }),
  updateDiscordPresence: (mode: string, model: string, view: string) =>
    invoke<void>("update_discord_presence", { mode, model, view }),
  aimpStatus: () => invoke<AimpStatus>("aimp_status"),
  aimpControl: (action: string) =>
    invoke<AimpStatus>("aimp_control", { action }),

  getPreferences: () => invoke<Preferences>("get_preferences"),
  setModelRoles: (roles: Record<string, ModelTarget>) =>
    invoke<void>("set_model_roles", { roles }),
  setChatDefault: (target: ModelTarget | null) =>
    invoke<void>("set_chat_default", { target }),
  setDefaultProvider: (providerId: string | null) =>
    invoke<void>("set_default_provider", { providerId }),
  setLastConversation: (id: string | null) =>
    invoke<void>("set_last_conversation", { id }),

  getCustomPrompt: () => invoke<string>("get_custom_prompt"),
  setCustomPrompt: (prompt: string) =>
    invoke<void>("set_custom_prompt", { prompt }),
  getPromptPolicy: () => invoke<PromptPolicy>("get_prompt_policy"),
  setPromptPolicy: (mode: string, context: boolean) =>
    invoke<void>("set_prompt_policy", { mode, context }),
  getConversationPromptPolicy: (id: string) =>
    invoke<ChatPromptPolicy>("get_conversation_prompt_policy", { id }),
  setConversationPromptPolicy: (
    id: string,
    mode: string | null,
    context: boolean | null,
  ) =>
    invoke<void>("set_conversation_prompt_policy", { id, mode, context }),
  setConversationPrompt: (id: string, prompt: string) =>
    invoke<void>("set_conversation_prompt", { id, prompt }),
  getToolSettings: () => invoke<ToolSettings>("get_tool_settings"),
  setToolSettings: (settings: ToolSettings) =>
    invoke<ToolSettings>("set_tool_settings", { settings }),
  getToolMode: () => invoke<ToolExecutionMode>("get_tool_mode"),
  setToolMode: (mode: ToolExecutionMode) =>
    invoke<ToolExecutionMode>("set_tool_mode", { mode }),
  setConversationToolState: (id: string, toolState: string | null) =>
    invoke<string | null>("set_conversation_tool_state", { id, toolState }),
  switchBranch: (conversationId: string, messageId: string, direction: number) =>
    invoke<Message[]>("switch_branch", {
      conversationId,
      messageId,
      direction,
    }),
  forkConversation: (conversationId: string, messageId: string) =>
    invoke<Conversation>("fork_conversation", {
      conversationId,
      messageId,
    }),

  generateVideo: (
    providerId: string,
    model: string,
    prompt: string,
    duration: number,
    size: string,
    image?: string,
  ) =>
    invoke<GeneratedVideo>("generate_video", {
      providerId,
      model,
      prompt,
      duration,
      size,
      image: image ?? null,
    }),

  analyzeDecision: (
    providerId: string,
    model: string,
    question: string,
    options: string[],
    criteria: string[],
  ) =>
    invoke<string>("analyze_decision", {
      providerId,
      model,
      question,
      options,
      criteria,
    }),

  generateImage: (
    providerId: string,
    model: string,
    prompt: string,
    size: string,
    reference?: string,
    referenceName?: string,
  ) =>
    invoke<GeneratedImage>("generate_image", {
      providerId,
      model,
      prompt,
      size,
      reference,
      referenceName,
    }),

  setConversationPinned: (id: string, pinned: boolean) =>
    invoke<void>("set_conversation_pinned", { id, pinned }),
  setConversationFolder: (id: string, folderId: string | null) =>
    invoke<void>("set_conversation_folder", { id, folderId }),
  setConversationTags: (id: string, tags: string[]) =>
    invoke<string[]>("set_conversation_tags", { id, tags }),

  listFolders: () => invoke<Folder[]>("list_folders"),
  saveFolder: (input: FolderInput) =>
    invoke<Folder>("save_folder", { input }),
  deleteFolder: (id: string) => invoke<void>("delete_folder", { id }),

  listAssistants: () => invoke<AssistantPreset[]>("list_assistants"),
  saveAssistant: (input: AssistantInput) =>
    invoke<AssistantPreset>("save_assistant", { input }),
  deleteAssistant: (id: string) => invoke<void>("delete_assistant", { id }),
  setDefaultAssistant: (id: string) =>
    invoke<void>("set_default_assistant", { id }),
  applyAssistant: (conversationId: string, assistantId: string) =>
    invoke<Conversation>("apply_assistant", {
      conversationId,
      assistantId,
    }),
  clearConversationAssistant: (conversationId: string) =>
    invoke<Conversation>("clear_conversation_assistant", {
      conversationId,
    }),
  updateConversationTemperature: (
    conversationId: string,
    temperature: number | null,
  ) =>
    invoke<Conversation>("update_conversation_temperature", {
      conversationId,
      temperature,
    }),

  listPromptTemplates: () =>
    invoke<PromptTemplate[]>("list_prompt_templates"),
  savePromptTemplate: (input: PromptTemplateInput) =>
    invoke<PromptTemplate>("save_prompt_template", { input }),
  deletePromptTemplate: (id: string) =>
    invoke<void>("delete_prompt_template", { id }),

  searchMessages: (query: string, limit?: number) =>
    invoke<MessageSearchHit[]>("search_messages", {
      query,
      limit: limit ?? null,
    }),

  exportConversation: (conversationId: string, format: string) =>
    invoke<string>("export_conversation", { conversationId, format }),
  importConversation: (data: string) =>
    invoke<Conversation>("import_conversation", { data }),
  backupDatabase: (path: string) =>
    invoke<string>("backup_database", { path }),
  stageDatabaseRestore: (path: string) =>
    invoke<void>("stage_database_restore", { path }),
  restartApp: () => invoke<void>("restart_app"),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  writeTextFile: (path: string, contents: string) =>
    invoke<void>("write_text_file", { path, contents }),

  workspaceGet: (conversationId: string | null) =>
    invoke<WorkspaceInfo>("workspace_get", { conversationId }),
  workspaceSetRoot: (
    conversationId: string | null,
    path: string | null,
    global: boolean,
  ) =>
    invoke<WorkspaceInfo>("workspace_set_root", {
      conversationId,
      path,
      global,
    }),
  workspaceList: (
    conversationId: string | null,
    relative: string | null,
    depth?: number,
  ) =>
    invoke<WorkspaceEntry[]>("workspace_list", {
      conversationId,
      relative,
      depth: depth ?? null,
    }),
  workspaceSearch: (
    conversationId: string | null,
    query: string,
    content: boolean,
    limit?: number,
  ) =>
    invoke<WorkspaceHit[]>("workspace_search", {
      conversationId,
      query,
      content,
      limit: limit ?? null,
    }),
  workspaceRead: (conversationId: string | null, path: string) =>
    invoke<string>("workspace_read", { conversationId, path }),
  workspaceWslRoots: () => invoke<string[]>("workspace_wsl_roots"),

  checkpointsList: (conversationId: string) =>
    invoke<Checkpoint[]>("checkpoints_list", { conversationId }),
  checkpointsRestore: (
    conversationId: string,
    id: string,
    relative?: string | null,
  ) =>
    invoke<number>("checkpoints_restore", {
      conversationId,
      id,
      relative: relative ?? null,
    }),
  checkpointsDelete: (conversationId: string, id: string) =>
    invoke<void>("checkpoints_delete", { conversationId, id }),

  planGet: (conversationId: string) =>
    invoke<PlanItem[]>("plan_get", { conversationId }),
  planSet: (conversationId: string, items: PlanItem[]) =>
    invoke<void>("plan_set", { conversationId, items }),
  verifyGet: (conversationId: string) =>
    invoke<string>("verify_get", { conversationId }),
  verifySet: (conversationId: string, commandText: string) =>
    invoke<void>("verify_set", { conversationId, commandText }),
  verifyRun: (conversationId: string) =>
    invoke<VerifyResult>("verify_run", { conversationId }),
  gitStatus: (conversationId: string) =>
    invoke<GitFile[]>("git_status", { conversationId }),
  gitDiff: (conversationId: string, path: string, staged: boolean) =>
    invoke<string>("git_diff", { conversationId, path, staged }),
  gitStage: (conversationId: string, paths: string[]) =>
    invoke<void>("git_stage", { conversationId, paths }),
  gitUnstage: (conversationId: string, paths: string[]) =>
    invoke<void>("git_unstage", { conversationId, paths }),
  gitCommit: (conversationId: string, message: string) =>
    invoke<string>("git_commit", { conversationId, message }),
  gitBranches: (conversationId: string) =>
    invoke<GitBranches>("git_branches", { conversationId }),
  gitCheckout: (conversationId: string, branch: string) =>
    invoke<void>("git_checkout", { conversationId, branch }),
  gitRestore: (conversationId: string, path: string) =>
    invoke<void>("git_restore", { conversationId, path }),

  lspStart: (conversationId: string, language: string) =>
    invoke<string>("lsp_start", { conversationId, language }),
  lspStop: (conversationId: string) => invoke<void>("lsp_stop", { conversationId }),
  lspStatus: (conversationId: string) =>
    invoke<boolean>("lsp_status", { conversationId }),
  lspOpen: (conversationId: string, path: string) =>
    invoke<void>("lsp_open", { conversationId, path }),
  lspDiagnostics: (conversationId: string) =>
    invoke<LspDiagnostic[]>("lsp_diagnostics", { conversationId }),
  listPermissions: (conversationId: string) =>
    invoke<PermissionEntry[]>("list_permissions", { conversationId }),
  revokePermission: (conversationId: string, tool: string, scope: string) =>
    invoke<void>("revoke_permission", { conversationId, tool, scope }),
  clearSessionPermissions: (conversationId: string) =>
    invoke<void>("clear_session_permissions", { conversationId }),

  terminalRun: (command: string, cwd: string | null) =>
    invoke<TerminalResult>("terminal_run", { command, cwd }),
  ptyOpen: (id: string, cwd: string | null) =>
    invoke<void>("pty_open", { id, cwd }),
  ptyWrite: (id: string, data: string) =>
    invoke<void>("pty_write", { id, data }),
  ptyResize: (id: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { id, cols, rows }),
  ptyClose: (id: string) => invoke<void>("pty_close", { id }),
  trayToggle: () => invoke<void>("tray_toggle"),
  trayQuit: () => invoke<void>("tray_quit"),
  browserCreate: (label: string, url: string, bounds: BrowserBounds) =>
    invoke<BrowserState>("browser_create", { label, url, bounds }),
  browserSetBounds: (label: string, bounds: BrowserBounds) =>
    invoke<void>("browser_set_bounds", { label, bounds }),
  browserSetVisible: (label: string, visible: boolean) =>
    invoke<void>("browser_set_visible", { label, visible }),
  browserNavigate: (label: string, url: string) =>
    invoke<BrowserState>("browser_navigate", { label, url }),
  browserReload: (label: string) => invoke<void>("browser_reload", { label }),
  browserBack: (label: string) => invoke<void>("browser_back", { label }),
  browserForward: (label: string) => invoke<void>("browser_forward", { label }),
  browserState: (label: string) =>
    invoke<BrowserState>("browser_state", { label }),
  browserEval: (label: string, script: string) =>
    invoke<void>("browser_eval", { label, script }),
  browserClose: (label: string) => invoke<void>("browser_close", { label }),
  browserClearProfile: () => invoke<void>("browser_clear_profile"),
};

export type TerminalResult = {
  stdout: string;
  stderr: string;
  code: number;
  durationMs: number;
  cwd: string;
};

export type BrowserBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BrowserState = {
  url: string;
};

export type WorkspaceInfo = {
  root: string | null;
  exists: boolean;
  source: string;
};

export type WorkspaceEntry = {
  name: string;
  path: string;
  relative: string;
  isDir: boolean;
  size: number;
};

export type WorkspaceHit = {
  path: string;
  relative: string;
  line: number | null;
  preview: string;
};

export type CheckpointFile = {
  relative: string;
  path: string;
  backup: string;
};

export type Checkpoint = {
  id: string;
  createdAt: number;
  label: string;
  files: CheckpointFile[];
};

export type GitFile = { path: string; index: string; worktree: string };
export type GitBranches = { current: string; branches: string[] };
export type PlanItem = { text: string; done: boolean };
export type VerifyResult = { stdout: string; stderr: string; code: number; durationMs: number };
export type LspDiagnostic = {
  path: string;
  line: number;
  character: number;
  message: string;
  severity: number;
};

export type PermissionEntry = { tool: string; scope: string };
