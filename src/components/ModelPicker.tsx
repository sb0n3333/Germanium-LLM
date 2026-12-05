import { useEffect, useMemo, useRef, useState } from "react";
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

/// Searchable model combobox with inline ghost completion.
/// Typed text stays in the normal text colour; the matched remainder is grey.
export function ModelPicker({ models, value, onChange, placeholder, title }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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
    const onDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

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
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = items[highlight] ?? ghost?.model;
      if (target) pick(target);
    } else if (event.key === "Tab" || event.key === "ArrowRight") {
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

  if (!open) {
    return (
      <button
        type="button"
        title={title ?? value ?? placeholder}
        onClick={() => setOpen(true)}
        className="ui-input flex h-8 min-w-[170px] max-w-[320px] shrink items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] px-2.5 text-left text-[12.5px] text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
      >
        <span className={cx("min-w-0 flex-1 truncate", !value && "text-[var(--text-faint)]")}>
          {value ? modelDisplayName(value) : placeholder}
        </span>
        <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" />
      </button>
    );
  }

  return (
    <div ref={boxRef} className="relative w-[280px] max-w-full">
      <Search
        size={13}
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
      />
      <div className="relative">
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
            className="pointer-events-none absolute inset-y-0 left-8 flex items-center text-[12.5px]"
          >
            <span className="invisible whitespace-pre">{query}</span>
            <span className="text-[var(--text-faint)]">{ghost.suffix}</span>
          </span>
        )}
      </div>
      <div className="surface-raised absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl bg-[var(--bg-elev)] p-1">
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
  );
}
