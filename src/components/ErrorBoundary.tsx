import { Component, type ReactNode } from "react";

type State = { error: Error | null };

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: unknown) {
    console.error("Germanium render error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
          <h1 className="text-[18px] font-semibold">Something went wrong</h1>
          <pre className="max-h-[50vh] max-w-3xl overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elev)] p-4 text-left text-[11.5px] whitespace-pre-wrap text-[var(--text-muted)]">
            {String(this.state.error.stack ?? this.state.error)}
          </pre>
          <button
            onClick={() => window.location.reload()}
            className="h-9 rounded-lg bg-[var(--accent)] px-4 text-sm text-[var(--accent-text)]"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
