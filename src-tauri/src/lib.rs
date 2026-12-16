mod aimp;
mod browser;
mod chat;
mod checkpoints;
mod commands;
mod complete;
mod db;
mod documents;
mod exchange;
mod git;
mod gui;
mod host;
mod image;
mod integrations;
mod knowledge;
mod lsp;
mod mcp;
mod memory;
mod patch;
mod permissions;
mod plan;
mod plugins;
mod sandbox;
mod search;
mod skills;
mod sse;
mod state;
mod tasks;
mod terminal;
mod tool_output;
mod tools;
mod tray;
mod vertex;
mod verify;
mod video;
mod workspace;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db_path = dir.join("germanium.db");
            let pending = dir.join("germanium.db.pending");
            if pending.is_file() {
                // A validated restore was staged by the previous session: keep
                // the current file as a safety copy and swap in the backup.
                // Never delete the live database before the replacement exists.
                let backup = dir.join("germanium.db.pre-restore");
                if db_path.is_file() {
                    std::fs::copy(&db_path, &backup)
                        .map_err(|e| format!("cannot back up the current database: {e}"))?;
                }
                let _ = std::fs::remove_file(dir.join("germanium.db-wal"));
                let _ = std::fs::remove_file(dir.join("germanium.db-shm"));

                let aside = dir.join("germanium.db.old");
                let _ = std::fs::remove_file(&aside);
                if db_path.is_file() {
                    std::fs::rename(&db_path, &aside)
                        .map_err(|e| format!("cannot move the current database: {e}"))?;
                }
                match std::fs::rename(&pending, &db_path) {
                    Ok(()) => {
                        let _ = std::fs::remove_file(&aside);
                    }
                    Err(error) => {
                        if aside.is_file() {
                            let _ = std::fs::rename(&aside, &db_path);
                        }
                        return Err(error.into());
                    }
                }
            }
            let conn = rusqlite::Connection::open(db_path)?;
            db::init(&conn)?;
            // Materialise enabled local plugins before the first chat request.
            let project = workspace::load_root(&conn, None).map(std::path::PathBuf::from);
            let _ = plugins::sync(&dir, project.as_deref(), &conn);
            app.manage(state::AppState::new(conn));
            tray::setup(app.handle())?;
            tasks::start_scheduler(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_providers,
            commands::save_provider,
            commands::get_vertex_config,
            commands::test_provider,
            commands::delete_provider,
            commands::set_api_key,
            commands::has_api_key,
            commands::list_models,
            commands::refresh_models,
            commands::add_model,
            commands::set_model_kind,
            commands::extract_document,
            commands::delete_model,
            commands::set_model_enabled,
            commands::update_model_capabilities,
    commands::update_model,
            commands::get_search_config,
            commands::set_search_config,
            commands::test_search,
            sandbox::get_sandbox_config,
            sandbox::set_sandbox_config,
            sandbox::test_sandbox,
            host::get_host_config,
            host::set_host_config,
            host::test_host_config,
            memory::list_memories,
            memory::add_memory,
            memory::update_memory,
            memory::delete_memory,
            memory::clear_memories,
            skills::skills_list,
            skills::skills_read,
            skills::skills_open_folder,
            skills::skills_delete,
            plugins::plugins_list,
            plugins::plugins_set_enabled,
            plugins::plugins_open_folder,
            mcp::get_mcp_servers,
            mcp::set_mcp_servers,
            mcp::test_mcp_server,
            commands::get_usd_rub_rate,
            commands::synthesize_speech,
            commands::transcribe_audio,
            commands::list_conversations,
            commands::create_conversation,
            commands::delete_conversation,
            commands::rename_conversation,
            commands::update_conversation_model,
            commands::update_conversation_reasoning,
            commands::update_conversation_tools,
            commands::update_conversation_mode,
            commands::clear_conversation,
            commands::get_custom_prompt,
            commands::set_custom_prompt,
            commands::get_preferences,
            commands::set_model_roles,
            commands::set_chat_default,
            commands::set_default_provider,
            commands::set_last_conversation,
            tasks::list_tasks,
            tasks::save_task,
            tasks::delete_task,
            tasks::list_task_runs,
            tasks::run_task,
            commands::analyze_decision,
            video::generate_video,
            knowledge::list_knowledge_bases,
            knowledge::save_knowledge_base,
            knowledge::delete_knowledge_base,
            knowledge::list_knowledge_sources,
            knowledge::delete_knowledge_source,
            knowledge::add_knowledge_text,
            knowledge::add_knowledge_file,
            knowledge::search_knowledge,
            knowledge::set_conversation_knowledge,
            integrations::get_integrations,
            integrations::set_integrations,
            integrations::update_discord_presence,
            aimp::aimp_status,
            aimp::aimp_control,
            commands::set_conversation_prompt,
    commands::get_prompt_policy,
    commands::set_prompt_policy,
    commands::get_conversation_prompt_policy,
    commands::set_conversation_prompt_policy,
            commands::get_tool_settings,
            commands::set_tool_settings,
            commands::get_tool_mode,
            commands::set_tool_mode,
            commands::set_conversation_tool_state,
            commands::switch_branch,
            commands::fork_conversation,
            commands::update_model_context,
            commands::sync_model_context,
            commands::compact_conversation,
            commands::list_messages,
            commands::set_conversation_pinned,
            commands::set_conversation_folder,
            commands::set_conversation_tags,
            commands::list_folders,
            commands::save_folder,
            commands::delete_folder,
            commands::list_assistants,
            commands::save_assistant,
            commands::delete_assistant,
            commands::set_default_assistant,
            commands::apply_assistant,
            commands::clear_conversation_assistant,
            commands::update_conversation_temperature,
            commands::list_prompt_templates,
            commands::save_prompt_template,
            commands::delete_prompt_template,
            commands::search_messages,
            exchange::export_conversation,
            exchange::import_conversation,
            exchange::backup_database,
            exchange::stage_database_restore,
            exchange::restart_app,
            exchange::read_text_file,
            exchange::write_text_file,
            terminal::terminal_run,
            terminal::pty_open,
            terminal::pty_write,
            terminal::pty_resize,
            terminal::pty_close,
            tray::tray_toggle,
            tray::tray_quit,
            browser::browser_create,
            browser::browser_set_bounds,
            browser::browser_set_visible,
            browser::browser_navigate,
            browser::browser_reload,
            browser::browser_back,
            browser::browser_forward,
            browser::browser_state,
            browser::browser_eval,
            browser::browser_close,
            browser::browser_clear_profile,
            workspace::workspace_get,
            workspace::workspace_set_root,
            workspace::workspace_wsl_roots,
            workspace::workspace_list,
            workspace::workspace_search,
            workspace::workspace_read,
            checkpoints::checkpoints_list,
            checkpoints::checkpoints_restore,
            checkpoints::checkpoints_delete,
            checkpoints::checkpoints_create_manual,
            plan::plan_get,
            plan::plan_set,
            verify::verify_get,
            verify::verify_set,
            verify::verify_run,
            git::git_status,
            git::git_diff,
            git::git_stage,
            git::git_unstage,
            git::git_commit,
            git::git_branches,
            git::git_checkout,
            git::git_restore,
            lsp::lsp_start,
            lsp::lsp_stop,
            lsp::lsp_status,
            lsp::lsp_open,
            lsp::lsp_diagnostics,
            gui::gui_list_windows,
            gui::gui_focus_window,
            gui::gui_window_action,
            chat::send_chat,
            chat::cancel_chat,
            chat::confirm_tool,
            permissions::list_permissions,
            permissions::revoke_permission,
            permissions::clear_session_permissions,
            image::generate_image,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
