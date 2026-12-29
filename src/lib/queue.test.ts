import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExtractRequest } from "./backend.ts";
import type { Item, Phase } from "./queue.ts";

Object.assign(globalThis, { window: globalThis, matchMedia: () => ({ matches: true }) });
const { cancelAll, deleteVideos, extractFinished, extractItems, extractReady, retryCancelled, useQueue } = await import("./queue.ts");
const { useSettings } = await import("./settings.ts");

let requests: ExtractRequest[];
/** Makes extractions wait until they are cancelled. */
let stuck: Map<string, (failure: unknown) => void> | null;
/** What the system says about each video it was asked to delete. */
let outcomes: string[] | null;
let discarded: unknown[];
const track = { streamIndex: 1, number: 1, codec: "aac" };

function item(id: string, phase: Phase, change: Partial<Item> = {}): Item {
  const path = `C:\\${id}.mp4`;
  return {
    id,
    path,
    name: `${id}.mp4`,
    phase,
    info: { path, fileName: `${id}.mp4`, sizeBytes: 1, duration: 10, tracks: [track] } as Item["info"],
    track: 1,
    trim: null,
    progress: null,
    stage: "extracting",
    failure: null,
    outputs: [],
    peaks: null,
    reveal: "strip",
    original: "kept",
    ...change,
  };
}

const list = (...items: Item[]) => useQueue.setState({ items, selectedId: null, batch: [] });
const sources = () => requests.map((r) => r.source).sort();
async function finish() {
  while (useQueue.getState().items.some((i) => i.phase === "queued" || i.phase === "working")) {
    await new Promise((next) => setTimeout(next, 1));
  }
}

beforeEach(() => {
  requests = [];
  stuck = null;
  outcomes = null;
  discarded = [];
  mockIPC((command, args) => {
    if (command === "cancel") {
      stuck?.get((args as { id: string }).id)?.({ code: "cancelled", message: "Cancelled." });
      return null;
    }
    if (command === "discard_videos") {
      const { videos } = args as { videos: unknown[] };
      discarded.push(...videos);
      if (!outcomes) throw { code: "internal", message: "No." };
      return outcomes;
    }
    if (command === "overview") return [0.5];
    if (command !== "extract") return null;
    const { request } = args as { request: ExtractRequest };
    requests.push(request);
    const { id } = args as { id: string };
    if (stuck) return new Promise((_, stop) => stuck?.set(id, stop));
    return { path: `${request.source}.${requests.length}`, sizeBytes: 1, duration: 1, warning: null };
  });
  useSettings.setState({ kind: "original", normalize: false, soften: false, jobs: 2 });
});

test("doing the batch again takes every finished video and nothing else", async () => {
  list(item("a", "done"), item("b", "done"), item("c", "failed"), item("d", "cancelled"), item("e", "done"));
  extractFinished();
  await finish();
  assert.deepEqual(sources(), ["C:\\a.mp4", "C:\\b.mp4", "C:\\e.mp4"]);
  const phases = useQueue.getState().items.map((i) => i.phase);
  assert.deepEqual(phases, ["done", "done", "failed", "cancelled", "done"]);
});

test("doing it again uses the settings as they are now, and each video's own trim", async () => {
  const trim = { start: 1, end: 5, toEnd: false };
  list(item("a", "ready", { trim }), item("b", "ready"));
  extractReady();
  await finish();
  assert.ok(requests.every((r) => r.format.kind === "original"));

  requests = [];
  useSettings.setState({ kind: "mp3", mp3Bitrate: 192, normalize: true, soften: true });
  extractFinished();
  await finish();
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.deepEqual(request.format, { kind: "mp3", bitrate: 192 });
    assert.deepEqual([request.normalize, request.soften], [true, true]);
  }
  assert.deepEqual(requests.find((r) => r.source === "C:\\a.mp4")?.trim, trim);
});

test("one finished video can still be done again by itself", async () => {
  list(item("a", "done"), item("b", "done"));
  extractItems(["b"]);
  await finish();
  assert.deepEqual(sources(), ["C:\\b.mp4"]);
});

test("a copy is never asked to change its sound", async () => {
  useSettings.setState({ kind: "original", normalize: true, soften: true });
  list(item("a", "done"));
  extractFinished();
  await finish();
  assert.deepEqual([requests[0]?.normalize, requests[0]?.soften], [false, false]);
});

test("cancelling a second run leaves finished videos finished, with their files", async () => {
  const output = { path: "C:\\a.m4a", sizeBytes: 1, duration: 1, warning: null, start: 0 };
  const finished = { outputs: [output], peaks: [0.5], reveal: "shown" as const };
  list(item("a", "done", finished), item("b", "done", finished), item("c", "done", finished), item("d", "ready"));
  stuck = new Map();
  extractItems(["a", "b", "c", "d"]);
  await new Promise((next) => setTimeout(next, 5));
  cancelAll();
  await finish();
  const { items, batch } = useQueue.getState();
  assert.deepEqual(items.map((i) => i.phase), ["done", "done", "done", "cancelled"]);
  assert.deepEqual(items.map((i) => i.outputs.length), [1, 1, 1, 0]);
  assert.equal(items[0]?.reveal, "shown");
  assert.deepEqual(batch, []);
});

test("everything that was cancelled can be started again at once", async () => {
  list(item("a", "cancelled"), item("b", "done"), item("c", "cancelled"));
  retryCancelled();
  await finish();
  assert.deepEqual(sources(), ["C:\\a.mp4", "C:\\c.mp4"]);
});

test("a finished file remembers where in the video it starts", async () => {
  list(item("a", "ready", { trim: { start: 3, end: 5, toEnd: false } }), item("b", "ready"));
  extractReady();
  await finish();
  assert.deepEqual(useQueue.getState().items.map((i) => i.outputs[0]?.start), [3, 0]);
});

const originals = () => useQueue.getState().items.map((i) => i.original);
const finished = (id: string, change: Partial<Item> = {}) => {
  const output = { path: `C:\\${id}.m4a`, sizeBytes: 1, duration: 1, warning: null, start: 0 };
  return item(id, "done", { outputs: [output], original: "asking", ...change });
};

test("finishing asks about the original, and nothing else does", async () => {
  list(item("a", "ready"), item("b", "ready"), item("c", "failed"));
  extractItems(["a"]);
  await finish();
  assert.deepEqual(originals(), ["asking", "kept", "kept"]);
  assert.deepEqual(discarded, []);
});

test("only videos that really went are marked as deleted", async () => {
  outcomes = ["deleted", "kept", "noBin"];
  list(finished("a"), finished("b", { original: "kept" }), finished("c"), item("d", "ready"));
  await deleteVideos(["a", "b", "c", "d"]);
  assert.deepEqual(originals(), ["deleted", "kept", "asking", "kept"]);
  assert.deepEqual(discarded[0], { video: "C:\\a.mp4", audio: ["C:\\a.m4a"] });
  assert.equal(discarded.length, 3);
});

test("a delete that fails outright leaves everything as it was", async () => {
  list(finished("a"), finished("b", { original: "kept" }));
  await deleteVideos(["a", "b"]);
  assert.deepEqual(originals(), ["asking", "kept"]);
});

test("a deleted video is left out when everything is done again", async () => {
  list(finished("a", { original: "deleted" }), finished("b"), finished("c", { original: "deleting" }));
  extractFinished();
  await finish();
  assert.deepEqual(sources(), ["C:\\b.mp4"]);
});
