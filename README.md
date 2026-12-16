# Germanium

Local-first AI workspace for Windows, built with Tauri 2 + React + Rust.

- **Version:** 0.2.5-1 - beta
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

- Streaming responses over SSE, cancel and live reasoning (`reasoning_effort`: off / minimal / low / medium / high). "Off" tries each known provider switch once, remembers the endpoints and models that ignore it, and then stops sending a reasoning field instead of forcing `minimal` forever — an ignored "think less" hint only degrades the answer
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

### Release channels

GitHub: https://github.com/sb0n3333/Germanium-LLM/releases

Installers are NSIS builds in `src-tauri/target/release/bundle/nsis/`; GitHub releases also provide source archives for each tag.

## License

Germanium is free software: you can redistribute it and/or modify it under the
terms of the **GNU General Public License** as published by the Free Software
Foundation, either version 2 of the License, or (at your option) any later
version. See [LICENSE.md](./LICENSE.md) for the full text.

Third-party components keep their own licenses; see
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md). In particular, the chat scroll
model and tool timeline are ported from opencode (MIT).

