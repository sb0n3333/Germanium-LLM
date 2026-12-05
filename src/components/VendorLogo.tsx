import { useState } from "react";
import { PROVIDER_LOGOS } from "../lib/providerLogos";
import { cx } from "./ui";

export function VendorLogo({
  vendor,
  className,
}: {
  vendor: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const key = vendor.toLowerCase();
  const src = PROVIDER_LOGOS[key];

  if (!src || failed) {
    const letter = (key[0] ?? "?").toUpperCase();
    return (
      <span
        className={cx(
          "flex shrink-0 items-center justify-center rounded-md bg-[var(--bg-elev-2)] text-[9px] font-semibold text-[var(--text-muted)]",
          className,
        )}
        title={key}
      >
        {letter}
      </span>
    );
  }

  return (
    <span
      className={cx(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-black/10 bg-white/95 p-[2px]",
        className,
      )}
      title={key}
    >
      <img
        src={src}
        alt={key}
        className="h-full w-full object-contain"
        onError={() => setFailed(true)}
      />
    </span>
  );
}
