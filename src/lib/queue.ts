// The list of videos and everything that happens to them.
import { toast } from "sonner";
import { create } from "zustand";
import {
  type AudioTrack,
  backend,
  type ExtractRequest,
  type Extracted,
  type Failure,
  type MediaInfo,
  type Progress,
  type Outcome,
  toFailure,
  type Trim,
} from "./backend.ts";
import { BIN, folderName, plural } from "./display.ts";
import { destination, outputFormat, useSettings } from "./settings.ts";

export type Phase =
  | "probing"
  | "ready"
  | "queued"
  | "working"
  | "done"
  | "failed"
  | "cancelled"
  | "noAudio";

/** How the film strip in a row gives way to the waveform. */
export type Reveal = "strip" | "peel" | "fade" | "shown";

/** What happens to the video itself. It's asked once its audio is out. */
export type Original = "kept" | "asking" | "deleting" | "deleted";

/** A finished file, and where in the video it starts. */
export type Output = Extracted & { start: number };

export type Item = {
  id: string;
  path: string;
  name: string;
  phase: Phase;
  info: MediaInfo | null;
  /** The audio track to extract, or every track. */
  track: number | "all";
  trim: Trim | null;
  progress: number | null;
  stage: Progress["stage"];
  failure: Failure | null;
  outputs: Output[];
  peaks: number[] | null;
  reveal: Reveal;
  original: Original;
};

type QueueState = {
  items: Item[];
  selectedId: string | null;
  /** The files in the current run, for overall progress. */
  batch: string[];
};

export const useQueue = create<QueueState>()(() => ({ items: [], selectedId: null, batch: [] }));

const get = useQueue.getState;
const set = useQueue.setState;
const find = (id: string) => get().items.find((item) => item.id === id);

function update(id: string, change: Partial<Item>) {
  set((s) => ({ items: s.items.map((item) => (item.id === id ? { ...item, ...change } : item)) }));
}

export const isBusy = (item: Item) => item.phase === "queued" || item.phase === "working";
/** False once the video is deleted, or on its way. Its audio can still be played. */
export const hasVideo = (item: Item) =>
  item.original !== "deleting" && item.original !== "deleted";
export const canExtract = (item: Item) =>
  item.info !== null && item.info.tracks.length > 0 && !isBusy(item) && hasVideo(item);

export function chosenTracks(item: Item): AudioTrack[] {
  const tracks = item.info?.tracks ?? [];
  return item.track === "all" ? tracks : tracks.filter((t) => t.streamIndex === item.track);
}

/* Adding files */

const PROBES_AT_ONCE = 4;
let probing = 0;
let nextId = 1;

export async function addPaths(paths: string[]) {
  if (paths.length === 0) return;
  let found: Awaited<ReturnType<typeof backend.findVideos>>;
  try {
    found = await backend.findVideos(paths);
  } catch (err) {
    toast.error(toFailure(err).message);
    return;
  }
  const known = new Set(
    // A deleted video that was put back can be added again.
    get().items.filter((item) => item.original !== "deleted").map((item) => item.path),
  );
  const fresh = [...new Set(found.videos)].filter((path) => !known.has(path));
  if (fresh.length === 0) {
    toast.info(
      found.videos.length > 0
        ? "Already in the list."
        : "No supported videos there. Unreel reads MP4, MOV, MKV, WebM, AVI, M4V, WMV, FLV, MPG and TS.",
    );
    return;
  }
  if (found.skipped > 0) {
    toast.info(`Skipped ${plural(found.skipped, "file")} that ${found.skipped === 1 ? "isn't a supported video" : "aren't supported videos"}.`);
  }
  const added = fresh.map(
    (path): Item => ({
      id: String(nextId++),
      path,
      name: folderName(path),
      phase: "probing",
      info: null,
      track: "all",
      trim: null,
      progress: null,
      stage: "extracting",
      failure: null,
      outputs: [],
      peaks: null,
      reveal: "strip",
      original: "kept",
    }),
  );
  set((s) => ({
    items: [...s.items, ...added],
    selectedId: s.selectedId ?? added[0]?.id ?? null,
  }));
  probeMore();
}

function probeMore() {
  while (probing < PROBES_AT_ONCE) {
    const item = get().items.find((i) => i.phase === "probing" && !started.has(i.id));
    if (!item) return;
    started.add(item.id);
    probing++;
    void probe(item).finally(() => {
      probing--;
      started.delete(item.id);
      probeMore();
    });
  }
}
const started = new Set<string>();

async function probe(item: Item) {
  try {
    const info = await backend.probe(item.path);
    const track = info.tracks.find((t) => t.isDefault) ?? info.tracks[0];
    update(item.id, {
      info,
      phase: track ? "ready" : "noAudio",
      track: track?.streamIndex ?? "all",
    });
  } catch (err) {
    update(item.id, { phase: "failed", failure: toFailure(err) });
  }
}

/* Extracting */

/** Requests are made when a file is queued, so later changes don't affect it. */
const requests = new Map<string, ExtractRequest[]>();
const stopping = new Set<string>();
/** What a finished video had before it was run again, in case that's cancelled. */
const earlier = new Map<string, Pick<Item, "outputs" | "peaks">>();

/** The files from last time are still there, so a cancelled video that had some is still finished. */
function cancelled(id: string, outputs: Output[]) {
  const before = earlier.get(id);
  if (!before) {
    update(id, { phase: "cancelled", failure: null, outputs, progress: null });
    return;
  }
  update(id, {
    phase: "done",
    outputs: [...outputs, ...before.outputs],
    peaks: before.peaks,
    reveal: before.peaks ? "shown" : "strip",
    progress: null,
  });
  // It didn't finish in this run, so it isn't counted as saved by it.
  set((s) => ({ batch: s.batch.filter((other) => other !== id) }));
}

export function extractItems(ids: string[]) {
  const settings = useSettings.getState();
  const items = ids.map(find).filter((item) => item !== undefined && canExtract(item)) as Item[];
  if (items.length === 0) return;
  for (const item of items) {
    if (item.phase === "done") earlier.set(item.id, { outputs: item.outputs, peaks: item.peaks });
    requests.set(
      item.id,
      chosenTracks(item).map((track) => ({
        source: item.path,
        streamIndex: track.streamIndex,
        destination: destination(settings),
        format: outputFormat(settings),
        sampleRate: settings.kind === "original" ? null : settings.sampleRate,
        trim: item.trim,
        normalize: settings.kind !== "original" && settings.normalize,
        soften: settings.kind !== "original" && settings.soften,
      })),
    );
    update(item.id, {
      phase: "queued",
      progress: null,
      failure: null,
      outputs: [],
      peaks: null,
      reveal: "strip",
    });
  }
  // A new run starts fresh. Files added during one join it.
  const running = get().items.some((item) => isBusy(item) && !ids.includes(item.id));
  set((s) => ({ batch: [...new Set([...(running ? s.batch : []), ...items.map((i) => i.id)])] }));
  startMore();
}

export function extractReady() {
  extractItems(get().items.filter((i) => i.phase === "ready").map((i) => i.id));
}

/** Runs every finished video again with the settings as they are now. */
export function extractFinished() {
  extractItems(get().items.filter((i) => i.phase === "done").map((i) => i.id));
}

export async function retry(ids: string[]) {
  const items = ids.map(find).filter((item) => item !== undefined);
  // A file that couldn't be read needs reading again first.
  const unread = items.filter((item) => item.info === null);
  for (const item of unread) update(item.id, { phase: "probing", failure: null });
  probeMore();
  extractItems(items.filter((item) => item.info !== null).map((item) => item.id));
}

function startMore() {
  const { items } = get();
  let free = useSettings.getState().jobs - items.filter((i) => i.phase === "working").length;
  for (const item of items) {
    if (free <= 0) break;
    if (item.phase !== "queued") continue;
    free--;
    update(item.id, { phase: "working", progress: 0 });
    void work(item.id).finally(() => {
      requests.delete(item.id);
      stopping.delete(item.id);
      earlier.delete(item.id);
      startMore();
      finishBatch();
    });
  }
}
useSettings.subscribe((now, before) => {
  if (now.jobs > before.jobs) startMore();
});

async function work(id: string) {
  const list = requests.get(id) ?? [];
  const outputs: Output[] = [];
  try {
    for (const [i, request] of list.entries()) {
      if (stopping.has(id)) throw { code: "cancelled", message: "Cancelled." } satisfies Failure;
      const output = await backend.extract(id, request, ({ stage, fraction }) => {
        if (find(id)?.phase !== "working") return;
        const progress = fraction === null ? null : (i + fraction) / list.length;
        update(id, { stage, progress });
      });
      outputs.push({ ...output, start: request.trim?.start ?? 0 });
    }
  } catch (err) {
    const failure = toFailure(err);
    // Tracks that finished before this one are kept.
    if (failure.code === "cancelled") cancelled(id, outputs);
    else update(id, { phase: "failed", failure, outputs, progress: null });
    return;
  }
  update(id, { phase: "done", outputs, progress: 1, original: "asking" });
  void revealWaveform(id, outputs[0]);
}

export function cancelItem(id: string) {
  const item = find(id);
  if (item?.phase === "queued") {
    cancelled(id, []);
    requests.delete(id);
    earlier.delete(id);
    finishBatch();
  } else if (item?.phase === "working" && !stopping.has(id)) {
    stopping.add(id);
    // Asked for again until it stops, in case the first landed just before the job began.
    const ask = () => {
      if (!stopping.has(id)) return;
      void backend.cancel(id);
      setTimeout(ask, 150);
    };
    ask();
  }
}

export function cancelAll() {
  for (const item of get().items.filter((i) => i.phase === "queued")) cancelItem(item.id);
  for (const item of get().items.filter((i) => i.phase === "working")) cancelItem(item.id);
}

function finishBatch() {
  const { items, batch } = get();
  if (batch.length === 0 || items.some(isBusy)) return;
  set({ batch: [] });
  const ran = items.filter((item) => batch.includes(item.id));
  const saved = ran.flatMap((item) => (item.phase === "done" ? item.outputs : []));
  const failed = ran.filter((item) => item.phase === "failed").length;
  const first = saved[0];
  if (failed > 0) {
    toast.error(
      `${plural(failed, "video")} couldn't be extracted.${saved.length > 0 ? ` ${plural(saved.length, "file")} saved.` : ""}`,
      { action: { label: "Retry", onClick: retryFailed } },
    );
  } else if (first) {
    toast.success(`${plural(saved.length, "audio file")} saved.`, {
      action: { label: "Open folder", onClick: () => showInFolder(first.path) },
    });
  }
}

export function retryFailed() {
  void retry(get().items.filter((i) => i.phase === "failed").map((i) => i.id));
}

export function retryCancelled() {
  void retry(get().items.filter((i) => i.phase === "cancelled").map((i) => i.id));
}

export async function showInFolder(path: string) {
  try {
    await backend.showInFolder(path);
  } catch (err) {
    toast.error(toFailure(err).message);
  }
}

/* The original videos */

export const isAsking = (item: Item) => item.phase === "done" && item.original === "asking";
/** Audio that came out short may be missing something, so its video needs a closer look. */
export const cameOutWell = (item: Item) => item.outputs.every((output) => !output.warning);

export function keepVideos(ids: string[]) {
  for (const id of ids) update(id, { original: "kept" });
}

const NOT_DELETED: Record<Exclude<Outcome, "deleted" | "erased">, string> = {
  kept: "It's still there. Another app may have it open.",
  noBin: `The ${BIN} can't take it, so the video was kept.`,
  missing: "It can't be found. It may have been moved or renamed.",
  audioMissing: "Its audio file can't be found, so the video was kept.",
};

/** Moves videos to the Recycle Bin or Trash. The ones that can't go are left as they were. */
export async function deleteVideos(ids: string[]) {
  const items = ids
    .map(find)
    .filter((item) => item !== undefined)
    .filter((item) => item.phase === "done" && hasVideo(item));
  if (items.length === 0) return;
  for (const item of items) update(item.id, { original: "deleting" });
  let outcomes: Outcome[];
  try {
    outcomes = await backend.discardVideos(
      items.map((item) => ({ video: item.path, audio: item.outputs.map((o) => o.path) })),
    );
  } catch (err) {
    for (const item of items) update(item.id, { original: item.original });
    toast.error(toFailure(err).message);
    return;
  }
  let erased = 0;
  const left: { item: Item; why: string }[] = [];
  for (const [i, item] of items.entries()) {
    const outcome = outcomes[i] ?? "kept";
    if (outcome === "erased") erased++;
    if (outcome === "deleted" || outcome === "erased") {
      update(item.id, { original: "deleted" });
    } else {
      update(item.id, { original: item.original });
      left.push({ item, why: NOT_DELETED[outcome] });
    }
  }
  const gone = items.length - left.length;
  const [first] = left;
  if (first) {
    toast.error(
      left.length === 1
        ? `${first.item.name} wasn't deleted. ${first.why}`
        : `${plural(left.length, "video")} weren't deleted. ${
            left.every(({ why }) => why === first.why) ? "" : "For the first one: "
          }${first.why}`,
    );
  } else if (erased > 0) {
    toast.warning(`${plural(erased, "video")} deleted, but not to the ${BIN}.`);
  } else {
    toast.success(
      `${gone === 1 ? items[0]?.name : plural(gone, "video")} moved to the ${BIN}.`,
    );
  }
}

/* The peel. One plays at a time, and a backlog fades in so it can't lag behind. */

const PEELS_WAITING = 2;
const waiting: string[] = [];
const PEAKS = 160;

async function revealWaveform(id: string, output: Extracted | undefined) {
  if (!output) return;
  let peaks: number[];
  try {
    peaks = await backend.overview(output.path, PEAKS);
  } catch {
    return; // The strip stays. The file itself was saved.
  }
  if (find(id)?.phase !== "done") return;
  update(id, { peaks });
  waiting.push(id);
  while (waiting.length > PEELS_WAITING) {
    const skipped = waiting.shift();
    if (skipped) update(skipped, { reveal: "fade" });
  }
  nextPeel();
}

function nextPeel() {
  if (get().items.some((item) => item.reveal === "peel")) return;
  let id = waiting.shift();
  while (id && find(id)?.phase !== "done") id = waiting.shift();
  if (!id) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  update(id, { reveal: calm ? "fade" : "peel" });
  if (calm) nextPeel();
}

/** Called once the peel is over, or with `fade` when it can't run on this computer. */
export function peelFinished(id: string, reveal: "shown" | "fade" = "shown") {
  if (find(id)?.reveal === "peel") update(id, { reveal });
  nextPeel();
}

/* Editing the list */

export function select(id: string) {
  set({ selectedId: id });
}

export function setTrack(id: string, track: number | "all") {
  update(id, { track });
}

export function setTrim(id: string, trim: Trim | null) {
  update(id, { trim });
}

export function removeItems(ids: string[]) {
  for (const id of ids) cancelItem(id);
  set((s) => {
    const items = s.items.filter((item) => !ids.includes(item.id));
    let { selectedId } = s;
    if (selectedId && ids.includes(selectedId)) {
      const at = s.items.findIndex((item) => item.id === selectedId);
      const after = s.items.slice(at).find((item) => !ids.includes(item.id));
      selectedId = (after ?? items.at(-1))?.id ?? null;
    }
    return { items, selectedId, batch: s.batch.filter((id) => !ids.includes(id)) };
  });
  nextPeel();
}

export function clearFinished() {
  removeItems(get().items.filter((i) => i.phase === "done").map((i) => i.id));
}
