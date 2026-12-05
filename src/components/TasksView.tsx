import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { api, type Task, type TaskInput, type TaskRun } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { modelDisplayName, matchesModelType } from "../lib/modelNames";
import { useStore } from "../store";
import { Button, cx, Field, IconButton, Input, Select, Textarea } from "./ui";

type Draft = {
  id: string | null;
  title: string;
  prompt: string;
  providerId: string;
  model: string;
  scheduleKind: "manual" | "interval" | "daily";
  intervalMinutes: string;
  dailyTime: string;
  enabled: boolean;
};

const EMPTY: Draft = {
  id: null,
  title: "",
  prompt: "",
  providerId: "",
  model: "",
  scheduleKind: "manual",
  intervalMinutes: "60",
  dailyTime: "09:00",
  enabled: true,
};

function draftFrom(task: Task): Draft {
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    providerId: task.providerId ?? "",
    model: task.model ?? "",
    scheduleKind: task.scheduleKind,
    intervalMinutes: String(task.intervalMinutes ?? 60),
    dailyTime: task.dailyTime ?? "09:00",
    enabled: task.enabled,
  };
}

function formatTime(value: number | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

export function TasksView() {
  const { t } = useI18n();
  const providers = useStore((s) => s.providers);
  const models = useStore((s) => s.models);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [runs, setRuns] = useState<TaskRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setTasks(await api.listTasks());
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const selected = tasks.find((task) => task.id === draft.id) ?? null;

  const loadRuns = async (taskId: string) => {
    try {
      setRuns(await api.listTaskRuns(taskId, 30));
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    if (draft.id) void loadRuns(draft.id);
    else setRuns([]);
  }, [draft.id]);

  // Refresh while a run is in progress and poll the task list for schedule changes.
  useEffect(() => {
    const busy = runs.some((run) => run.status === "running");
    const id = window.setInterval(() => {
      void load();
      if (draft.id) void loadRuns(draft.id);
    }, busy ? 2500 : 15000);
    return () => window.clearInterval(id);
  }, [draft.id, runs]);

  const providersWithChat = useMemo(() => {
    const ids = new Set(
      models.filter((m) => matchesModelType(m, "chat")).map((m) => m.providerId),
    );
    return providers.filter((p) => ids.has(p.id));
  }, [providers, models]);

  useEffect(() => {
    if (!draft.providerId && providersWithChat[0]) {
      setDraft((d) => ({ ...d, providerId: providersWithChat[0].id }));
    }
  }, [providersWithChat, draft.providerId]);

  const chatModels = models.filter(
    (m) =>
      m.providerId === draft.providerId &&
      m.enabled &&
      matchesModelType(m, "chat"),
  );

  const selectTask = (task: Task) => {
    setDraft(draftFrom(task));
    setError(null);
  };

  const newTask = () => {
    setDraft({ ...EMPTY, providerId: providersWithChat[0]?.id ?? "" });
    setRuns([]);
    setError(null);
  };

  const save = async () => {
    if (!draft.title.trim() || !draft.prompt.trim()) {
      setError(t("tasks.required"));
      return;
    }
    setSaving(true);
    setError(null);
    const input: TaskInput = {
      id: draft.id,
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      providerId: draft.providerId || null,
      model: draft.model || null,
      scheduleKind: draft.scheduleKind,
      intervalMinutes:
        draft.scheduleKind === "interval"
          ? Math.max(1, Number(draft.intervalMinutes) || 60)
          : null,
      dailyTime: draft.scheduleKind === "daily" ? draft.dailyTime : null,
      enabled: draft.enabled,
    };
    try {
      const saved = await api.saveTask(input);
      setDraft(draftFrom(saved));
      await load();
      await loadRuns(saved.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (task: Task) => {
    if (!window.confirm(t("tasks.deleteConfirm"))) return;
    try {
      await api.deleteTask(task.id);
      if (task.id === draft.id) newTask();
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const run = async () => {
    if (!selected) return;
    try {
      await api.runTask(selected.id);
      await loadRuns(selected.id);
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--border)] px-6">
        <CalendarClock size={18} className="text-[var(--text-muted)]" />
        <h2 className="text-[14px] font-semibold">{t("tasks.title")}</h2>
        <div className="flex-1" />
        <Button size="sm" onClick={newTask}>
          <Plus size={15} />
          {t("tasks.new")}
        </Button>
        <IconButton onClick={() => void load()} title={t("tasks.refresh")}>
          <RefreshCw size={16} />
        </IconButton>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="w-[320px] shrink-0 space-y-1.5 overflow-y-auto border-r border-[var(--border)] p-3">
          {loading && (
            <div className="flex items-center gap-2 px-2 py-6 text-[12.5px] text-[var(--text-faint)]">
              <Loader2 size={14} className="animate-spin" />
              {t("tasks.loading")}
            </div>
          )}
          {!loading && tasks.length === 0 && (
            <p className="px-2 py-8 text-center text-[12.5px] text-[var(--text-faint)]">
              {t("tasks.empty")}
            </p>
          )}
          {tasks.map((task) => (
            <button
              key={task.id}
              onClick={() => selectTask(task)}
              className={cx(
                "ui-conv-item flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors",
                task.id === draft.id
                  ? "ui-conv-item-active bg-[var(--bg-hover)]"
                  : "hover:bg-[var(--bg-hover)]",
              )}
            >
              <span className="flex w-full items-center gap-2">
                <Clock size={14} className="shrink-0 text-[var(--text-faint)]" />
                <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text)]">
                  {task.title}
                </span>
                {!task.enabled && (
                  <span className="shrink-0 text-[10px] text-[var(--text-faint)]">
                    {t("tasks.paused")}
                  </span>
                )}
              </span>
              <span className="flex w-full items-center gap-2 pl-6 text-[10.5px] text-[var(--text-faint)]">
                <span className="truncate">{t(`tasks.kind.${task.scheduleKind}`)}</span>
                <span className="flex-1" />
                {task.lastStatus && (
                  <span
                    className={cx(
                      task.lastStatus === "error" && "text-[var(--danger)]",
                      task.lastStatus === "running" && "text-[var(--accent)]",
                    )}
                  >
                    {t(`tasks.status.${task.lastStatus}`)}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-5">
          {error && (
            <div className="mb-3 flex items-start gap-2 rounded-lg border border-[var(--danger)] px-3 py-2 text-[12px] text-[var(--danger)]">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{error}</span>
            </div>
          )}

          <div className="grid gap-3">
            <Field label={t("tasks.name")}>
              <Input
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                placeholder={t("tasks.namePlaceholder")}
              />
            </Field>
            <Field label={t("tasks.prompt")} hint={t("tasks.promptHint")}>
              <Textarea
                value={draft.prompt}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, prompt: e.target.value }))
                }
                placeholder={t("tasks.promptPlaceholder")}
                className="min-h-[120px]"
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("tasks.provider")}>
                <Select
                  value={draft.providerId}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      providerId: e.target.value,
                      model: "",
                    }))
                  }
                >
                  <option value="">{t("tasks.auto")}</option>
                  {providersWithChat.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("tasks.model")}>
                <Select
                  value={draft.model}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, model: e.target.value }))
                  }
                  disabled={!draft.providerId}
                >
                  <option value="">{t("tasks.autoModel")}</option>
                  {chatModels.map((m) => (
                    <option key={m.id} value={m.modelId}>
                      {modelDisplayName(m.modelId)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t("tasks.schedule")}>
                <Select
                  value={draft.scheduleKind}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      scheduleKind: e.target.value as Draft["scheduleKind"],
                    }))
                  }
                >
                  <option value="manual">{t("tasks.kind.manual")}</option>
                  <option value="interval">{t("tasks.kind.interval")}</option>
                  <option value="daily">{t("tasks.kind.daily")}</option>
                </Select>
              </Field>
              {draft.scheduleKind === "interval" && (
                <Field label={t("tasks.interval")}>
                  <Input
                    type="number"
                    min={1}
                    value={draft.intervalMinutes}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        intervalMinutes: e.target.value,
                      }))
                    }
                  />
                </Field>
              )}
              {draft.scheduleKind === "daily" && (
                <Field label={t("tasks.dailyTime")}>
                  <Input
                    type="time"
                    value={draft.dailyTime}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, dailyTime: e.target.value }))
                    }
                  />
                </Field>
              )}
              <Field label={t("tasks.enabled")}>
                <Select
                  value={draft.enabled ? "on" : "off"}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      enabled: e.target.value === "on",
                    }))
                  }
                >
                  <option value="on">{t("tasks.on")}</option>
                  <option value="off">{t("tasks.off")}</option>
                </Select>
              </Field>
            </div>

            {selected && (
              <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--text-faint)]">
                <span>
                  {t("tasks.nextRun")}: {formatTime(selected.nextRunAt)}
                </span>
                <span>
                  {t("tasks.lastRun")}: {formatTime(selected.lastRunAt)}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={() => void save()} disabled={saving}>
                {saving && <Loader2 size={14} className="animate-spin" />}
                {t("tasks.save")}
              </Button>
              <Button onClick={() => void run()} disabled={!selected}>
                <Play size={14} />
                {t("tasks.runNow")}
              </Button>
              {selected && (
                <Button variant="danger" onClick={() => void remove(selected)}>
                  <Trash2 size={14} />
                  {t("tasks.delete")}
                </Button>
              )}
            </div>
          </div>

          <div className="mt-6">
            <h3 className="mb-2 text-[12.5px] font-medium text-[var(--text-muted)]">
              {t("tasks.history")}
            </h3>
            <div className="space-y-2">
              {runs.length === 0 && (
                <p className="text-[12px] text-[var(--text-faint)]">
                  {t("tasks.noRuns")}
                </p>
              )}
              {runs.map((runResult) => (
                <details
                  key={runResult.id}
                  className="surface-raised rounded-lg border border-[var(--border)] bg-[var(--bg-elev-2)] px-3 py-2"
                >
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-[12px]">
                    {runResult.status === "running" ? (
                      <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
                    ) : runResult.status === "error" ? (
                      <AlertTriangle size={13} className="text-[var(--danger)]" />
                    ) : (
                      <CheckCircle2 size={13} className="text-[var(--accent)]" />
                    )}
                    <span className="text-[var(--text)]">
                      {t(`tasks.status.${runResult.status}`)}
                    </span>
                    <span className="flex-1" />
                    <span className="text-[10.5px] text-[var(--text-faint)]">
                      {formatTime(runResult.startedAt)}
                    </span>
                  </summary>
                  <div className="mt-2 whitespace-pre-wrap break-words text-[12px] text-[var(--text-muted)]">
                    {runResult.error ?? runResult.output ?? t("tasks.running")}
                  </div>
                </details>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
