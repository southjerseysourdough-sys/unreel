//! Running jobs, and the cache of playable previews.

use std::collections::HashMap;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use unreel_core::{CancelToken, Preview, Result, Tools, build_preview, copy_for_playback};

const PREVIEW_JOB: &str = "preview";
/// Finished files up to this size are copied to play them. Bigger ones, such as
/// hours of WAV, get a preview instead, so the cache can't fill the drive.
const MAX_COPY: u64 = 500_000_000;

pub struct AppState {
    pub tools: Tools,
    cache: PathBuf,
    /// Job names can repeat when one is replaced, so each also has a number.
    jobs: Mutex<HashMap<u64, (String, CancelToken)>>,
    next_job: Mutex<u64>,
    previews: Mutex<HashMap<u64, Preview>>,
    opened: Mutex<Vec<PathBuf>>,
}

/// A panic elsewhere shouldn't take the rest of the app down with it.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A running job. It's forgotten when this is dropped, however the job ends.
pub struct Job<'a> {
    state: &'a AppState,
    number: u64,
    token: CancelToken,
}

impl Job<'_> {
    pub fn token(&self) -> &CancelToken {
        &self.token
    }
}

impl Drop for Job<'_> {
    fn drop(&mut self) {
        lock(&self.state.jobs).remove(&self.number);
    }
}

impl AppState {
    pub fn new(tools: Tools, cache: PathBuf, opened: Vec<PathBuf>) -> Self {
        let state = Self {
            tools,
            cache,
            jobs: Mutex::default(),
            next_job: Mutex::default(),
            previews: Mutex::default(),
            opened: Mutex::new(opened),
        };
        // Left over if the app was ended by force last time.
        state.clear_cache();
        state
    }

    pub fn take_opened(&self) -> Vec<PathBuf> {
        std::mem::take(&mut *lock(&self.opened))
    }

    pub fn begin(&self, id: &str) -> Job<'_> {
        let number = {
            let mut next = lock(&self.next_job);
            *next += 1;
            *next
        };
        let token = CancelToken::new();
        lock(&self.jobs).insert(number, (id.to_owned(), token.clone()));
        Job { state: self, number, token }
    }

    pub fn cancel(&self, id: &str) {
        for (name, token) in lock(&self.jobs).values() {
            if name == id {
                token.cancel();
            }
        }
    }

    /// Stops everything and waits for FFmpeg to end and temporary files to go.
    pub fn shut_down(&self) {
        for (_, token) in lock(&self.jobs).values() {
            token.cancel();
        }
        let started = Instant::now();
        while !lock(&self.jobs).is_empty() && started.elapsed() < Duration::from_secs(4) {
            thread::sleep(Duration::from_millis(20));
        }
        self.clear_cache();
    }

    fn clear_cache(&self) {
        lock(&self.previews).clear();
        match fs::remove_dir_all(&self.cache) {
            Err(err) if err.kind() != std::io::ErrorKind::NotFound => {
                log::warn!("could not clear the preview cache: {err}");
            }
            _ => {}
        }
    }

    /// A playable copy of one track of a video.
    pub fn preview(
        &self,
        path: &Path,
        stream_index: u32,
        on_seconds: impl FnMut(f64),
    ) -> Result<Preview> {
        self.cached(path, &format!("track {stream_index}"), "mp3", |audio, cancel| {
            build_preview(&self.tools, path, stream_index, audio, cancel, on_seconds)
        })
    }

    /// A finished file, copied to where the page may play it. With `convert`, it's
    /// a preview instead, for a format the page can't play.
    pub fn result(
        &self,
        path: &Path,
        convert: bool,
        on_seconds: impl FnMut(f64),
    ) -> Result<Preview> {
        let too_big = fs::metadata(path).is_ok_and(|meta| meta.len() > MAX_COPY);
        match path.extension().and_then(|ext| ext.to_str()) {
            Some(ext) if !convert && !too_big => self.cached(path, "copy", ext, |audio, cancel| {
                copy_for_playback(&self.tools, path, audio, cancel, on_seconds)
            }),
            // The only stream in a finished file is its audio.
            _ => self.preview(path, 0, on_seconds),
        }
    }

    /// Makes a file in the cache, or finds the one made earlier from the same source.
    fn cached(
        &self,
        path: &Path,
        kind: &str,
        extension: &str,
        make: impl FnOnce(&Path, &CancelToken) -> Result<Preview>,
    ) -> Result<Preview> {
        // Only one sound is open at a time, so a new one replaces the last.
        self.cancel(PREVIEW_JOB);
        let mut hasher = DefaultHasher::new();
        (path, kind).hash(&mut hasher);
        if let Ok(meta) = fs::metadata(path) {
            (meta.len(), meta.modified().ok()).hash(&mut hasher);
        }
        let key = hasher.finish();
        if let Some(ready) = lock(&self.previews).get(&key).filter(|p| p.audio.exists()) {
            return Ok(ready.clone());
        }
        let job = self.begin(PREVIEW_JOB);
        if let Err(err) = fs::create_dir_all(&self.cache) {
            log::warn!("could not create the preview cache: {err}");
        }
        // The job number keeps a replaced preview from sharing a file with its successor.
        let audio = self.cache.join(format!("{key:016x}-{}.{extension}", job.number));
        let preview = make(&audio, job.token())?;
        lock(&self.previews).insert(key, preview.clone());
        Ok(preview)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> AppState {
        let tools = Tools { ffmpeg: "ffmpeg".into(), ffprobe: "ffprobe".into() };
        AppState::new(tools, std::env::temp_dir().join("unreel-test-never-made"), Vec::new())
    }

    #[test]
    fn cancelling_reaches_only_the_named_job() {
        let state = state();
        let (a, b) = (state.begin("a"), state.begin("b"));
        state.cancel("a");
        assert!(a.token().is_cancelled() && !b.token().is_cancelled());
    }

    #[test]
    fn an_old_job_ending_does_not_forget_its_replacement() {
        let state = state();
        let old = state.begin("same");
        let new = state.begin("same");
        drop(old);
        state.cancel("same");
        assert!(new.token().is_cancelled());
    }

    #[test]
    fn shutting_down_waits_for_jobs() {
        let state = state();
        thread::scope(|scope| {
            let job = state.begin("slow");
            scope.spawn(move || {
                while !job.token().is_cancelled() {
                    thread::sleep(Duration::from_millis(5));
                }
                thread::sleep(Duration::from_millis(100));
            });
            state.shut_down();
            assert!(lock(&state.jobs).is_empty());
        });
    }
}
