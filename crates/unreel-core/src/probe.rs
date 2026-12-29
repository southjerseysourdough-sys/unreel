//! Reading what's inside a file with FFprobe.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::process::{Tools, file_url, run_ffprobe};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: PathBuf,
    pub file_name: String,
    pub size_bytes: u64,
    /// Seconds.
    pub duration: f64,
    pub tracks: Vec<AudioTrack>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrack {
    /// FFmpeg's index for this stream within the file.
    pub stream_index: u32,
    /// Position among the audio tracks, starting at 1.
    pub number: u32,
    pub codec: String,
    pub codec_name: String,
    pub sample_rate: u32,
    pub channels: u32,
    pub channel_layout: Option<String>,
    pub bits_per_sample: Option<u32>,
    pub bit_rate: Option<u64>,
    pub language: Option<String>,
    pub title: Option<String>,
    pub is_default: bool,
    /// Seconds, when the file says so.
    pub duration: Option<f64>,
}

#[derive(Deserialize)]
struct Report {
    #[serde(default)]
    streams: Vec<RawStream>,
    format: Option<RawFormat>,
}

#[derive(Deserialize)]
struct RawFormat {
    duration: Option<String>,
    bit_rate: Option<String>,
}

#[derive(Deserialize)]
struct RawStream {
    index: u32,
    codec_type: Option<String>,
    codec_name: Option<String>,
    codec_long_name: Option<String>,
    sample_rate: Option<String>,
    channels: Option<u32>,
    channel_layout: Option<String>,
    bits_per_sample: Option<u32>,
    bits_per_raw_sample: Option<String>,
    bit_rate: Option<String>,
    duration: Option<String>,
    #[serde(default)]
    disposition: HashMap<String, i64>,
    #[serde(default)]
    tags: HashMap<String, String>,
}

fn number<T: std::str::FromStr>(text: Option<&String>) -> Option<T> {
    text?.parse().ok()
}

fn seconds(text: Option<&String>) -> Option<f64> {
    number::<f64>(text).filter(|s| s.is_finite() && *s > 0.0)
}

/// Matroska keeps durations as `HH:MM:SS.fraction` in a tag.
fn clock(text: &str) -> Option<f64> {
    let mut total = 0.0;
    for part in text.split(':') {
        total = total * 60.0 + part.trim().parse::<f64>().ok()?;
    }
    (total > 0.0).then_some(total)
}

impl RawStream {
    /// Tag names differ in case between containers.
    fn tag(&self, name: &str) -> Option<&str> {
        self.tags
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.trim())
            .filter(|value| !value.is_empty())
    }

    fn into_track(self, number_in_file: u32) -> AudioTrack {
        let codec = self.codec_name.clone().unwrap_or_else(|| "unknown".into());
        AudioTrack {
            stream_index: self.index,
            number: number_in_file,
            codec_name: self.codec_long_name.clone().unwrap_or_else(|| codec.clone()),
            sample_rate: number(self.sample_rate.as_ref()).unwrap_or(0),
            channels: self.channels.unwrap_or(0),
            channel_layout: self.channel_layout.clone().filter(|l| l != "unknown"),
            bits_per_sample: number(self.bits_per_raw_sample.as_ref())
                .or(self.bits_per_sample)
                .filter(|bits| *bits > 0),
            bit_rate: number(self.bit_rate.as_ref())
                .or_else(|| self.tag("BPS").and_then(|v| v.parse().ok())),
            language: self.tag("language").filter(|l| *l != "und").map(str::to_owned),
            title: self
                .tag("title")
                .or_else(|| self.tag("handler_name").filter(|name| !is_stock_name(name)))
                .map(str::to_owned),
            is_default: self.disposition.get("default").is_some_and(|v| *v == 1),
            duration: seconds(self.duration.as_ref())
                .or_else(|| self.tag("DURATION").and_then(clock)),
            codec,
        }
    }
}

/// Names that encoders write by themselves and that tell the user nothing.
fn is_stock_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["handler", "gpac", "mainconcept", "iso media"].iter().any(|stock| name.contains(stock))
}

/// Reads a file's details. Succeeds with no tracks when there's no audio.
pub fn probe(tools: &Tools, path: &Path) -> Result<MediaInfo> {
    let meta = fs::metadata(path).map_err(|e| Error::from_io(e, path))?;
    if !meta.is_file() {
        return Err(Error::Corrupt);
    }
    if meta.len() == 0 {
        return Err(Error::Corrupt);
    }
    // Opening it here gives a clearer answer than FFprobe when access is denied.
    fs::File::open(path).map_err(|e| Error::from_io(e, path))?;

    let mut args: Vec<OsString> =
        ["-v", "error", "-protocol_whitelist", "file", "-of", "json", "-show_format"]
            .map(OsString::from)
            .to_vec();
    args.extend(["-show_streams", "-i"].map(OsString::from));
    args.push(file_url(path)?);
    let json = run_ffprobe(tools, &args, path)?;
    let report: Report = serde_json::from_slice(&json).map_err(|_| Error::Corrupt)?;

    if report.streams.is_empty() {
        return Err(Error::Corrupt);
    }
    let only_stream = report.streams.len() == 1;
    let mut tracks: Vec<AudioTrack> = report
        .streams
        .into_iter()
        .filter(|s| s.codec_type.as_deref() == Some("audio"))
        .zip(1..)
        .map(|(stream, position)| stream.into_track(position))
        .collect();

    let format = report.format.as_ref();
    if only_stream && let [track] = tracks.as_mut_slice() {
        track.bit_rate = track.bit_rate.or(number(format.and_then(|f| f.bit_rate.as_ref())));
    }
    let duration = seconds(format.and_then(|f| f.duration.as_ref()))
        .or_else(|| tracks.iter().filter_map(|t| t.duration).reduce(f64::max))
        .unwrap_or(0.0);

    Ok(MediaInfo {
        file_name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        path: path.to_path_buf(),
        size_bytes: meta.len(),
        duration,
        tracks,
    })
}
