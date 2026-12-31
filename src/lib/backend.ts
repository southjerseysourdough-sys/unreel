// Typed calls to the Rust side. Shapes match crates/unreel-core.
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type AudioTrack = {
  streamIndex: number;
  number: number;
  codec: string;
  codecName: string;
  sampleRate: number;
  channels: number;
  channelLayout: string | null;
  bitsPerSample: number | null;
  bitRate: number | null;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  duration: number | null;
};

export type MediaInfo = {
  path: string;
  fileName: string;
  sizeBytes: number;
  duration: number;
  tracks: AudioTrack[];
};

export type WavDepth = "int16" | "int24" | "float32";
export type OutputFormat =
  | { kind: "original" }
  | { kind: "wav"; depth: WavDepth }
  | { kind: "flac" }
  | { kind: "mp3"; bitrate: number }
  | { kind: "m4a"; bitrate: number };
export type Destination = { kind: "besideSource" } | { kind: "folder"; path: string };
/** `toEnd` means the end was left alone, so `end` is only where the audio stops. */
export type Trim = { start: number; end: number; toEnd: boolean };

export type ExtractRequest = {
  source: string;
  streamIndex: number;
  destination: Destination;
  format: OutputFormat;
  sampleRate: number | null;
  trim: Trim | null;
  normalize: boolean;
  soften: boolean;
};

export type Progress = { stage: "measuring" | "extracting"; fraction: number | null };
export type Extracted = {
  path: string;
  sizeBytes: number;
  duration: number;
  warning: string | null;
};
export type Preview = { audio: string; peaks: number[]; duration: number };
/** What became of a video that was asked to go. */
export type Outcome = "deleted" | "erased" | "kept" | "noBin" | "missing" | "audioMissing";
export type Failure = { code: string; message: string };

export function toFailure(err: unknown): Failure {
  if (typeof err === "object" && err !== null && "code" in err && "message" in err) {
    return err as Failure;
  }
  return { code: "internal", message: "Something unexpected went wrong. Please try again." };
}

function channel<T>(onMessage: (message: T) => void) {
  const c = new Channel<T>();
  c.onmessage = onMessage;
  return c;
}

export const backend = {
  findVideos: (paths: string[]) =>
    invoke<{ videos: string[]; skipped: number }>("find_videos", { paths }),
  takeOpenedPaths: () => invoke<string[]>("take_opened_paths"),
  probe: (path: string) => invoke<MediaInfo>("probe", { path }),
  extract: (id: string, request: ExtractRequest, onProgress: (p: Progress) => void) =>
    invoke<Extracted>("extract", { id, request, onProgress: channel(onProgress) }),
  cancel: (id: string) => invoke<void>("cancel", { id }),
  overview: (path: string, count: number) => invoke<number[]>("overview", { path, count }),
  preview: (path: string, streamIndex: number, onSeconds: (s: number) => void) =>
    invoke<Preview>("preview", { path, streamIndex, onSeconds: channel(onSeconds) }),
  result: (path: string, convert: boolean, onSeconds: (s: number) => void) =>
    invoke<Preview>("result", { path, convert, onSeconds: channel(onSeconds) }),
  showInFolder: (path: string) => invoke<void>("show_in_folder", { path }),
  discardVideos: (videos: { video: string; audio: string[] }[]) =>
    invoke<Outcome[]>("discard_videos", { videos }),
  dressWindow: async (dark: boolean, background: string) => {
    await getCurrentWindow().setTheme(dark ? "dark" : "light");
    await getCurrentWindow().setBackgroundColor(background as `#${string}`);
  },
  audioUrl: (path: string) => convertFileSrc(path),
};
