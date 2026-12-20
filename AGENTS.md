# AGENTS.md

Project context for AI coding agents working on Germanium. Keep this file in sync with the architecture and release process.

## Overview

Germanium is a local-first AI chat client for Windows.

- Frontend: React 19 + TypeScript + Vite + Tailwind CSS 4 + Zustand
- Backend: Rust + Tauri 2 + rusqlite (SQLite)
- UI: IBM Plex Sans bundled locally, custom graphite theme system
- No accounts, no telemetry. API keys live in Windows Credential Manager.
- License: GPL-2.0-or-later (`LICENSE.md`); third-party notices in `THIRD-PARTY-NOTICES.md` (ported opencode code is MIT).
- Current line: `0.2.x` beta.

User-facing docs: [README.md](./README.md) and [LICENSE.md](./LICENSE.md). This file is for development agents.

## Repository layout

```
src/
  App.tsx                 app shell, theme application, view switching, events
  store.ts                Zustand store: UI state, chat flow, queue, panels
  index.css               theme tokens, surfaces, animations, markdown styles
  lib/api.ts              typed Tauri invoke wrappers
  lib/modelNames.ts       human-readable model names and type matching
  lib/providerTemplates.ts provider preset catalog and unique naming
  lib/i18n.tsx            locale provider, system language detection
  locales/*.json          en-GB, en-US, ru-RU, de-DE, uk-UA, be-BY
  components/
    ChatView.tsx          chat, composer, queue, context panel, tool approvals
    ChatSettingsModal.tsx per-chat settings modal (mode, preset, temperature, tools, KB, folder, tags)
    ModelEditModal.tsx     per-model settings dialog (modalities, abilities, limits, prices, tools)
    RightPanel.tsx        tabbed dock and its panel components
    Sidebar.tsx           conversation list, folders, drag & drop, view switch
    SettingsModal.tsx     general/providers/models/tools tabs
    ImageStudio.tsx       image generation
    SpeechStudio.tsx      TTS + STT
    ui.tsx                Button, Input, Select (auto width), Modal, etc.

src-tauri/src/
  lib.rs                  Tauri setup + command registration
  browser.rs              embedded Edge WebView2 child webviews for the dock
  chat.rs                 chat orchestration + OpenAI/Anthropic/Gemini adapters
  checkpoints.rs          file snapshots and restore for the Agent Workspace
  commands.rs             provider/model/conversation/compact/search/speech commands
  db.rs                   schema, migrations, models, conversations, messages
  documents.rs            PDF/DOCX/ODT/XLSX/PPTX/EPUB/RTF text extraction (no size or length caps; `pdf-extract` 0.12 with a panic guard)
  exchange.rs             Markdown/JSON conversation exchange, DB backup/restore
  git.rs                  system git status/diff/stage/commit/branches
  gui.rs                  Windows window/mouse/keyboard control and screenshots
  lsp.rs                  stdio LSP client and diagnostics cache
  search.rs               DuckDuckGo, SearXNG, Yandex, Tavily, Brave, Serper
  skills.rs               local skill files, prompt index, skill_load + settings commands
  sse.rs                  byte-buffered SSE framing and incremental UTF-8 decoding
  patch.rs                multi-file unified-diff patch engine (fuzzy, atomic)
  plan.rs                 per-chat plan/todo list
  plugins.rs              local plugin folders with plugin.json → MCP servers
  sandbox.rs              WSL Ubuntu run_shell sandbox
  host.rs                 Windows host files + PowerShell host_run
  mcp.rs                  MCP client: stdio, Streamable HTTP, legacy SSE
  memory.rs               cross-chat memory store, tools and prompt section
  state.rs                AppState, keyring helpers
  terminal.rs             dock ConPTY terminal + one-shot PowerShell runner
  tools.rs                global/per-chat tool switches and execution mode
  tray.rs                 system tray icon, minimize-to-tray, background work
  verify.rs               project test/lint command runner
  vertex.rs               Vertex AI service account, OAuth2 token cache
  workspace.rs            project root, file tree, search and safe reads
```

## Commands

```powershell
npm install
npm run tauri dev
npx tsc --noEmit          # frontend typecheck
cargo check --manifest-path src-tauri/Cargo.toml
npm run tauri build       # release + NSIS installer
```

Release installer: `src-tauri/target/release/bundle/nsis/Germanium_<version>_x64-setup.exe`.

The clean release build takes about 5вЂ“9 minutes. Close a running `germanium.exe` before rebuilding, otherwise the linker fails with "Access denied".

## Version bump (important)

Do **not** use a blind regex like `0.1.0 -> 0.1.1` across lockfiles: it corrupts dependency versions that contain the same substring (for example `10.1.0`).

Use this order:

1. `npm version X.Y.Z --no-git-tag-version` (updates `package.json` and `package-lock.json` safely).
2. Edit `src-tauri/Cargo.toml` `[package] version`.
3. Edit only the `name = "germanium"` block in `src-tauri/Cargo.lock`.
4. Edit `src-tauri/tauri.conf.json` `version`.
5. Edit `src/lib/appInfo.ts` `APP_VERSION`.
6. Edit `src-tauri/src/state.rs` HTTP user agent.
7. Update README/LICENSE version lines.

`npm version` rejects four-part versions such as `0.2.1.1`; use prerelease tags like `0.2.1-1`. Keep `APP_VERSION` human-readable (for example `0.2.1-3 RC2`) and keep Cargo/npm/tauri.conf on the semver prerelease string.

## Architecture notes

### Providers

`providers.kind` is one of `openai`, `anthropic`, `gemini`, `vertex`.

- OpenAI-compatible: standard `/chat/completions` SSE.
- Anthropic: `/v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01`.
- Gemini: `:streamGenerateContent?alt=sse`, `x-goog-api-key`.
- Vertex AI: same Gemini payload at `https://{location}-aiplatform.googleapis.com/v1/projects/{project}/locations/{location}/publishers/google/models/{model}:streamGenerateContent?alt=sse`, authenticated with an OAuth2 `Authorization: Bearer` token.

`vertex.rs` stores the service account key under `%APPDATA%\com.sb0n3.germanium\vertex\<providerId>.json`, keeps project/location in `settings["vertex.<providerId>"]`, signs an RS256 JWT and caches the access token in memory until expiry (refreshing once on HTTP 401). The provider form uploads the JSON, auto-fills the project and lets the user set the location (default `us-central1`). Model lists are curated plus manual IDs.

`chat.rs` builds OpenAI-shaped in-memory messages, then adapters convert them:

- `run_agent` вЂ” OpenAI
- `run_anthropic`
- `run_gemini`

Tools are defined once (`tool_definitions`) and converted per provider. Tool approval and execution (`web_search`, `run_shell`, MCP) are shared.

### Reasoning off

OpenAI-compatible servers disagree on how thinking is disabled, so exactly one switch is sent per request (`ReasoningOff` in `chat.rs`). The universal order (`UNIVERSAL_REASONING_OFF`) is `reasoning_effort=none` → `"minimal"` → `chat_template_kwargs` → `think` → `enable_thinking` → `thinking` → `reasoning`. Endpoints known to prefer a vendor field only move their own variant to the front: OpenRouter `reasoning.enabled=false`, DeepSeek `thinking.type=disabled`, DashScope `enable_thinking=false`, OpenAI `reasoning_effort=minimal`; local runtimes are keyed by port — Ollama 11434 `think=false`, LM Studio 1234 effort, vLLM/llama.cpp 8000/8080 and SGLang 30000 `chat_template_kwargs`. Loopback, private ranges, `.local`/`.lan` names and runtime hostnames count as local. HTTP 400 falls through to the next switch, and the accepted one is stored in `settings["reasoning.off.<host>"]`, shared by every model of that address. A 200 reply that still streams `reasoning_content` or `reasoning` (vLLM renamed the field) proves the switch was ignored, not accepted: that key is written to `settings["reasoning.off.dead.<host>::<model>"]` and skipped from then on, because a "think less" hint that does not disable reasoning only degrades the answer. Once every candidate is dead the request is sent with **no** reasoning field (`ReasoningOff::Nothing`), so the model uses its own default instead of an artificially small thinking budget; that thinking then becomes visible in the UI and is persisted, because hiding it would misrepresent the answer. A round with no visible text and no tool calls is still replayed once or twice with the next non-dead switch, and `send_openai_chat` keeps the switch that already worked so one failed replay does not mark the endpoint as unconfigurable. The same helpers are used by `complete::complete`, the title generator and the summary path.

### Models

- `kind`: functional bucket (`chat`, `image`, `other`).
- `category`: user-facing type (`chat`, `image`, `video`, `tts`, `stt`, `embedding`, `decision`, `other`).
- `input_modalities` / `output_modalities`: CSV lists (`text`, `image`, `audio`, `video`). They are the source of truth for attachments and for the OpenAI `modalities` field; `vision` is derived from `input_modalities` containing `image`. `build_user_content` sends an attachment only when the model declares the matching input modality: images as `image_url`, audio as `input_audio` (mp3/wav) on OpenAI-compatible endpoints and as inline `audio_inline` on Gemini/Vertex (any mime), video as `video_inline` on Gemini/Vertex and as the de-facto `video_url` part on OpenAI-compatible servers that support it (vLLM, Qwen, OpenRouter, …), with one automatic retry without video parts when the endpoint answers HTTP 400. The composer is authoritative: it marks any attachment the selected model does not declare (and mp3/wav-only audio for OpenAI-compatible providers) as an error and blocks sending, so unsupported files never reach the prompt and no prompt-side note is needed. Video attachments are capped at 15 MB because they travel as base64 inside the request.
- `display_name`: UI-only label. `tools_json`: per-model built-in tool switches that AND with the global and per-chat ones, so a tool disabled on the model cannot be enabled anywhere else.
- `user_edited`: set when the model dialog or the type selector saves; catalog sync skips these rows and otherwise only fills untouched models.
- `classify_model` / `classify_category` live in `db.rs`.
- Catalog sync fills modalities, limits, prices, categories for ProxyAPI.
- Never let `reclassify_models` overwrite catalog-derived categories (it skips rows with a category).

### Tools

- `web_search`: keyless DuckDuckGo/SearXNG plus Yandex Search API v2, Tavily, Brave and Serper. There is no hidden Bing fallback; failures are reported honestly.
- `run_shell`: WSL command execution inside the configured workspace.
- `host_list_files` / `host_read_file` / `host_write_file` / `host_edit_file`: Windows host files, strictly limited to the folders in `settings["host.folders"]`. Parent directories must already exist for writes; path escapes are rejected via canonicalization. Stored and displayed paths have the Windows `\\?\` verbatim prefix stripped. `host_edit_file` replaces an exact fragment and requires a unique match unless `replace_all` is set.
- `host_run`: PowerShell (`-NoProfile -NonInteractive`) on the Windows host, working directory inside an allowed folder, 120 s timeout, 20k output cap. `host_write_file`, `host_edit_file` and `host_run` are treated as dangerous for approvals. Host writes and edits return the previous contents so `chat.rs` can build a line diff with the `similar` crate.
- Background commands: `host_run` and `run_shell` accept `background: true`. The call returns an id immediately, the command runs in a detached tokio task, `background_status` polls it, and the finished output is injected into the next request of that conversation. `chat://background` notifies the UI. The approval card has a "To background" / «В фон» button for shell tools: `confirm_tool` accepts `background`, which approves and injects `background: true` before execution.
- Host access is enabled by `settings["host.enabled"]`; the `host` tool switch is global (`tools.global.host`) and overridable per chat.
- Cross-chat memory lives in the `memories` table. It is opt-in: the brain button in the chat header toggles the per-chat `memory` switch. When enabled, pinned/recent entries are injected into the system prompt (40 items / 4k chars cap) and the tools `memory_save`, `memory_search`, `memory_list`, `memory_delete` are exposed. `/remember <text>` saves directly from the composer. The Settings в†’ Tools memory editor provides add/edit/delete/clear and a global master switch.
- `read_url`: fetches http(s) pages and returns cleaned text (3 MB / 120k chars limits).
- `spawn_subagent`: a short nested read-only loop with a fresh context. The target is the `fast` model role, then `main`, then `chat.default`, then the first enabled chat model. The subagent gets only the read-only tools that the current chat and model already allow (`workspace_list_files`, `workspace_search`, `workspace_read_file`, `host_list_files`, `host_read_file`, `web_search`, `read_url`, `browser_tabs`, `browser_read`, `browser_open`, `browser_search`, `memory_search`, `memory_list`, `skill_load`), so it never triggers an approval and `spawn_subagent` itself is filtered out, which keeps the depth at one. The loop is `run_subagent_loop`: at most 8 steps, the last step runs without tools, per-tool timeout 120 s, and the whole call is capped at 300 s. Intermediate messages stay in memory only — nothing is written to `messages`. Tool output is trimmed to 6k chars and the report to 12k chars; the result is one normal tool step titled by the optional `title` argument and ends with a `[tools: name xN]` tally. Available whenever the model supports tools, and the system prompt gets a short Subagents section.
- Skills (`skills.rs`): local Markdown instruction files. Global folder `%APPDATA%\com.sb0n3.germanium\skills`, per project `<root>\.germanium\skills`; a project skill overrides a global one with the same id. A skill is a folder with `SKILL.md` (or a plain `<id>.md`). Optional `---` frontmatter supplies `name` and `description`; otherwise the first heading and first paragraph are used. The system prompt gets only the index (id, name, description), the body is returned by `skill_load`. Commands: `skills_list`, `skills_read`, `skills_open_folder`, `skills_delete`. Tool switch `skills` (default on) is global and per chat.
- MCP transports: stdio JSON-RPC, Streamable HTTP (`Mcp-Session-Id`, JSON or SSE responses), legacy SSE (`endpoint` event plus POST channel). Exposed names are `mcp__<server>__<tool>`.
- Plugins (`plugins.rs`): local-only MCP packages. A folder with `plugin.json` describes one server at the top level (`name`, `description`, `version`, `transport`, `url`, `headers`, `command`, `args`, `env`) or several under `servers`. Global folder `%APPDATA%\com.sb0n3.germanium\plugins`, project folder `<root>\.germanium\plugins`; project wins on the same id. Enabled plugins are materialised into `settings["plugins.servers"]` with ids `plugin:<id>[:n]`; disabled ids live in `settings["plugins.disabled"]`. `mcp::load_with_secrets` appends those servers, so tools work without touching the MCP tab. The spawned process runs with the plugin folder as its cwd. There is no registry, marketplace or download.
- MCP headers are stored in Windows Credential Manager (`mcp-headers:<server>`), not in the settings JSON.
- Tool switches: global `settings["tools.global"]` (webSearch, sandbox, host, memory, mcp, readUrl, skills), per-server `enabled`, per-tool `disabledTools`, per-chat overrides in `conversations.tool_state_json`.
- The system prompt includes an authoritative capabilities section; keep it in sync with actual tool availability.

### Data

- DB: `%APPDATA%\com.sb0n3.germanium\germanium.db`
- Messages form a tree via `messages.parent_id`; `conversations.active_leaf_id` points at the active branch. `db::list_message_path` returns the active rootв†’leaf path; `switch_branch` and `fork_conversation` operate on that tree.
- Per-reply metrics live on assistant messages: `input_tokens`, `output_tokens`, `duration_ms` (total request) and `ttft_ms` (time to first token). tok/s is computed in the UI as output / (duration в€’ ttft).
- Agent steps live on `messages.steps_json` as an array of `{kind, name, args, output, denied, durationMs, diff, status}`; args/output are trimmed to ~300 chars and diff lines to 200. `kind` is `tool` for tool calls, `reasoning` for a round's thinking and `text` for an intermediate reply said before tool calls; the UI renders them in array order as the agent timeline. `messages.reasoning_ms` stores how long the reasoning phase lasted. `chat.rs` collects steps through `emit_tool_result` and persists them with `insert_message_full`; `chat://tool-result` feeds the live UI.
- Assistant messages also store `model` and `provider_id`; the UI shows the model that produced each message, falling back to the conversation model for older rows.
- Compaction: `summary_upto_id` marks the last compacted message on the active path (timestamps remain for legacy fallback). Compaction goes through `complete::complete`, so it works for all provider adapters. It calls it with `reasoning_off` and no output cap (Anthropic falls back to 8192 because the field is mandatory), and the transcript budget is derived from the model context window (~35%) instead of a fixed character count. `complete::complete` now returns a diagnostic (`finish_reason`, tokens, reasoning chars) instead of an empty string when the model produces no text.
- Background tasks: `tasks` (title, prompt, optional provider/model, schedule kind manual/interval/daily, next_run_at) and `task_runs` (status, output, error). A tokio loop in `tasks::start_scheduler` checks every 30 s. Scheduled and manual runs use `complete.rs` without tools, so dangerous actions are unavailable by design.
- Knowledge bases: `knowledge_bases` (embedding provider/model) and `knowledge_chunks` (source, chunk_index, content, float32 embedding BLOB, dims). Chunks are ~1400 chars with 160 overlap; cosine similarity runs in Rust. A conversation can attach several bases via `conversation_knowledge_bases` (the chat settings modal uses checkboxes); `conversations.knowledge_base_id` mirrors the first selected base for presets/exports. Retrieval searches all attached bases, merges hits by score, injects excerpts with source and base names, and reports retrieval errors in the prompt. `documents.rs` extracts PDF, DOCX/DOCM, ODT/ODP, XLS/XLSX/XLSB/ODS, PPTX/PPTM, EPUB, RTF, HTML and plain-text/code formats (UTF-8/UTF-16/Windows-1251).
- Model roles: `settings["models.roles"]` stores `{role: {providerId, model}}` for main, fast, vision, image, video, embedding, tts, stt and decision. Roles are defaults only.
- Persistent selection: `settings["chat.default"]` and `settings["chat.lastConversation"]` restore the last provider/model and the last active chat on startup. `settings["chat.defaultProvider"]` is the global default provider for new chats (Settings в†’ Models); existing conversations keep their own provider. The chat header also has a provider selector for the current chat.
- Integrations: `settings["integrations.discord.enabled|privacy|client_id"]` and `settings["integrations.aimp.enabled"]`. Discord presence runs on a dedicated worker thread (a closed Discord client is never an error). AIMP uses the `TAIMPMainForm` window, the `AIMP2_RemoteInfo` shared mapping for detection and `WM_APPCOMMAND` media commands for control; the Store/UWP build is unavailable by design.
- Web search: DuckDuckGo is the default when `search.provider` is unset. `search.provider` and `search.yandex_folder` hold config; keys stay in Credential Manager. There is no hidden Bing fallback: an empty SearXNG URL or a DuckDuckGo failure returns an honest error. Bing remains readable for legacy settings but is hidden in the UI.
- Custom prompts: global `settings["system.custom_prompt"]`; per-chat override in `conversations.custom_prompt`. Prompt policy lives in `settings["system.prompt_mode"]` (`full`, `noBase`, `custom`) and `settings["system.prompt_context"]` (`1`/`0`), with per-chat overrides in `system.prompt.chat.<id>.mode|context`. `custom` drops the built-in mode text, the capabilities section and the skills/subagents/browser sections; `noBase` keeps the capabilities section and those sections; `context` controls memory, knowledge-base and compaction injection. The custom prompt is appended before the authoritative tool capabilities section.
- Compacted context: `%APPDATA%\com.sb0n3.germanium\contexts\<conversation>-N.md`
- API keys: Windows Credential Manager, service `com.sb0n3.germanium`
- Full-text search: `messages_fts` is an external-content FTS5 table over `messages.content`, kept in sync by insert/update/delete triggers. `db::search_messages` quotes and prefix-matches sanitized tokens, so Cyrillic and Latin work; matches return a `snippet()` and bm25 ordering. Existing databases are backfilled once with `INSERT INTO messages_fts(messages_fts) VALUES('rebuild')`.
- Organisation: `folders` table; `conversations.folder_id`, `conversations.tags_json` and `conversations.temperature`; pinning uses `conversations.pinned` (list order is `pinned DESC, updated_at DESC`).
- Presets: the legacy `assistants` table is extended with `description`, `provider_id`, `model`, `temperature`, `reasoning_effort`, `tools_json`, `knowledge_base_id`, `is_default` and `updated_at`. The default row feeds the fallback prompt. Prompt resolution in `chat.rs`: per-chat `custom_prompt` в†’ attached preset в†’ global `system.custom_prompt` в†’ default preset. `apply_assistant` copies model, reason, tool overrides, knowledge base and temperature onto a conversation. `clear_conversation_assistant` unsets only `assistant_id`; model/temperature/tools/KB/instructions stay.
- Temperature: `conversations.temperature` (0вЂ“2, `NULL` = provider default) is sent to OpenAI/Gemini and clamped to 1.0 for Anthropic. The UI lives in the context panel.
- Context menu: `components/ContextMenu.tsx` renders the themed menu; `App.tsx` builds context-aware items from the event target and uses `tauri-plugin-clipboard-manager` for clipboard access. Native WebView2 menus are suppressed globally.
- Prompt library: `prompt_templates` table; `/prompts` and the composer book button insert a template into the composer without sending it.
- Exchange: `exchange.rs` exports the active branch as Markdown and the full message tree as JSON; imports regenerate ids and preserve parent links in one transaction. Database backups use `VACUUM INTO`; restores are validated (`PRAGMA integrity_check`), staged as `germanium.db.pending` and swapped in `lib.rs` on the next launch, keeping `germanium.db.pre-restore`. Native file dialogs come from `tauri-plugin-dialog`; text file IO uses `read_text_file`/`write_text_file`. API keys are never exported.
- UI prefs: `localStorage` (`germanium.*` keys), including right-panel open state and active tab.
- Right dock: `dockTabs` / `activeDockTab` / `dockFullscreen` in the Zustand store, persisted as `germanium.dockTabs`, `germanium.activeDockTab`, `germanium.dockFullscreen` and `germanium.rightPanelOpen`. Tab kinds are `context`, `messages`, `browser`, `terminal`, `file`, `files`, `checkpoints`, `git`, `plan`, `problems`. Context/messages are singletons; other tabs are created per open. `DockShell` renders only the active tab; browser tabs own a child webview each. Hidden browser webviews are coordinated through `dockOverlayOpen` so dock menus/modals are not clipped.
- Embedded browser (`browser.rs`): one child WebView2 per browser dock tab, label `browser_<dockTabId>`, attached to the main window with `Window::add_child` (requires the `unstable` Tauri feature). Each has its own history; the data directory is `%APPDATA%\com.sb0n3.germanium\browser-profile`, isolated from app storage and IPC (browser labels are absent from capabilities). Only `http`, `https` and `about` navigation is allowed; `window.open` is denied. The UI positions the native webview from a placeholder's `getBoundingClientRect` via `browser_set_bounds`, hides it while Settings is open and on tab switch, and polls `browser_state` for the URL. Closing the dock tab calls `browser_close`.
- Agent browser tools: `browser_tabs`, `browser_read`, `browser_open`, `browser_search`. `browser.rs` keeps a registry of open tabs in `AppState.browsers` (label, title, URL, last activity) updated by create/navigate/state/close. `browser_read` runs a small `eval_with_callback` script that returns `{url,title,innerText}`, so third-party JS still cannot reach Tauri IPC. `browser_search` navigates to `lite.duckduckgo.com/lite/?q=`, falls back to `html.duckduckgo.com/html/?q=`, and accepts a page only when its URL still carries the query, so a redirect to the DuckDuckGo landing page is reported as an error instead of being returned as results. It works as a key-less fallback when `web_search` is unavailable or empty. When no tab exists, `browser_open`/`browser_search` emit `browser://open`, the frontend opens a dock Browser tab, and the backend polls for its registration.
- Dock terminal (`terminal.rs`): interactive ConPTY sessions via `portable-pty` (`pty_open`, `pty_write`, `pty_resize`, `pty_close`); output streams over `pty://output` and is stored in memory only. Sessions live in `AppState.pty` and are not persisted across restarts. `terminal_run` remains as the one-shot PowerShell runner.
- Git (`git.rs`): wraps the system `git.exe` with the project root as `-C`. Commands: `git_status` (porcelain v1), `git_diff`, `git_stage`, `git_unstage`, `git_commit`, `git_branches`, `git_checkout`, `git_restore`. The Git dock tab has a branch switcher, stage-all, per-file stage/unstage/undo and an inline diff viewer.
- Aero glass (`index.css`, `store.ts`): `backdrop-filter: blur(var(--aero-blur)) saturate(1.6)` on Aero chrome; `--aero-tint` and `--aero-blur` are set on `<html>` from `Settings в†’ General`.
- Tray (`tray.rs`): `TrayIconBuilder::with_id("main")` with Show/Hide/Quit menu; window `CloseRequested` is prevented and the window hidden so background jobs (tasks scheduler, chats) keep running.
- Sidebar conversations are draggable; folder headers and the unfiled area are drop targets calling `setConversationFolder`. `run_opencode` in `chat.rs` performs one request per step, reloads the conversation from `settings["opencode.steps.<requestId>"]`, records reasoning/text segments and tool steps into the message timeline like the classic loop, and uses 12 s idle / 90 s tool timeouts. Only the OpenAI-compatible adapter uses it; others fall back to Classic. Checkpoints are not auto-resumed after restart.
- Stepwise tool mode (`tools.executionMode`): 12 s stream-idle timeout, 90 s per-tool timeout, cancel checked before each tool; Classic uses 45 s / 300 s.
- LSP (`lsp.rs`, 0.2.1.1+): stdio JSON-RPC client with `Content-Length` framing, `initialize`/`initialized` handshake and a reader thread that caches `textDocument/publishDiagnostics`. One server per conversation, stored in `AppState.lsp`; presets rust-analyzer / typescript-language-server --stdio / pylsp, plus `settings["lsp.command"]` for a custom command. The Problems tab starts/stops it, opens up to 60 matching project files and renders cached diagnostics. `patch.rs` and the host write/edit tools call `lsp::did_change` for previously opened files, and clicking a diagnostic opens the file viewer at the exact line.
- Verification (`verify.rs`): per-chat command in `settings["verify.command.<conversationId>"]`, global fallback `settings["verify.command"]`, run through PowerShell in the project root with a 300 s timeout. The `verify_run` agent tool and the Problems tab use it. Problems parses `file:line: message` output; it is not an LSP client.
- Plans (`plan.rs`): per-chat JSON in `settings["plan.<conversationId>"]`; commands `plan_get`/`plan_set` and the `plan_update` agent tool. The Plan dock tab is a checkbox list, not a permission mode.
- Default provider: `settings["chat.defaultProvider"]`, set in Settings в†’ Models, used only when creating new conversations. Existing conversations keep `conversations.provider_id`.
- Chat settings: `chatSettingsId` in the store opens `ChatSettingsModal` from the sidebar **в‹®**; it edits mode, preset, reasoning, temperature, tool overrides, knowledge base, folder and tags. Temperature and tools remain duplicated in the context panel/composer by design.
- Chat scroll and tool timeline (ported from opencode's timeline): `src/lib/chatScroll.ts` is a pure follow state machine (`following` / `detached`; only the reader's own upward input detaches over overflowing content, arriving at the end re-attaches; `END_EPSILON 0.5`, `ZOOM_SLACK 4`, `MIN_OVERFLOW 1`, `HISTORY_SCROLL_THRESHOLD 200`). `ChatView` pins to the end in `useLayoutEffect` + a content `ResizeObserver` while following, compensates size changes above the top-most visible message while detached, sets `overflow-anchor: none`, and measures message heights so the hidden-window spacers use real heights. Runs of tool calls and thoughts render as one collapsible row (`ToolRun`: "Used N Read and Shell") with a sticky header and an indented column beside a vertical rail; rows (`ThoughtRun`, `ToolRow`) are one line each with details on click. Open state lives in `src/lib/chatDisclosure.ts` keyed by conversation/message/group/item, outside React. Live runs are not expanded and nothing collapses when a turn finishes.
- GUI control (`gui.rs`): `EnumWindows` + `GetWindowTextW`/`GetWindowRect` for window discovery; `SetForegroundWindow`, `ShowWindow` and `SetWindowPos` for focus/state/move; `SendInput` for mouse and Unicode keyboard events; GDI `BitBlt`/`GetDIBits` into an RGBA buffer saved as PNG under `%APPDATA%\com.sb0n3.germanium\media\gui`. Coordinates are physical screen pixels on the virtual desktop. The `gui` switch defaults to false. Mutating GUI tools are in the dangerous list in `approve_tool`, so confirmation modes apply. `gui_screenshot` attaches the PNG to the next request of the chat model when its input modalities include `image`; otherwise it asks the Vision role for a text description and reports the real HTTP error when that request fails.
- Workspace (`workspace.rs`): project root is `settings["workspace.<conversationId>"]` with fallback to `settings["workspace.root"]`. Paths are canonicalized and must stay inside the root; symlinks and common build folders are skipped. The Files dock tab calls `workspace_get`, `workspace_set_root`, `workspace_list`, `workspace_search` and `workspace_read`. `workspace_search` scans names and optionally content (1 MB per file). When a root exists, `chat.rs` advertises `workspace_list_files`, `workspace_search`, `workspace_read_file` and `host_apply_patch`.
- Patches (`patch.rs`): `host_apply_patch` parses standard `---`/`+++`/`@@` unified diffs, matches hunks exactly then by surrounding window and finally whitespace-tolerantly, keeps original context lines so fuzzy matches do not rewrite whitespace, and applies every file in memory before writing. Any failed hunk aborts the whole call with no writes. `dry_run` returns the diff preview. Writes are rolled back if a later file write fails. Tests cover exact, shifted/fuzzy and missing hunks.
- Checkpoints (`checkpoints.rs` + `checkpoints_*` commands): before writing a patch, `patch.rs` snapshots the original files in `%APPDATA%\com.sb0n3.germanium\checkpoints\<conversation>\<id>` with a manifest. Storage is pruned to 50 checkpoints / 200 MB. The Checkpoints dock tab lists snapshots and restores the whole checkpoint or one file. `checkpoints_create_manual` is available for future manual snapshots.

## Conventions

- Every user-visible string must go through `t("key")` and be added to `src/locales/en-GB.json`. Other locales fall back to en-GB per key, so partial translations are acceptable but should be completed when possible.
- Russian (`ru-RU`) is the main secondary language; keep it complete.
- Use `Button`/`IconButton`/`Input`/`Select` from `components/ui.tsx`. `Button` is nowrap + non-shrinking; use `flex-wrap` on rows, not wrapping inside buttons.
- `Select` supports `autoWidth`, `minWidth`, `maxWidth`; prefer it over fixed widths when the text length varies.
- Elevated surfaces use `.surface-raised` / `.surface-raised-strong`; animations use `.view-in`, `.modal-in`, `.panel-in`, `.backdrop-in` and respect `prefers-reduced-motion`.
- Theme tokens live in `index.css` and `THEME_PRESETS` in `store.ts`. Keep both in sync when adding a built-in theme.
- Interface schemes are separate from colour themes: `stylePack` in `store.ts` sets `data-style` on `<html>`; CSS lives in `index.css` under `[data-style="aero"]`, `[data-style="ios6"]`, `[data-style="hybrid-aero"]` and `[data-style="hybrid-ios"]`. UI primitives carry `ui-*` classes (`ui-btn`, `ui-input`, `ui-select`, `ui-textarea`, `ui-modal`, `ui-bubble-user`, `ui-sidebar`) so the schemes can layer on top without breaking Tailwind layout.
- No external network calls except: model providers, search backends, MCP servers, currency rate (`cbr-xml-daily.ru`, `open.er-api.com`).
- Do not add telemetry or accounts.


## Current state (0.2.5-2)

Shipped: providers (OpenAI-compatible, Anthropic, Gemini AI Studio, Vertex AI), chat streaming/reasoning/cancel, Dialog/Agent modes, `/compact`, queue, cross-chat memory, MCP (stdio / Streamable HTTP / legacy SSE), web search, WSL sandbox, host files and PowerShell, GUI control, attachments, speech, image/video/decision/knowledge studios, themes, locales, dock, Agent Workspace and tool execution modes.

Release history:

- **0.2.5-2** adds an optional reference image to the Image Studio (sent to `/images/edits` as multipart, with preview/remove and 12 MB limit), fixes the sidebar header overflow so the New chat button moves with the resized panel, and adds the six `images.reference*` keys to all six locales (835 keys each).
- **0.2.5-1** reworks RAG: chat settings uses an expanding multi-select with checkboxes for every knowledge base, a chat can attach several bases, retrieval merges hits across all selected bases and surfaces errors, and knowledge-base/attachment extraction accepts PDF, Office/ODF documents and spreadsheets, EPUB, RTF, HTML plus plain-text/code formats (UTF-8/UTF-16/Windows-1251). All six locales are synchronized to the full 829-key set.
- **0.2.5** ports opencode's tool behavior and rebuilds the OpenCode-Variant runner: bounded tool output (2000 lines / 50 KiB saved to `tool-output/tool_<id>.txt`), runtime argument validation against the advertised JSON schema, paged numbered reads (`workspace_read_file`, `host_read_file`), regex/literal/include `workspace_search`, `workspace_glob`, `workspace_edit_file` (exact with whitespace/typography fallback and CRLF preservation), `workspace_write_file`, opencode-grammar `patch` (`*** Begin Patch`) beside `host_apply_patch`, `run_shell`/`host_run` `timeout` (foreground timeouts move to the background), plan item statuses, model policy (GPT-5+ gets `patch`, others get edit/write), and an OpenCode runner with parallel safe tool calls, persisted tool call checkpoints, orphan settlement on load, aborted results on stop and retries for 429/5xx/network errors. New timeline statuses `running`/`error`/`aborted` render as badges. Adds a chat wallpaper (`germanium.chatWallpaper`, `germanium.chatWallpaperFit`) with Windows-style fit modes `fill`/`fit`/`stretch`/`center`/`tile`, configured in Settings → General.
- **0.1.16** introduced the tabbed right dock and the embedded Edge WebView2 browser.
- **0.2.0** added Windows GUI control with approvals and closed the 0.2.0 checklist.
- **0.2.1** added the Agent Workspace foundation: Files, workspace tools, `host_apply_patch`, Checkpoints, Git, Plan, verification command, Problems fallback and the interactive ConPTY terminal, plus the header/composer UI refactor and chat settings modal.
- **0.2.1.1** added a real stdio LSP client with presets and diagnostics in the Problems tab.
- **0.2.1.2** added Classic/Stepwise tool execution modes and SSE stream idle timeouts for all three adapters.
- **0.2.1.3 / RC2** added the experimental OpenCode-Variant mode, Aero glass, minimize-to-tray and folder drag & drop.
- **0.2.1.4** added explicit reasoning-off handling, LSP `didChange`, the automatic verify/retry loop, go-to-line, Git branch/diff/stage-all UI, granular session/project permissions, OpenCode resume, `.gitignore`-aware listing with a polling watcher, WSL workspace selection and screenshot vision analysis.
- **0.2.1.5** was a reliability pass: agent turns always end with text (final tools-disabled request), tool-call arguments are normalised before replay, streaming has separate idle timeouts, tool output is capped by the model context window, and import/restore/backup/checkpoint/junction/symlink data-safety holes were closed.
- **0.2.1.6** lets the inline editor add and remove attachments, counts only text characters in the 500,000-character attachment hint, adds the tools-disabled final answer to the Anthropic and Gemini adapters, and validates the dialog text-file helpers.
- **0.2.1.7** renders an agent run as an execution-order timeline (`reasoning`, intermediate `text` and `tool` entries in `steps_json`) instead of grouped cards, stops auto-scrolling when the user reads history, and moves the model picker into a portal with keyboard navigation so it cannot be covered by the preset grid.
- **0.2.1.8** adds the per-model settings dialog (display name, type, input/output modalities, abilities, limits, prices, built-in tool filter), makes the modalities the source of truth instead of the bare `vision` flag, drives the `modalities` request field from the model, and makes catalog refresh non-destructive for manually edited models.
- **0.2.1.9** adds local skills, local MCP plugins, model-driven and manual background shells, subagents as a nested tool-free completion, agent browser tools with a DuckDuckGo fallback, collapsible tool/thought groups between replies, and the lazy message window for long chats.
- **0.2.2** makes reasoning-off work for every OpenAI-compatible endpoint: one universal switch order starting with `reasoning_effort` (`none`, then `minimal`), per-host memory of the accepted switch, an in-place round replay when a server accepts the switch and thinks anyway, and `reasoning` read next to `reasoning_content`. The inline message editor opens with the caret at the end, and long links no longer overflow the user bubble.
- **0.2.3** fixes long-chat responsiveness: the lazy message window now applies to freshly loaded conversations (it used to mount the whole history), streamed deltas are batched every 40 ms, the streaming markdown parse is deferred, the sidebar and message list stop re-rendering per token, and a new chat can be created while another conversation is still streaming.
- **0.2.3.2** fixes editing: `send_chat` takes an `edit` flag so an edited message keeps its exact parent instead of falling back to the active leaf, which used to append an edit of the first (root) message after the answer; closing the inline editor also drops its draft.
- **0.2.3.3** fixes reasoning-off quality: a switch that answered normally while still streaming thinking is no longer stored as accepted, it is marked ineffective per endpoint and model and skipped; when nothing is left no reasoning field is sent, so the model keeps its default thinking budget, and that thinking is shown and persisted instead of silently dropped.
- **0.2.3.5** sends document attachments as a raw IPC body instead of a base64 data URL inside JSON, so large files reach the parser at all, removes the frontend's own 20 MB document cap, keeps the base64 command for knowledge-base imports, and shows the real extraction error in the attachment chip instead of a generic label.
- **0.2.3.4** fixes PDF attachments: `pdf-extract` moves from 0.7 to 0.12 (the old parser failed or panicked on ordinary modern files), the parser call is wrapped in `catch_unwind`, and document extraction no longer caps file size, archive expansion or extracted length.
- **0.2.4.1** fixes the OpenCode-Variant (`run_opencode`) transcript: it records reasoning and intermediate text segments before each tool round and keeps the interrupted round's partial text/reasoning on stop, so the persisted timeline matches what was streamed; it no longer writes in-flight tool steps onto the user message row (a one-time `migration.user_message_steps_v1` clears old leftovers).
- **0.2.4** ports opencode's timeline scrolling and tool presentation: the follow state machine (`src/lib/chatScroll.ts`), pre-paint pinning and detached anchor compensation, measured message heights for the lazy window, runs of tool calls folded into one "Used N …" row with a sticky header and a rail column with one-line rows (thoughts with duration, read/shell/edit rows with their details on click), disclosure state kept outside React, and a jump-to-latest button driven by the follow state. `en-GB`, `ru-RU`, `en-US`, `de-DE`, `uk-UA` and `be-BY` all carry the `steps.*` and jump strings.

Tool execution modes in `tools.rs`:
- `classic` вЂ” one streaming request, in-memory tool loop, 45 s idle / 300 s per tool.
- `stepwise` вЂ” 12 s idle / 90 s per tool, cancel checked before each tool.
- `opencode` вЂ” experimental: one request per step, checkpoint reload, persisted step status, OpenAI-compatible providers only.

## Roadmap

| Version | Scope |
|---------|-------|
| **0.2.4.1** | OpenCode-Variant keeps reasoning/text segments and partial output on stop; user-message step leftovers cleared |
| **0.2.5** | opencode-style tools (paged read, glob, search, edit, write, patch grammar, bounded output, argument validation) and OpenCode runner (parallel calls, persisted call checkpoints, recovery, retries) |

### Still experimental in 0.2.1.7

- OpenCode-Variant has no parallel tool fibers and no Anthropic/Gemini path; it does resume from a persisted transcript after a restart.
- Filesystem watching is a 5-second poll in the Files tab, not a native watcher.
- Verification retry is capped at two rounds per request.

### Release process

Installers: `src-tauri/target/release/bundle/nsis/Germanium_<version>_x64-setup.exe`.
GitHub releases: `https://github.com/sb0n3333/Germanium-LLM/releases`. Each tag gets source archives automatically; attach the NSIS installer manually. Pre-releases are tagged with `-rcN` suffixes.

