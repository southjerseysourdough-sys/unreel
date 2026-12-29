//! Moves videos to the Recycle Bin, or the Trash on macOS, where they can be put back.
//! A video that can't go there is left alone. Nothing here deletes for good.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// A video the user is done with, and the audio that was saved from it.
#[derive(Deserialize)]
pub struct Unwanted {
    pub video: PathBuf,
    pub audio: Vec<PathBuf>,
}

/// What became of a video.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Deleted,
    /// It's gone, but the system didn't say it can be brought back.
    Erased,
    /// It's still there, most likely because another app has it open.
    Kept,
    /// It's still there, because it could only be deleted for good.
    NoBin,
    /// It wasn't where it used to be.
    Missing,
    /// The saved audio is gone, so the video may be the only copy.
    AudioMissing,
}

/// Where the system says a file went.
#[derive(Debug, PartialEq, Eq)]
pub enum Moved {
    ToBin,
    Nowhere,
}

/// Why a video couldn't be moved away.
#[derive(Debug)]
pub enum Refused {
    /// It could only be deleted for good, which Unreel never does.
    NoBin,
    Failed(String),
}

/// Says why a video shouldn't be touched, if there is a reason.
fn refusal(unwanted: &Unwanted) -> Option<Outcome> {
    let saved = |path: &PathBuf| {
        *path != unwanted.video
            && path.metadata().is_ok_and(|meta| meta.is_file() && meta.len() > 0)
    };
    if !unwanted.video.is_file() {
        Some(Outcome::Missing)
    } else if !unreel_core::is_video_path(&unwanted.video) {
        Some(Outcome::Kept)
    } else if unwanted.audio.is_empty() || !unwanted.audio.iter().all(saved) {
        Some(Outcome::AudioMissing)
    } else {
        None
    }
}

/// Moves videos away with `recycle`. A video only counts as deleted once it's really gone.
pub fn discard(
    list: &[Unwanted],
    recycle: impl Fn(&Path) -> Result<Moved, Refused>,
) -> Vec<Outcome> {
    let one = |unwanted: &Unwanted| {
        if let Some(refusal) = refusal(unwanted) {
            return refusal;
        }
        let result = recycle(&unwanted.video);
        let gone = matches!(unwanted.video.try_exists(), Ok(false));
        match result {
            Ok(Moved::Nowhere) if gone => Outcome::Erased,
            _ if gone => Outcome::Deleted,
            Err(Refused::NoBin) => Outcome::NoBin,
            Err(Refused::Failed(err)) => {
                log::warn!("could not delete a video: {err}");
                Outcome::Kept
            }
            Ok(_) => Outcome::Kept,
        }
    };
    list.iter().map(one).collect()
}

#[cfg(windows)]
pub fn move_to_bin(path: &Path) -> Result<Moved, Refused> {
    // The shell needs a thread set up in its own way, so it doesn't get a shared one.
    std::thread::scope(|scope| {
        scope
            .spawn(|| shell::recycle(path))
            .join()
            .unwrap_or_else(|_| Err(Refused::Failed("the shell thread stopped".into())))
    })
}

#[cfg(windows)]
mod shell {
    use std::cell::Cell;
    use std::path::Path;
    use std::rc::Rc;

    use windows::Win32::Foundation::E_ABORT;
    use windows::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetVolumeNameForVolumeMountPointW, GetVolumePathNameW,
    };
    use windows::Win32::System::Com::{
        CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
    };
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RegGetValueW,
    };
    use windows::Win32::UI::Shell::{
        FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOFX_RECYCLEONDELETE,
        FileOperation, IFileOperation, IFileOperationProgressSink, IFileOperationProgressSink_Impl,
        IShellItem, SHCreateItemFromParsingName, TSF_DELETE_RECYCLE_IF_POSSIBLE,
    };
    use windows::core::{HRESULT, HSTRING, PCWSTR, Ref, Result, implement};

    use super::{Moved, Refused};

    const SETTINGS: &str = r"Software\Microsoft\Windows\CurrentVersion";

    fn setting(root: HKEY, key: &str, name: &str) -> Option<u32> {
        let (mut value, mut size) = (0_u32, 4_u32);
        // SAFETY: `value` is as big as `size` says, and only a number of that size is accepted.
        let found = unsafe {
            RegGetValueW(
                root,
                &HSTRING::from(key),
                &HSTRING::from(name),
                RRF_RT_REG_DWORD,
                None,
                Some((&raw mut value).cast()),
                Some(&mut size),
            )
        };
        found.is_ok().then_some(value)
    }

    /// The biggest file the Recycle Bin takes on a file's drive, in bytes. Windows deletes
    /// anything bigger for good, even while it says that it's recycling it. It fails for a
    /// network folder, which isn't on a drive and has no Recycle Bin.
    fn room(path: &HSTRING) -> Result<u64> {
        let policy = format!(r"{SETTINGS}\Policies\Explorer");
        let off = |root| setting(root, &policy, "NoRecycleFiles").is_some_and(|off| off != 0);
        if off(HKEY_CURRENT_USER) || off(HKEY_LOCAL_MACHINE) {
            return Ok(0);
        }
        let mut root = vec![0; path.len() + 2];
        let mut volume = [0; 64];
        // SAFETY: the buffers are passed with their lengths.
        unsafe {
            GetVolumePathNameW(path, &mut root)?;
            GetVolumeNameForVolumeMountPointW(PCWSTR(root.as_ptr()), &mut volume)?;
        }
        // It looks like \\?\Volume{...}\ and only the part in braces is in the key.
        let volume = String::from_utf16_lossy(&volume);
        let id = volume.find('{').zip(volume.find('}')).map_or("", |(from, to)| &volume[from..=to]);
        let key = format!(r"{SETTINGS}\Explorer\BitBucket\Volume\{id}");
        if setting(HKEY_CURRENT_USER, &key, "NukeOnDelete").is_some_and(|on| on != 0) {
            return Ok(0);
        }
        if let Some(megabytes) = setting(HKEY_CURRENT_USER, &key, "MaxCapacity") {
            return Ok(u64::from(megabytes) * 1_000_000);
        }
        // Not set up yet. Windows starts with a little over a twentieth of the drive.
        let mut total = 0;
        // SAFETY: `root` ends in a zero, and `total` outlives the call.
        unsafe { GetDiskFreeSpaceExW(PCWSTR(root.as_ptr()), None, Some(&mut total), None)? };
        Ok(total / 20)
    }

    pub fn recycle(path: &Path) -> std::result::Result<Moved, Refused> {
        let failed = |err: std::io::Error| Refused::Failed(err.to_string());
        let size = path.metadata().map_err(failed)?.len();
        let path = HSTRING::from(std::path::absolute(path).map_err(failed)?.as_os_str());
        if room(&path).unwrap_or(0) < size {
            return Err(Refused::NoBin);
        }
        let seen = Rc::new(Seen::default());
        match run(&path, &seen) {
            _ if seen.no_bin.get() => Err(Refused::NoBin),
            Err(err) => Err(Refused::Failed(err.to_string())),
            Ok(()) if seen.in_bin.get() => Ok(Moved::ToBin),
            Ok(()) => Ok(Moved::Nowhere),
        }
    }

    struct Com;
    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: only made after COM was set up on this same thread.
            unsafe { CoUninitialize() };
        }
    }

    fn run(path: &HSTRING, seen: &Rc<Seen>) -> Result<()> {
        // SAFETY: plain COM calls on one thread. Every object is dropped before `_com`.
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let _com = Com;
            let guard: IFileOperationProgressSink = Guard { seen: seen.clone() }.into();
            let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
            operation.SetOperationFlags(
                FOF_ALLOWUNDO
                    | FOFX_RECYCLEONDELETE
                    | FOF_NOCONFIRMATION
                    | FOF_NOERRORUI
                    | FOF_SILENT,
            )?;
            let item: IShellItem = SHCreateItemFromParsingName(path, None)?;
            operation.DeleteItem(&item, &guard)?;
            operation.PerformOperations()
        }
    }

    /// What Windows said along the way.
    #[derive(Default)]
    struct Seen {
        no_bin: Cell<bool>,
        in_bin: Cell<bool>,
    }

    /// Windows deletes a file for good, without a word, where there is no Recycle Bin. It
    /// says which way it will go just before each delete, which is the time to stop it.
    #[implement(IFileOperationProgressSink)]
    struct Guard {
        seen: Rc<Seen>,
    }

    type Item<'a> = Ref<'a, IShellItem>;

    impl IFileOperationProgressSink_Impl for Guard_Impl {
        fn PreDeleteItem(&self, flags: u32, _: Item) -> Result<()> {
            if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 {
                self.seen.no_bin.set(true);
                return Err(E_ABORT.into());
            }
            Ok(())
        }
        fn PostDeleteItem(&self, _: u32, _: Item, _: HRESULT, recycled: Item) -> Result<()> {
            self.seen.in_bin.set(recycled.is_some());
            Ok(())
        }

        // The rest is only news.
        fn StartOperations(&self) -> Result<()> {
            Ok(())
        }
        fn FinishOperations(&self, _: HRESULT) -> Result<()> {
            Ok(())
        }
        fn PreRenameItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostRenameItem(&self, _: u32, _: Item, _: &PCWSTR, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn PreMoveItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostMoveItem(
            &self,
            _: u32,
            _: Item,
            _: Item,
            _: &PCWSTR,
            _: HRESULT,
            _: Item,
        ) -> Result<()> {
            Ok(())
        }
        fn PreCopyItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostCopyItem(
            &self,
            _: u32,
            _: Item,
            _: Item,
            _: &PCWSTR,
            _: HRESULT,
            _: Item,
        ) -> Result<()> {
            Ok(())
        }
        fn PreNewItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostNewItem(
            &self,
            _: u32,
            _: Item,
            _: &PCWSTR,
            _: &PCWSTR,
            _: u32,
            _: HRESULT,
            _: Item,
        ) -> Result<()> {
            Ok(())
        }
        fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> {
            Ok(())
        }
        fn ResetTimer(&self) -> Result<()> {
            Ok(())
        }
        fn PauseTimer(&self) -> Result<()> {
            Ok(())
        }
        fn ResumeTimer(&self) -> Result<()> {
            Ok(())
        }
    }
}

#[cfg(target_os = "macos")]
pub fn move_to_bin(path: &Path) -> Result<Moved, Refused> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    // This fails, and never deletes for good, where there is no Trash.
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .map(|()| Moved::ToBin)
        .map_err(|err| Refused::Failed(err.localizedDescription().to_string()))
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::fs;

    use super::*;

    #[test]
    fn a_video_only_goes_when_its_audio_is_safe() -> std::io::Result<()> {
        let folder =
            std::env::temp_dir().join(format!("unreel-test-discard-{}", std::process::id()));
        fs::create_dir_all(&folder)?;
        let file = |name: &str, text: &str| {
            let path = folder.join(name);
            fs::write(&path, text).map(|()| path)
        };
        let saved = file("a.m4a", "audio")?;
        let empty = file("empty.m4a", "")?;
        let entry = |video: PathBuf, audio: &[&PathBuf]| Unwanted {
            video,
            audio: audio.iter().map(|&path| path.clone()).collect(),
        };
        let itself = file("itself.mp4", "video")?;
        let list = [
            entry(file("good.mp4", "video")?, &[&saved]),
            entry(file("locked.mp4", "video")?, &[&saved]),
            entry(file("network.mp4", "video")?, &[&saved]),
            entry(file("lost.mp4", "video")?, &[&saved, &folder.join("nowhere.m4a")]),
            entry(file("hollow.mp4", "video")?, &[&empty]),
            entry(file("nothing.mp4", "video")?, &[]),
            entry(itself.clone(), &[&itself]),
            entry(folder.join("moved.mp4"), &[&saved]),
            entry(file("notes.txt", "text")?, &[&saved]),
        ];
        let asked = RefCell::new(Vec::new());
        let outcomes = discard(&list, |path| {
            asked.borrow_mut().push(path.to_path_buf());
            match path.file_name().and_then(|name| name.to_str()) {
                Some("good.mp4") => fs::remove_file(path)
                    .map(|()| Moved::ToBin)
                    .map_err(|err| Refused::Failed(err.to_string())),
                Some("network.mp4") => Err(Refused::NoBin),
                _ => Err(Refused::Failed("in use".into())),
            }
        });
        use Outcome::{AudioMissing, Deleted, Kept, Missing, NoBin};
        assert_eq!(
            outcomes,
            [
                Deleted,
                Kept,
                NoBin,
                AudioMissing,
                AudioMissing,
                AudioMissing,
                AudioMissing,
                Missing,
                Kept
            ]
        );
        assert!(asked.borrow().iter().eq(list[..3].iter().map(|item| &item.video)));
        fs::remove_dir_all(&folder)
    }

    /// Uses the real Recycle Bin, so it only runs when it's asked to:
    /// `UNREEL_RECYCLE=<file> cargo test -p unreel recycles_a_real_file -- --ignored --nocapture`
    #[test]
    #[ignore = "moves a real file to the Recycle Bin"]
    fn recycles_a_real_file() {
        let path = PathBuf::from(std::env::var_os("UNREEL_RECYCLE").unwrap_or_default());
        let result = move_to_bin(&path);
        eprintln!("{result:?}, still there: {}", path.exists());
    }
}
