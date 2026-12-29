use std::io;
use std::path::{Path, PathBuf};

pub type Result<T, E = Error> = std::result::Result<T, E>;

/// Everything that can go wrong, worded for the person using the app.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("This video has no audio track.")]
    NoAudio,
    #[error("This file looks damaged or is not a video, so it can't be read.")]
    Corrupt,
    #[error("The audio uses a format that can't be handled here ({0}).")]
    UnsupportedCodec(String),
    #[error("Unreel isn't allowed to use this location: {}", .0.display())]
    PermissionDenied(PathBuf),
    #[error("The disk is full. Free up some space and try again.")]
    DiskFull,
    #[error("This file can't be found. It may have been moved, renamed or deleted.")]
    FileMissing,
    #[error("Cancelled.")]
    Cancelled,
    #[error("The trim end must be after the trim start, and inside the video.")]
    InvalidTrim,
    #[error("{0}")]
    InvalidOptions(&'static str),
    #[error("FFmpeg is missing from this copy of Unreel. Reinstalling should fix it.")]
    ToolMissing,
    #[error("Something went wrong while reading or writing: {0}")]
    Io(io::Error),
    #[error("FFmpeg couldn't finish: {0}")]
    Ffmpeg(String),
}

impl Error {
    /// A stable name for each kind of failure, for code that needs to branch.
    pub fn code(&self) -> &'static str {
        match self {
            Self::NoAudio => "no_audio",
            Self::Corrupt => "corrupt",
            Self::UnsupportedCodec(_) => "unsupported_codec",
            Self::PermissionDenied(_) => "permission_denied",
            Self::DiskFull => "disk_full",
            Self::FileMissing => "file_missing",
            Self::Cancelled => "cancelled",
            Self::InvalidTrim => "invalid_trim",
            Self::InvalidOptions(_) => "invalid_options",
            Self::ToolMissing => "tool_missing",
            Self::Io(_) => "io",
            Self::Ffmpeg(_) => "ffmpeg",
        }
    }

    /// Turns an I/O error into the matching plain message.
    pub(crate) fn from_io(err: io::Error, path: &Path) -> Self {
        match err.kind() {
            io::ErrorKind::NotFound => Self::FileMissing,
            io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => {
                Self::PermissionDenied(path.to_path_buf())
            }
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Self::DiskFull,
            _ => Self::Io(err),
        }
    }

    /// Works out what FFmpeg or FFprobe was complaining about.
    pub(crate) fn from_log(lines: &[String], source: &Path, output: Option<&Path>) -> Self {
        let log = lines.join("\n").to_lowercase();
        let has = |needles: &[&str]| needles.iter().any(|n| log.contains(n));

        if has(&["no space left on device", "disk quota exceeded"]) {
            return Self::DiskFull;
        }
        if has(&["permission denied", "read-only file system"]) {
            let folder = output.and_then(Path::parent);
            let writing = output.is_some() && has(&["error opening output"]);
            let path = if writing { folder.unwrap_or(source) } else { source };
            return Self::PermissionDenied(path.to_path_buf());
        }
        if !source.exists() {
            return Self::FileMissing;
        }
        if has(&["matches no streams", "does not contain any stream"]) {
            return Self::NoAudio;
        }
        if has(&[
            "decoder not found",
            "no decoder for",
            "unknown decoder",
            "decoding requested, but no decoder",
            "could not find tag for codec",
            "not currently supported in container",
            "no wav codec tag found",
            "unsupported codec",
        ]) {
            return Self::UnsupportedCodec("unknown codec".into());
        }
        if has(&[
            "invalid data found",
            "moov atom not found",
            "end of file",
            "ebml header parsing failed",
            "could not find codec parameters",
        ]) {
            return Self::Corrupt;
        }
        let last = lines.iter().rev().find(|l| !l.trim().is_empty());
        Self::Ffmpeg(last.map_or_else(|| "no details were given".into(), |l| l.trim().into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn classify(line: &str) -> &'static str {
        // The manifest always exists, so "missing file" doesn't mask the case.
        let source = Path::new(env!("CARGO_MANIFEST_PATH"));
        let output = Path::new("/out/name.m4a");
        Error::from_log(&[line.to_string()], source, Some(output)).code()
    }

    #[test]
    fn ffmpeg_messages_map_to_plain_errors() {
        assert_eq!(classify("av_interleaved_write_frame(): No space left on device"), "disk_full");
        assert_eq!(classify("Error opening output x.wav: Permission denied"), "permission_denied");
        assert_eq!(classify("[mov] moov atom not found"), "corrupt");
        assert_eq!(classify("Invalid data found when processing input"), "corrupt");
        assert_eq!(classify("Stream map '0:a' matches no streams."), "no_audio");
        assert_eq!(classify("Could not find tag for codec foo in stream #0"), "unsupported_codec");
        assert_eq!(classify("something new"), "ffmpeg");
    }

    #[test]
    fn io_errors_map_to_plain_errors() {
        let path = Path::new("/x");
        let code = |kind: io::ErrorKind| Error::from_io(kind.into(), path).code();
        assert_eq!(code(io::ErrorKind::StorageFull), "disk_full");
        assert_eq!(code(io::ErrorKind::NotFound), "file_missing");
        assert_eq!(code(io::ErrorKind::PermissionDenied), "permission_denied");
    }

    #[test]
    fn output_permission_errors_name_the_folder() {
        let source = Path::new(env!("CARGO_MANIFEST_PATH"));
        let lines = ["Error opening output /out/a.wav: Permission denied".to_string()];
        let err = Error::from_log(&lines, source, Some(Path::new("/out/a.wav")));
        assert!(err.to_string().ends_with("/out"), "{err}");
    }
}
