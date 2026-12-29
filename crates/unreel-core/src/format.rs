//! Output formats and the FFmpeg options for each.

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::probe::AudioTrack;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WavDepth {
    Int16,
    Int24,
    Float32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u32", into = "u32")]
pub enum Mp3Bitrate {
    K128,
    K192,
    K256,
    K320,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u32", into = "u32")]
pub enum AacBitrate {
    K128,
    K192,
    K256,
}

macro_rules! bitrate {
    ($name:ident { $($variant:ident = $kbps:literal),+ }) => {
        impl From<$name> for u32 {
            fn from(value: $name) -> u32 {
                match value { $($name::$variant => $kbps),+ }
            }
        }
        impl TryFrom<u32> for $name {
            type Error = &'static str;
            fn try_from(kbps: u32) -> std::result::Result<Self, Self::Error> {
                match kbps { $($kbps => Ok(Self::$variant),)+ _ => Err("unsupported bitrate") }
            }
        }
    };
}
bitrate!(Mp3Bitrate { K128 = 128, K192 = 192, K256 = 256, K320 = 320 });
bitrate!(AacBitrate { K128 = 128, K192 = 192, K256 = 256 });

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OutputFormat {
    /// Copies the audio without encoding it again.
    Original,
    Wav {
        depth: WavDepth,
    },
    Flac,
    Mp3 {
        bitrate: Mp3Bitrate,
    },
    M4a {
        bitrate: AacBitrate,
    },
}

/// How to write one track in one format.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Recipe {
    pub extension: &'static str,
    pub args: Vec<String>,
}

const MP3_RATES: [u32; 9] = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
const AAC_RATES: [u32; 13] =
    [7350, 8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000];

/// The highest rate the format supports that isn't above the one asked for.
fn fit_rate(wanted: u32, supported: &[u32]) -> u32 {
    let fits = supported.iter().rev().find(|rate| **rate <= wanted);
    fits.or(supported.first()).copied().unwrap_or(wanted)
}

impl OutputFormat {
    pub fn is_original(self) -> bool {
        self == Self::Original
    }

    /// `wanted_rate` of `None` keeps the source's sample rate.
    pub(crate) fn recipe(self, track: &AudioTrack, wanted_rate: Option<u32>) -> Result<Recipe> {
        if matches!(track.codec.as_str(), "unknown" | "none") {
            return Err(Error::UnsupportedCodec(track.codec_name.clone()));
        }
        let rate = wanted_rate.unwrap_or(track.sample_rate);
        let (extension, muxer, codec, rate, extra): (_, _, _, _, Vec<String>) = match self {
            Self::Original if wanted_rate.is_some() => {
                return Err(Error::InvalidOptions(
                    "Original keeps the audio as it is, so the sample rate can't change.",
                ));
            }
            Self::Original => return Ok(original(track)),
            Self::Wav { depth } => {
                let codec = match depth {
                    WavDepth::Int16 => "pcm_s16le",
                    WavDepth::Int24 => "pcm_s24le",
                    WavDepth::Float32 => "pcm_f32le",
                };
                // Plain WAV stops at 4 GB. RF64 takes over only when needed.
                ("wav", "wav", codec, rate, vec!["-rf64".into(), "auto".into()])
            }
            Self::Flac => {
                // More than 16 bits only helps when the source really has them.
                let deep = is_lossless(&track.codec) && track.bits_per_sample.unwrap_or(16) > 16;
                let extra = if deep {
                    ["-sample_fmt", "s32", "-bits_per_raw_sample", "24"].as_slice()
                } else {
                    ["-sample_fmt", "s16"].as_slice()
                };
                ("flac", "flac", "flac", rate, extra.iter().map(|s| (*s).into()).collect())
            }
            Self::Mp3 { bitrate } => {
                let mut extra = vec!["-b:a".into(), format!("{}k", u32::from(bitrate))];
                if track.channels > 2 {
                    extra.extend(["-ac".into(), "2".into()]);
                }
                ("mp3", "mp3", "libmp3lame", fit_rate(rate, &MP3_RATES), extra)
            }
            Self::M4a { bitrate } => {
                let extra = vec!["-b:a".into(), format!("{}k", u32::from(bitrate))];
                ("m4a", "ipod", "aac", fit_rate(rate, &AAC_RATES), extra)
            }
        };
        let mut args = vec!["-c:a".into(), codec.into()];
        args.extend(extra);
        if rate > 0 {
            args.extend(["-ar".into(), rate.to_string()]);
        }
        args.extend(["-f".into(), muxer.into()]);
        Ok(Recipe { extension, args })
    }
}

fn is_lossless(codec: &str) -> bool {
    codec.starts_with("pcm_") || matches!(codec, "flac" | "alac" | "truehd" | "mlp" | "wavpack")
}

/// The container for a straight copy of each codec.
fn original(track: &AudioTrack) -> Recipe {
    let (extension, muxer, codec) = match track.codec.as_str() {
        "aac" => ("m4a", "ipod", "copy"),
        "mp3" => ("mp3", "mp3", "copy"),
        "opus" => ("opus", "opus", "copy"),
        "vorbis" => ("ogg", "ogg", "copy"),
        "flac" => ("flac", "flac", "copy"),
        codec => match codec.strip_prefix("pcm_").and_then(|c| wav_codec(c, track)) {
            Some(codec) => ("wav", "wav", codec),
            None => ("mka", "matroska", "copy"),
        },
    };
    let mut args: Vec<String> = ["-c:a", codec, "-f", muxer].map(String::from).to_vec();
    if muxer == "wav" {
        args.extend(["-rf64".into(), "auto".into()]);
    }
    Recipe { extension, args }
}

/// WAV can't hold every PCM layout. Where it can't, this picks the one that
/// stores exactly the same sample values in WAV's byte order.
fn wav_codec(pcm: &str, track: &AudioTrack) -> Option<&'static str> {
    Some(match pcm {
        "s16le" | "s24le" | "s32le" | "s64le" | "f32le" | "f64le" | "u8" | "alaw" | "mulaw" => {
            "copy"
        }
        "s8" | "s8_planar" => "pcm_u8",
        "s16be" | "s16be_planar" | "s16le_planar" => "pcm_s16le",
        "s24be" | "s24le_planar" => "pcm_s24le",
        "s32be" | "s32le_planar" => "pcm_s32le",
        "f32be" => "pcm_f32le",
        "f64be" => "pcm_f64le",
        "bluray" | "dvd" if track.bits_per_sample.unwrap_or(24) <= 16 => "pcm_s16le",
        "bluray" | "dvd" => "pcm_s24le",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(codec: &str) -> AudioTrack {
        AudioTrack {
            stream_index: 1,
            number: 1,
            codec: codec.into(),
            codec_name: codec.into(),
            sample_rate: 96_000,
            channels: 2,
            channel_layout: None,
            bits_per_sample: None,
            bit_rate: None,
            language: None,
            title: None,
            is_default: true,
            duration: None,
        }
    }

    #[test]
    fn original_uses_the_right_container() {
        for (codec, ext) in [
            ("aac", "m4a"),
            ("mp3", "mp3"),
            ("opus", "opus"),
            ("vorbis", "ogg"),
            ("flac", "flac"),
            ("pcm_s16le", "wav"),
            ("pcm_s24be", "wav"),
            ("ac3", "mka"),
            ("wmav2", "mka"),
            ("pcm_vidc", "mka"),
        ] {
            assert_eq!(original(&track(codec)).extension, ext, "{codec}");
        }
    }

    #[test]
    fn rates_the_encoder_cannot_do_are_lowered() -> Result<()> {
        let mp3 = OutputFormat::Mp3 { bitrate: Mp3Bitrate::K320 };
        assert!(mp3.recipe(&track("flac"), None)?.args.contains(&"48000".to_string()));
        let wav = OutputFormat::Wav { depth: WavDepth::Int24 };
        assert!(wav.recipe(&track("flac"), None)?.args.contains(&"96000".to_string()));
        assert!(wav.recipe(&track("flac"), Some(44_100))?.args.contains(&"44100".to_string()));
        Ok(())
    }

    #[test]
    fn original_refuses_a_new_sample_rate() {
        assert!(OutputFormat::Original.recipe(&track("aac"), Some(48_000)).is_err());
    }

    #[test]
    fn unknown_codecs_are_refused() {
        let result = OutputFormat::Original.recipe(&track("unknown"), None);
        assert!(matches!(result, Err(Error::UnsupportedCodec(_))));
    }
}
