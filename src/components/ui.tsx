import {
  Children,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { X } from "lucide-react";

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "subtle" | "danger";
  size?: "sm" | "md";
};

export function Button({
  variant = "subtle",
  size = "md",
  className,
  ...props
}: ButtonProps) {
  const base =
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium leading-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none";
  const sizes = {
    sm: "h-8 px-3 text-[13px]",
    md: "h-9 px-3.5 text-sm",
  };
  const variants = {
    primary:
      "bg-[var(--accent)] text-[var(--accent-text)] hover:brightness-110",
    ghost:
      "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--bg-hover)]",
    subtle:
      "bg-[var(--bg-elev-2)] text-[var(--text)] border border-[var(--border)] hover:border-[var(--border-strong)]",
    danger:
      "bg-[var(--danger-soft)] text-[var(--danger)] hover:brightness-110",
  };
  return (
    <button
      className={cx(
        "ui-btn",
        `ui-btn-${variant}`,
        base,
        sizes[size],
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}

export function IconButton({
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cx(
        "ui-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export function Input({
  className,
  ref,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      ref={ref}
      className={cx(
        "ui-input h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] px-3 text-sm text-[var(--text)] placeholder:text-[var(--text-faint)] outline-none transition-colors focus:border-[var(--accent)]",
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cx(
        "ui-textarea w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] px-3 py-2 text-sm text-[var(--text)] placeholder:text-[var(--text-faint)] outline-none transition-colors focus:border-[var(--accent)]",
        className,
      )}
      {...props}
    />
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  autoWidth?: boolean;
  minWidth?: number;
  maxWidth?: number;
};

export function Select({
  className,
  children,
  style,
  autoWidth = false,
  minWidth = 90,
  maxWidth = 560,
  ...props
}: SelectProps) {
  const ref = useRef<HTMLSelectElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [label, setLabel] = useState("");

  const optionCount = Children.count(children);

  useLayoutEffect(() => {
    if (!autoWidth) return;
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const text = el.options[el.selectedIndex]?.text ?? "";
      setLabel(text);
      const computed = window.getComputedStyle(el);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) return;
      context.font = `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
      const textWidth = context.measureText(text).width;
      const extra =
        (parseFloat(computed.paddingLeft) || 0) +
        (parseFloat(computed.paddingRight) || 0) +
        (parseFloat(computed.borderLeftWidth) || 0) +
        (parseFloat(computed.borderRightWidth) || 0) +
        12;
      const next = Math.ceil(
        Math.min(maxWidth, Math.max(minWidth, textWidth + extra)),
      );
      setWidth((previous) => (previous === next ? previous : next));
    };

    update();
    window.addEventListener("resize", update);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) update();
    });
    return () => {
      cancelled = true;
      window.removeEventListener("resize", update);
    };
  }, [autoWidth, minWidth, maxWidth, props.value, optionCount]);

  const { title, ...rest } = props;

  return (
    <select
      ref={ref}
      className={cx(
        "ui-select h-9 min-w-0 appearance-none rounded-lg border border-[var(--border)] bg-[var(--bg-elev)] bg-no-repeat py-0 pl-7 pr-2.5 text-sm text-[var(--text)] outline-none transition-colors focus:border-[var(--accent)]",
        className,
      )}
      style={{
        backgroundImage:
          "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%236c7076' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
        backgroundPosition: "left 9px center",
        backgroundSize: "12px 12px",
        ...style,
        ...(autoWidth && width != null ? { width } : {}),
      }}
      title={title ?? (autoWidth && label ? label : undefined)}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12.5px] font-medium text-[var(--text-muted)]">
        {label}
      </span>
      {children}
      {hint && <span className="text-[11.5px] text-[var(--text-faint)]">{hint}</span>}
    </label>
  );
}

export function Modal({
  open,
  onClose,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cx(
          "ui-modal modal-in surface-raised-strong flex max-h-[86vh] w-full max-w-[860px] flex-col overflow-hidden rounded-2xl bg-[var(--bg-elev)]",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function ModalHeader({
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
}) {
  return (
    <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-5">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      <IconButton onClick={onClose} aria-label="Close">
        <X size={18} />
      </IconButton>
    </div>
  );
}
