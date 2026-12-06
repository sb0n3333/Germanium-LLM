# AGENTS.md

Project context for AI coding agents working on Germanium. Keep this file in sync with the architecture and release process.

## Overview

Germanium is a local-first AI chat client for Windows.

- Frontend: React 19 + TypeScript + Vite + Tailwind CSS 4 + Zustand
- Backend: Rust + Tauri 2 + rusqlite (SQLite)
- UI: IBM Plex Sans bundled locally, custom graphite theme system
- No accounts, no telemetry. API keys live in Windows Credential Manager.
- Current line: `0.2.x` beta.

User-facing docs: [README.md](./README.md) and [EULA.md](./EULA.md). This file is for development agents.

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
    Sidebar.tsx           conversation list, view switch, collapse + resize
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
  documents.rs            PDF/DOCX/ODT/XLSX/PPTX/EPUB/RTF text extraction
  exchange.rs             Markdown/JSON conversation exchange, DB backup/restore
  git.rs                  system git status/diff/stage/commit/branches
  gui.rs                  Windows window/mouse/keyboard control and screenshots
  search.rs               DuckDuckGo, SearXNG, Yandex, Tavily, Brave, Serper
  patch.rs                multi-file unified-diff patch engine (fuzzy, atomic)
  plan.rs                 per-chat plan/todo list
  sandbox.rs              WSL Ubuntu run_shell sandbox
  host.rs                 Windows host files + PowerShell host_run
  mcp.rs                  MCP client: stdio, Streamable HTTP, legacy SSE
  memory.rs               cross-chat memory store, tools and prompt section
  state.rs                AppState, keyring helpers
  terminal.rs             dock ConPTY terminal + one-shot PowerShell runner
  tools.rs                global/per-chat tool switches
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

The release build takes about 3–4 minutes. Close a running `germanium.exe` before rebuilding, otherwise the linker fails with "Access denied".

## Version bump (important)

Do **not** use a blind regex like `0.1.0 -> 0.1.1` across lockfiles: it corrupts dependency versions that contain the same substring (for example `10.1.0`).

Use this order:

1. `npm version X.Y.Z --no-git-tag-version` (updates `package.json` and `package-lock.json` safely).
2. Edit `src-tauri/Cargo.toml` `[package] version`.
3. Edit only the `name = "germanium"` block in `src-tauri/Cargo.lock`.
4. Edit `src-tauri/tauri.conf.json` `version`.
5. Edit `src/lib/appInfo.ts` `APP_VERSION`.
6. Edit `src-tauri/src/state.rs` HTTP user agent.
7. Update README/EULA version lines.

## Architecture notes

### Providers

`providers.kind` is one of `openai`, `anthropic`, `gemini`, `vertex`.

- OpenAI-compatible: standard `/chat/completions` SSE.
- Anthropic: `/v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01`.
- Gemini: `:streamGenerateContent?alt=sse`, `x-goog-api-key`.
- Vertex AI: same Gemini payload at `https://{location}-aiplatform.googleapis.com/v1/projects/{project}/locations/{location}/publishers/google/models/{model}:streamGenerateContent?alt=sse`, authenticated with an OAuth2 `Authorization: Bearer` token.

`vertex.rs` stores the service account key under `%APPDATA%\com.sb0n3.germanium\vertex\<providerId>.json`, keeps project/location in `settings["vertex.<providerId>"]`, signs an RS256 JWT and caches the access token in memory until expiry (refreshing once on HTTP 401). The provider form uploads the JSON, auto-fills the project and lets the user set the location (default `us-central1`). Model lists are curated plus manual IDs.

`chat.rs` builds OpenAI-shaped in-memory messages, then adapters convert them:

- `run_agent` — OpenAI
- `run_anthropic`
- `run_gemini`

Tools are defined once (`tool_definitions`) and converted per provider. Tool approval and execution (`web_search`, `run_shell`, MCP) are shared.

### Models

- `kind`: functional bucket (`chat`, `image`, `other`).
- `category`: user-facing type (`chat`, `image`, `video`, `tts`, `stt`, `embedding`, `decision`, `other`).
- `classify_model` / `classify_category` live in `db.rs`.
- Catalog sync fills modalities, limits, prices, categories for ProxyAPI.
- Never let `reclassify_models` overwrite catalog-derived categories (it skips rows with a category).

### Tools

- `web_search`: keyless DuckDuckGo/SearXNG plus Yandex Search API v2, Tavily, Brave and Serper. There is no hidden Bing fallback; failures are reported honestly.
- `run_shell`: WSL command execution inside the configured workspace.
- `host_list_files` / `host_read_file` / `host_write_file` / `host_edit_file`: Windows host files, strictly limited to the folders in `settings["host.folders"]`. Parent directories must already exist for writes; path escapes are rejected via canonicalization. Stored and displayed paths have the Windows `\\?\` verbatim prefix stripped. `host_edit_file` replaces an exact fragment and requires a unique match unless `replace_all` is set.
- `host_run`: PowerShell (`-NoProfile -NonInteractive`) on the Windows host, working directory inside an allowed folder, 120 s timeout, 20k output cap. `host_write_file`, `host_edit_file` and `host_run` are treated as dangerous for approvals. Host writes and edits return the previous contents so `chat.rs` can build a line diff with the `similar` crate.
- Host access is enabled by `settings["host.enabled"]`; the `host` tool switch is global (`tools.global.host`) and overridable per chat.
- Cross-chat memory lives in the `memories` table. It is opt-in: the brain button in the chat header toggles the per-chat `memory` switch. When enabled, pinned/recent entries are injected into the system prompt (40 items / 4k chars cap) and the tools `memory_save`, `memory_search`, `memory_list`, `memory_delete` are exposed. `/remember <text>` saves directly from the composer. The Settings → Tools memory editor provides add/edit/delete/clear and a global master switch.
- `read_url`: fetches http(s) pages and returns cleaned text (3 MB / 120k chars limits).
- MCP transports: stdio JSON-RPC, Streamable HTTP (`Mcp-Session-Id`, JSON or SSE responses), legacy SSE (`endpoint` event plus POST channel). Exposed names are `mcp__<server>__<tool>`.
- MCP headers are stored in Windows Credential Manager (`mcp-headers:<server>`), not in the settings JSON.
- Tool switches: global `settings["tools.global"]` (webSearch, sandbox, host, memory, mcp, readUrl), per-server `enabled`, per-tool `disabledTools`, per-chat overrides in `conversations.tool_state_json`.
- The system prompt includes an authoritative capabilities section; keep it in sync with actual tool availability.

### Data

- DB: `%APPDATA%\com.sb0n3.germanium\germanium.db`
- Messages form a tree via `messages.parent_id`; `conversations.active_leaf_id` points at the active branch. `db::list_message_path` returns the active root→leaf path; `switch_branch` and `fork_conversation` operate on that tree.
- Per-reply metrics live on assistant messages: `input_tokens`, `output_tokens`, `duration_ms` (total request) and `ttft_ms` (time to first token). tok/s is computed in the UI as output / (duration − ttft).
- Agent steps live on `messages.steps_json` as an array of `{kind, name, args, output, denied, durationMs, diff}`; args/output are trimmed to ~300 chars and diff lines to 200. `messages.reasoning_ms` stores how long the reasoning phase lasted. `chat.rs` collects steps through `emit_tool_result` and persists them with `insert_message_full`; `chat://tool-result` feeds the live UI.
- Assistant messages also store `model` and `provider_id`; the UI shows the model that produced each message, falling back to the conversation model for older rows.
- Compaction: `summary_upto_id` marks the last compacted message on the active path (timestamps remain for legacy fallback). Compaction goes through `complete::complete`, so it works for all provider adapters.
- Background tasks: `tasks` (title, prompt, optional provider/model, schedule kind manual/interval/daily, next_run_at) and `task_runs` (status, output, error). A tokio loop in `tasks::start_scheduler` checks every 30 s. Scheduled and manual runs use `complete.rs` without tools, so dangerous actions are unavailable by design.
- Knowledge bases: `knowledge_bases` (embedding provider/model) and `knowledge_chunks` (source, chunk_index, content, float32 embedding BLOB, dims). Chunks are ~1400 chars with 160 overlap; cosine similarity runs in Rust. A conversation can attach one base via `conversations.knowledge_base_id`; retrieved excerpts are injected into the system prompt with source names.
- Model roles: `settings["models.roles"]` stores `{role: {providerId, model}}` for main, fast, vision, image, video, embedding, tts, stt and decision. Roles are defaults only.
- Persistent selection: `settings["chat.default"]` and `settings["chat.lastConversation"]` restore the last provider/model and the last active chat on startup. `settings["chat.defaultProvider"]` is the global default provider for new chats (Settings → Models); existing conversations keep their own provider. The chat header has no provider selector.
- Integrations: `settings["integrations.discord.enabled|privacy|client_id"]` and `settings["integrations.aimp.enabled"]`. Discord presence runs on a dedicated worker thread (a closed Discord client is never an error). AIMP uses the `TAIMPMainForm` window, the `AIMP2_RemoteInfo` shared mapping for detection and `WM_APPCOMMAND` media commands for control; the Store/UWP build is unavailable by design.
- Web search: DuckDuckGo is the default when `search.provider` is unset. `search.provider` and `search.yandex_folder` hold config; keys stay in Credential Manager. There is no hidden Bing fallback: an empty SearXNG URL or a DuckDuckGo failure returns an honest error. Bing remains readable for legacy settings but is hidden in the UI.
- Custom prompts: global `settings["system.custom_prompt"]`; per-chat override in `conversations.custom_prompt`. Both are appended before the authoritative tool capabilities section.
- Compacted context: `%APPDATA%\com.sb0n3.germanium\contexts\<conversation>-N.md`
- API keys: Windows Credential Manager, service `com.sb0n3.germanium`
- Full-text search: `messages_fts` is an external-content FTS5 table over `messages.content`, kept in sync by insert/update/delete triggers. `db::search_messages` quotes and prefix-matches sanitized tokens, so Cyrillic and Latin work; matches return a `snippet()` and bm25 ordering. Existing databases are backfilled once with `INSERT INTO messages_fts(messages_fts) VALUES('rebuild')`.
- Organisation: `folders` table; `conversations.folder_id`, `conversations.tags_json` and `conversations.temperature`; pinning uses `conversations.pinned` (list order is `pinned DESC, updated_at DESC`).
- Presets: the legacy `assistants` table is extended with `description`, `provider_id`, `model`, `temperature`, `reasoning_effort`, `tools_json`, `knowledge_base_id`, `is_default` and `updated_at`. The default row feeds the fallback prompt. Prompt resolution in `chat.rs`: per-chat `custom_prompt` → attached preset → global `system.custom_prompt` → default preset. `apply_assistant` copies model, reason, tool overrides, knowledge base and temperature onto a conversation. `clear_conversation_assistant` unsets only `assistant_id`; model/temperature/tools/KB/instructions stay.
- Temperature: `conversations.temperature` (0–2, `NULL` = provider default) is sent to OpenAI/Gemini and clamped to 1.0 for Anthropic. The UI lives in the context panel.
- Context menu: `components/ContextMenu.tsx` renders the themed menu; `App.tsx` builds context-aware items from the event target and uses `tauri-plugin-clipboard-manager` for clipboard access. Native WebView2 menus are suppressed globally.
- Prompt library: `prompt_templates` table; `/prompts` and the composer book button insert a template into the composer without sending it.
- Exchange: `exchange.rs` exports the active branch as Markdown and the full message tree as JSON; imports regenerate ids and preserve parent links in one transaction. Database backups use `VACUUM INTO`; restores are validated (`PRAGMA integrity_check`), staged as `germanium.db.pending` and swapped in `lib.rs` on the next launch, keeping `germanium.db.pre-restore`. Native file dialogs come from `tauri-plugin-dialog`; text file IO uses `read_text_file`/`write_text_file`. API keys are never exported.
- UI prefs: `localStorage` (`germanium.*` keys), including right-panel open state and active tab.
- Right dock: `dockTabs` / `activeDockTab` / `dockFullscreen` in the Zustand store, persisted as `germanium.dockTabs`, `germanium.activeDockTab`, `germanium.dockFullscreen` and `germanium.rightPanelOpen`. Tab kinds are `context`, `messages`, `browser`, `terminal`, `file`. Context/messages are singletons; browser/terminal/file tabs are created per open. `DockShell` renders only the active tab; browser tabs own a child webview each.
- Embedded browser (`browser.rs`): one child WebView2 per browser dock tab, label `browser_<dockTabId>`, attached to the main window with `Window::add_child` (requires the `unstable` Tauri feature). Each has its own history; the data directory is `%APPDATA%\com.sb0n3.germanium\browser-profile`, isolated from app storage and IPC (browser labels are absent from capabilities). Only `http`, `https` and `about` navigation is allowed; `window.open` is denied. The UI positions the native webview from a placeholder's `getBoundingClientRect` via `browser_set_bounds`, hides it while Settings is open and on tab switch, and polls `browser_state` for the URL. Closing the dock tab calls `browser_close`.
- Dock terminal (`terminal.rs`): interactive ConPTY sessions via `portable-pty` (`pty_open`, `pty_write`, `pty_resize`, `pty_close`); output streams over `pty://output` and is stored in memory only. Sessions live in `AppState.pty` and are not persisted across restarts. `terminal_run` remains as the one-shot PowerShell runner.
- Git (`git.rs`): wraps the system `git.exe` with the project root as `-C`. Commands: `git_status` (porcelain v1), `git_diff`, `git_stage`, `git_unstage`, `git_commit`, `git_branches`, `git_checkout`, `git_restore`. The Git dock tab shows status/stage/commit/restore; branch switch and diff view are not wired into the UI yet.
- Aero glass (`index.css`, `store.ts`): `backdrop-filter: blur(var(--aero-blur)) saturate(1.6)` on Aero chrome; `--aero-tint` and `--aero-blur` are set on `<html>` from `Settings → General`.
- Tray (`tray.rs`): `TrayIconBuilder::with_id("main")` with Show/Hide/Quit menu; window `CloseRequested` is prevented and the window hidden so background jobs (tasks scheduler, chats) keep running.
- Sidebar conversations are draggable; folder headers and the unfiled area are drop targets calling `setConversationFolder`. `run_opencode` in `chat.rs` performs one request per step, reloads the conversation from `settings["opencode.steps.<requestId>"]`, persists tool steps with a `status` field via `db::set_message_steps`, and uses 12 s idle / 90 s tool timeouts. Only the OpenAI-compatible adapter uses it; others fall back to Classic. Checkpoints are not auto-resumed after restart.
- Stepwise tool mode (`tools.executionMode`): 12 s stream-idle timeout, 90 s per-tool timeout, cancel checked before each tool; Classic uses 45 s / 300 s.
- LSP (`lsp.rs`, 0.2.1.1): stdio JSON-RPC client with `Content-Length` framing, `initialize`/`initialized` handshake and a reader thread that caches `textDocument/publishDiagnostics`. One server per conversation, stored in `AppState.lsp`; presets rust-analyzer / typescript-language-server --stdio / pylsp, plus `settings["lsp.command"]` for a custom command. The Problems tab starts/stops it, opens up to 60 matching project files and renders cached diagnostics. There is no `didChange` yet and clicking a diagnostic opens the file, not the exact line.
- Verification (`verify.rs`): per-chat command in `settings["verify.command.<conversationId>"]`, global fallback `settings["verify.command"]`, run through PowerShell in the project root with a 300 s timeout. The `verify_run` agent tool and the Problems tab use it. Problems parses `file:line: message` output; it is not an LSP client.
- Plans (`plan.rs`): per-chat JSON in `settings["plan.<conversationId>"]`; commands `plan_get`/`plan_set` and the `plan_update` agent tool. The Plan dock tab is a checkbox list, not a permission mode.
- Default provider: `settings["chat.defaultProvider"]`, set in Settings → Models, used only when creating new conversations. Existing conversations keep `conversations.provider_id`.
- Chat settings: `chatSettingsId` in the store opens `ChatSettingsModal` from the sidebar **⋮**; it edits mode, preset, reasoning, temperature, tool overrides, knowledge base, folder and tags. Temperature and tools remain duplicated in the context panel/composer by design.
- GUI control (`gui.rs`): `EnumWindows` + `GetWindowTextW`/`GetWindowRect` for window discovery; `SetForegroundWindow`, `ShowWindow` and `SetWindowPos` for focus/state/move; `SendInput` for mouse and Unicode keyboard events; GDI `BitBlt`/`GetDIBits` into an RGBA buffer saved as PNG under `%APPDATA%\com.sb0n3.germanium\media\gui`. Coordinates are physical screen pixels on the virtual desktop. The `gui` switch defaults to false. Mutating GUI tools are in the dangerous list in `approve_tool`, so confirmation modes apply.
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

## Current state (0.2.1 in progress)

Implemented: providers (OpenAI-compatible, Anthropic, Gemini AI Studio, Vertex AI) with a template catalog and duplication, models with categories/capabilities/context/prices, chat with streaming/reasoning/cancel, Dialog/Agent, `/compact`, queue, web search, WSL sandbox, Windows host file access and PowerShell execution (allow-listed folders + approvals), cross-chat memory (opt-in button, tools, `/remember`, settings editor), MCP over stdio/Streamable HTTP/legacy SSE, per-chat and global tool switches, `read_url`, audio attachments, document attachments (PDF, DOCX, ODT, XLSX, PPTX, EPUB, RTF), Speech tab (TTS/STT), image generation, profile, themes (dark/light/milk/custom), six locales + system language, resizable/collapsible panels, drag&drop and Ctrl+V, custom global/per-chat system prompts, editable user messages with version branches and chat forks, readable model names, model ID autocomplete and inline type changes, per-reply metrics (input/output tokens, tok/s, total time), compact user-message actions, skeuomorphic interface schemes (Aero, iOS 6 and both hybrids) and per-message model attribution.

Background tasks/schedules, model roles, persistent chat model selection, the searchable model picker, the video studio, the decision studio and the embeddings-backed knowledge base are implemented in 0.1.12. Tasks live in `tasks.rs`; non-streaming completions for tasks, compaction and decisions go through `complete.rs`; knowledge indexing lives in `knowledge.rs`; video jobs in `video.rs`.

0.1.13 adds DuckDuckGo as the default web-search provider (desktop User-Agent, no hidden Bing fallback), Yandex Search API v2, optional Discord Rich Presence (`integrations.rs`) and the AIMP mini-player + Agent tools (`aimp.rs`).

0.1.14 adds the tabbed right dock shell (`components/RightPanel.tsx`) with a Messages navigator, FTS5 full-text message search, pinned chats, folders and tags, Markdown/JSON conversation exchange, SQLite database backup/restore (`exchange.rs`), assistant presets (the extended `assistants` table) and a prompt template library. The right dock is the foundation for the 0.2.0 tabbed dock.

0.1.15 adds the preset-detach fix, per-chat temperature control, agent step visualisation (reasoning timer, tool summary, file diffs), the `host_edit_file` tool, and the custom Germanium-themed context menu. Steps and reasoning duration are persisted on messages; the 0.2.0 checklist is updated but the release itself is still ahead. The roadmap now fixes **0.2.1 as Agent Workspace** (OpenCode-level project work), held until its full definition of done is met; Android moved to 0.2.2.

0.1.16 turns the right dock into a real tabbed dock: Context, Messages, Browser, Terminal and file-viewer tabs; `+` new-tab menu, per-tab close, fullscreen and persisted tabs/width. The embedded browser is a child Edge WebView2 (`browser.rs`) with an isolated profile, http(s)-only navigation and no IPC capability. `terminal.rs` runs PowerShell commands for the dock terminal; the file viewer uses `read_text_file`. Quick actions: `Ctrl+Alt+R/B/T/P`.

0.2.0 adds Windows GUI control (`gui.rs`): visible-window enumeration, focus/move/minimize/maximize/close, `SendInput` mouse and Unicode keyboard injection, key combinations, and full virtual-desktop PNG screenshots. GUI tools are off by default, switchable globally and per chat, advertised to the model only when enabled, and treated as dangerous by the approval layer. With this, every item on the 0.2.0 checklist is closed.

0.2.1 combines the UI refinements with the Agent Workspace. UI: the dock resize handle is visible and resettable, middle-click closes tabs, a dedicated header button toggles the whole dock, the provider selector moved to Settings → Models as the global default provider (`chat.defaultProvider`; new chats only), the model picker no longer shows an inner logo, and reasoning + chat tool switches live under the composer. Workspace stage 1 adds `workspace.rs` and the Files dock tab: per-chat/global project root, tree listing, name/content search and safe reads inside the root. Stage 2 adds `patch.rs` and `host_apply_patch`: unified diff parsing, whitespace-tolerant fuzzy matching, multi-file atomic apply, dry-run preview and rollback if a hunk fails. Agent tools `workspace_list_files`, `workspace_search`, `workspace_read_file` and `host_apply_patch` are advertised only when a project root is selected. Stage 3 adds `checkpoints.rs`: every applied patch snapshots the original files under `%APPDATA%\...\checkpoints\<conversation>\<id>` before writing, bounded to 50 checkpoints / 200 MB, with a Checkpoints dock tab for whole-checkpoint or single-file restore. Stage 4 adds an interactive ConPTY terminal (`pty_open/write/resize/close`, `pty://output` events; PTY test passes). Stage 5 adds Git (`git.rs`: status/diff/stage/unstage/commit/branches/checkout/restore), a Git dock tab, per-chat verification commands (`verify.rs`, editable in the Git tab) and the Problems dock tab, which parses verification output (no real LSP client yet). Stage 6 adds a per-chat Plan (`plan.rs`, Plan dock tab, `plan_update` tool) and the `verify_run` tool. Still missing: a true LSP client/go-to-line, branch-switch and diff UI, automatic verify-retry loop, granular permissions, persistent agent sessions, `.gitignore`/watcher/WSL workspace switching.

## Roadmap (next builds)

The 0.2.0 milestone is defined by closing the agent capability checklist. Work ships incrementally under 0.1.x; 0.2.0 is released only when every item below is implemented and tested.

### Sequence

| Version | Scope |
|---------|-------|
| **0.1.8** | Vertex AI provider (service account JSON, OAuth, Gemini on Vertex) |
| **0.1.9** | Host file access outside WSL + Windows-host code execution (allow-listed folders, approvals); per-reply token/speed/time metrics and compact user-message actions |
| **0.1.10** | Cross-chat memory (opt-in button, tools, `/remember`, editor) + Windows host path normalization |
| **0.1.11** | Skeuomorphic style packs (Aero/iOS 6/hybrids); per-message model attribution |
| **0.1.12** | Background tasks and schedules; video studio; embeddings + knowledge base; decision workflows; model roles; persistent model selection; searchable model picker with ghost completion |
| **0.1.13** | DuckDuckGo default + Yandex search; Discord Rich Presence; AIMP mini-player and Agent tools; WebView context-menu polish |
| **0.1.14** | Messages navigator; FTS5 search; pin/folders/tags; export/import; DB backup/restore; presets and prompt library |
| **0.1.15** | Preset detach fix; temperature mode; agent step visualisation + `host_edit_file`; custom context menu; docs sync |
| **0.1.16** | Tabbed right dock (Context/Messages/Browser/Terminal/file), embedded Edge WebView2 browser, dock PowerShell terminal, quick-action shortcuts |
| **0.2.0** | Windows GUI control (windows, mouse, keyboard, screenshots) with approvals; checklist closed; hardening |
| **0.2.1** | Agent Workspace (project tree, patch edits, checkpoints, Windows/WSL terminal, LSP, verification loop, git, plans, granular permissions) + UI refinements |
| **0.2.2** | Android build (universal APK/AAB), Android SDK 25+ |

Infrastructure note: model catalogs beyond the current `/models` fetch are a separate future task.

Android note (0.2.2): ship a universal Android build (one APK/AAB covering arm64-v8a, armeabi-v7a and x86_64) with minSdk 25. Windows remains the primary target; Android is an additional client of the same local-first design.

### 0.1.8 — Vertex AI

- New `provider.kind = vertex`; per-provider config in `settings["vertex.<providerId>"]` (project, location, service account file), so no schema change.
- Service account JSON is copied to `%APPDATA%\com.sb0n3.germanium\vertex\<providerId>.json` with restricted access; not in the DB.
- New `vertex.rs`: RS256 JWT (jsonwebtoken) → OAuth2 access token, cached in memory until expiry with refresh on 401.
- Gemini endpoint: `https://{location}-aiplatform.googleapis.com/v1/projects/{project}/locations/{location}/publishers/google/models/{model}:streamGenerateContent?alt=sse`; reuse `run_gemini` with `Authorization: Bearer` instead of `x-goog-api-key`.
- Provider form: pick a service account JSON file (read in the frontend, saved by a command), project auto-filled from the key, editable location (default `us-central1`).
- Curated model list plus manual model IDs; connection test verifies token acquisition.
- Claude on Vertex is a later step because it uses `streamRawPredict`.

### 0.1.12 — Background tasks, video, embeddings/decision, model UX

- **Background tasks/schedules (carried over from 0.1.11)**: `tasks` and `task_runs` tables, a tokio scheduler loop started from `lib.rs`, a Tasks view with editor/history, manual + interval + daily schedules. Headless runs must not wait for approvals: dangerous tools are auto-denied.
- **Video Studio**: new sidebar view. Start with an OpenAI-compatible `/videos/generations` job/polling adapter; Veo (`predictLongRunning`) is a later adapter. Prompt, duration, aspect ratio, optional image-to-video, progress polling, save to `%APPDATA%\\com.sb0n3.germanium\\media\\`, history and download.
- **Embeddings + knowledge base**: call `/embeddings` for `embedding` models; create knowledge bases from files/folders via `documents.rs`; chunk, embed and store float32 vectors as SQLite BLOBs; cosine similarity in Rust; per-chat KB selection and source citations. No external vector database.
- **Decision workflows**: decision panel (question + options + criteria → comparison matrix, pros/cons, recommendation) using a `decision` or chat model; export to Markdown.
- **Model roles** (Settings → Models): Main, Fast, Vision, Image, Video, Embeddings, TTS, STT, Decision. Stored in `settings["models.roles"]` as JSON; roles are defaults, not hard locks. New chats and studios start from the assigned role.
- **Persistent model selection**: remember the last provider/model in `settings["chat.defaultProvider"]` / `settings["chat.defaultModel"]`. New chats use last selection → Main role → first enabled chat model. Restore the last active conversation on startup; never clear a selected model while the catalog is still loading.
- **Searchable model picker**: replace the header model `<Select>` with a combobox. Typed text is white, the matched completion is grey (ghost completion); accept with Tab/→ (and Enter where unambiguous); ↑/↓ navigation, Escape close; filter by readable name and raw id; show vendor logo and id tooltip. Search within the selected provider.
- **Fixes**: `/compact` must use the provider adapters instead of the hard-coded OpenAI `/chat/completions` endpoint; verify provider duplication does not overwrite the original; add code-splitting to silence the >500 kB chunk warning.

### 0.2.0 — GUI control and hardening (shipped)

- **Right dock and embedded browser shipped** (`components/RightPanel.tsx`, `browser.rs`, `terminal.rs`).
- **GUI control shipped** (`gui.rs`): visible top-level windows with id/title/pid/bounds; focus, minimize, maximize, restore, close and move/resize; `SendInput` mouse move/click/scroll; Unicode text typing; key combinations; virtual-desktop PNG screenshots. Tools: `gui_list_windows`, `gui_focus_window`, `gui_window`, `gui_screenshot`, `gui_mouse`, `gui_type`, `gui_key`. All mutating GUI tools are dangerous for approvals.
- **Hardening**: GUI control is off by default (`tools.global.gui = false`), per-chat overridable, and only advertised when enabled. Browser webviews are excluded from capabilities and restricted to http(s)/about.

### 0.2.0 checklist (definition of done)

The release is ready when the assistant can:

1. [x] Open a browser and click through sites (embedded Edge WebView2 tab in the right dock, shipped in 0.2.0).
2. [x] Fetch arbitrary URLs and download pages (`read_url` shipped in 0.1.7).
3. [x] Control the GUI, mouse and windows (shipped in 0.2.0 as `gui_*` tools with approvals).
4. [x] Read and write files outside the WSL sandbox (shipped in 0.1.9).
5. [x] Execute code on the Windows host, not only inside WSL (shipped in 0.1.9).
6. [x] Remember information across chats beyond `/compact` inside one chat (shipped in 0.1.10).
7. [x] Run background tasks and schedules (shipped in 0.1.12).
8. [x] Generate video/audio in dedicated studios (image generation, TTS/STT and the video studio shipped by 0.1.12; the decision studio and knowledge-base embeddings are also in place).
9. [x] Degrade gracefully without search/MCP/sandbox: never advertise a tool it does not have.

### 0.2.1 — Agent Workspace (OpenCode parity)

This release is held until the whole scope works; it is not split into 0.2.3. It builds on the 0.2.0 dock and shared process layer.

- **Project workspace**: project root (per chat and globally), file tree, name/content search, `.gitignore`, `notify`-based watcher, Windows/WSL path switching.
- **Reliable edits**: `host_apply_patch` with patch/fuzzy matching, multi-file calls, dry-run diff preview and atomic apply with rollback on any failure. `host_edit_file` stays for simple replacements.
- **Checkpoints**: snapshot changed files before each agent turn in app data; undo a whole turn or one file; bounded storage (about 50 turns / 200 MB) with pruning.
- **Terminal**: real PTY sessions in a dock tab, Windows PowerShell via ConPTY and WSL via `wsl.exe`; multiple sessions, ANSI, resize, history. Non-interactive commands remain `host_run`/`run_shell`.
- **LSP**: own stdio client (`initialize`, `didOpen`, `didChange`, `publishDiagnostics`, `shutdown`). Presets for TypeScript, Rust and Python plus a custom server command. Problems panel and go-to-line. No bundled language servers: use installed ones or a configured path; missing servers degrade cleanly.
- **Verification loop**: per-project test/lint commands, run after edits, output fed back to the model, retry with an iteration cap and a stop button.
- **Git**: detect repositories, status, diff, stage/unstage, commit, branches, checkout and file rollback through the system `git.exe`. Settings → Tools gets a System / Custom path selector; custom path is stored but system git is the default. Destructive operations require confirmation.
- **Plans and permissions**: per-turn todo/plan with progress, pause and resume; permissions scoped to session/project/tool/command, including “allow for session/project” in the approval dialog.
- **Agent sessions**: persist turn state, todos and checkpoints so a session continues after restart.

Implementation order:

1. Workspace, watcher and file search.
2. Patch/fuzzy multi-file engine with preview and atomic apply.
3. Checkpoints and undo.
4. Terminal on Windows and in WSL.
5. LSP client and diagnostics.
6. Verification loop.
7. Git integration.
8. Plans and granular permissions.
9. Hardening, tests and documentation.

Definition of done: the assistant can open a project, navigate it, reliably edit several files, show and undo diffs, run commands in Windows and WSL, fix LSP diagnostics, loop tests/lint, operate git, maintain a plan and request permissions granularly, and resume after restart.


