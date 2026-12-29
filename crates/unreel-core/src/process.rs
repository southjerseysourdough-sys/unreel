//! Starting, watching and stopping FFmpeg and FFprobe.

use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::thread;
use std::time::{Duration, Instant};

use ffmpeg_sidecar::command::FfmpegCommand;
use ffmpeg_sidecar::event::{FfmpegEvent, LogLevel};

use crate::error::{Error, Result};

/// How often a running job looks at its cancel flag.
const POLL: Duration = Duration::from_millis(60);
/// How long to wait for leftover log lines once FFmpeg has exited.
const DRAIN: Duration = Duration::from_secs(3);
/// Only the end of the log matters when explaining a failure.
const LOG_LINES: usize = 400;

/// Where the bundled programs are.
#[derive(Debug, Clone)]
pub struct Tools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
}

/// A flag that stops a job, and its FFmpeg process, from another thread.
#[derive(Debug, Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
    pub(crate) fn check(&self) -> Result<()> {
        if self.is_cancelled() { Err(Error::Cancelled) } else { Ok(()) }
    }
}

/// Kills and reaps the process if a job ends early for any reason.
struct Guard<C: AsMut<Child>>(C);

impl<C: AsMut<Child>> Drop for Guard<C> {
    fn drop(&mut self) {
        let child = self.0.as_mut();
        if !matches!(child.try_wait(), Ok(Some(_))) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

struct Plain(Child);
impl AsMut<Child> for Plain {
    fn as_mut(&mut self) -> &mut Child {
        &mut self.0
    }
}
struct Sidecar(ffmpeg_sidecar::child::FfmpegChild);
impl AsMut<Child> for Sidecar {
    fn as_mut(&mut self) -> &mut Child {
        self.0.as_inner_mut()
    }
}

/// Ties a child process to this one, so Windows ends it even if we crash.
#[cfg(windows)]
fn tie_to_this_process(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use win32job::{ExtendedLimitInfo, Job};

    // Holds the job's handle as a number, and never closes it: Windows closes it
    // when this process ends, which is what ends the children.
    static JOB: OnceLock<Option<Job>> = OnceLock::new();
    let job = JOB.get_or_init(|| {
        let mut limits = ExtendedLimitInfo::new();
        limits.limit_kill_on_job_close();
        Job::create_with_limit_info(&limits)
            .inspect_err(|err| tracing::warn!(%err, "could not create a job object"))
            .ok()
    });
    if let Some(job) = job
        && let Err(err) = job.assign_process(child.as_raw_handle() as isize)
    {
        tracing::warn!(%err, "could not add FFmpeg to the job object");
    }
}

#[cfg(not(windows))]
fn tie_to_this_process(_child: &Child) {}

fn spawn_error(err: std::io::Error, tool: &Path) -> Error {
    if err.kind() == std::io::ErrorKind::NotFound {
        Error::ToolMissing
    } else {
        Error::from_io(err, tool)
    }
}

/// `file:` plus an absolute path. This keeps names that start with a dash, or
/// that look like a URL, from being read as anything other than a file.
pub(crate) fn file_url(path: &Path) -> Result<OsString> {
    let absolute = std::path::absolute(path).map_err(|e| Error::from_io(e, path))?;
    let mut url = OsString::from("file:");
    url.push(absolute);
    Ok(url)
}

/// Starts building an FFmpeg command with the options every run shares.
pub(crate) fn ffmpeg(tools: &Tools) -> FfmpegCommand {
    let mut command = FfmpegCommand::new_with_path(&tools.ffmpeg);
    command.create_no_window();
    command.args(["-y", "-stats_period", "0.2"]);
    command
}

/// Runs FFmpeg to the end, passing each event on. Returns its log.
pub(crate) fn run(
    mut command: FfmpegCommand,
    tools: &Tools,
    cancel: &CancelToken,
    source: &Path,
    output: Option<&Path>,
    mut on_event: impl FnMut(&FfmpegEvent),
) -> Result<Vec<String>> {
    cancel.check()?;
    tracing::debug!(args = ?command.get_args().collect::<Vec<_>>(), "running ffmpeg");
    let child = command.spawn().map_err(|e| spawn_error(e, &tools.ffmpeg))?;
    let mut guard = Guard(Sidecar(child));
    tie_to_this_process(guard.0.as_mut());

    let events = guard.0.0.iter().map_err(|e| Error::Ffmpeg(e.to_string()))?;
    // The iterator blocks, and can block for good if its parser gives up early.
    // Reading it from its own thread lets this one keep watching for cancel.
    let (tx, rx) = sync_channel(64);
    thread::spawn(move || {
        for event in events {
            if tx.send(event).is_err() {
                break;
            }
        }
    });

    let mut log: Vec<String> = Vec::new();
    let mut problems: Vec<String> = Vec::new();
    let mut exited_at: Option<Instant> = None;
    loop {
        cancel.check()?;
        match rx.recv_timeout(POLL) {
            Ok(event) => {
                if let FfmpegEvent::Log(level, line) = &event {
                    if matches!(level, LogLevel::Error | LogLevel::Fatal) {
                        problems.push(line.clone());
                    }
                    if log.len() >= LOG_LINES {
                        log.drain(..LOG_LINES / 2);
                    }
                    log.push(line.clone());
                }
                on_event(&event);
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {
                if exited_at.is_none() && matches!(guard.0.as_mut().try_wait(), Ok(Some(_))) {
                    exited_at = Some(Instant::now());
                }
                if exited_at.is_some_and(|at| at.elapsed() > DRAIN) {
                    break;
                }
            }
        }
    }

    // The log can close slightly before the process does.
    let status = loop {
        cancel.check()?;
        match guard.0.as_mut().try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => thread::sleep(Duration::from_millis(5)),
            Err(e) => return Err(Error::from_io(e, source)),
        }
    };
    if status.success() {
        Ok(log)
    } else {
        tracing::warn!(?status, ?problems, "ffmpeg failed");
        let lines = if problems.is_empty() { &log } else { &problems };
        Err(Error::from_log(lines, source, output))
    }
}

/// Runs FFprobe and returns what it printed.
pub(crate) fn run_ffprobe(tools: &Tools, args: &[OsString], source: &Path) -> Result<Vec<u8>> {
    let mut command = Command::new(&tools.ffprobe);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let child = command.spawn().map_err(|e| spawn_error(e, &tools.ffprobe))?;
    let mut guard = Guard(Plain(child));
    tie_to_this_process(&guard.0.0);

    // Read both pipes at once so neither can fill up and stall FFprobe.
    let stderr = guard.0.0.stderr.take();
    let errors = thread::spawn(move || {
        let mut text = Vec::new();
        if let Some(mut pipe) = stderr {
            let _ = pipe.read_to_end(&mut text);
        }
        String::from_utf8_lossy(&text).into_owned()
    });
    let mut stdout = Vec::new();
    if let Some(mut pipe) = guard.0.0.stdout.take() {
        pipe.read_to_end(&mut stdout).map_err(|e| Error::from_io(e, source))?;
    }
    let status = guard.0.0.wait().map_err(|e| Error::from_io(e, source))?;
    let errors = errors.join().unwrap_or_default();
    if status.success() {
        Ok(stdout)
    } else {
        let lines: Vec<String> = errors.lines().map(str::to_owned).collect();
        Err(Error::from_log(&lines, source, None))
    }
}
