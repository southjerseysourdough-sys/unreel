//! What the interface can ask for. Each call that touches a file runs on a
//! blocking thread, so the window never freezes.

use std::path::PathBuf;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State, async_runtime};
use unreel_core::{Error, ExtractRequest, Extracted, MediaInfo, Preview, Progress};

use crate::recycle::{self, Outcome, Unwanted};
use crate::state::AppState;

/// An error in a form the interface can both show and branch on.
#[derive(Debug, Serialize)]
pub struct Failure {
    code: &'static str,
    message: String,
}

impl From<Error> for Failure {
    fn from(err: Error) -> Self {
        Self { code: err.code(), message: err.to_string() }
    }
}

impl Failure {
    fn internal(err: impl std::fmt::Display) -> Self {
        log::error!("internal error: {err}");
        Self {
            code: "internal",
            message: "Something unexpected went wrong. Please try again.".into(),
        }
    }
}

type Reply<T> = Result<T, Failure>;

/// Runs blocking work away from the main thread, with access to the app's state.
async fn blocking<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&AppState) -> unreel_core::Result<T> + Send + 'static,
) -> Reply<T> {
    async_runtime::spawn_blocking(move || work(app.state::<AppState>().inner()))
        .await
        .map_err(Failure::internal)?
        .map_err(Failure::from)
}

#[derive(Serialize)]
pub struct Found {
    videos: Vec<PathBuf>,
    /// How many files were passed over because they aren't supported videos.
    skipped: usize,
}

/// Turns dropped or picked files and folders into a list of videos.
#[tauri::command]
pub async fn find_videos(app: AppHandle, paths: Vec<PathBuf>) -> Reply<Found> {
    blocking(app, move |_| {
        let mut found = Found { videos: Vec::new(), skipped: 0 };
        for path in paths {
            if path.is_dir() {
                found.videos.extend(unreel_core::find_videos(&path));
            } else if unreel_core::is_video_path(&path) {
                found.videos.push(path);
            } else {
                found.skipped += 1;
            }
        }
        Ok(found)
    })
    .await
}

/// Videos passed on the command line, such as with "Open with". Empty after the first call.
#[tauri::command]
pub fn take_opened_paths(state: State<'_, AppState>) -> Vec<PathBuf> {
    state.take_opened()
}

#[tauri::command]
pub async fn probe(app: AppHandle, path: PathBuf) -> Reply<MediaInfo> {
    blocking(app, move |state| unreel_core::probe(&state.tools, &path)).await
}

#[tauri::command]
pub async fn extract(
    app: AppHandle,
    id: String,
    request: ExtractRequest,
    on_progress: Channel<Progress>,
) -> Reply<Extracted> {
    blocking(app, move |state| {
        let job = state.begin(&id);
        unreel_core::extract(&state.tools, &request, job.token(), |progress| {
            // The only failure is a closed window, and closing cancels the job anyway.
            let _ = on_progress.send(progress);
        })
    })
    .await
}

#[tauri::command]
pub fn cancel(state: State<'_, AppState>, id: String) {
    state.cancel(&id);
}

/// A small waveform for a finished file.
#[tauri::command]
pub async fn overview(app: AppHandle, path: PathBuf, count: usize) -> Reply<Vec<f32>> {
    blocking(app, move |state| {
        let job = state.begin(&format!("overview:{}", path.display()));
        unreel_core::overview_peaks(&state.tools, &path, count.clamp(1, 2_000), job.token())
    })
    .await
}

/// Makes the selected track playable. Asking for another one cancels this.
#[tauri::command]
pub async fn preview(
    app: AppHandle,
    path: PathBuf,
    stream_index: u32,
    on_seconds: Channel<f64>,
) -> Reply<Preview> {
    blocking(app, move |state| {
        state.preview(&path, stream_index, |seconds| {
            let _ = on_seconds.send(seconds);
        })
    })
    .await
}

/// Makes a finished file playable, as it is or converted to something the page can play.
#[tauri::command]
pub async fn result(
    app: AppHandle,
    path: PathBuf,
    convert: bool,
    on_seconds: Channel<f64>,
) -> Reply<Preview> {
    blocking(app, move |state| {
        state.result(&path, convert, |seconds| {
            let _ = on_seconds.send(seconds);
        })
    })
    .await
}

/// Shows a finished file in Explorer or Finder.
#[tauri::command]
pub async fn show_in_folder(path: PathBuf) -> Reply<()> {
    if !path.exists() {
        return Err(Error::FileMissing.into());
    }
    async_runtime::spawn_blocking(move || tauri_plugin_opener::reveal_item_in_dir(path))
        .await
        .map_err(Failure::internal)?
        .map_err(Failure::internal)
}

/// Moves videos to the Recycle Bin or Trash, once their audio is known to be saved.
/// Says what became of each, in the same order.
#[tauri::command]
pub async fn discard_videos(app: AppHandle, videos: Vec<Unwanted>) -> Reply<Vec<Outcome>> {
    blocking(app, move |state| {
        for unwanted in &videos {
            state.let_go(&unwanted.video);
        }
        Ok(recycle::discard(&videos, recycle::move_to_bin))
    })
    .await
}
