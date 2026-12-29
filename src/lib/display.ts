import type { AudioTrack, OutputFormat } from "./backend";

/** Where deleted videos go, by the name this system gives it. */
export const BIN = navigator.userAgent.includes("Mac") ? "Trash" : "Recycle Bin";

/** 83.4 becomes 1:23.400, and an hour or more becomes 1:01:23.400. */
export function formatTime(seconds: number, decimals = 3): string {
  const unit = 10 ** decimals;
  const total = Math.round(Math.max(0, seconds) * unit);
  const whole = Math.floor(total / unit);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  const clock = h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  return decimals > 0 ? `${clock}.${String(total % unit).padStart(decimals, "0")}` : clock;
}

/** Reads 83.4, 1:23.4 or 1:01:23.4. Returns null for anything else. */
export function parseTime(text: string): number | null {
  const parts = text.trim().replace(",", ".").split(":");
  if (parts.length > 3) return null;
  let total = 0;
  for (const [i, part] of parts.entries()) {
    const last = i === parts.length - 1;
    if (!(last ? /^(\d+\.?\d*|\.\d+)$/ : /^\d+$/).test(part)) return null;
    const value = Number(part);
    if (i > 0 && value >= 60) return null;
    total = total * 60 + value;
  }
  return total;
}

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = "";
  for (const next of units) {
    if (value < 999.5) break;
    value /= 1000;
    unit = next;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}

const CODECS: Record<string, string> = {
  aac: "AAC",
  mp3: "MP3",
  opus: "Opus",
  vorbis: "Vorbis",
  flac: "FLAC",
  alac: "ALAC",
  ac3: "Dolby Digital",
  eac3: "Dolby Digital Plus",
  truehd: "Dolby TrueHD",
  dts: "DTS",
  mp2: "MP2",
  wmav1: "WMA",
  wmav2: "WMA",
  wmapro: "WMA Pro",
};

export function codecName(track: AudioTrack): string {
  if (track.codec.startsWith("pcm_")) return "PCM";
  return CODECS[track.codec] ?? track.codec.toUpperCase();
}

export function channelName(track: AudioTrack): string {
  if (track.channels === 1) return "Mono";
  if (track.channels === 2) return "Stereo";
  const layout = track.channelLayout?.replace(/\(.*\)/, "");
  return layout && /^\d/.test(layout) ? layout : `${track.channels} channels`;
}

export function rateName(hertz: number): string {
  return `${Number((hertz / 1000).toFixed(3))} kHz`;
}

export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** "English, Commentary", or null when the file says neither. */
export function trackLabel(track: AudioTrack): string | null {
  const parts = [track.language && languageName(track.language), track.title].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

export function trackDetails(track: AudioTrack): string[] {
  return [
    codecName(track),
    track.sampleRate > 0 ? rateName(track.sampleRate) : null,
    track.channels > 0 ? channelName(track) : null,
    track.bitRate ? `${Math.round(track.bitRate / 1000)} kbps` : null,
  ].filter((part) => part !== null);
}

/** The file type that Original gives each codec. */
export function originalExtension(track: AudioTrack): string {
  if (track.codec.startsWith("pcm_")) return "wav";
  const known: Record<string, string> = {
    aac: "m4a",
    mp3: "mp3",
    opus: "opus",
    vorbis: "ogg",
    flac: "flac",
  };
  return known[track.codec] ?? "mka";
}

export function formatName(format: OutputFormat): string {
  return { original: "Original", wav: "WAV", flac: "FLAC", mp3: "MP3", m4a: "M4A" }[format.kind];
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}
