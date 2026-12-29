//! Pulls the audio out of video files with FFmpeg.
//!
//! This crate knows nothing about Tauri or any interface. Give it the paths to
//! an `ffmpeg` and an `ffprobe` binary and it can probe files, extract audio and
//! build waveform previews. Every call blocks, so run them off your main thread.

mod error;
mod extract;
mod format;
mod naming;
mod preview;
mod probe;
mod process;

pub use error::{Error, Result};
pub use extract::{Destination, ExtractRequest, Extracted, Progress, Stage, Trim, extract};
pub use format::{AacBitrate, Mp3Bitrate, OutputFormat, WavDepth};
pub use naming::{VIDEO_EXTENSIONS, find_videos, is_video_path};
pub use preview::{Preview, build_preview, copy_for_playback, overview_peaks};
pub use probe::{AudioTrack, MediaInfo, probe};
pub use process::{CancelToken, Tools};
