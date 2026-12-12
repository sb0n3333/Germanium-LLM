# Germanium

Minimalist local AI chat client for Windows, built with Tauri 2 + React + Rust.

- **Version:** 0.2.3.2 - beta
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
- Dialog and Agent modes with separate English system prompts; compact mode badge in the header, mode also editable in the chat settings modal
- Tool execution modes: Classic, Stepwise and experimental OpenCode-Variant; SSE stream-idle timeouts prevent endless "thinking"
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
- File attachments: images (multimodal), audio (for models that accept audio input), video (Gemini/Vertex and OpenAI-compatible models that accept video input, up to 15 MB), text/code files and documents (PDF, DOCX, ODT, XLSX, PPTX, EPUB, RTF) with text extraction and page/character metadata. The composer blocks a file the selected model cannot accept instead of dropping it silently.
- Drag & drop files anywhere in the window, or paste files and screenshots with Ctrl+V
- Speech tab: text-to-speech and speech-to-text via OpenAI-compatible endpoints
- Local user profile: nickname and avatar next to user messages; assistant messages show the model logo and name
- Image generation tab (OpenAI `/images/generations` format) with a separate image model field

### Organisation and search

- Full-text search (SQLite FTS5) across message contents, with Cyrillic and Latin support; results jump to and highlight the matched message
- Messages tab in the right dock: author, model, time, preview and a live filter, with click-to-scroll
- Pinned chats, folders and tags with tag filters; drag chats onto folders to file them, onto the unfiled area to unfile
- Minimize to tray: closing hides the window to the system tray, background tasks keep running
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
- **Git tab**: status, stage/unstage, commit and restore; **Plan** tab with `plan_update`; **Problems** tab with LSP diagnostics and verification-output fallback; verification command editable in the Git tab.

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
- **Interface schemes** independent of the colour theme: Flat, Aero (Windows 7-style glass with configurable blur and tint), iOS 6, and two hybrids mixing Aero chrome with iOS controls or vice versa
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

### Shipped in 0.1.12 - 0.1.15

- **0.1.12**: background tasks and schedules; video studio; embeddings-backed knowledge base with citations; decision studio; model roles; persistent provider/model selection; searchable model picker with ghost completion.
- **0.1.13**: DuckDuckGo as the default keyless search provider (no hidden Bing fallback); Yandex Search API v2; optional Discord Rich Presence and the AIMP mini-player with Agent tools; Germanium-themed context menu.
- **0.1.14**: Messages navigator in the right dock, SQLite FTS5 full-text search, pinned chats, folders and tags, Markdown/JSON export/import, validated SQLite backup/restore, assistant presets and a prompt template library.
- **0.1.15**: preset detach clears only `assistant_id`; per-chat temperature mode; agent step visualisation with diffs; `host_edit_file`; custom context menu.

### Shipped in 0.2.0

- Tabbed right dock: Context, Messages, Browser, Terminal and file viewer, with a `+` menu, close buttons, fullscreen, resize and persisted layout.
- Embedded Edge WebView2 browser: address bar, navigation, external open, start page, search engine, theme toggle, isolated `browser-profile`, http(s)-only navigation, no Tauri IPC exposure.
- Dock terminal and file viewer; quick actions `Ctrl+Alt+R/B/T/P`.
- Windows GUI control tools (`gui_list_windows`, `gui_focus_window`, `gui_window`, `gui_screenshot`, `gui_mouse`, `gui_type`, `gui_key`), off by default and approval-gated.

**0.2.0 checklist:** browser, URL fetch, GUI control, host files, host code execution, cross-chat memory, tasks, studios, graceful degradation — all complete.

### Shipped in 0.2.1

**UI**
- Header: title + read-only Dialog/Agent badge; provider selector and model picker to the left of the dock buttons; Context → Messages → dock toggle at the right edge.
- Assistant preset, mode switch, memory and knowledge selector removed from the header; composer footer holds reasoning on the left and brain + wrench on the right.
- New chat settings modal from the sidebar chat **⋮**: mode, preset, reasoning, temperature, chat tools, knowledge base, folder and tags. These controls remain duplicated in the context panel and composer where applicable.
- Default provider in Settings → Models applies to new chats only; existing chats keep their provider.
- Dock resize with visible handle and double-click reset; middle-click closes tabs; dedicated dock toggle; model picker no longer shows an inner logo.

**Agent Workspace**
- **Files** tab: project root per chat or globally, file tree, name/content search, open files in the dock.
- Agent tools `workspace_list_files`, `workspace_search`, `workspace_read_file` and `host_apply_patch`; the latter supports unified diffs, whitespace-tolerant fuzzy matching, multiple files, dry-run preview, atomic apply and rollback. Unit tests pass.
- **Checkpoints** tab: automatic snapshots before patches, whole-checkpoint or single-file restore, bounded to 50 checkpoints / 200 MB.
- **Git** tab: status, stage/unstage, commit, restore file; branch switching, stage-all and the inline diff viewer arrived in 0.2.1.4.
- **Plan** tab and `plan_update` tool for per-chat todos; verification command per chat with `verify_run`.
- **Problems** tab: verification-output parsing with click-to-open file, later extended with LSP diagnostics.
- **Terminal**: interactive ConPTY PowerShell (portable-pty), resize and restart; PTY unit test passes.

### Shipped in 0.2.1.1

- Real stdio LSP client (`lsp.rs`): `initialize`/`initialized` handshake, `didOpen`, cached `publishDiagnostics`.
- Presets: Rust (`rust-analyzer`), TypeScript (`typescript-language-server --stdio`), Python (`pylsp`), plus a custom command via `settings["lsp.command"]`. Servers are not bundled.
- Problems tab can start/stop LSP, scan project files and show diagnostics with severity and line:column; verification parsing remains the fallback.

### Shipped in 0.2.1.2

- Tool execution mode selector in Settings → Tools:
  - **Classic**: original single-request loop, 45 s stream-idle timeout, 300 s per-tool timeout.
  - **Stepwise**: 12 s stream-idle timeout, 90 s per-tool timeout, Stop checked before every tool.
- SSE stream idle timeout for OpenAI, Anthropic and Gemini adapters prevents an endless “thinking” state after tool calls.

### Shipped in 0.2.1.3 / RC2

- **OpenCode-Variant (Experimental)**: a third tool mode for OpenAI-compatible providers. One explicit request per step, conversation rebuilt from a checkpoint (`opencode.steps.<requestId>`), tool states persisted to `messages.steps_json` with `running → completed/denied`, 12 s idle and 90 s per-tool timeouts. Resume after restart and chat/project permissions arrived in 0.2.1.4; it still has no Anthropic/Gemini path and no parallel tool fibers.
- **Aero glass**: Windows 7-style blurred, translucent chrome with configurable blur radius and tint in Settings → General.
- **Minimize to tray**: closing hides the window to the tray; Show/Hide/Quit menu and left-click toggle; background tasks continue.
- **Drag & drop chats into folders**, and drop onto the unfiled area to unfile.

### Shipped in 0.2.3.2

- **Editing a message replaces it again.** "New version" on a message used to re-send the edited text as the next message when the message had no parent (the first message in a chat): the backend substituted the conversation's active leaf for a missing parent. `send_chat` now takes an explicit `edit` flag, and an edit keeps the exact parent of the message it replaces — editing the first message creates a new root branch instead of appending after the answer.
- Closing the inline editor without sending clears its draft, so reopening it shows the message text again instead of the abandoned edit.

### Shipped in 0.2.3

- **Long chats stay responsive**: the lazy message window actually engages now. Switching to a chat cleared the message list first, so the window locked in the empty length and the whole history was mounted, parsed and reconciled on every streamed token.
- **Streaming is batched**: reasoning and answer deltas update the store at most every 40 ms instead of once per token, and the markdown parse of the growing reply is deferred, so clicks (stop, new chat) are not starved by a fast model.
- **The chat no longer re-renders the whole sidebar on every token**, the open message list no longer re-normalises every message per token, and the smooth-typing animation (which rendered at animation speed and made text appear slower than the model) was removed.
- **A new chat can be created while another one is still answering**; the running turn continues in its own conversation.

### Shipped in 0.2.2

- **Reasoning off works on every OpenAI-compatible endpoint**: one switch per request in a single universal order — `reasoning_effort: none`, then `minimal`, then the vendor fields — with the local runtimes (Ollama, LM Studio, vLLM/llama.cpp, SGLang) starting with their own flag. A rejected switch (HTTP 400) falls through to the next one, and the accepted one is remembered per address, so every model behind the same gateway keeps using the same request shape.
- **Silent thinking is caught**: when a server accepts the switch and still streams reasoning, the round is replayed once with the next switch instead of pretending it worked. Both `reasoning_content` and vLLM's newer `reasoning` field are read.
- **Message editor**: opening a user message for editing puts the caret at the end instead of the start.
- **Long links** no longer overflow the user bubble.

### Shipped in 0.2.1.9

- **Skills**: local Markdown instruction files, global in the app data folder and per project in `.germanium/skills`. The model sees only the names and descriptions and loads a skill with `skill_load` when a task matches. A new Skills tab lists them, opens both folders and deletes entries.
- **Plugins**: local-only MCP packages. A folder with `plugin.json` describes one or more MCP servers; enable it in Settings and its tools appear as `mcp__<name>__<tool>`. Projects can keep their own plugins in `.germanium/plugins`. Nothing is downloaded and there is no registry.
- **Subagents**: `spawn_subagent` delegates one self-contained research subtask to a fresh context (the fast model role). The subagent can list and read files, search the project and the web, read URLs, drive the dock browser, search memory and load skills, then returns a compressed report with file paths and line numbers plus a `[tools: …]` tally. It cannot edit files, run commands or spawn another subagent, so it never asks for approval; depth is one by construction.
- **Browser tools for the model**: `browser_tabs`, `browser_read`, `browser_open` and `browser_search` drive the dock browser. Page text is read through a small isolated script, not through Tauri IPC. When web search is unavailable or returns nothing, `browser_search` opens DuckDuckGo in the dock and returns the rendered results.
- **Manual background**: the approval card for a shell command has a `To background` / `? ???` button, so you can send a long `host_run` or `run_shell` to the background without letting it block the turn.
- **Background tool runs**: `host_run` and `run_shell` accept `background: true` and return an id at once. Finished output is injected into the next request; the chat shows a running pill and a finished row.
- **Collapsible step groups**: a long agent turn keeps its replies inline and folds every run of tools and thoughts between them into one gray line (`Tool`/`Reasoning` for one, counts otherwise).
- **Lazy message window**: long chats render the last 40 messages and load 40 more when you scroll up, with `content-visibility` and memoized bubbles.

### Shipped in 0.2.1.8

- **Per-model settings**: every model has its own dialog with a display name, model type, input and output modalities, tool-calling and reasoning switches, context limits, prices, and per-model built-in tool switches that act as a hard filter over the global and per-chat ones.
- **Honest modalities**: the input modalities drive attachments (image, audio), the output modalities drive the modalities field instead of the old *omni* name check. Video is stored as metadata for now.
- **Catalog refresh is non-destructive**: it only adds new models and fills fields that are still empty, and never overwrites a model saved from the dialog.
- **Vision flag fixed**: the modalities column is now the source of truth, so the role picker no longer treats every chat model as image-capable.
- **Screenshots go to the chat model**: when the model accepts images, gui_screenshot attaches the PNG to the next request instead of asking a separate Vision role for a text description. Without image input the Vision role is used, and its failures now report the real HTTP error instead of a generic hint.

### Shipped in 0.2.1.7

- **Agent timeline**: reasoning, intermediate replies and every tool call now render in execution order as a vertical stack instead of one grouped "used N tools" card. Each step keeps its arguments, output, diff and status.
- **Scrolling**: the chat only follows the stream while you are pinned to the bottom. Scrolling up to read history is no longer interrupted by new tokens; the jump button returns to the live edge.
- **Model picker**: the model menu opens in a portal above the whole window, so it no longer merges with the preset cards, and clicks reach only the menu. Arrow keys, Home/End, Tab/Enter and Escape work; it opens upwards when there is no room below.
- **Prompt policy**: global and per-chat settings can drop the built-in mode text, keep the tool list, or use only your own prompt; a separate switch controls whether memory, knowledge base and the compacted summary are included.
- **Stream decoding**: SSE replies and MCP streams are decoded from a byte buffer instead of one network chunk at a time. A UTF-8 character split between chunks no longer becomes a replacement character in the reply, in saved history, or inside tool arguments such as file paths.

### Shipped in 0.2.1.6

- **Editing attachments**: the inline editor now shows the message's attachments as removable chips and has its own attach button, so an image (or document or audio clip) can be dropped from a message before re-sending it. A message that is only an attachment can be edited too.
- **Attachment size warning**: the 500,000-character hint counts text characters only; images and audio are carried as base64 and no longer trip it after a couple of photos.
- **Anthropic and Gemini always answer**: when the tool rounds run out, both adapters make one last request without tools instead of leaving an empty reply (the OpenAI-compatible and OpenCode paths already did this in 0.2.1.5).
- **Dialog file helpers**: `read_text_file` and `write_text_file` reject relative, UNC/device and `..` paths and NTFS alternate data streams; writes are limited to JSON, Markdown and plain text.
- **Docs**: README and AGENTS now list 0.2.1.5 and 0.2.1.6 consistently, including the Git branch UI and OpenCode resume that shipped in 0.2.1.4.

### Shipped in 0.2.1.5

- **Agent turns always end with an answer**: the loop keeps the last non-empty text from any round, and when the step limit is reached it sends one final request with tools disabled instead of saving an empty reply. A saved reply with no text now shows "(no text reply)" instead of an endless typing indicator, and a cancelled turn that produced nothing is no longer written to the database at all.
- **Tool-call boundary fixes**: `arguments` are normalised to a valid JSON object before replay (empty or truncated JSON used to make the next request fail with HTTP 400), nameless calls are dropped, and the OpenCode mode falls back to a generated id.
- **Providers**: Anthropic no longer sends `temperature` together with extended thinking, and thinking blocks are replayed with their signature during tool use. Reasoning-off is only sent to hosts that understand it, and Gemini retries without `thinkingConfig` when a model rejects it.
- **Streaming**: a separate HTTP client without a total timeout keeps long runs alive; the request itself now fails after 120 s instead of hanging silently.
- **Tool output budget**: results are capped relative to the model's context window (about 15%), so an 8k local model is no longer flooded by a 4 MB file read or an unbounded test log.
- **Data safety**: conversation import uses a transaction guard, database restores stage the swap instead of deleting first, backups are written to a temporary file, checkpoint ids and manifest paths are validated, junctions are no longer walked, and `host_write_file` re-checks an existing symlink.
- **Robustness**: a panic inside a request now surfaces as an error event instead of a silent spinner, cancelled chats no longer deny approvals belonging to other chats, a stale `parent_id` cannot orphan a conversation, child processes are killed on timeout, and imports ignore self-referencing parents.
- **MCP**: ids are matched as numbers or strings, server-to-client requests no longer hijack pending calls, batch responses and `nextCursor` pagination work, binary content is summarised instead of inlined, the SSE stream is no longer killed by a request timeout, and MCP tools always require approval in "dangerous only" mode.
- **Scheduled tasks**: a schedule that cannot compute a next run is rejected instead of firing every 30 seconds, overlapping runs are skipped, and the DST gap no longer produces an invalid time.
- **Documents and knowledge**: XLSX is checked for zip bombs like the other formats, and knowledge indexing is transactional.
- **UI fixes**: chat settings no longer edit the wrong conversation, queued messages are drained after errors, stale message reloads cannot overwrite a fresh reply, the embedded browser respects the UI scale, the Problems tab reads the real LSP state, PTY sessions close with their tab, and verification shows a "Running verificatio…" phase.
- **Step limit**: raised from 12 to 40 and configurable through `tools.maxSteps`.

### Shipped in 0.2.1.4

- **Reasoning off** now reaches the provider instead of being dropped: OpenAI-compatible requests send an explicit disable (with a safe retry when a server rejects it), Gemini sends `thinkingBudget: 0`, and reasoning output is hidden and not stored when the level is Off.
- **LSP `didChange`**: applying a patch, `host_write_file` or `host_edit_file` pushes the new document contents to a running language server, so diagnostics refresh without restarting it.
- **Automatic verify loop**: after a successful patch, the per-chat verification command runs automatically; failures are fed back to the model for up to two fix-and-retry rounds.
- **Go-to-line**: diagnostics and verification problems open the file viewer at the exact line and briefly highlight it. Existing file tabs are reused.
- **Git**: branch switcher, stage-all and an inline diff viewer.
- **Granular permissions**: tool approvals now offer Allow / Deny / Always in this chat / Always in this project. Project grants survive restarts and can be revoked from the chat settings modal.
- **OpenCode resume**: the experimental mode persists its step transcript and resumes after an app restart instead of losing the turn.
- **Workspace**: `.gitignore`-aware file tree and search, a 5-second polling watcher in the Files tab, and WSL workspace selection via the WSL folder picker (POSIX paths are mapped to `\\wsl$\<distro>`).
- **Screenshot analysis**: `gui_screenshot` can describe the screen through the configured Vision model role, returning text the agent can act on.
- **OpenCode-Variant** remains experimental: no parallel tool fibers and no Anthropic/Gemini path yet.

### Release channels

GitHub: https://github.com/sb0n3333/Germanium-LLM/releases

Installers are NSIS builds in `src-tauri/target/release/bundle/nsis/`; GitHub releases also provide source archives for each tag.

