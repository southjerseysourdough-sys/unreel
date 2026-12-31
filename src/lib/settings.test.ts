import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";

Object.assign(globalThis, { window: globalThis });
const { loadSettings, toggleMute, useSettings } = await import("./settings.ts");

let saved: Record<string, unknown>;
function open(file: Record<string, unknown>) {
  saved = file;
  mockIPC((command, args) => {
    const { key, value } = args as { key: string; value: unknown };
    if (command === "plugin:store|load") return 1;
    if (command === "plugin:store|get") return [saved[key], key in saved];
    if (command === "plugin:store|set") saved[key] = value;
    return null;
  });
  return loadSettings();
}
const current = () => {
  const { change: _, ...settings } = useSettings.getState();
  return settings;
};

/** Exactly what version 1.0 wrote. */
const V1 = {
  kind: "mp3",
  wavDepth: "float32",
  mp3Bitrate: 192,
  m4aBitrate: 128,
  sampleRate: 44100,
  normalize: true,
  saveTo: "folder",
  folder: "C:\\Music",
  jobs: 4,
};
const NEW = { soften: false, volume: 100, muted: false, theme: "steel" } as const;

beforeEach(() => open({}));

test("settings from version 1.0 are kept, and new ones start at their defaults", async () => {
  await open({ settings: V1 });
  assert.deepEqual(current(), { ...V1, ...NEW });
});

test("version 1.0 with nothing saved yet still opens", async () => {
  await open({});
  assert.equal(current().kind, "original");
  assert.equal(current().volume, 100);
});

test("the volume, mute, fade and theme settings survive a restart", async () => {
  useSettings.getState().change({ volume: 35, muted: true, soften: true, theme: "crust" });
  const file = saved;
  useSettings.setState(NEW);
  await open(file);
  const { volume, muted, soften, theme } = current();
  assert.deepEqual([volume, muted, soften, theme], [35, true, true, "crust"]);
});

test("values that make no sense are replaced", async () => {
  await open({ settings: { ...V1, volume: 400, muted: "yes", soften: 1, theme: "beige" } });
  assert.deepEqual(current(), { ...V1, ...NEW });
});

test("unmuting goes back to the level from before, or one you can hear", () => {
  const { change } = useSettings.getState();
  change({ volume: 30 });
  toggleMute();
  assert.deepEqual([current().volume, current().muted], [30, true]);
  toggleMute();
  assert.deepEqual([current().volume, current().muted], [30, false]);
  change({ volume: 0 });
  toggleMute();
  assert.deepEqual([current().volume, current().muted], [50, false]);
});
