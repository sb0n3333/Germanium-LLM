import {
  useEffect,
  useMemo,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AudioLines,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Folder as FolderIcon,
  FolderPlus,
  Image as ImageIcon,
  MessageSquare,
  Minimize2,
  Moon,
  MoreVertical,
  PanelLeftClose,
  Pin,
  PinOff,
  Plus,
  Scale,
  Search,
  Settings,
  Sun,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  type Conversation,
  type MessageSearchHit,
} from "../lib/api";
import { ask } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../lib/i18n";
import { useStore } from "../store";
import { AimpMiniPlayer } from "./AimpMiniPlayer";
import { cx, IconButton, Input } from "./ui";

export function Sidebar() {
  const { t } = useI18n();
  const conversations = useStore((s) => s.conversations);
  const folders = useStore((s) => s.folders);
  const activeId = useStore((s) => s.activeId);
  const streamingConversationId = useStore(
    (s) => s.streaming?.conversationId ?? null,
  );
  const selectConversation = useStore((s) => s.selectConversation);
  const newConversation = useStore((s) => s.newConversation);
  const removeConversation = useStore((s) => s.removeConversation);
  const setConversationPinned = useStore((s) => s.setConversationPinned);
  const setConversationFolder = useStore((s) => s.setConversationFolder);
  const openChatSettings = useStore((s) => s.openChatSettings);
  const saveFolder = useStore((s) => s.saveFolder);
  const deleteFolder = useStore((s) => s.deleteFolder);
  const jumpToMessage = useStore((s) => s.jumpToMessage);
  const openSettings = useStore((s) => s.openSettings);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);
  const setSidebarWidth = useStore((s) => s.setSidebarWidth);
  const toggleSidebar = useStore((s) => s.toggleSidebar);

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const startResize = (event: ReactPointerEvent) => {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const onMove = (moveEvent: PointerEvent) => {
      setSidebarWidth(startWidth + moveEvent.clientX - startX);
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      handle.removeEventListener("lostpointercapture", onUp);
      if (handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
    };
    handle.setPointerCapture(pointerId);
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
    handle.addEventListener("lostpointercapture", onUp);
  };

  // Full-text search runs on a short debounce so typing stays smooth.
  useEffect(() => {
    const raw = query.trim();
    if (raw.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void api
        .searchMessages(raw, 40)
        .then((result) => alive && setHits(result))
        .catch(() => alive && setHits([]))
        .finally(() => alive && setSearching(false));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const titles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((c) =>
      q ? c.title.toLowerCase().includes(q) : true,
    );
  }, [conversations, query]);

  const tagged = useMemo(
    () => conversations.filter((c) => !tagFilter || c.tags.includes(tagFilter)),
    [conversations, tagFilter],
  );

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const conv of conversations) for (const tag of conv.tags) set.add(tag);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const searchingMode = query.trim().length > 0;
  const pinned = tagged.filter((c) => c.pinned);
  const unfiled = tagged.filter((c) => !c.pinned && !c.folderId);

  const toggleFolder = (id: string) =>
    setCollapsed((previous) => ({ ...previous, [id]: !previous[id] }));

  const addFolder = async () => {
    const name = window.prompt(t("nav.folderName"));
    if (!name?.trim()) return;
    await saveFolder({ name: name.trim() });
  };

  const renderItem = (c: Conversation) => (
    <div
      key={c.id}
      draggable
      onDragStart={(event) => {
        setDraggedId(c.id);
        event.dataTransfer.setData("text/plain", c.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={() => {
        setDraggedId(null);
        setDragOver(null);
      }}
      className={cx("relative", draggedId === c.id && "opacity-50")}
    >
      <div
        onClick={() => void selectConversation(c.id)}
        data-context-conversation={c.id}
        className={cx(
          "ui-conv-item group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors",
          c.id === activeId
            ? "ui-conv-item-active bg-[var(--bg-hover)] text-[var(--text)]"
            : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
        )}
      >
        <MessageSquare size={15} className="shrink-0 opacity-70" />
        <span
          className="min-w-0 flex-1 truncate"
          title={c.title || t("nav.untitled")}
        >
          {c.title || t("nav.untitled")}
        </span>
        {c.pinned && (
          <Pin size={11} className="shrink-0 text-[var(--accent)]" />
        )}
        {streamingConversationId === c.id && (
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]" />
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            void setConversationPinned(c.id, !c.pinned);
          }}
          className={cx(
            "h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-faint)] hover:bg-[var(--bg-elev-2)] hover:text-[var(--text)]",
            c.pinned ? "flex" : "hidden group-hover:flex",
          )}
          title={c.pinned ? t("nav.unpin") : t("nav.pin")}
        >
          {c.pinned ? <PinOff size={13} /> : <Pin size={13} />}
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            openChatSettings(c.id);
          }}
          className="hidden h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-faint)] hover:bg-[var(--bg-elev-2)] hover:text-[var(--text)] group-hover:flex"
          title={t("chatSettings.title")}
        >
          <MoreVertical size={14} />
        </button>
        <button
          onClick={async (e) => {
            e.stopPropagation();
            const ok = await ask(`${t("nav.delete")}?`, { title: "Germanium", kind: "warning" });
            if (ok) {
              await removeConversation(c.id);
            }
          }}
          className="ui-conv-delete hidden h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-faint)] hover:bg-[var(--bg-elev-2)] hover:text-[var(--danger)] group-hover:flex"
          title={t("nav.delete")}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );

  return (
    <aside
      className={cx(
        "ui-sidebar relative flex min-w-0 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)] transition-[margin-left,opacity] duration-200 ease-out motion-reduce:transition-none",
        sidebarCollapsed && "pointer-events-none opacity-0",
      )}
      style={{
        width: sidebarWidth,
        marginLeft: sidebarCollapsed ? -sidebarWidth : 0,
      }}
      aria-hidden={sidebarCollapsed}
    >
      <div
        onPointerDown={startResize}
        className="absolute -right-1 top-0 z-20 h-full w-2 cursor-col-resize"
        title="Resize"
      />
      <div className="ui-sidebar-header flex h-[52px] min-w-0 items-center gap-1.5 overflow-hidden px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <img
            src="/logo.png"
            alt="Germanium"
            className="h-8 w-8 shrink-0 object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)]"
            draggable={false}
          />
          <span className="min-w-0 truncate text-[14.5px] font-semibold tracking-tight">
            Germanium
          </span>
        </div>
        <IconButton
          className="h-7 w-7"
          onClick={toggleSidebar}
          title={t("nav.hideSidebar")}
        >
          <PanelLeftClose size={17} />
        </IconButton>
        <IconButton
          className="h-7 w-7"
          onClick={() => void api.trayToggle()}
          title={t("nav.tray")}
        >
          <Minimize2 size={16} />
        </IconButton>
        <IconButton
          className="h-7 w-7"
          onClick={() => void newConversation()}
          title={t("nav.newChat")}
        >
          <Plus size={18} />
        </IconButton>
      </div>

      <div className="flex flex-wrap gap-1 px-2 pb-2">
        <button
          onClick={() => setView("chat")}
          className={cx(
            "ui-nav-tab flex min-w-[90px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] transition-colors",
            view === "chat"
              ? "ui-nav-tab-active bg-[var(--bg-hover)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
          )}
        >
          <MessageSquare size={14} />
          {t("nav.chats")}
        </button>
        <button
          onClick={() => setView("image")}
          className={cx(
            "ui-nav-tab flex min-w-[90px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] transition-colors",
            view === "image"
              ? "ui-nav-tab-active bg-[var(--bg-hover)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
          )}
        >
          <ImageIcon size={14} />
          {t("nav.images")}
        </button>
        <button
          onClick={() => setView("video")}
          className={cx(
            "ui-nav-tab flex min-w-[90px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] transition-colors",
            view === "video"
              ? "ui-nav-tab-active bg-[var(--bg-hover)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
          )}
        >
          <Clapperboard size={14} />
          {t("nav.video")}
        </button>
        <button
          onClick={() => setView("speech")}
          className={cx(
            "ui-nav-tab flex min-w-[90px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] transition-colors",
            view === "speech"
              ? "ui-nav-tab-active bg-[var(--bg-hover)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
          )}
        >
          <AudioLines size={14} />
          {t("nav.speech")}
        </button>
        <button
          onClick={() => setView("tasks")}
          className={cx(
            "ui-nav-tab flex min-w-[90px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] transition-colors",
            view === "tasks"
              ? "ui-nav-tab-active bg-[var(--bg-hover)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
          )}
        >
          <CalendarClock size={14} />
          {t("nav.tasks")}
        </button>
        <button
          onClick={() => setView("decision")}
          className={cx(
            "ui-nav-tab flex min-w-[90px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] transition-colors",
            view === "decision"
              ? "ui-nav-tab-active bg-[var(--bg-hover)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]",
          )}
        >
          <Scale size={14} />
          {t("nav.decision")}
        </button>
      </div>

      <div className="px-3 pb-2">
        <div className="relative">
          <Search
            size={15}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("nav.searchPlaceholder")}
            className="h-8 pl-8 pr-8 text-[13px]"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1 px-3 pb-2">
          {allTags.map((tag) => (
            <button
              key={tag}
              onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
              className={cx(
                "flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] transition-colors",
                tagFilter === tag
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] text-[var(--text-faint)] hover:text-[var(--text)]",
              )}
            >
              <Tag size={9} />
              {tag}
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {searchingMode ? (
          <div className="space-y-3">
            {titles.length > 0 && (
              <div>
                <p className="px-2 py-1 text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
                  {t("nav.chats")}
                </p>
                <div className="space-y-0.5">{titles.map(renderItem)}</div>
              </div>
            )}
            <div>
              <p className="px-2 py-1 text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
                {t("messages.title")}
                {searching ? ` · ${t("common.loading")}` : ""}
              </p>
              <div className="space-y-0.5">
                {hits.map((hit) => (
                  <button
                    key={hit.messageId}
                    onClick={() =>
                      void jumpToMessage(hit.conversationId, hit.messageId)
                    }
                    className="block w-full rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text)]">
                        {hit.conversationTitle || t("nav.untitled")}
                      </span>
                      <span className="shrink-0 text-[10px] text-[var(--text-faint)]">
                        {hit.role === "user"
                          ? t("messages.you")
                          : hit.model || t("messages.assistant")}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-[var(--text-muted)]">
                      {hit.snippet}
                    </span>
                  </button>
                ))}
                {!searching && hits.length === 0 && (
                  <p className="px-2.5 py-2 text-[11.5px] text-[var(--text-faint)]">
                    {t("messages.noMatches")}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {pinned.length > 0 && (
              <div>
                <p className="flex items-center gap-1 px-2 py-1 text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
                  <Pin size={10} />
                  {t("nav.pinned")}
                </p>
                <div className="space-y-0.5">{pinned.map(renderItem)}</div>
              </div>
            )}

            <div className="flex items-center justify-between px-2 pt-1 text-[10.5px] uppercase tracking-wide text-[var(--text-faint)]">
              <span className="flex items-center gap-1">
                <FolderIcon size={10} />
                {t("nav.folders")}
              </span>
              <button
                onClick={() => void addFolder()}
                className="flex items-center gap-1 rounded px-1 py-0.5 normal-case tracking-normal text-[11px] text-[var(--text-faint)] hover:text-[var(--text)]"
                title={t("nav.newFolder")}
              >
                <FolderPlus size={12} />
                {t("nav.newFolder")}
              </button>
            </div>

            {folders.map((folder) => {
              const items = tagged.filter(
                (c) => !c.pinned && c.folderId === folder.id,
              );
              const isCollapsed = collapsed[folder.id];
              return (
                <div key={folder.id}>
                  <div
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setDragOver(folder.id);
                    }}
                    onDragLeave={() => setDragOver(null)}
                    onDrop={(event) => {
                      event.preventDefault();
                      const id =
                        event.dataTransfer.getData("text/plain") || draggedId;
                      if (id) void setConversationFolder(id, folder.id);
                      setDraggedId(null);
                      setDragOver(null);
                    }}
                    className={cx(
                      "flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]",
                      dragOver === folder.id && "bg-[var(--accent-soft)] outline outline-1 outline-[var(--accent)]",
                    )}
                  >
                    <button
                      onClick={() => toggleFolder(folder.id)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isCollapsed ? (
                        <ChevronRight size={12} />
                      ) : (
                        <ChevronDown size={12} />
                      )}
                      <FolderIcon size={12} className="opacity-70" />
                      <span className="truncate">{folder.name}</span>
                      <span className="text-[10px] text-[var(--text-faint)]">
                        {items.length}
                      </span>
                    </button>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        const ok = await ask(`${t("nav.deleteFolder")}?`, { title: "Germanium", kind: "warning" });
                        if (ok) {
                          await deleteFolder(folder.id);
                        }
                      }}
                      className="h-5 w-5 rounded text-[var(--text-faint)] hover:text-[var(--danger)]"
                      title={t("nav.deleteFolder")}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                  {!isCollapsed && (
                    <div className="mt-0.5 space-y-0.5 pl-2">
                      {items.map(renderItem)}
                      {items.length === 0 && (
                        <p className="px-2 py-1 text-[11px] text-[var(--text-faint)]">
                          {t("nav.folderEmpty")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <div
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDragOver("unfiled");
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(event) => {
                event.preventDefault();
                const id =
                  event.dataTransfer.getData("text/plain") || draggedId;
                if (id) void setConversationFolder(id, null);
                setDraggedId(null);
                setDragOver(null);
              }}
              className={cx(
                "min-h-6 space-y-0.5 rounded-lg",
                dragOver === "unfiled" && "bg-[var(--accent-soft)] outline outline-1 outline-[var(--accent)]",
              )}
            >
              {unfiled.map(renderItem)}
            </div>

            {conversations.length === 0 && (
              <div className="px-3 py-8 text-center text-[12.5px] text-[var(--text-faint)]">
                {t("nav.noConversations")}
              </div>
            )}
            {conversations.length > 0 && pinned.length === 0 && unfiled.length === 0 && folders.length === 0 && (
              <div className="px-3 py-8 text-center text-[12.5px] text-[var(--text-faint)]">
                {t("nav.noConversations")}
              </div>
            )}
          </div>
        )}
      </div>

      <AimpMiniPlayer />

      <div className="flex items-center gap-1 border-t border-[var(--border)] p-2">
        <button
          onClick={() => openSettings("general")}
          className="ui-sidebar-action flex flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <Settings size={16} />
          {t("nav.settings")}
        </button>
        <IconButton
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          title="Theme"
        >
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </IconButton>
      </div>
    </aside>
  );
}
