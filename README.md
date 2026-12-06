# Germanium

Minimalist local AI chat client for Windows, built with Tauri 2 + React + Rust.

- **Version:** 0.2.1.3 - beta
- **Developer:** sb0n3
- **Status:** public beta.

> Beta: features, translations and the local database format may still change between builds. Back up anything important.

## Features (current)

### Providers and models

- OpenAI-compatible APIs (OpenAI, DeepSeek, OpenRouter, ProxyAPI, Groq, Ollama, LM Studio, …)
- Native **Anthropic Messages API** (`/v1/messages`)
- Native **Google Gemini AI Studio** API (`generativelanguage.googleapis.com`)
- **Google Vertex AI**: Gemini models through a service account key (OAuth2), with project, location and a curated model list
- Model lists fetched from the provider, with per-model vision / tools / reasoning toggles
- Model categories: Chat, Image, Video, TTS, STT, Embeddings, Decision, Other
- Category filter and autocomplete when adding a model manually
- ProxyAPI catalog sync: modalities, context limits, output limits, prices and categories
- Per-model context window and max-output limits
- Human-readable model names derived from IDs, with raw IDs kept as tooltips
- Model ID autocomplete from the fetched catalog, plus inline type changes
- Provider templates for popular cloud and local endpoints, with unique auto-numbered names and a duplicate action for second API keys

### Chat

- Streaming responses over SSE, cancel and live reasoning (`reasoning_effort`: off / minimal / low / medium / high)
- Dialog and Agent modes with separate English system prompts
- Message queue: type and send while the assistant is still answering; queued messages are sent automatically
- `/compact` summarises the whole conversation into a numbered English context file and continues from it
- **Cross-chat memory**: facts saved with the brain button, memory tools or `/remember` are available in other chats; edit or disable them in Settings → Tools
- `/clear`, `/agent`, `/dialog` slash commands
- Per-reply metrics under each assistant message: input/output tokens, generation speed (tok/s) and total request time
- Each assistant message shows the model that actually produced it (older messages fall back to the conversation model)
- Compact user-message actions: version paging and editing share one row, so edited bubbles stay tight
- Editable user messages: press Send to create a version branch or a new chat fork; drafts survive closing the editor
- Custom system instructions, global in Settings and overridable per chat
- Context panel with token usage, remaining context and estimated chat cost in RUB/USD
- **Temperature mode**: slider 0.0–2.0 with Precise (0.1), Balanced (0.7), Creative (1.0) and provider default presets; saved per chat, copied from assistant presets, clamped to 1.0 for Anthropic, with a reasoning-model hint
- **Agent step visualisation**: live “Thought 3 s” reasoning timer, a collapsible summary of tool calls and expandable file-edit cards with `+N −M` line diffs
- **Assistant presets**: reusable system prompts bundled with a model, temperature, reasoning effort, tool switches and a knowledge base
- **Prompt library**: reusable prompt templates insertable with `/prompts` or the composer book button
- File attachments: images (multimodal), audio (for models that accept audio input), text/code files and documents (PDF, DOCX, ODT, XLSX, PPTX, EPUB, RTF) with text extraction and page/character metadata
- Drag & drop files into the composer, or paste files and screenshots with Ctrl+V
- Speech tab: text-to-speech and speech-to-text via OpenAI-compatible endpoints
- Local user profile: nickname and avatar next to user messages; assistant messages show the model logo and name
- Image generation tab (OpenAI `/images/generations` format) with a separate image model field

### Organisation and search

- Full-text search (SQLite FTS5) across message contents, with Cyrillic and Latin support; results jump to and highlight the matched message
- Messages tab in the right dock: author, model, time, preview and a live filter, with click-to-scroll
- Pinned chats, folders and tags with tag filters
- Markdown/JSON conversation export and import (import understands both formats)
- SQLite database backup and restore, with a validated staged swap and a `germanium.db.pre-restore` safety copy

### Right dock and embedded browser

- Tabbed right dock: Context, Messages, Browser, Terminal and file-viewer tabs, each with its own tab and close button
- `+` new-tab menu, per-tab close, fullscreen toggle, resizable width and persisted tabs/width across restarts
- Quick actions: Overview `Ctrl+Alt+R`, Browser `Ctrl+Alt+B`, Terminal `Ctrl+Alt+T`, Open file `Ctrl+Alt+P`
- Embedded **Edge WebView2** browser in the dock: address bar with search fallback, back/forward/reload, open in the system browser, start page, search-engine and theme settings; isolated `browser-profile` storage, http(s)-only navigation and no Tauri IPC access from web content
- Dock terminal: interactive ConPTY PowerShell session on the Windows host (input, resize, restart, ANSI output)
- Dock file viewer: line-numbered read-only view of any text file, reload, open and reveal in Explorer
- **Files tab**: choose a project folder per chat or globally, browse the tree, search file names and contents, open any file in the dock, and let the agent read/search the project and apply multi-file unified patches (`host_apply_patch`, atomic with dry-run). A **Checkpoints** tab restores the files changed by a patch.
- **Git tab**: status, stage/unstage, commit and restore; **Plan** tab with `plan_update`; **Problems** tab using the verification command; verification command editable in the Git tab.

### Tools and integrations

- `web_search`: keyless DuckDuckGo and SearXNG, plus Yandex Search API v2, Tavily, Brave Search and Serper; DuckDuckGo is the default and there is no hidden fallback
- Tool confirmation modes: Always / Dangerous only / Never
- `read_url`: fetches a public web page and returns cleaned text
- Linux workspace sandbox via WSL (`run_shell`) with a configurable workspace folder
- **Windows host access**: list/read/write files, targeted `host_edit_file` replacements and PowerShell commands in allow-listed folders, with approval prompts for writes and commands
- **Windows GUI control**: list/focus/move/minimize/maximize/close desktop windows, move the mouse and click or scroll, type Unicode text, press key combinations and capture the whole virtual desktop to PNG; every GUI tool is opt-in and requires approval
- Model Context Protocol (MCP) servers over stdio, **Streamable HTTP** and legacy **SSE**; their tools are exposed to the model automatically
- Global, per-server, per-tool and per-chat switches for web search, sandbox, MCP and URL reading
- Custom Germanium-themed context menu instead of the native WebView2 menu: undo/redo/cut/copy/paste/select-all in fields, link actions, message copy/edit and chat rename/pin/delete

### Studios, tasks and knowledge

- Video studio with OpenAI-compatible job polling and saved media history
- Decision studio: question, options and criteria produce a comparison matrix and recommendation
- Background tasks and schedules (manual, interval, daily) with run history
- Knowledge bases backed by embeddings: chunking, cosine similarity in Rust, per-chat attachment and source citations
- Model roles (Main, Fast, Vision, Image, Video, Embeddings, TTS, STT, Decision) and a searchable model picker with ghost completion
- Discord Rich Presence (optional) and the AIMP mini-player with Agent tools

### Appearance and languages

- IBM Plex Sans bundled locally
- Themes: Graphite dark, Graphite light, **Milk** (warm beige + light blue), System, and a **custom theme**
- Custom theme editor with Simple (preset + accent) and Full (all colour tokens) modes
- **Interface schemes** independent of the colour theme: Flat, Aero (Windows 7), iOS 6, and two hybrids mixing Aero chrome with iOS controls or vice versa
- Resizable sidebar and Context panel; the sidebar can be collapsed with one button
- UI scale 90–150%
- Languages: system language, English (UK), English (US), Russian, German, Ukrainian, Belarusian

### Privacy and storage

- Local SQLite history and conversations
- API keys stored in the Windows Credential Manager (never in the database)
- No accounts, no telemetry; network requests go only to the providers and search backends you configure

## Requirements

- Node.js 20+
- Rust (stable) — https://rustup.rs
- Visual Studio Build Tools with the C++ workload
- WebView2 Runtime (preinstalled on Windows 10/11)
- Optional: WSL + Ubuntu for the Linux workspace sandbox

## Development

```powershell
npm install
npm run tauri dev
```

## Build

```powershell
npm run tauri build
```

The NSIS installer is written to `src-tauri/target/release/bundle/nsis/`.

## Provider setup

| API format | Base URL | Key |
| --- | --- | --- |
| OpenAI-compatible | provider-specific, e.g. `https://api.openai.com/v1` | provider key or empty for local runtimes |
| Anthropic | `https://api.anthropic.com/v1` | `sk-ant-…` |
| Google Gemini (AI Studio) | `https://generativelanguage.googleapis.com/v1beta` | `AIza…` |
| Google Vertex AI | derived from project and location | service account JSON key |

For local models:

| Backend | Base URL | API key |
| --- | --- | --- |
| Ollama | `http://localhost:11434/v1` | leave empty |
| LM Studio | `http://localhost:1234/v1` | leave empty |

After saving a provider, open **Settings → Models → Fetch models**, enable the models you want, then select the provider and model in the chat header.

## ProxyAPI

Use base URL `https://api.proxyapi.ru/v1` and a ProxyAPI key. Model ids look like
`openai/gpt-5.4-mini` or `deepseek/deepseek-v4.1-flash-1017`.

In **Settings → Models** press *Fetch models* to import the catalog
(the same list as proxyapi.ru/models/browse). Modalities, context/output limits,
prices and categories are applied automatically. You can also add any model manually.

## Data

- Database: `%APPDATA%\com.sb0n3.germanium\germanium.db`
- Compacted context files: `%APPDATA%\com.sb0n3.germanium\contexts\`
- API keys: Windows Credential Manager (service `com.sb0n3.germanium`)
- Theme, language, scale and profile: local app storage

## Roadmap

The **0.2.0** milestone is defined by closing the agent capability checklist. Work ships incrementally under 0.1.x; 0.2.0 is released only when every item is done.

| Version | Scope |
|---------|-------|
| **0.1.8** | Vertex AI (service account JSON, OAuth, Gemini on Vertex) |
| **0.1.9** | Files outside WSL + code execution on the Windows host; per-reply token/speed/time metrics and compact user-message actions |
| **0.1.10** | Cross-chat memory (opt-in button, tools, `/remember`, editor) + Windows host path normalization |
| **0.1.11** | Interface schemes (Aero/iOS 6/hybrids); per-message model attribution |
| **0.1.12** | Background tasks and schedules; video studio; embeddings + knowledge base; decision workflows; model roles; persistent model selection; searchable model picker with ghost completion |
| **0.1.13** | DuckDuckGo default + Yandex search; Discord Rich Presence; AIMP mini-player and Agent tools; WebView context-menu polish |
| **0.1.14** | Message navigator + full-text search; pin/folders/tags; Markdown/JSON export and import; database backup/restore; assistant presets and prompt library |
| **0.1.15** | Preset detach fix; dedicated temperature mode; agent step visualisation with `host_edit_file` and diffs; custom themed context menu; docs sync |
| **0.1.16** | Tabbed right dock (Context, Messages, Browser, Terminal, file viewer), embedded Edge WebView2 browser, dock PowerShell terminal, quick-action shortcuts |
| **0.2.0** | Windows GUI control (windows, mouse, keyboard, screenshots) with approvals; checklist closed; final hardening |
| **0.2.1** | Agent Workspace: OpenCode-level project work — project tree, patch edits, checkpoints, Windows/WSL terminal, LSP diagnostics, verification loop, git, plans and granular permissions; plus UI refinements (dock resize, header cleanup, composer controls) |
| **0.2.2** | Android build (universal APK/AAB), Android SDK 25+ |

### Shipped in 0.1.12

- **Background tasks and schedules**: manual, interval and daily runs; Tasks view, editor and run history; scheduled runs run without tools.
- **Video Studio**: prompt, duration, aspect ratio, optional start frame, job polling, saved results and download.
- **Embeddings + knowledge base**: create bases, index files or pasted text, store vectors locally, attach a base per chat and cite sources.
- **Decision studio**: compare options against criteria and get a recommendation, copyable as Markdown.
- **Model roles** in Settings → Models: Main, Fast, Vision, Image, Video, Embeddings, TTS, STT, Decision.
- **Persistent model selection**: new chats keep the last provider/model; the last active conversation is restored on startup.
- **Searchable model picker**: ghost completion in the chat header (typed text in white, suggestion in grey), keyboard navigation and filtering by name or model id.
- **Fixes**: `/compact` through provider adapters, provider duplication no longer overwrites the original, lazy-loaded views reduce the main bundle.

### Shipped in 0.1.13

- **Web search**: DuckDuckGo is the default keyless provider with a desktop User-Agent; the hidden Bing fallback is gone. Added Yandex Search API v2 (API key + folderId); Bing is no longer offered in the UI.
- **Discord Rich Presence**: optional, off by default. Choose whether to show only "In Germanium", the current mode/studio, or the active model. Needs a Discord application ID; a closed Discord client never causes errors.
- **AIMP**: optional mini-player at the bottom of the sidebar with the current track and play/pause, previous and next. In Agent mode the model gets `aimp_now_playing` and `aimp_control`. Works with classic AIMP 2–5; the Microsoft Store build is isolated by Windows.
- **Context menu**: the WebView2 right-click menu is suppressed everywhere and replaced by a Germanium-themed menu with context-aware actions.

### Shipped in 0.1.14

- **Messages tab**: the right panel is now a small dock with Context and Messages tabs. Messages lists every reply with the author (your profile name or the model that produced it), a compact preview and a filter. Clicking an entry scrolls the chat to that message and flashes it.
- **Full-text search**: SQLite FTS5 indexes message content, so the sidebar search finds words inside conversations, not just titles. Results jump straight to the matched message and highlight it.
- **Organisation**: pin chats, group them into folders, add tags and filter the list by tag.
- **Export/import**: export a chat as Markdown or JSON, import a JSON chat (ids are regenerated and the message tree is preserved). API keys are never part of an export.
- **Backup/restore**: create a consistent SQLite snapshot of `germanium.db`; restore validates the file, stages it and swaps it on the next launch, keeping the previous database as `germanium.db.pre-restore`.
- **Assistant presets**: reusable profiles with a system prompt, model/provider, temperature, reasoning effort, tool switches and a knowledge base. Pick one on an empty chat, from the header or in the context panel; manage them in Settings → Assistants.
- **Prompt library**: reusable prompt templates stored in SQLite, insertable with the book button in the composer or `/prompts` with title autocomplete; managed in Settings → Prompts.

### Shipped in 0.1.15

- **Preset detach**: choosing “No preset” now clears only the `assistant_id`; model, temperature, tools, knowledge base and instructions stay untouched.
- **Temperature mode**: a slider and presets in the context panel, saved per chat. Anthropic requests are clamped to 1.0; when reasoning effort is on, the panel notes that reasoning models often ignore temperature.
- **Agent step visualisation**: a reasoning timer (“Thought 3 s”), a collapsible summary of tool calls (reads, searches, shells, edits, memory), and file-edit cards with `+N −M` counters and an expandable inline diff.
- **`host_edit_file`**: targeted text replacement inside an existing allow-listed file, with unique-match validation and `replace_all`. Both host writing tools now produce diffs.
- **Custom context menu**: the native WebView2 menu is gone. Fields get undo/redo/cut/copy/paste/select-all, links get open/copy, messages get copy/edit, chats get rename/pin/delete, and empty space gets new chat/settings.
- **Documentation**: README features and roadmap synced through 0.1.15; stale Bing fallback text removed; the 0.2.0 checklist updated.

### Shipped in 0.2.0

- **Tabbed right dock**: Context, Messages, Browser, Terminal and file-viewer tabs with a `+` menu, per-tab close, fullscreen, resizable width and persisted layout across restarts.
- **Embedded Edge WebView2 browser**: address bar with search fallback, back/forward/reload, open in the system browser, start page, search-engine and theme settings, an isolated `browser-profile`, http(s)-only navigation and no Tauri IPC reachability from web content. Each browser tab keeps its own history.
- **Dock terminal and file viewer**: an interactive ConPTY PowerShell session with restart; a line-numbered read-only text viewer with reload and reveal in Explorer.
- **Quick actions**: `Ctrl+Alt+R` overview, `Ctrl+Alt+B` browser, `Ctrl+Alt+T` terminal, `Ctrl+Alt+P` open file.
- **Windows GUI control**: `gui_list_windows`, `gui_focus_window`, `gui_window`, `gui_screenshot`, `gui_mouse`, `gui_type` and `gui_key`. Off by default, switchable globally and per chat, and every action asks for approval (Always / Dangerous only / Never).

### 0.2.0 checklist

1. [x] Open a browser and click through sites (embedded Edge WebView2 tab in the right dock).
2. [x] Fetch arbitrary URLs and download pages (`read_url` shipped in 0.1.7).
3. [x] Control the GUI, mouse and windows (`gui_*` tools with approvals).
4. [x] Read and write files outside the WSL sandbox (shipped in 0.1.9).
5. [x] Execute code on the Windows host (shipped in 0.1.9).
6. [x] Remember information across chats (shipped in 0.1.10).
7. [x] Run background tasks and schedules (shipped in 0.1.12).
8. [x] Generate video/audio in dedicated studios (image/TTS/STT/video/decision studios).
9. [x] Work correctly with no search/MCP/sandbox configured (tools are advertised only when available).

Each increment gets its own 0.1.x release and installer, so 0.2.0 is not one risky big-bang release. Beyond that: auto-updater, code signing and onboarding.

**0.2.2 — Android:** universal build (one APK/AAB covering arm64-v8a, armeabi-v7a and x86_64), Android SDK 25+. Windows remains the primary platform.

### Shipped in 0.2.1

**UI**
- Chat header: title + read-only Dialog/Agent badge; model selector to the left of the dock buttons; order Context → Messages → dock toggle (rightmost).
- Assistant preset, mode switch, memory button and knowledge selector removed from the header.
- Composer footer: reasoning selector on the left, memory (brain) next to the tools (wrench) on the right.
- Chat settings modal from the **⋮** button on a sidebar chat: mode, preset, reasoning, temperature, chat tools, knowledge base, folder and tags.
- Default provider in Settings → Models, used for new chats only; existing chats keep their provider.
- Visible dock resize handle with double-click reset; middle-click closes dock tabs; dedicated dock toggle.
- Model picker no longer shows a logo inside the selected row (external logo stays).

**Agent Workspace**
- **Files** tab: per-chat/global project root, tree, name/content search, open files in the dock.
- Workspace tools: `workspace_list_files`, `workspace_search`, `workspace_read_file`; advertised only when a root is selected.
- **`host_apply_patch`**: unified diff, whitespace-tolerant fuzzy matching, multi-file, dry-run preview, atomic apply and rollback. Unit tests pass.
- **Checkpoints** tab: automatic snapshots before patches, restore whole checkpoint or one file, 50 checkpoints / 200 MB cap.
- **Git** tab: status, stage/unstage, commit, restore file. Branch list/checkout API exists but there is no branch-switch UI yet.
- **Plan** tab + `plan_update` tool: per-chat todo list with checkboxes.
- Verification command (per chat, stored in settings) + `verify_run` tool; editable in the Git tab.
- **Problems** tab: runs the verification command and parses `file:line: message` output; clicking opens the file.
- **Terminal**: real ConPTY PowerShell session (portable-pty), interactive input, resize and restart. PTY test passes.

### Shipped in 0.2.1.1 — LSP

- **True stdio LSP client** (`lsp.rs`): starts one language server per chat, performs `initialize`/`initialized`, opens project files with `didOpen` and caches `publishDiagnostics`.
- Presets: Rust (`rust-analyzer`), TypeScript (`typescript-language-server --stdio`), Python (`pylsp`) and custom command via `settings["lsp.command"]`. Language servers are not bundled; if one is missing, the UI reports it.
- Problems tab: start/stop LSP, scan project files, show live diagnostics with severity, line:column and click-to-open file. The old verification-output parsing remains as a fallback when LSP is off.

### Shipped in 0.2.1-3 RC2

- **Aero glass**: Windows 7-style translucent, blurred chrome with configurable blur radius and tint (Settings → General → Aero glass). Applies to Aero and hybrid-Aero schemes.
- **Minimize to tray**: closing the window hides it to the system tray instead of quitting; tray menu has Show / Hide / Quit, left-click toggles the window. Background tasks keep running while hidden.
- **Drag & drop chats into folders**: drag a conversation onto a folder header to file it, or onto the unfiled area to remove it from a folder.

### Shipped in 0.2.1.3 — OpenCode-Variant (Experimental)

A third tool mode, **OpenCode-Variant (Experimental)**, for OpenAI-compatible providers:
- one explicit model request per step, with the conversation rebuilt from a persisted checkpoint (`opencode.steps.<request>`) instead of a purely in-memory loop;
- tool states written to `messages.steps_json` with `running` → `completed`/`denied` before and after execution;
- 12 s stream-idle timeout, 90 s per-tool timeout, stop checked before each tool;
- final assistant message emitted with all accumulated steps.

Still not full OpenCode parity: Anthropic/Gemini adapters fall back to Classic, steps are not resumed after an app restart, tools are not parallel fibers, and there is no durable permission/approval model.

### Shipped in 0.2.1.2 — tool execution mode

Settings → Tools now has a **Tool execution mode** selector:
- **Classic** — one streaming request with an in-memory tool loop, 45 s stream-idle timeout, 300 s per-tool timeout.
- **Stepwise** — shorter stream-idle timeout (12 s), 90 s per-tool timeout, stop checked before every tool; closer to OpenCode's step-based behaviour without the full durable-step rewrite.

### Not yet in 0.2.1.1

- Go-to-line inside the file viewer (clicking a diagnostic opens the file, not the exact line).
- `didChange` after patches, so diagnostics refresh only after reopening or restarting LSP.
- Git diff viewer, branch switch UI, stage-all and richer conflict handling.
- Automatic verification retry loop (run → feed model → fix → retry) with iteration cap.
- Granular permissions (allow for session/project/tool/command) and persistent agent session state.
- `.gitignore`-aware tree, filesystem watcher, Windows/WSL workspace switching.

### Planned 0.2.1 — Agent Workspace (OpenCode-level work)

**Already in the tree:** UI refinements, global default provider, Files dock tab with project root/tree/search, atomic multi-file patch engine (`host_apply_patch`) with dry-run, checkpoints, Git tab, Plan tab, verification command and Problems tab, and a real ConPTY terminal. See “Shipped in 0.2.1” above for the exact status and gaps.

The release is held until this whole scope works; it is not split into 0.2.3. It builds on the 0.2.0 dock, so terminal, problems, git and file panels reuse the same tab system.

- **UI refinements**: resizable right dock with a visible handle and double-click reset; provider choice moved to Settings → Models as the global default provider; header keeps only the model row (logo outside the picker, no inner logo); middle-click closes dock tabs; a dedicated dock toggle independent of Context/Messages; reasoning selector and chat tool switches move under the composer input.
- **Project workspace**: choose a project root, remember it per chat, browse a file tree, search names and contents, respect `.gitignore`, watch external changes, and switch between Windows and WSL paths.
- **Reliable edits**: `host_apply_patch` with patch/fuzzy matching, several files per call, a dry-run diff preview and atomic apply (roll back every file if one hunk fails). `host_edit_file` remains for simple replacements.
- **Checkpoints**: snapshot changed files before each agent turn, roll back the whole turn or one file; bounded storage with automatic pruning.
- **Terminal**: a dock tab with real PTY sessions on Windows (PowerShell/ConPTY) and WSL, multiple sessions, ANSI, resize and history. Non-interactive commands stay on `host_run`/`run_shell`.
- **LSP**: a stdio LSP client with TypeScript, Rust and Python presets plus a custom server command. Diagnostics after edits, a Problems panel and go-to-line. Language servers are not bundled: use installed ones or a configured path, and degrade cleanly when missing.
- **Verification loop**: per-project test/lint commands, run after edits, feed output back to the model, fix and retry with an iteration limit and stop button.
- **Git**: repository detection, status, diff, stage/unstage, commit, branches, checkout and file rollback through the system `git.exe`. Settings → Tools gets a System / Custom path choice; the custom path is stored but system git stays the default.
- **Plans and permissions**: a per-turn todo/plan with progress, pause and resume; permissions scoped to session, project, tool or command, including “allow for session/project” in the approval dialog.
- **Agent sessions**: persist turn state, todos and checkpoints so a session can continue after restart.

#### 0.2.1 implementation order

0. UI refinements and the default-provider setting.
1. Workspace, watcher and file search.
2. Patch/fuzzy multi-file engine with preview and atomic apply.
3. Checkpoints and undo.
4. Terminal on Windows and in WSL.
5. LSP client and diagnostics.
6. Verification loop.
7. Git integration.
8. Plans and granular permissions.
9. Hardening, tests and documentation.

#### 0.2.1 definition of done

The assistant can open a project, navigate it, reliably read/search/edit several files, show and undo diffs, run commands in Windows and WSL, receive LSP diagnostics and fix them, run tests/lint in a loop, work with git, keep a plan and request permissions granularly, and resume the session after a restart.
