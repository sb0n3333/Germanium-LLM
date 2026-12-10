use std::time::Duration;

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::complete;
use crate::db::{self, Model, Provider};
use crate::state::AppState;

const TASK_SYSTEM: &str = "You are executing a scheduled background task inside Germanium. \
You have no tools and no interactive user. Produce the requested result directly and concisely. \
If the task asks for monitoring, reporting or summarising, write the final answer in Markdown.";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub prompt: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub schedule_kind: String,
    pub interval_minutes: Option<i64>,
    pub daily_time: Option<String>,
    pub enabled: bool,
    pub next_run_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_status: Option<String>,
    pub last_run_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub id: Option<String>,
    pub title: String,
    pub prompt: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub schedule_kind: String,
    pub interval_minutes: Option<i64>,
    pub daily_time: Option<String>,
    pub enabled: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskRun {
    pub id: String,
    pub task_id: String,
    pub status: String,
    pub output: Option<String>,
    pub error: Option<String>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
}

fn row_to_task(row: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get(0)?,
        title: row.get(1)?,
        prompt: row.get(2)?,
        provider_id: row.get(3)?,
        model: row.get(4)?,
        schedule_kind: row.get(5)?,
        interval_minutes: row.get(6)?,
        daily_time: row.get(7)?,
        enabled: row.get::<_, i64>(8)? != 0,
        next_run_at: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        last_status: row.get(12)?,
        last_run_at: row.get(13)?,
    })
}

pub fn next_run_at(
    schedule_kind: &str,
    interval_minutes: Option<i64>,
    daily_time: Option<&str>,
    from: i64,
) -> Option<i64> {
    match schedule_kind {
        "interval" => {
            let minutes = interval_minutes.filter(|m| *m > 0)?;
            Some(from + minutes * 60_000)
        }
        "daily" => next_daily(daily_time?, from),
        _ => None,
    }
}

fn next_daily(time: &str, from: i64) -> Option<i64> {
    use chrono::{Local, TimeZone};

    let (hours, minutes) = time.split_once(':')?;
    let hours: u32 = hours.trim().parse().ok()?;
    let minutes: u32 = minutes.trim().parse().ok()?;
    if hours > 23 || minutes > 59 {
        return None;
    }
    let now = Local.timestamp_millis_opt(from).single()?;
    let mut target = now.date_naive().and_hms_opt(hours, minutes, 0)?;
    if target <= now.naive_local() {
        target += chrono::Duration::days(1);
    }
    // Keep the naive wall clock time; resolve in local zone.
    let resolved = Local
        .from_local_datetime(&target)
        .earliest()
        .or_else(|| Local.from_local_datetime(&target).latest());
    if let Some(value) = resolved {
        return Some(value.timestamp_millis());
    }
    // Spring-forward gap: this wall clock time does not exist today. Move a day
    // ahead instead of returning None (which would re-fire on every tick).
    let next = target + chrono::Duration::days(1);
    Some(
        Local
            .from_local_datetime(&next)
            .earliest()
            .map(|value| value.timestamp_millis())
            .unwrap_or_else(|| from + 86_400_000),
    )
}

#[tauri::command]
pub fn list_tasks(state: State<'_, AppState>) -> Result<Vec<Task>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT t.id, t.title, t.prompt, t.provider_id, t.model, t.schedule_kind,
                    t.interval_minutes, t.daily_time, t.enabled, t.next_run_at,
                    t.created_at, t.updated_at,
                    (SELECT status FROM task_runs r WHERE r.task_id = t.id
                     ORDER BY started_at DESC LIMIT 1),
                    (SELECT started_at FROM task_runs r WHERE r.task_id = t.id
                     ORDER BY started_at DESC LIMIT 1)
             FROM tasks t
             ORDER BY t.updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], row_to_task)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_task(state: State<'_, AppState>, input: TaskInput) -> Result<Task, String> {
    let title = input.title.trim();
    let prompt = input.prompt.trim();
    if title.is_empty() {
        return Err("task title is empty".to_string());
    }
    if prompt.is_empty() {
        return Err("task prompt is empty".to_string());
    }
    if !matches!(
        input.schedule_kind.as_str(),
        "manual" | "interval" | "daily"
    ) {
        return Err("unknown schedule kind".to_string());
    }
    let now = db::now();
    let id = input
        .id
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    // A schedule that cannot produce a next run would otherwise store NULL and
    // fire on every scheduler tick (every 30 s, forever).
    if input.enabled && input.schedule_kind == "interval" {
        if input.interval_minutes.unwrap_or(0) <= 0 {
            return Err("the interval must be at least one minute".to_string());
        }
    }
    if input.enabled && input.schedule_kind == "daily" {
        let time = input.daily_time.as_deref().unwrap_or("");
        let valid = time
            .split_once(':')
            .map(|(hours, minutes)| {
                hours.trim().parse::<u32>().map(|h| h <= 23).unwrap_or(false)
                    && minutes.trim().parse::<u32>().map(|m| m <= 59).unwrap_or(false)
            })
            .unwrap_or(false);
        if !valid {
            return Err("the daily time must look like HH:MM".to_string());
        }
    }
    let next = if input.enabled {
        next_run_at(
            &input.schedule_kind,
            input.interval_minutes,
            input.daily_time.as_deref(),
            now,
        )
    } else {
        None
    };
    if input.enabled && input.schedule_kind != "manual" && next.is_none() {
        return Err("cannot compute the next run for this schedule".to_string());
    }
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let exists: Option<String> = conn
        .query_row("SELECT id FROM tasks WHERE id = ?1", params![id], |r| {
            r.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    if exists.is_some() {
        conn.execute(
            "UPDATE tasks SET title = ?1, prompt = ?2, provider_id = ?3, model = ?4,
                    schedule_kind = ?5, interval_minutes = ?6, daily_time = ?7,
                    enabled = ?8, next_run_at = ?9, updated_at = ?10
             WHERE id = ?11",
            params![
                title,
                prompt,
                input.provider_id,
                input.model,
                input.schedule_kind,
                input.interval_minutes,
                input.daily_time,
                input.enabled as i64,
                next,
                now,
                id
            ],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO tasks (id, title, prompt, provider_id, model, schedule_kind,
                    interval_minutes, daily_time, enabled, next_run_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
            params![
                id,
                title,
                prompt,
                input.provider_id,
                input.model,
                input.schedule_kind,
                input.interval_minutes,
                input.daily_time,
                input.enabled as i64,
                next,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    drop(conn);
    let tasks = list_tasks(state)?;
    tasks
        .into_iter()
        .find(|task| task.id == id)
        .ok_or_else(|| "task not found after save".to_string())
}

#[tauri::command]
pub fn delete_task(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM task_runs WHERE task_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn list_task_runs(
    state: State<'_, AppState>,
    task_id: String,
    limit: Option<i64>,
) -> Result<Vec<TaskRun>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, task_id, status, output, error, started_at, finished_at
             FROM task_runs WHERE task_id = ?1
             ORDER BY started_at DESC LIMIT ?2",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![task_id, limit.unwrap_or(30).clamp(1, 200)], |row| {
            Ok(TaskRun {
                id: row.get(0)?,
                task_id: row.get(1)?,
                status: row.get(2)?,
                output: row.get(3)?,
                error: row.get(4)?,
                started_at: row.get(5)?,
                finished_at: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn run_task(state: State<'_, AppState>, task_id: String) -> Result<String, String> {
    let ctx = state.snapshot();
    {
        let conn = ctx.db.lock().map_err(|e| e.to_string())?;
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM tasks WHERE id = ?1",
                params![task_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if exists.is_none() {
            return Err("task not found".to_string());
        }
    }
    let run_id = create_run(&ctx, &task_id)?;
    let task_id_clone = task_id.clone();
    let run_id_clone = run_id.clone();
    tauri::async_runtime::spawn(async move {
        execute_run(&ctx, &task_id_clone, &run_id_clone).await;
    });
    Ok(run_id)
}

fn create_run(state: &AppState, task_id: &str) -> Result<String, String> {
    let run_id = uuid::Uuid::new_v4().to_string();
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO task_runs (id, task_id, status, started_at)
         VALUES (?1, ?2, 'running', ?3)",
        params![run_id, task_id, db::now()],
    )
    .map_err(|e| e.to_string())?;
    Ok(run_id)
}

fn finish_run(state: &AppState, run_id: &str, output: Option<String>, error: Option<String>) {
    if let Ok(conn) = state.db.lock() {
        let _ = conn.execute(
            "UPDATE task_runs SET status = ?1, output = ?2, error = ?3, finished_at = ?4
             WHERE id = ?5",
            params![
                if error.is_some() { "error" } else { "done" },
                output,
                error,
                db::now(),
                run_id
            ],
        );
    }
}

async fn execute_run(state: &AppState, task_id: &str, run_id: &str) {
    let result = async {
        let (task, provider, model) = load_task_target(state, task_id)?;
        complete::complete(
            state,
            &provider,
            &model,
            Some(TASK_SYSTEM),
            &task.prompt,
            Some(4000),
            0.4,
            false,
        )
        .await
    }
    .await;

    match result {
        Ok(text) if text.trim().is_empty() => {
            finish_run(
                state,
                run_id,
                None,
                Some("the model returned an empty result".to_string()),
            );
        }
        Ok(text) => finish_run(state, run_id, Some(text), None),
        Err(error) => finish_run(state, run_id, None, Some(error)),
    }
}

fn load_task_target(state: &AppState, task_id: &str) -> Result<(Task, Provider, String), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let task = conn
        .query_row(
            "SELECT t.id, t.title, t.prompt, t.provider_id, t.model, t.schedule_kind,
                    t.interval_minutes, t.daily_time, t.enabled, t.next_run_at,
                    t.created_at, t.updated_at, NULL, NULL
             FROM tasks t WHERE t.id = ?1",
            params![task_id],
            row_to_task,
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "task not found".to_string())?;

    let models = db::list_models(&conn, None, None).map_err(|e| e.to_string())?;
    let providers = db::list_providers(&conn).map_err(|e| e.to_string())?;
    let enabled = |provider_id: &str, model_id: &str| -> bool {
        models.iter().any(|m| {
            m.provider_id == provider_id
                && m.model_id == model_id
                && m.enabled
                && is_chat_model(m)
        }) && providers.iter().any(|p| p.id == provider_id)
    };

    let mut candidates: Vec<(String, String)> = Vec::new();
    if let (Some(provider_id), Some(model)) = (task.provider_id.clone(), task.model.clone()) {
        candidates.push((provider_id, model));
    }
    for key in ["chat.default", "models.roles"] {
        if let Some(raw) = db::get_setting(&conn, key) {
            if key == "models.roles" {
                if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) {
                    if let Some(target) = map.get("main").and_then(parse_target) {
                        candidates.push(target);
                    }
                }
            } else if let Some(target) = parse_target(&serde_json::from_str(&raw).unwrap_or(Value::Null)) {
                candidates.push(target);
            }
        }
    }

    let chosen = candidates
        .into_iter()
        .find(|(provider_id, model)| enabled(provider_id, model))
        .or_else(|| {
            models
                .iter()
                .filter(|m| m.enabled && is_chat_model(m))
                .find(|m| providers.iter().any(|p| p.id == m.provider_id))
                .map(|m| (m.provider_id.clone(), m.model_id.clone()))
        })
        .ok_or_else(|| "no chat model is enabled".to_string())?;

    let provider = providers
        .into_iter()
        .find(|p| p.id == chosen.0)
        .ok_or_else(|| "provider not found".to_string())?;
    Ok((task, provider, chosen.1))
}

fn parse_target(value: &Value) -> Option<(String, String)> {
    let provider_id = value.get("providerId")?.as_str()?.to_string();
    let model = value.get("model")?.as_str()?.to_string();
    if provider_id.is_empty() || model.is_empty() {
        return None;
    }
    Some((provider_id, model))
}

fn is_chat_model(model: &Model) -> bool {
    match model.category.as_deref() {
        Some(category) => category == "chat",
        None => model.kind == "chat",
    }
}

/// Background scheduler: checks due tasks every 30 seconds.
pub fn start_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let ctx = {
                let state = app.state::<AppState>();
                state.snapshot()
            };
            let due = match collect_due(&ctx) {
                Ok(due) => due,
                Err(_) => continue,
            };
            for (task_id, run_id) in due {
                let ctx = ctx.snapshot();
                let task_id = task_id.clone();
                let run_id = run_id.clone();
                tauri::async_runtime::spawn(async move {
                    execute_run(&ctx, &task_id, &run_id).await;
                });
            }
        }
    });
}

fn collect_due(state: &AppState) -> Result<Vec<(String, String)>, String> {
    let now = db::now();
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, schedule_kind, interval_minutes, daily_time
             FROM tasks
             WHERE enabled = 1 AND schedule_kind != 'manual'
               AND next_run_at IS NOT NULL AND next_run_at <= ?1
               AND NOT EXISTS (
                   SELECT 1 FROM task_runs r
                   WHERE r.task_id = tasks.id AND r.status = 'running'
               )",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![now], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<i64>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut due = Vec::new();
    for row in rows {
        let (task_id, kind, interval, daily) = row.map_err(|e| e.to_string())?;
        let next = next_run_at(&kind, interval, daily.as_deref(), now);
        conn.execute(
            "UPDATE tasks SET next_run_at = ?1, updated_at = ?2 WHERE id = ?3",
            params![next, now, task_id],
        )
        .map_err(|e| e.to_string())?;
        let run_id = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO task_runs (id, task_id, status, started_at)
             VALUES (?1, ?2, 'running', ?3)",
            params![run_id, task_id, now],
        )
        .map_err(|e| e.to_string())?;
        due.push((task_id, run_id));
    }
    Ok(due)
}
