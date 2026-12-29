//! A playable copy of a track and the shape of its waveform.

use std::path::{Path, PathBuf};

use ffmpeg_sidecar::event::FfmpegEvent;
use ffmpeg_sidecar::ffmpeg_time_duration::FfmpegTimeDuration;
use serde::Serialize;

use crate::error::{Error, Result};
use crate::process::{CancelToken, Tools, ffmpeg, file_url, run};

const PEAK_RATE: usize = 16_000;
/// 100 peaks for each second of audio.
const SAMPLES_PER_PEAK: usize = PEAK_RATE / 100;
/// Enough detail to zoom in, without sending megabytes for a long film.
const MAX_PEAKS: usize = 48_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub audio: PathBuf,
    /// Loudest point in each slice, 0 to 1.
    pub peaks: Vec<f32>,
    pub duration: f64,
}

/// Turns raw 16-bit mono audio, arriving in pieces of any size, into peaks.
#[derive(Default)]
struct PeakBuilder {
    peaks: Vec<f32>,
    loudest: u16,
    in_slice: usize,
    samples: usize,
    odd_byte: Option<u8>,
}

impl PeakBuilder {
    fn push(&mut self, mut bytes: &[u8]) {
        if let Some(low) = self.odd_byte.take() {
            let Some((&high, rest)) = bytes.split_first() else {
                self.odd_byte = Some(low);
                return;
            };
            self.add(i16::from_le_bytes([low, high]));
            bytes = rest;
        }
        let (samples, rest) = bytes.as_chunks::<2>();
        for sample in samples {
            self.add(i16::from_le_bytes(*sample));
        }
        self.odd_byte = rest.first().copied();
    }

    fn add(&mut self, sample: i16) {
        self.loudest = self.loudest.max(sample.unsigned_abs());
        self.samples += 1;
        self.in_slice += 1;
        if self.in_slice == SAMPLES_PER_PEAK {
            self.close_slice();
        }
    }

    fn close_slice(&mut self) {
        self.peaks.push(f32::from(self.loudest) / 32_768.0);
        self.loudest = 0;
        self.in_slice = 0;
    }

    fn finish(mut self, limit: usize) -> (Vec<f32>, f64) {
        if self.in_slice > 0 {
            self.close_slice();
        }
        let seconds = self.samples as f64 / PEAK_RATE as f64;
        (shrink(&self.peaks, limit), seconds)
    }
}

/// Fits the peaks into `limit` slices, keeping the loudest value in each.
fn shrink(peaks: &[f32], limit: usize) -> Vec<f32> {
    let round = |v: f32| (v * 1000.0).round() / 1000.0;
    if peaks.len() <= limit {
        return peaks.iter().copied().map(round).collect();
    }
    (0..limit)
        .map(|i| {
            let from = i * peaks.len() / limit;
            let to = (i + 1) * peaks.len() / limit;
            round(peaks[from..to].iter().copied().fold(0.0, f32::max))
        })
        .collect()
}

/// Makes an MP3 copy at `audio` for playback, and reads its peaks in the
/// same pass. Silence is added at the start if the audio begins late, so times
/// match the video's.
pub fn build_preview(
    tools: &Tools,
    source: &Path,
    stream_index: u32,
    audio: &Path,
    cancel: &CancelToken,
    mut on_seconds: impl FnMut(f64),
) -> Result<Preview> {
    let map = format!("0:{stream_index}");
    let rate = PEAK_RATE.to_string();
    let align = "aresample=async=1:first_pts=0";
    let mut command = ffmpeg(tools);
    command.args(["-protocol_whitelist", "file", "-i"]).arg(file_url(source)?);
    command.args(["-map", &map, "-map_metadata", "-1", "-map_chapters", "-1", "-af", align]);
    // MP3 at a fixed bitrate: quick to make, exact to seek in, and every webview
    // plays it. AAC took about four times as long.
    command.args(["-c:a", "libmp3lame", "-compression_level", "9", "-b:a", "256k"]);
    command.args(["-ac", "2", "-ar", "48000", "-f", "mp3"]).arg(file_url(audio)?);
    command.args(["-map", &map, "-af", align, "-ac", "1", "-ar", &rate]);
    command.args(["-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"]);

    let mut builder = PeakBuilder::default();
    let result = run(command, tools, cancel, source, Some(audio), |event| match event {
        FfmpegEvent::OutputChunk(bytes) => builder.push(bytes),
        FfmpegEvent::Progress(progress) => {
            if let Some(time) = FfmpegTimeDuration::from_str(&progress.time) {
                on_seconds(time.as_seconds());
            }
        }
        _ => {}
    });
    let (peaks, duration) = builder.finish(MAX_PEAKS);
    let outcome = result.and(if peaks.is_empty() { Err(Error::Corrupt) } else { Ok(()) });
    if let Err(err) = outcome {
        let _ = std::fs::remove_file(audio);
        return Err(err);
    }
    Ok(Preview { audio: audio.to_path_buf(), peaks, duration })
}

/// A fixed number of peaks for a whole audio file, for a thumbnail.
pub fn overview_peaks(
    tools: &Tools,
    audio: &Path,
    count: usize,
    cancel: &CancelToken,
) -> Result<Vec<f32>> {
    Ok(read_peaks(tools, audio, count, cancel, |_| {})?.0)
}

/// Copies a finished audio file to `copy` for playback, and reads its peaks.
pub fn copy_for_playback(
    tools: &Tools,
    audio: &Path,
    copy: &Path,
    cancel: &CancelToken,
    on_seconds: impl FnMut(f64),
) -> Result<Preview> {
    let (peaks, duration) = read_peaks(tools, audio, MAX_PEAKS, cancel, on_seconds)?;
    if peaks.is_empty() {
        return Err(Error::Corrupt);
    }
    if let Err(err) = std::fs::copy(audio, copy) {
        let _ = std::fs::remove_file(copy);
        return Err(Error::from_io(err, audio));
    }
    Ok(Preview { audio: copy.to_path_buf(), peaks, duration })
}

fn read_peaks(
    tools: &Tools,
    audio: &Path,
    limit: usize,
    cancel: &CancelToken,
    mut on_seconds: impl FnMut(f64),
) -> Result<(Vec<f32>, f64)> {
    let mut command = ffmpeg(tools);
    command.args(["-protocol_whitelist", "file", "-i"]).arg(file_url(audio)?);
    command.args(["-map", "0:a:0", "-ac", "1", "-ar", &PEAK_RATE.to_string()]);
    command.args(["-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"]);
    let mut builder = PeakBuilder::default();
    run(command, tools, cancel, audio, None, |event| match event {
        FfmpegEvent::OutputChunk(bytes) => builder.push(bytes),
        FfmpegEvent::Progress(progress) => {
            if let Some(time) = FfmpegTimeDuration::from_str(&progress.time) {
                on_seconds(time.as_seconds());
            }
        }
        _ => {}
    })?;
    Ok(builder.finish(limit))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peaks_do_not_depend_on_how_bytes_are_split() {
        let bytes: Vec<u8> = (0..1_000_i16).flat_map(|n| (n * 30).to_le_bytes()).collect();
        let mut whole = PeakBuilder::default();
        whole.push(&bytes);
        let mut pieces = PeakBuilder::default();
        for piece in bytes.chunks(7) {
            pieces.push(piece);
        }
        assert_eq!(whole.finish(100), pieces.finish(100));
    }

    #[test]
    fn shrinking_keeps_the_loudest_point() {
        let mut peaks = vec![0.1; 1000];
        peaks[567] = 0.9;
        let small = shrink(&peaks, 10);
        assert_eq!(small.len(), 10);
        assert_eq!(small[5], 0.9);
    }
}
