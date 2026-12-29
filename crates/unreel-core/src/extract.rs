//! Turning one audio track of a video into one audio file.

use std::path::{Path, PathBuf};

use ffmpeg_sidecar::command::FfmpegCommand;
use ffmpeg_sidecar::event::FfmpegEvent;
use ffmpeg_sidecar::ffmpeg_time_duration::FfmpegTimeDuration;
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::format::OutputFormat;
use crate::naming::save_as_new;
use crate::probe::{AudioTrack, probe};
use crate::process::{CancelToken, Tools, ffmpeg, file_url, run};

/// Seconds from the start of the video.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trim {
    pub start: f64,
    pub end: f64,
    /// The end was left alone, so `end` is only where the audio stops by itself.
    pub to_end: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "path", rename_all = "camelCase")]
pub enum Destination {
    BesideSource,
    Folder(PathBuf),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractRequest {
    pub source: PathBuf,
    pub stream_index: u32,
    pub destination: Destination,
    pub format: OutputFormat,
    /// `None` keeps the source's rate.
    pub sample_rate: Option<u32>,
    pub trim: Option<Trim>,
    pub normalize: bool,
    /// Fades each cut edge briefly, so it doesn't click.
    pub soften: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Measuring,
    Extracting,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Progress {
    pub stage: Stage,
    /// 0 to 1 across the whole job, or `None` when the length isn't known.
    pub fraction: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Extracted {
    pub path: PathBuf,
    pub size_bytes: u64,
    pub duration: f64,
    /// Set when the file was saved but may not be complete.
    pub warning: Option<String>,
}

/// Loudness targets: -16 LUFS suits speech and music on phones and computers.
const LOUDNESS: &str = "loudnorm=I=-16:TP=-1.5:LRA=11";

/// Seconds. Long enough to hide a click, too short to hear as a fade.
const FADE: f64 = 0.01;

/// Fades for the edges that were cut, or `None` when neither was. The filter's
/// clock starts at the trim's start.
fn fades(trim: Trim, source_duration: f64) -> Option<String> {
    let cut_start = trim.start > 0.0;
    let cut_end = !trim.to_end && (source_duration <= 0.0 || trim.end < source_duration);
    let length = trim.end - trim.start;
    // Two fades share a clip that is too short for both, and meet in the middle.
    let fade = FADE.min(if cut_start && cut_end { length / 2.0 } else { length });
    let mut filters = Vec::new();
    if cut_start {
        filters.push(format!("afade=t=in:st=0:d={fade:.6}"));
    }
    if cut_end {
        filters.push(format!("afade=t=out:st={:.6}:d={fade:.6}", length - fade));
    }
    (!filters.is_empty()).then(|| filters.join(","))
}

/// What FFmpeg's loudnorm filter reports after its first pass.
#[derive(Debug, Deserialize)]
struct Loudness {
    input_i: String,
    input_tp: String,
    input_lra: String,
    input_thresh: String,
    target_offset: String,
}

impl Loudness {
    /// Finds the report that loudnorm prints at the end of the log.
    fn from_log(log: &[String]) -> Option<Self> {
        let text = log.join("\n");
        let start = text.rfind('{')?;
        let end = start + text[start..].find('}')?;
        serde_json::from_str(&text[start..=end]).ok()
    }

    /// The second-pass filter, or `None` for silence, which can't be measured.
    fn filter(&self) -> Option<String> {
        let all = [
            &self.input_i,
            &self.input_tp,
            &self.input_lra,
            &self.input_thresh,
            &self.target_offset,
        ];
        let usable = all.iter().all(|v| v.parse::<f64>().is_ok_and(f64::is_finite));
        usable.then(|| {
            format!(
                "{LOUDNESS}:measured_I={}:measured_TP={}:measured_LRA={}:measured_thresh={}:offset={}:linear=true",
                self.input_i, self.input_tp, self.input_lra, self.input_thresh, self.target_offset
            )
        })
    }
}

fn check_trim(trim: Trim, duration: f64) -> Result<Trim> {
    let end = if duration > 0.0 { trim.end.min(duration) } else { trim.end };
    let valid = trim.start.is_finite() && end.is_finite() && trim.start >= 0.0;
    // Under a hundredth of a second there may be nothing to write.
    if valid && end - trim.start >= 0.01 {
        Ok(Trim { end, ..trim })
    } else {
        Err(Error::InvalidTrim)
    }
}

/// Adds the source file, trimmed if asked, and picks the one audio track.
fn add_input(
    command: &mut FfmpegCommand,
    request: &ExtractRequest,
    trim: Option<Trim>,
) -> Result<()> {
    if let Some(trim) = trim {
        command.args(["-ss", &format!("{:.6}", trim.start)]);
        command.args(["-t", &format!("{:.6}", trim.end - trim.start)]);
    }
    // Local files only: a playlist dressed up as a video can't reach the network.
    command.args(["-protocol_whitelist", "file", "-i"]).arg(file_url(&request.source)?);
    command.args(["-map", &format!("0:{}", request.stream_index), "-map_chapters", "-1"]);
    Ok(())
}

fn event_seconds(event: &FfmpegEvent) -> Option<f64> {
    let FfmpegEvent::Progress(progress) = event else {
        return None;
    };
    FfmpegTimeDuration::from_str(&progress.time).map(|t| t.as_seconds())
}

/// `song`, or `song (Track 2, eng)` when the video has several tracks.
fn output_stem(source: &Path, track: &AudioTrack, track_count: usize) -> String {
    let stem = source.file_stem().unwrap_or_default().to_string_lossy();
    if track_count < 2 {
        return stem.into_owned();
    }
    let language: String = track
        .language
        .iter()
        .flat_map(|l| l.chars())
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    if language.is_empty() {
        format!("{stem} (Track {})", track.number)
    } else {
        format!("{stem} (Track {}, {language})", track.number)
    }
}

/// Extracts one track. The source is only ever read. The output is written under
/// a temporary name, and only gets its real name once it's complete.
pub fn extract(
    tools: &Tools,
    request: &ExtractRequest,
    cancel: &CancelToken,
    mut on_progress: impl FnMut(Progress),
) -> Result<Extracted> {
    cancel.check()?;
    if request.normalize && request.format.is_original() {
        return Err(Error::InvalidOptions(
            "Original keeps the audio as it is, so loudness can't be evened out.",
        ));
    }
    if request.soften && request.format.is_original() {
        return Err(Error::InvalidOptions(
            "Original keeps the audio as it is, so its edges can't be faded.",
        ));
    }
    let info = probe(tools, &request.source)?;
    if info.tracks.is_empty() {
        return Err(Error::NoAudio);
    }
    let track = info
        .tracks
        .iter()
        .find(|t| t.stream_index == request.stream_index)
        .ok_or(Error::InvalidOptions("That audio track isn't in this video."))?;
    let trim = request.trim.map(|t| check_trim(t, info.duration)).transpose()?;
    let recipe = request.format.recipe(track, request.sample_rate)?;
    let expected = match trim {
        Some(trim) => trim.end - trim.start,
        None => track.duration.unwrap_or(info.duration),
    };

    let passes = if request.normalize { 2.0 } else { 1.0 };
    let mut report = |stage: Stage, pass: f64, seconds: f64| {
        let within = (expected > 0.0).then(|| (seconds / expected).clamp(0.0, 1.0));
        on_progress(Progress { stage, fraction: within.map(|f| (pass + f) / passes) });
    };

    let mut filters = Vec::new();
    if request.normalize {
        report(Stage::Measuring, 0.0, 0.0);
        let mut command = ffmpeg(tools);
        add_input(&mut command, request, trim)?;
        command.args(["-af", &format!("{LOUDNESS}:print_format=json"), "-f", "null", "-"]);
        let log = run(command, tools, cancel, &request.source, None, |event| {
            if let Some(seconds) = event_seconds(event) {
                report(Stage::Measuring, 0.0, seconds);
            }
        })?;
        let measured = Loudness::from_log(&log)
            .ok_or_else(|| Error::Ffmpeg("the loudness couldn't be measured".into()))?;
        filters.extend(measured.filter());
    }
    // Last, so that evening out the loudness can't lift the faded edges back up.
    if request.soften {
        filters.extend(trim.and_then(|t| fades(t, info.duration)));
    }

    let folder = match &request.destination {
        Destination::Folder(folder) => folder.clone(),
        Destination::BesideSource => {
            let source = std::path::absolute(&request.source)
                .map_err(|e| Error::from_io(e, &request.source))?;
            source.parent().map(Path::to_path_buf).ok_or(Error::FileMissing)?
        }
    };
    let suffix = format!(".{}", recipe.extension);
    let mut builder = tempfile::Builder::new();
    builder.prefix(".unreel-").suffix(&suffix);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Temporary files are private by default. The finished file shouldn't be.
        builder.permissions(std::fs::Permissions::from_mode(0o666));
    }
    // From here on, the temporary file is deleted whenever this function returns early.
    let temp = builder.tempfile_in(&folder).map_err(|e| Error::from_io(e, &folder))?;
    let temp = temp.into_temp_path();

    let last_pass = passes - 1.0;
    report(Stage::Extracting, last_pass, 0.0);
    let mut command = ffmpeg(tools);
    add_input(&mut command, request, trim)?;
    if request.format.is_original() && trim.is_some() {
        // Without this, a copy starts at the seek point rather than the trim point.
        command.args(["-copypriorss", "0"]);
    }
    if !filters.is_empty() {
        command.args(["-af", &filters.join(",")]);
    }
    command.args(&recipe.args);
    command.arg(file_url(&temp)?);
    let log = run(command, tools, cancel, &request.source, Some(&temp), |event| {
        if let Some(seconds) = event_seconds(event) {
            report(Stage::Extracting, last_pass, seconds);
        }
    })
    .map_err(|err| match err {
        Error::UnsupportedCodec(_) => Error::UnsupportedCodec(track.codec_name.clone()),
        other => other,
    })?;

    // FFmpeg can call a damaged file a success, so look at what it really wrote.
    let written = probe(tools, &temp).map_err(|err| match err {
        Error::FileMissing => Error::FileMissing,
        _ => Error::Corrupt,
    })?;
    if written.tracks.is_empty() || written.duration <= 0.0 {
        return Err(Error::Corrupt);
    }
    let short = expected > 1.0 && written.duration < expected * 0.95 - 0.5;
    if short {
        tracing::warn!(expected, got = written.duration, ?log, "output is shorter than expected");
    }
    cancel.check()?;
    let stem = output_stem(&request.source, track, info.tracks.len());
    let path = save_as_new(temp, &folder, &stem, recipe.extension)?;
    report(Stage::Extracting, last_pass, expected);
    Ok(Extracted {
        path,
        size_bytes: written.size_bytes,
        duration: written.duration,
        warning: short.then(|| {
            "Saved, but shorter than expected. The video may be damaged or incomplete.".into()
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loudness_report_is_found_after_other_output() {
        let log = [
            "[info] something {odd}",
            "[Parsed_loudnorm_0 @ 0] [info]",
            "{",
            "\"input_i\" : \"-23.10\", \"input_tp\" : \"-4.2\", \"input_lra\" : \"1.0\",",
            "\"input_thresh\" : \"-33.1\", \"normalization_type\" : \"dynamic\",",
            "\"target_offset\" : \"0.1\"",
            "}",
        ]
        .map(String::from);
        let filter = Loudness::from_log(&log).and_then(|l| l.filter());
        assert!(filter.is_some_and(|f| f.contains("measured_I=-23.10")));
    }

    #[test]
    fn silence_skips_loudness() {
        let log = ["{\"input_i\":\"-inf\",\"input_tp\":\"-inf\",\"input_lra\":\"0\",\"input_thresh\":\"-70\",\"target_offset\":\"inf\"}".to_string()];
        assert!(Loudness::from_log(&log).is_some_and(|l| l.filter().is_none()));
    }

    #[test]
    fn only_cut_edges_are_faded() {
        let of = |start, end, to_end| fades(Trim { start, end, to_end }, 10.0);
        let (fade_in, fade_out) =
            ("afade=t=in:st=0:d=0.010000", "afade=t=out:st=2.990000:d=0.010000");
        assert_eq!(of(2.0, 5.0, false), Some(format!("{fade_in},{fade_out}")));
        assert_eq!(of(0.0, 3.0, false).as_deref(), Some(fade_out));
        assert_eq!(of(7.0, 10.0, false).as_deref(), Some(fade_in));
        // The audio can stop before the picture does. That isn't a cut.
        assert_eq!(of(7.0, 9.5, true).as_deref(), Some(fade_in));
        assert_eq!(of(0.0, 9.5, true), None);
    }

    #[test]
    fn short_clips_share_their_length_between_fades() {
        let of = |start, end| fades(Trim { start, end, to_end: false }, 10.0);
        let both = "afade=t=in:st=0:d=0.006000,afade=t=out:st=0.006000:d=0.006000";
        assert_eq!(of(1.0, 1.012).as_deref(), Some(both));
        assert_eq!(of(0.0, 0.012).as_deref(), Some("afade=t=out:st=0.002000:d=0.010000"));
    }

    #[test]
    fn trims_are_checked() {
        let trim = |start, end| Trim { start, end, to_end: false };
        assert!(check_trim(trim(2.0, 1.0), 10.0).is_err());
        assert!(check_trim(trim(-1.0, 1.0), 10.0).is_err());
        assert!(check_trim(trim(11.0, 12.0), 10.0).is_err());
        assert!(check_trim(trim(f64::NAN, 1.0), 10.0).is_err());
        assert!(check_trim(trim(1.0, 99.0), 10.0).is_ok_and(|t| t.end == 10.0));
    }
}
