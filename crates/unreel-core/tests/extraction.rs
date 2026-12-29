//! Runs the real FFmpeg on real files, all generated here.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use unreel_core::*;

const SECONDS: f64 = 4.0;

fn tools() -> Tools {
    let dir = std::env::var_os("UNREEL_FFMPEG_DIR").map_or_else(
        || Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/binaries"),
        PathBuf::from,
    );
    let find = |name: &str| {
        fs::read_dir(&dir)
            .expect("run `npm run ffmpeg` first")
            .flatten()
            .map(|entry| entry.path())
            .find(|p| p.file_name().unwrap().to_string_lossy().starts_with(name))
            .expect("run `npm run ffmpeg` first")
    };
    Tools { ffmpeg: find("ffmpeg-"), ffprobe: find("ffprobe-") }
}

fn run(program: &Path, args: &[&str], dir: &Path) -> Output {
    let out = Command::new(program).args(args).current_dir(dir).output().unwrap();
    assert!(out.status.success(), "{args:?}\n{}", String::from_utf8_lossy(&out.stderr));
    out
}

/// Every sample, made once and shared by all the tests. They stay in one folder
/// under `target`, which the next run replaces, so they can't pile up.
fn samples() -> &'static Path {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("samples");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.as_path();
        let make = |name: &str, codecs: &[&str]| {
            let mut args = vec!["-v", "error", "-y", "-f", "lavfi", "-i"];
            args.push("testsrc=size=160x90:rate=10:duration=4");
            args.extend(["-f", "lavfi", "-i"]);
            args.push("sine=frequency=440:sample_rate=48000:duration=4");
            args.extend(["-c:v", "mpeg4", "-ac", "2"]);
            args.extend(codecs);
            let name = format!("./{name}");
            args.push(&name);
            run(&tools().ffmpeg, &args, path);
        };
        make("aac.mp4", &["-c:a", "aac", "-movflags", "+faststart"]);
        make("aac.m4v", &["-c:a", "aac"]);
        make("aac.ts", &["-c:v", "mpeg2video", "-r", "25", "-c:a", "aac"]);
        make("mp3.avi", &["-c:a", "libmp3lame"]);
        make("mp3.flv", &["-c:v", "flv", "-c:a", "libmp3lame", "-ar", "44100"]);
        make("opus.webm", &["-c:v", "libvpx", "-c:a", "libopus"]);
        make("vorbis.mkv", &["-c:a", "libvorbis"]);
        make("flac.mkv", &["-c:a", "flac"]);
        make("ac3.mkv", &["-c:a", "ac3"]);
        make("pcm16.mov", &["-c:a", "pcm_s16le"]);
        make("pcm24be.mov", &["-c:a", "pcm_s24be"]);
        make("wma.wmv", &["-c:v", "wmv2", "-c:a", "wmav2"]);
        make("mp2.mpg", &["-c:v", "mpeg2video", "-r", "25", "-c:a", "mp2"]);
        make("surround.mkv", &["-c:a", "flac", "-ac", "6", "-ar", "96000"]);
        make("my film 🎬 'final' & 100% (v2).mp4", &["-c:a", "aac"]);
        make("-dash.mp4", &["-c:a", "aac"]);
        make("silent.mp4", &["-an"]);

        let sine = |hz: u32| format!("sine=frequency={hz}:sample_rate=48000:duration=4");
        let (a, b, c) = (sine(300), sine(600), sine(900));
        let video = "testsrc=size=160x90:rate=10:duration=4";
        #[rustfmt::skip]
        run(&tools().ffmpeg, &[
            "-v", "error", "-y", "-f", "lavfi", "-i", video, "-f", "lavfi", "-i", &a,
            "-f", "lavfi", "-i", &b, "-f", "lavfi", "-i", &c,
            "-map", "0", "-map", "1", "-map", "2", "-map", "3", "-c:v", "mpeg4",
            "-c:a:0", "aac", "-c:a:1", "libmp3lame", "-c:a:2", "libopus",
            "-metadata:s:a:0", "language=eng", "-metadata:s:a:0", "title=Main",
            "-metadata:s:a:1", "language=fre", "-metadata:s:a:2", "title=Commentary",
            "multi.mkv",
        ], path);

        let noise: Vec<u8> =
            (0..60_000_u32).map(|n| (n.wrapping_mul(2_654_435_761) >> 24) as u8).collect();
        fs::write(path.join("corrupt.mp4"), noise).unwrap();
        fs::write(path.join("empty.mp4"), b"").unwrap();
        let whole = fs::read(path.join("aac.mp4")).unwrap();
        fs::write(path.join("cut-short.mp4"), &whole[..whole.len() / 2]).unwrap();

        // Just over an hour, made by repeating the four-second file without encoding.
        #[rustfmt::skip]
        run(&tools().ffmpeg, &[
            "-v", "error", "-y", "-stream_loop", "949", "-i", "aac.mp4", "-c", "copy", "hour.mp4",
        ], path);
        dir
    })
}

fn request(source: &Path, out: &Path, format: OutputFormat) -> ExtractRequest {
    ExtractRequest {
        source: source.to_path_buf(),
        // The first audio track, or a guess for files that can't be read.
        stream_index: probe(&tools(), source)
            .ok()
            .and_then(|i| Some(i.tracks.first()?.stream_index))
            .unwrap_or(1),
        destination: Destination::Folder(out.to_path_buf()),
        format,
        sample_rate: None,
        trim: None,
        normalize: false,
        soften: false,
    }
}

fn cut(start: f64, end: f64) -> Trim {
    Trim { start, end, to_end: false }
}

fn go(request: &ExtractRequest) -> Result<Extracted> {
    extract(&tools(), request, &CancelToken::new(), |_| {})
}

fn codec_of(path: &Path) -> (String, u32, f64) {
    let info = probe(&tools(), path).unwrap();
    assert_eq!(info.tracks.len(), 1, "one audio track in {}", path.display());
    (info.tracks[0].codec.clone(), info.tracks[0].sample_rate, info.duration)
}

fn names_in(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

fn packet_hashes(path: &Path, stream: u32) -> Vec<String> {
    let stream = stream.to_string();
    #[rustfmt::skip]
    let out = run(&tools().ffprobe, &[
        "-v", "error", "-select_streams", &stream, "-show_packets", "-show_data_hash", "sha256",
        "-show_entries", "packet=data_hash", "-of", "csv=p=0", path.to_str().unwrap(),
    ], samples());
    // Side data, such as how much padding to skip, can follow the hash. It isn't
    // part of the packet, and each container has its own way to store it.
    let text = String::from_utf8(out.stdout).unwrap();
    text.lines()
        .filter_map(|l| l.split(',').next())
        .filter(|h| h.starts_with("SHA"))
        .map(str::to_owned)
        .collect()
}

/// A hash of the decoded sound, for when packets are laid out differently.
fn sound_hash(path: &Path, stream: u32, codec: &str) -> String {
    let map = format!("0:{stream}");
    #[rustfmt::skip]
    let out = run(&tools().ffmpeg, &[
        "-v", "error", "-i", path.to_str().unwrap(), "-map", &map, "-c:a", codec,
        "-f", "hash", "-hash", "sha256", "-",
    ], samples());
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn original_picks_the_right_file_type_for_every_source() {
    let out = tempfile::tempdir().unwrap();
    for (name, codec, ext) in [
        ("aac.mp4", "aac", "m4a"),
        ("aac.m4v", "aac", "m4a"),
        ("aac.ts", "aac", "m4a"),
        ("mp3.avi", "mp3", "mp3"),
        ("mp3.flv", "mp3", "mp3"),
        ("opus.webm", "opus", "opus"),
        ("vorbis.mkv", "vorbis", "ogg"),
        ("flac.mkv", "flac", "flac"),
        ("pcm16.mov", "pcm_s16le", "wav"),
        ("pcm24be.mov", "pcm_s24le", "wav"),
        ("ac3.mkv", "ac3", "mka"),
        ("wma.wmv", "wmav2", "mka"),
        ("mp2.mpg", "mp2", "mka"),
    ] {
        let done = go(&request(&samples().join(name), out.path(), OutputFormat::Original))
            .unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(done.path.extension().unwrap(), ext, "{name}");
        let (got, _, seconds) = codec_of(&done.path);
        assert_eq!(got, codec, "{name}");
        assert!((seconds - SECONDS).abs() < 0.2, "{name} lasts {seconds}");
        assert_eq!(done.warning, None, "{name}");
    }
}

#[test]
fn original_is_lossless_packet_for_packet() {
    let out = tempfile::tempdir().unwrap();
    for name in ["aac.mp4", "mp3.avi", "opus.webm", "vorbis.mkv", "flac.mkv", "ac3.mkv", "wma.wmv"]
    {
        let source = samples().join(name);
        let done = go(&request(&source, out.path(), OutputFormat::Original)).unwrap();
        let before = packet_hashes(&source, 1);
        assert!(before.len() > 10, "{name} has {} packets", before.len());
        assert_eq!(before, packet_hashes(&done.path, 0), "{name}");
    }
}

#[test]
fn original_is_lossless_where_the_container_reshapes_packets() {
    let out = tempfile::tempdir().unwrap();
    // WAV regroups PCM samples, and MPEG-TS wraps each AAC packet in a header.
    for (name, codec) in
        [("pcm16.mov", "pcm_s16le"), ("pcm24be.mov", "pcm_s24le"), ("aac.ts", "pcm_f32le")]
    {
        let source = samples().join(name);
        let done = go(&request(&source, out.path(), OutputFormat::Original)).unwrap();
        assert_eq!(sound_hash(&source, 1, codec), sound_hash(&done.path, 0, codec), "{name}");
    }
}

#[test]
fn every_encoded_format_works() {
    let out = tempfile::tempdir().unwrap();
    let mp3 = |bitrate| OutputFormat::Mp3 { bitrate };
    let m4a = |bitrate| OutputFormat::M4a { bitrate };
    let wav = |depth| OutputFormat::Wav { depth };
    for (format, codec, kbps) in [
        (wav(WavDepth::Int16), "pcm_s16le", None),
        (wav(WavDepth::Int24), "pcm_s24le", None),
        (wav(WavDepth::Float32), "pcm_f32le", None),
        (OutputFormat::Flac, "flac", None),
        (mp3(Mp3Bitrate::K128), "mp3", Some(128)),
        (mp3(Mp3Bitrate::K192), "mp3", Some(192)),
        (mp3(Mp3Bitrate::K256), "mp3", Some(256)),
        (mp3(Mp3Bitrate::K320), "mp3", Some(320)),
        (m4a(AacBitrate::K128), "aac", None),
        (m4a(AacBitrate::K192), "aac", None),
        (m4a(AacBitrate::K256), "aac", None),
    ] {
        let done = go(&request(&samples().join("opus.webm"), out.path(), format)).unwrap();
        let (got, rate, seconds) = codec_of(&done.path);
        assert_eq!((got.as_str(), rate), (codec, 48_000), "{format:?}");
        assert!((seconds - SECONDS).abs() < 0.1, "{format:?} lasts {seconds}");
        if let Some(kbps) = kbps {
            let bits = probe(&tools(), &done.path).unwrap().tracks[0].bit_rate.unwrap();
            assert_eq!(bits / 1000, kbps, "{format:?}");
        }
    }
}

#[test]
fn sample_rate_changes_only_when_asked_or_needed() {
    let out = tempfile::tempdir().unwrap();
    let source = samples().join("surround.mkv");
    let rate = |format, sample_rate| {
        let done = go(&ExtractRequest { sample_rate, ..request(&source, out.path(), format) });
        codec_of(&done.unwrap().path).1
    };
    assert_eq!(rate(OutputFormat::Flac, None), 96_000);
    assert_eq!(rate(OutputFormat::Flac, Some(44_100)), 44_100);
    assert_eq!(rate(OutputFormat::Wav { depth: WavDepth::Int24 }, Some(48_000)), 48_000);
    assert_eq!(rate(OutputFormat::Mp3 { bitrate: Mp3Bitrate::K320 }, None), 48_000);
    assert_eq!(rate(OutputFormat::M4a { bitrate: AacBitrate::K256 }, None), 96_000);
}

#[test]
fn several_tracks_are_listed_and_exported_separately() {
    let out = tempfile::tempdir().unwrap();
    let source = samples().join("multi.mkv");
    let info = probe(&tools(), &source).unwrap();
    let summary: Vec<_> = info
        .tracks
        .iter()
        .map(|t| (t.number, t.codec.as_str(), t.language.as_deref(), t.title.as_deref()))
        .collect();
    assert_eq!(
        summary,
        [
            (1, "aac", Some("eng"), Some("Main")),
            (2, "mp3", Some("fre"), None),
            (3, "opus", None, Some("Commentary")),
        ]
    );
    for track in &info.tracks {
        let done = go(&ExtractRequest {
            stream_index: track.stream_index,
            ..request(&source, out.path(), OutputFormat::Original)
        })
        .unwrap();
        let before = packet_hashes(&source, track.stream_index);
        assert_eq!(before, packet_hashes(&done.path, 0), "track {}", track.number);
    }
    assert_eq!(
        names_in(out.path()),
        ["multi (Track 1, eng).m4a", "multi (Track 2, fre).mp3", "multi (Track 3).opus"]
    );
}

#[test]
fn awkward_names_work_and_the_source_is_untouched() {
    for name in ["my film 🎬 'final' & 100% (v2).mp4", "-dash.mp4"] {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path().join("a folder é 音 $HOME; rm");
        fs::create_dir(&folder).unwrap();
        let source = folder.join(name);
        fs::copy(samples().join(name), &source).unwrap();
        let before =
            (fs::read(&source).unwrap(), fs::metadata(&source).unwrap().modified().unwrap());

        let mut beside = request(&source, &folder, OutputFormat::Original);
        beside.destination = Destination::BesideSource;
        let done = go(&beside).unwrap();

        assert_eq!(done.path, source.with_extension("m4a"));
        assert_eq!(names_in(&folder).len(), 2, "only the source and the output");
        let after =
            (fs::read(&source).unwrap(), fs::metadata(&source).unwrap().modified().unwrap());
        assert!(before == after, "{name} changed");
    }
}

#[test]
fn existing_files_are_never_replaced() {
    let out = tempfile::tempdir().unwrap();
    let mine = out.path().join("aac.m4a");
    fs::write(&mine, "mine").unwrap();
    let request = request(&samples().join("aac.mp4"), out.path(), OutputFormat::Original);
    // Four at once, so they compete for the same names.
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| go(&request).unwrap());
        }
    });
    assert_eq!(
        names_in(out.path()),
        ["aac (2).m4a", "aac (3).m4a", "aac (4).m4a", "aac (5).m4a", "aac.m4a"]
    );
    assert_eq!(fs::read_to_string(mine).unwrap(), "mine");
}

#[test]
fn failures_are_explained_and_leave_nothing_behind() {
    let out = tempfile::tempdir().unwrap();
    for (name, code) in [
        ("silent.mp4", "no_audio"),
        ("corrupt.mp4", "corrupt"),
        ("empty.mp4", "corrupt"),
        ("not here.mp4", "file_missing"),
    ] {
        let err =
            go(&request(&samples().join(name), out.path(), OutputFormat::Original)).unwrap_err();
        assert_eq!(err.code(), code, "{name}: {err}");
    }
    let gone = out.path().join("no such folder");
    let err = go(&request(&samples().join("aac.mp4"), &gone, OutputFormat::Original)).unwrap_err();
    assert_eq!(err.code(), "file_missing");
    assert!(names_in(out.path()).is_empty());
}

#[test]
fn a_file_cut_short_is_saved_with_a_warning() {
    let out = tempfile::tempdir().unwrap();
    let source = samples().join("cut-short.mp4");
    let done = go(&request(&source, out.path(), OutputFormat::Original)).unwrap();
    assert!(done.duration < SECONDS - 0.5, "lasts {}", done.duration);
    assert!(done.warning.is_some());
}

#[test]
fn trimming_a_copy_keeps_whole_packets_near_the_cut() {
    let out = tempfile::tempdir().unwrap();
    for name in ["aac.mp4", "opus.webm", "mp3.avi"] {
        let source = samples().join(name);
        let done = go(&ExtractRequest {
            trim: Some(cut(1.0, 3.0)),
            ..request(&source, out.path(), OutputFormat::Original)
        })
        .unwrap();
        let (all, some) = (packet_hashes(&source, 1), packet_hashes(&done.path, 0));
        assert!(all.windows(some.len()).any(|w| w == some), "{name}: packets are unchanged");
        assert!((done.duration - 2.0).abs() < 0.1, "{name} lasts {}", done.duration);
    }
}

#[test]
fn trimming_an_encode_is_exact() {
    let out = tempfile::tempdir().unwrap();
    let done = go(&ExtractRequest {
        trim: Some(cut(1.25, 2.75)),
        ..request(
            &samples().join("aac.mp4"),
            out.path(),
            OutputFormat::Wav { depth: WavDepth::Int16 },
        )
    })
    .unwrap();
    assert!((done.duration - 1.5).abs() < 0.001, "lasts {}", done.duration);
}

/// The loudest sample in each millisecond, from 0 to 1.
fn loudness_by_ms(path: &Path) -> Vec<f32> {
    #[rustfmt::skip]
    let out = run(&tools().ffmpeg, &[
        "-v", "error", "-i", path.to_str().unwrap(), "-ac", "1", "-ar", "48000",
        "-c:a", "pcm_f32le", "-f", "f32le", "-",
    ], samples());
    let samples: Vec<f32> =
        out.stdout.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b).abs()).collect();
    samples.chunks(48).map(|ms| ms.iter().copied().fold(0.0, f32::max)).collect()
}

/// A steady tone, so any change in level is a fade.
fn tone(dir: &Path) -> PathBuf {
    let path = dir.join("tone.mkv");
    #[rustfmt::skip]
    run(&tools().ffmpeg, &[
        "-v", "error", "-y", "-f", "lavfi", "-i", "color=size=64x64:rate=10:duration=5",
        "-f", "lavfi", "-i", "sine=frequency=2000:sample_rate=48000:duration=4",
        "-c:v", "mpeg4", "-c:a", "pcm_s16le", path.to_str().unwrap(),
    ], dir);
    path
}

#[test]
fn softening_fades_only_the_edges_that_were_cut() {
    let out = tempfile::tempdir().unwrap();
    let source = tone(out.path());
    // The sound is 4 seconds long, and the picture 5.
    for (trim, starts_soft, ends_soft) in [
        (Some(cut(1.0, 2.0)), true, true),
        (Some(cut(0.0, 2.0)), false, true),
        (Some(Trim { start: 1.0, end: 4.0, to_end: true }), true, false),
        (None, false, false),
    ] {
        for soften in [true, false] {
            let format = OutputFormat::Wav { depth: WavDepth::Float32 };
            let request = ExtractRequest { trim, soften, ..request(&source, out.path(), format) };
            let done = go(&request).unwrap();
            let levels = loudness_by_ms(&done.path);
            let full = levels[levels.len() / 2];
            let soft = |ms: f32| ms < full * 0.2;
            let about = format!("{trim:?}, soften {soften}");
            assert_eq!(soft(levels[0]), soften && starts_soft, "start of {about}");
            assert_eq!(soft(levels[levels.len() - 1]), soften && ends_soft, "end of {about}");
            // Everything between the fades is as loud as it was.
            assert!(levels[10..levels.len() - 10].iter().all(|ms| *ms > full * 0.95), "{about}");
        }
    }
}

#[test]
fn softening_a_very_short_clip_still_leaves_sound_in_it() {
    let out = tempfile::tempdir().unwrap();
    let source = tone(out.path());
    let done = go(&ExtractRequest {
        trim: Some(cut(1.0, 1.012)),
        soften: true,
        ..request(&source, out.path(), OutputFormat::Wav { depth: WavDepth::Float32 })
    })
    .unwrap();
    let levels = loudness_by_ms(&done.path);
    assert_eq!(levels.len(), 12);
    let loudest = levels.iter().copied().fold(0.0, f32::max);
    assert!(loudest > 0.05, "{levels:?}");
    assert!(levels[0] < loudest * 0.4 && levels[11] < loudest * 0.4, "{levels:?}");
}

#[test]
fn softening_comes_after_loudness_and_never_touches_a_copy() {
    let out = tempfile::tempdir().unwrap();
    let source = tone(out.path());
    let request = ExtractRequest {
        trim: Some(cut(0.5, 3.5)),
        normalize: true,
        soften: true,
        ..request(&source, out.path(), OutputFormat::Wav { depth: WavDepth::Float32 })
    };
    let levels = loudness_by_ms(&go(&request).unwrap().path);
    let full = levels[levels.len() / 2];
    assert!(levels[0] < full * 0.2 && levels[levels.len() - 1] < full * 0.2);

    let copy = ExtractRequest { format: OutputFormat::Original, normalize: false, ..request };
    assert_eq!(go(&copy).unwrap_err().code(), "invalid_options");
}

#[test]
fn doing_it_again_with_other_settings_keeps_the_earlier_file() {
    let out = tempfile::tempdir().unwrap();
    let source = samples().join("aac.mp4");
    let mp3 = |bitrate| request(&source, out.path(), OutputFormat::Mp3 { bitrate });
    let first = go(&mp3(Mp3Bitrate::K128)).unwrap().path;
    let before = fs::read(&first).unwrap();
    let second = go(&mp3(Mp3Bitrate::K320)).unwrap().path;
    assert_eq!(names_in(out.path()), ["aac (2).mp3", "aac.mp3"]);
    assert_ne!(first, second);
    assert!(fs::read(&first).unwrap() == before);
}

#[test]
fn normalizing_reaches_the_target_loudness() {
    let out = tempfile::tempdir().unwrap();
    let mut stages = Vec::new();
    let request = ExtractRequest {
        normalize: true,
        ..request(
            &samples().join("flac.mkv"),
            out.path(),
            OutputFormat::Wav { depth: WavDepth::Int24 },
        )
    };
    let done = extract(&tools(), &request, &CancelToken::new(), |p| stages.push(p.stage)).unwrap();
    assert!(stages.contains(&Stage::Measuring) && stages.contains(&Stage::Extracting));
    assert_eq!(codec_of(&done.path).1, 48_000, "loudnorm must not leave it at 192 kHz");

    #[rustfmt::skip]
    let out = run(&tools().ffmpeg, &[
        "-hide_banner", "-i", done.path.to_str().unwrap(), "-af", "ebur128", "-f", "null", "-",
    ], samples());
    let log = String::from_utf8_lossy(&out.stderr).into_owned();
    let summary = &log[log.rfind("Integrated loudness:").unwrap()..];
    let lufs: f64 =
        summary.split("I:").nth(1).unwrap().split_whitespace().next().unwrap().parse().unwrap();
    assert!((lufs + 16.0).abs() < 1.0, "measured {lufs} LUFS");

    let original = ExtractRequest { format: OutputFormat::Original, ..request };
    assert_eq!(go(&original).unwrap_err().code(), "invalid_options");
}

#[test]
fn over_an_hour_works_and_progress_only_moves_forward() {
    let out = tempfile::tempdir().unwrap();
    let source = samples().join("hour.mp4");
    let length = probe(&tools(), &source).unwrap().duration;
    assert!(length > 3600.0);
    let done = go(&request(&source, out.path(), OutputFormat::Original)).unwrap();
    assert!((done.duration - length).abs() < 0.2, "lasts {}", done.duration);

    let mut seen = Vec::new();
    let mp3 = OutputFormat::Mp3 { bitrate: Mp3Bitrate::K128 };
    let mp3 = request(&source, out.path(), mp3);
    extract(&tools(), &mp3, &CancelToken::new(), |p| seen.extend(p.fraction)).unwrap();
    assert!(seen.len() > 5, "{} updates", seen.len());
    assert!(seen.is_sorted() && seen.last() == Some(&1.0), "{seen:?}");
}

/// Cancels an hour-long job as soon as `stage` is under way.
fn cancel_during(stage: Stage, normalize: bool) {
    let out = tempfile::tempdir().unwrap();
    let cancel = CancelToken::new();
    let request = ExtractRequest {
        normalize,
        ..request(&samples().join("hour.mp4"), out.path(), OutputFormat::Flac)
    };
    let mut cancelled_at = None;
    let result = extract(&tools(), &request, &cancel, |p| {
        if p.stage == stage && p.fraction > Some(0.001) && cancelled_at.is_none() {
            let temporary = if stage == Stage::Extracting { 1 } else { 0 };
            assert_eq!(names_in(out.path()).len(), temporary);
            cancelled_at = Some(Instant::now());
            cancel.cancel();
        }
    });
    let took = cancelled_at.unwrap().elapsed();
    assert_eq!(result.unwrap_err().code(), "cancelled");
    assert!(took < Duration::from_secs(1), "took {took:?}");
    assert!(names_in(out.path()).is_empty(), "{:?}", names_in(out.path()));
}

#[test]
fn cancelling_an_extraction_stops_quickly_and_cleans_up() {
    cancel_during(Stage::Extracting, false);
}

#[test]
fn cancelling_a_loudness_pass_stops_quickly() {
    cancel_during(Stage::Measuring, true);
}

#[test]
fn a_folder_that_cannot_be_written_to_is_explained() {
    let out = tempfile::tempdir().unwrap();
    let folder = out.path().join("locked");
    fs::create_dir(&folder).unwrap();
    #[cfg(windows)]
    let lock = |change: &str| {
        // "Everyone" by its fixed ID, so this works in any language of Windows.
        let rule = if change == "/deny" { "*S-1-1-0:(WD,AD)" } else { "*S-1-1-0" };
        run(Path::new("icacls"), &[folder.to_str().unwrap(), change, rule], out.path());
    };
    #[cfg(unix)]
    let lock = |change: &str| {
        use std::os::unix::fs::PermissionsExt;
        let mode = if change == "/deny" { 0o555 } else { 0o755 };
        fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();
    };
    lock("/deny");
    let result = go(&request(&samples().join("aac.mp4"), &folder, OutputFormat::Original));
    lock("/remove:d");
    let err = result.unwrap_err();
    assert_eq!(err.code(), "permission_denied", "{err}");
    assert!(err.to_string().contains("locked"), "{err}");
}

#[test]
fn previews_match_the_video_timeline() {
    let out = tempfile::tempdir().unwrap();
    let audio = out.path().join("preview.mp3");
    let source = samples().join("hour.mp4");
    let length = probe(&tools(), &source).unwrap().duration;
    let started = Instant::now();
    let preview = build_preview(&tools(), &source, 1, &audio, &CancelToken::new(), |_| {}).unwrap();
    println!("preview of an hour took {:?}", started.elapsed());
    assert!((preview.duration - length).abs() < 0.2, "lasts {}", preview.duration);
    assert_eq!(preview.peaks.len(), 48_000);
    assert!(preview.peaks.iter().all(|p| (0.0..=1.0).contains(p)));
    assert!(preview.peaks.iter().any(|p| *p > 0.05));
    let made = probe(&tools(), &audio).unwrap();
    assert_eq!((made.tracks[0].codec.as_str(), made.tracks[0].sample_rate), ("mp3", 48_000));
    assert_eq!(made.tracks[0].bit_rate, Some(256_000));

    let small = overview_peaks(&tools(), &audio, 120, &CancelToken::new()).unwrap();
    assert_eq!(small.len(), 120);
}

#[test]
fn a_finished_file_is_copied_as_it_is_for_playback() {
    let out = tempfile::tempdir().unwrap();
    let format = OutputFormat::Wav { depth: WavDepth::Int24 };
    let done = go(&request(&samples().join("aac.mp4"), out.path(), format)).unwrap();
    let copy = out.path().join("copy.wav");
    let token = CancelToken::new();
    let sound = copy_for_playback(&tools(), &done.path, &copy, &token, |_| {}).unwrap();
    assert!(fs::read(&done.path).unwrap() == fs::read(&copy).unwrap());
    assert!((sound.duration - done.duration).abs() < 0.01 && !sound.peaks.is_empty());

    fs::remove_file(&copy).unwrap();
    fs::remove_file(&done.path).unwrap();
    let gone = copy_for_playback(&tools(), &done.path, &copy, &token, |_| {}).unwrap_err();
    assert_eq!(gone.code(), "file_missing");
    assert!(!copy.exists());
}

#[test]
fn folders_are_searched_for_videos() {
    let root = tempfile::tempdir().unwrap();
    fs::create_dir_all(root.path().join("b/c")).unwrap();
    for name in ["a.MP4", "notes.txt", "b/x.mkv", "b/c/y.ts", "b/c/song.mp3"] {
        fs::write(root.path().join(name), "").unwrap();
    }
    let names: Vec<_> = find_videos(root.path())
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, ["a.MP4", "y.ts", "x.mkv"]);
}
