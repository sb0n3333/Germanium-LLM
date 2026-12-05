import { useEffect, useState } from "react";
import { Music2, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { api, type AimpStatus } from "../lib/api";
import { useStore } from "../store";

export function AimpMiniPlayer() {
  const enabled = useStore((s) => s.integrations.aimpEnabled);
  const [status, setStatus] = useState<AimpStatus | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setStatus(null);
      return;
    }
    let alive = true;
    const poll = () => {
      void api
        .aimpStatus()
        .then((next) => {
          if (!alive) return;
          setStatus(next.available ? next : null);
          setPlaying(next.playing);
        })
        .catch(() => undefined);
    };
    poll();
    const id = window.setInterval(poll, 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [enabled]);

  if (!enabled || !status?.available || !status.title.trim()) return null;

  const act = async (action: string) => {
    try {
      const next = await api.aimpControl(action);
      setStatus(next.available ? next : null);
      if (action === "play_pause") setPlaying((value) => !value);
    } catch {
      // AIMP may have been closed between polls.
    }
  };

  return (
    <div className="border-t border-[var(--border)] px-2 py-2">
      <div className="flex items-center gap-1.5">
        <Music2 size={14} className="shrink-0 text-[var(--text-faint)]" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] text-[var(--text)]" title={status.title}>
            {status.title}
          </p>
          <p className="truncate text-[10.5px] text-[var(--text-faint)]">
            {status.artist || "AIMP"}
          </p>
        </div>
        <button
          onClick={() => void act("prev")}
          className="ui-icon-btn flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          title="Previous"
        >
          <SkipBack size={13} />
        </button>
        <button
          onClick={() => void act("play_pause")}
          className="ui-icon-btn flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          title="Play / pause"
        >
          {playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button
          onClick={() => void act("next")}
          className="ui-icon-btn flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          title="Next"
        >
          <SkipForward size={13} />
        </button>
      </div>
    </div>
  );
}
