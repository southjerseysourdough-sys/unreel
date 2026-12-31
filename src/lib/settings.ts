// Output choices, the volume and the theme, kept between launches.
import { load, type Store } from "@tauri-apps/plugin-store";
import { create } from "zustand";
import type { Destination, OutputFormat, WavDepth } from "./backend";

export type FormatKind = OutputFormat["kind"];

/** Their colors are in src/themes.css, and their names in themes.ts. */
export const THEMES = ["steel", "oxblood", "midnight", "phosphor", "studio", "crust"] as const;
export type Theme = (typeof THEMES)[number];

export type Settings = {
  kind: FormatKind;
  wavDepth: WavDepth;
  mp3Bitrate: number;
  m4aBitrate: number;
  sampleRate: number | null;
  normalize: boolean;
  saveTo: "beside" | "folder";
  folder: string | null;
  jobs: number;
  /** Fade the edges that were cut, so they don't click. */
  soften: boolean;
  /** For listening in the app, 0 to 100. It never changes the saved files. */
  volume: number;
  muted: boolean;
  theme: Theme;
};

const DEFAULTS: Settings = {
  kind: "original",
  wavDepth: "int24",
  mp3Bitrate: 320,
  m4aBitrate: 256,
  sampleRate: null,
  normalize: false,
  saveTo: "beside",
  folder: null,
  jobs: 2,
  soften: false,
  volume: 100,
  muted: false,
  theme: "steel",
};

export const MAX_JOBS = 6;

/** Keeps only values this version understands, in case the file is old or was edited. */
function clean(saved: Partial<Settings>): Settings {
  const pick = <K extends keyof Settings>(key: K, ok: (v: unknown) => boolean): Settings[K] =>
    ok(saved[key]) ? (saved[key] as Settings[K]) : DEFAULTS[key];
  const oneOf =
    (...options: unknown[]) =>
    (v: unknown) =>
      options.includes(v);
  const flag = (v: unknown) => typeof v === "boolean";
  const whole = (least: number, most: number) => (v: unknown) =>
    Number.isInteger(v) && Number(v) >= least && Number(v) <= most;
  const folder = pick("folder", (v) => typeof v === "string" && v !== "");
  return {
    kind: pick("kind", oneOf("original", "wav", "flac", "mp3", "m4a")),
    wavDepth: pick("wavDepth", oneOf("int16", "int24", "float32")),
    mp3Bitrate: pick("mp3Bitrate", oneOf(128, 192, 256, 320)),
    m4aBitrate: pick("m4aBitrate", oneOf(128, 192, 256)),
    sampleRate: pick("sampleRate", oneOf(null, 44100, 48000)),
    normalize: pick("normalize", flag),
    folder,
    saveTo: folder === null ? "beside" : pick("saveTo", oneOf("beside", "folder")),
    jobs: pick("jobs", whole(1, MAX_JOBS)),
    soften: pick("soften", flag),
    volume: pick("volume", whole(0, 100)),
    muted: pick("muted", flag),
    theme: pick("theme", oneOf(...THEMES)),
  };
}

type SettingsState = Settings & { change: (part: Partial<Settings>) => void };

let store: Store | null = null;

export const useSettings = create<SettingsState>()((set, get) => ({
  ...DEFAULTS,
  change: (part) => {
    set(part);
    const { change: _, ...settings } = get();
    store?.set("settings", settings).catch((err) => console.error("could not save settings", err));
  },
}));

export function toggleMute() {
  const { muted, volume, change } = useSettings.getState();
  // At zero there is nothing to go back to, so unmuting picks a level you can hear.
  change(muted || volume === 0 ? { muted: false, volume: volume || 50 } : { muted: true });
}

export async function loadSettings() {
  try {
    store = await load("settings.json", { autoSave: 200, defaults: {} });
    useSettings.setState(clean((await store.get<Partial<Settings>>("settings")) ?? {}));
  } catch (err) {
    console.error("could not load settings", err);
  }
}

export function outputFormat(s: Settings): OutputFormat {
  switch (s.kind) {
    case "wav":
      return { kind: "wav", depth: s.wavDepth };
    case "mp3":
      return { kind: "mp3", bitrate: s.mp3Bitrate };
    case "m4a":
      return { kind: "m4a", bitrate: s.m4aBitrate };
    default:
      return { kind: s.kind };
  }
}

export function destination(s: Settings): Destination {
  return s.saveTo === "folder" && s.folder
    ? { kind: "folder", path: s.folder }
    : { kind: "besideSource" };
}
