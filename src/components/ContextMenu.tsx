import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cx } from "./ui";

export type ContextMenuItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onClick: () => void;
};

type Props = {
  x: number;
  y: number;
  items: ContextMenuItem[];
  /// The app root is CSS-scaled, so menu coordinates must be divided by it.
  scale?: number;
  onClose: () => void;
};

/// Themed replacement for the native WebView2 context menu. It clamps itself to
/// the window, closes on outside click, Escape and scroll, and supports arrow
/// keys plus Enter.
export function ContextMenu({ x, y, items, scale = 1, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x / scale, top: y / scale });
  const [active, setActive] = useState(-1);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    const maxLeft = (window.innerWidth - rect.width) / scale - margin;
    const maxTop = (window.innerHeight - rect.height) / scale - margin;
    setPosition({
      left: Math.max(margin, Math.min(x / scale, maxLeft)),
      top: Math.max(margin, Math.min(y / scale, maxTop)),
    });
  }, [x, y, scale, items.length]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive((value) => (value + 1) % items.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive((value) => (value - 1 + items.length) % items.length);
      } else if (event.key === "Enter" && active >= 0) {
        event.preventDefault();
        const item = items[active];
        if (item && !item.disabled) {
          onClose();
          item.onClick();
        }
      }
    };
    const onScroll = () => onClose();
    window.addEventListener("mousedown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onScroll, { passive: true });
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onScroll);
      window.removeEventListener("blur", onClose);
    };
  }, [active, items, onClose]);

  if (items.length === 0) return null;

  return (
    <div
      ref={ref}
      role="menu"
      className="surface-raised fixed z-[120] min-w-[196px] rounded-xl border border-[var(--border)] bg-[var(--bg-elev)] p-1 text-[12.5px] shadow-xl"
      style={{ left: position.left, top: position.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item, index) => (
        <div key={item.id}>
          {item.separatorBefore && (
            <div className="my-1 h-px bg-[var(--border)]" />
          )}
          <button
            role="menuitem"
            disabled={item.disabled}
            onMouseEnter={() => setActive(index)}
            onClick={() => {
              onClose();
              item.onClick();
            }}
            className={cx(
              "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors",
              item.danger
                ? "text-[var(--danger)]"
                : "text-[var(--text)]",
              item.disabled
                ? "cursor-default opacity-40"
                : index === active
                  ? "bg-[var(--bg-hover)]"
                  : "hover:bg-[var(--bg-hover)]",
            )}
          >
            <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-muted)]">
              {item.icon}
            </span>
            <span className="truncate">{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
