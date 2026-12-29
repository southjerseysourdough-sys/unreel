mod commands;
mod recycle;
mod state;

use std::path::{Path, PathBuf};

use state::AppState;
use tauri::{AppHandle, Emitter, Manager, RunEvent};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
use tauri_plugin_window_state::StateFlags;
use unreel_core::Tools;

const FILES_OPENED: &str = "files-opened";

/// Tauri puts the bundled programs beside the app itself.
fn bundled_tools(app: &AppHandle) -> tauri::Result<Tools> {
    let exe = tauri::process::current_binary(&app.env())?;
    let folder = exe.parent().unwrap_or(Path::new("."));
    let tool = |name: &str| folder.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    Ok(Tools { ffmpeg: tool("ffmpeg"), ffprobe: tool("ffprobe") })
}

/// The files and folders among some command-line arguments.
fn paths_in(args: impl IntoIterator<Item = String>, folder: &Path) -> Vec<PathBuf> {
    args.into_iter().skip(1).map(|arg| folder.join(arg)).filter(|path| path.exists()).collect()
}

pub fn run() {
    let logs = tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        .max_file_size(1_000_000)
        .rotation_strategy(RotationStrategy::KeepOne)
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::LogDir { file_name: None }),
        ])
        .build();
    let window_state = tauri_plugin_window_state::Builder::new()
        .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
        .build();

    let app = tauri::Builder::default()
        // Has to come first, so a second copy hands over its files and stops.
        .plugin(tauri_plugin_single_instance::init(|app, args, folder| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            let paths = paths_in(args, Path::new(&folder));
            if !paths.is_empty() {
                let _ = app.emit_to("main", FILES_OPENED, paths);
            }
        }))
        .plugin(logs)
        .plugin(window_state)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .setup(|app| {
            let cache = app.path().app_cache_dir()?.join("preview");
            let folder = std::env::current_dir().unwrap_or_default();
            let opened = paths_in(std::env::args(), &folder);
            app.manage(AppState::new(bundled_tools(app.handle())?, cache.clone(), opened));
            // The page may play files from this one folder. It has to exist first, so that its
            // real path is allowed too if the user's app data has been moved somewhere else.
            std::fs::create_dir_all(&cache)?;
            app.asset_protocol_scope().allow_directory(&cache, false)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::find_videos,
            commands::take_opened_paths,
            commands::probe,
            commands::extract,
            commands::cancel,
            commands::overview,
            commands::preview,
            commands::result,
            commands::show_in_folder,
            commands::discard_videos,
        ])
        .build(tauri::generate_context!());

    match app {
        Ok(app) => app.run(|app, event| {
            if let RunEvent::Exit = event
                && let Some(state) = app.try_state::<AppState>()
            {
                state.shut_down();
            }
        }),
        Err(err) => {
            log::error!("Unreel could not start: {err}");
            eprintln!("Unreel could not start: {err}");
            std::process::exit(1);
        }
    }
}
