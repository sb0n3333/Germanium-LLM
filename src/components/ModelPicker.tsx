import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search } from "lucide-react";
import type { Model } from "../lib/api";
import { modelDisplayName } from "../lib/modelNames";
import { vendorFromModel } from "../lib/providerLogos";
import { cx } from "./ui";
import { VendorLogo } from "./VendorLogo";

type Props = {
  models: Model[];
  value: string | null;
  onChange: (modelId: string | null) => void;
  placeholder: string;
  title?: string;
};

type Anchor = { left: number; top: number; width: number; up: boolean };

/// Searchable model combobox with inline ghost completion.
/// The menu renders in a portal on top of the whole app so it can never end up
/// underneath the chat content, and while it is open only menu items react to
/// the pointer.
export function ModelPicker({ models, value, onChange, placeholder, title }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    const ranked = models
      .map((model) => ({
        model,
        id: model.modelId.toLowerCase(),
        name: modelDisplayName(model.modelId).toLowerCase(),
      }))
      .filter((item) => !q || item.id.includes(q) || item.name.includes(q))
      .sort((a, b) => {
        const aPrefix = q && (a.id.startsWith(q) || a.name.startsWith(q)) ? 0 : 1;
        const bPrefix = q && (b.id.startsWith(q) || b.name.startsWith(q)) ? 0 : 1;
        return aPrefix - bPrefix || a.name.localeCompare(b.name);
      });
    return ranked.map((item) => item.model);
  }, [models, q]);

  const ghost = useMemo(() => {
    if (!q) return null;
    const match = items.find((model) => {
      const name = modelDisplayName(model.modelId);
      return name.toLowerCase().startsWith(q) || model.modelId.toLowerCase().startsWith(q);
    });
    if (!match) return null;
    const name = modelDisplayName(match.modelId);
    // Ghost only makes sense while the user is typing the readable name.
    if (!name.toLowerCase().startsWith(q)) return null;
    return { model: match, suffix: name.slice(query.trim().length) };
  }, [items, q, query]);

  useEffect(() => {
    setHighlight(0);
  }, [q]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const close = () => {
      setOpen(false);
      setQuery("");
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${highlight}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [highlight, open]);

  const openMenu = () => {
    const el = buttonRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.max(rect.width, 260);
    const spaceBelow = window.innerHeight - rect.bottom;
    const up = spaceBelow < 300 && rect.top > spaceBelow;
    setAnchor({
      left: Math.min(
        Math.max(8, rect.left),
        Math.max(8, window.innerWidth - width - 8),
      ),
      top: up ? rect.top - 6 : rect.bottom + 6,
      width,
      up,
    });
    setQuery("");
    setHighlight(0);
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const pick = (model: Model) => {
    onChange(model.modelId);
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((index) => Math.min(index + 1, Math.max(0, items.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((index) => Math.max(0, index - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setHighlight(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setHighlight(Math.max(0, items.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = items[highlight] ?? ghost?.model;
      if (target) pick(target);
    } else if (event.key === "Tab") {
      event.preventDefault();
      const target = items[highlight] ?? ghost?.model;
      if (target) pick(target);
    } else if (event.key === "ArrowRight") {
      if (ghost) {
        event.preventDefault();
        setQuery(modelDisplayName(ghost.model.modelId));
        setHighlight(0);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  const selected = models.find((m) => m.modelId === value);

  return (
    <div className="shrink">
      <button
        ref={buttonRef}
        type="button"
        title={title ?? value ?? placeholder}
        onClick={openMenu}
        className="ui-input flex h-8 min-w-[170px] max-w-[320px] shrink items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] px-2.5 text-left text-[12.5px] text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
      >
        <span className={cx("min-w-0 flex-1 truncate", !value && "text-[var(--text-faint)]")}>
          {value ? modelDisplayName(value) : placeholder}
        </span>
        <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" />
      </button>

      {open &&
        anchor &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[80]"
              onMouseDown={(event) => {
                event.preventDefault();
                close();
              }}
            />
            <div
              className="surface-raised fixed z-[90] flex flex-col rounded-xl bg-[var(--bg-elev)] p-1"
              style={{
                left: anchor.left,
                width: anchor.width,
                ...(anchor.up
                  ? { bottom: window.innerHeight - anchor.top }
                  : { top: anchor.top }),
                maxHeight: Math.min(
                  320,
                  anchor.up ? anchor.top - 16 : window.innerHeight - anchor.top - 16,
                ),
              }}
            >
              <div className="relative p-1">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
                />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder={selected ? modelDisplayName(selected.modelId) : placeholder}
                  spellCheck={false}
                  autoComplete="off"
                  className="ui-input h-8 w-full rounded-lg border border-[var(--accent)] bg-[var(--bg-elev)] pl-8 pr-2.5 text-[12.5px] text-[var(--text)] outline-none"
                />
                {ghost && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-y-1 left-[34px] flex items-center text-[12.5px]"
                  >
                    <span className="invisible whitespace-pre">{query}</span>
                    <span className="text-[var(--text-faint)]">{ghost.suffix}</span>
                  </span>
                )}
              </div>

              <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1 pt-0">
                {value && (
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      onChange(null);
                      close();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)]"
                  >
                    {placeholder}
                  </button>
                )}
                {items.length === 0 && (
                  <p className="px-2 py-2 text-[12px] text-[var(--text-faint)]">—</p>
                )}
                {items.map((model, index) => (
                  <button
                    key={model.id}
                    type="button"
                    data-index={index}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pick(model)}
                    onMouseEnter={() => setHighlight(index)}
                    className={cx(
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                      index === highlight ? "bg-[var(--bg-hover)]" : "",
                    )}
                  >
                    <VendorLogo
                      vendor={vendorFromModel(model.modelId)}
                      className="h-4 w-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] text-[var(--text)]">
                        {modelDisplayName(model.modelId)}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-[var(--text-faint)]">
                        {model.modelId}
                      </span>
                    </span>
                    {model.modelId === value && (
                      <span className="shrink-0 text-[10px] text-[var(--accent)]">✓</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
