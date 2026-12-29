//! Choosing output names and finding videos in folders.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use tempfile::TempPath;

use crate::error::{Error, Result};

pub const VIDEO_EXTENSIONS: [&str; 10] =
    ["mp4", "mov", "mkv", "webm", "avi", "m4v", "wmv", "flv", "mpg", "ts"];

/// Whether the name ends in one of the supported video extensions.
pub fn is_video_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| VIDEO_EXTENSIONS.iter().any(|known| ext.eq_ignore_ascii_case(known)))
}

/// Every supported video under a folder, in name order. Links are not followed,
/// so a loop of links can't trap it. Folders that can't be read are skipped.
pub fn find_videos(folder: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut pending = vec![folder.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            tracing::warn!(dir = %dir.display(), "skipped a folder that can't be read");
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                pending.push(entry.path());
            } else if kind.is_file() && is_video_path(&entry.path()) {
                found.push(entry.path());
            }
        }
    }
    found.sort();
    found
}

/// Moves a finished temporary file to `folder/stem.ext`, or `stem (2).ext` and
/// so on when that name is taken. Never replaces an existing file.
pub(crate) fn save_as_new(
    mut temp: TempPath,
    folder: &Path,
    stem: &str,
    ext: &str,
) -> Result<PathBuf> {
    for number in 1..10_000_u32 {
        let name = match number {
            1 => format!("{stem}.{ext}"),
            n => format!("{stem} ({n}).{ext}"),
        };
        let target = folder.join(name);
        if target.symlink_metadata().is_ok() {
            continue;
        }
        match temp.persist_noclobber(&target) {
            Ok(()) => return Ok(target),
            Err(err) if err.error.kind() == io::ErrorKind::AlreadyExists => temp = err.path,
            Err(err) => {
                // Some drives can't rename without replacing. Claim the name with
                // an empty file first, then move over our own placeholder.
                temp = err.path;
                match fs::File::create_new(&target) {
                    Ok(_) => {
                        return match temp.persist(&target) {
                            Ok(()) => Ok(target),
                            Err(err) => {
                                let _ = fs::remove_file(&target);
                                Err(Error::from_io(err.error, folder))
                            }
                        };
                    }
                    Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                    Err(e) => return Err(Error::from_io(e, folder)),
                }
            }
        }
    }
    Err(Error::InvalidOptions("There are too many files with this name in the folder."))
}
