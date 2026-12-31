import { Pause, Play, Repeat, RotateCcw, Volume1, Volume2, VolumeX, ZoomIn } from "lucide-react";
import { useWavesurfer } from "@wavesurfer/react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Hover from "wavesurfer.js/dist/plugins/hover.esm.js";
import Regions, { type Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import Timeline from "wavesurfer.js/dist/plugins/timeline.esm.js";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { HaloProgress } from "@/components/ui/halo-progress";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { backend, type Preview, toFailure, type Trim } from "@/lib/backend";
import { folderName, formatTime, parseTime } from "@/lib/display";
import {
  chosenTracks,
  hasVideo,
  isBusy,
  type Item,
  type Output,
  select,
  setTrim,
  useQueue,
} from "@/lib/queue";
import { toggleMute, useSettings } from "@/lib/settings";
import { IconButton } from "./IconButton";

/** The shortest piece that can be kept, in seconds. */
const SHORTEST = 0.05;
/** Closer to an end than this counts as the end. */
const SNAP = 0.01;

/** Lets the app's keyboard shortcuts reach whichever waveform is open. */
export const player: {
  current: {
    toggle: () => void;
    skip: (seconds: number) => void;
    markStart: () => void;
    markEnd: () => void;
    toggleLoop: () => void;
    toggleMute: () => void;
    place: () => Place;
    /** Set when it's a finished file, not the video. */
    isResult: boolean;
  } | null;
} = { current: null };

type Hearing = "source" | "result";
/** A moment in a video, on the video's own clock. */
type Place = { id: string; seconds: number; playing: boolean };

/** Kept while moving through the list, and forgotten when the app closes. */
export const usePlayback = create<{
  loop: boolean;
  hearing: Hearing;
  resume: Place | null;
  /** The video in the list whose finished file is playing. */
  playing: string | null;
}>()(() => ({
  loop: false,
  hearing: "source",
  resume: null,
  playing: null,
}));
const toggleLoop = () => usePlayback.setState((s) => ({ loop: !s.loop }));

/** Changes sides at the same moment, so the two can be compared. */
function hear(hearing: Hearing) {
  if (hearing === usePlayback.getState().hearing) return;
  usePlayback.setState((s) => ({ hearing, resume: player.current?.place() ?? s.resume }));
}

/** Plays a finished file from the list, or pauses it if it's the one playing. */
export function playResult(item: Item) {
  const [first] = item.outputs;
  if (!first) return;
  const open = player.current;
  if (open?.isResult && open.place().id === item.id) {
    open.toggle();
    return;
  }
  // It starts once the player has opened it.
  usePlayback.setState({
    hearing: "result",
    resume: { id: item.id, seconds: first.start, playing: true },
  });
  select(item.id);
}

function trimOf(start: number, end: number, duration: number): Trim | null {
  const from = start <= SNAP ? 0 : start;
  const toEnd = end >= duration - SNAP;
  return from === 0 && toEnd ? null : { start: from, end: toEnd ? duration : end, toEnd };
}

const TYPES: Record<string, string> = {
  wav: "audio/wav",
  flac: "audio/flac",
  mp3: "audio/mpeg",
  m4a: 'audio/mp4; codecs="mp4a.40.2"',
  opus: 'audio/ogg; codecs="opus"',
  ogg: 'audio/ogg; codecs="vorbis"',
};

/** Whether this webview says it can play a file. It can still turn out to be wrong. */
function canPlay(path: string) {
  const type = TYPES[path.split(".").at(-1)?.toLowerCase() ?? ""];
  return type !== undefined && document.createElement("audio").canPlayType(type) !== "";
}

/** A canvas can't read CSS variables, so the theme's colours are looked up here. */
function waveColors() {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return { waveColor: token("--wave"), progressColor: token("--primary") };
}

const TIMELINE = 18;

const smallTime = (seconds: number) => formatTime(seconds, 0);

function TimeField({
  label,
  value,
  check,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  check: (seconds: number) => string | null;
  onChange: (seconds: number) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const seconds = parseTime(draft);
    const wrong = seconds === null ? "Use a time like 1:23.4" : check(seconds);
    setProblem(wrong);
    if (wrong === null && seconds !== null) {
      onChange(seconds);
      setDraft(null);
    }
  };
  return (
    <div className="relative flex items-center gap-2">
      <label className="text-muted-foreground" htmlFor={id}>
        {label}
      </label>
      <Input
        aria-describedby={problem ? `${id}-problem` : undefined}
        aria-invalid={problem !== null || undefined}
        className="h-7 w-28 font-mono text-xs tabular-nums"
        disabled={disabled}
        id={id}
        onBlur={() => {
          commit();
          // Leaving the box puts back the last good time.
          setDraft(null);
          setProblem(null);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          setProblem(null);
        }}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setDraft(null);
            setProblem(null);
          }
        }}
        spellCheck={false}
        value={draft ?? formatTime(value)}
      />
      {problem ? (
        <span
          className="absolute top-full left-0 z-20 mt-1 rounded-sm border bg-popover px-2 py-1 text-xs whitespace-nowrap text-destructive"
          id={`${id}-problem`}
          role="alert"
        >
          {problem}
        </span>
      ) : null}
    </div>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return (
    <div
      className="plate @container h-12 shrink-0 border-b px-4"
      onClick={(event) => {
        // After a click with the mouse, Space should play, not press the same button again.
        const button = (event.target as HTMLElement).closest<HTMLElement>("button:not([role])");
        if (event.detail > 0) button?.blur();
      }}
    >
      <div className="flex h-full items-center gap-3 @min-[1180px]:gap-4">{children}</div>
    </div>
  );
}

function Volume() {
  const volume = useSettings((s) => s.volume);
  const muted = useSettings((s) => s.muted);
  const change = useSettings((s) => s.change);
  const silent = muted || volume === 0;
  const Icon = silent ? VolumeX : volume < 50 ? Volume1 : Volume2;
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <IconButton keys="M" label={silent ? "Unmute" : "Mute"} onClick={toggleMute}>
        <Icon />
      </IconButton>
      <div className="w-16 @min-[1080px]:w-20">
        <Slider
          aria-label="Volume"
          className={muted ? "opacity-50" : undefined}
          max={100}
          min={0}
          onValueChange={(value) => change({ volume: Number(value), muted: false })}
          value={volume}
        />
      </div>
    </div>
  );
}

function HearingSwitch() {
  const hearing = usePlayback((s) => s.hearing);
  const choices: [Hearing, string][] = [
    ["source", "Source"],
    ["result", "Result"],
  ];
  return (
    <div aria-label="Listen to" className="flex shrink-0 rounded-md border p-px" role="group">
      {choices.map(([value, label]) => (
        <Button
          aria-pressed={hearing === value}
          className={hearing === value ? undefined : "text-muted-foreground"}
          key={value}
          onClick={() => hear(value)}
          size="xs"
          variant={hearing === value ? "secondary" : "ghost"}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

/** Names the finished file being played, or offers a choice when there are several. */
function ResultPicker({
  outputs,
  output,
  onPick,
}: {
  outputs: Output[];
  output: Output;
  onPick: (path: string) => void;
}) {
  if (outputs.length === 1) {
    return (
      <p className="min-w-0 truncate text-muted-foreground" title={output.path}>
        {folderName(output.path)}
      </p>
    );
  }
  const choices = outputs.map(({ path }) => ({ value: path, label: folderName(path) }));
  return (
    <Select items={choices} onValueChange={(path) => path && onPick(path)} value={output.path}>
      <SelectTrigger aria-label="File to play" className="max-w-96 min-w-0" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        align="start"
        alignItemWithTrigger={false}
        className="w-max max-w-[32rem] min-w-(--anchor-width)"
      >
        {choices.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type Sides = {
  /** Where in the video this sound begins. */
  offset: number;
  /** Set while a finished file is playing instead of the video. */
  picker: ReactNode;
  /** Set once there is a finished file to compare with. */
  hearing: ReactNode;
};

function Waveform({
  item,
  preview,
  offset,
  picker,
  hearing,
  onUnplayable,
}: Sides & { item: Item; preview: Preview; onUnplayable: () => void }) {
  const isSource = picker === null;
  const container = useRef<HTMLDivElement>(null);
  const [regions] = useState(() => Regions.create());
  const [region, setRegion] = useState<Region | null>(null);
  const [zoom, setZoom] = useState(0);
  const [live, setLive] = useState<Trim | null>(null);
  const original = useSettings((s) => s.kind === "original");
  const volume = useSettings((s) => s.volume);
  const muted = useSettings((s) => s.muted);
  const theme = useSettings((s) => s.theme);
  // New options would open the file again and stop it, so these never change.
  const [firstColors] = useState(waveColors);
  const loop = usePlayback((s) => s.loop);
  const { duration } = preview;
  const locked = isBusy(item);
  const { id } = item;

  const plugins = useMemo(
    () => [
      regions,
      Timeline.create({
        height: TIMELINE,
        secondaryLabelOpacity: 0.6,
        insertPosition: "beforebegin",
        formatTimeCallback: smallTime,
        style: { fontFamily: "JetBrains Mono Variable", fontSize: "10px", color: "var(--muted-foreground)" },
      }),
      Hover.create({
        lineColor: "var(--foreground)",
        lineWidth: 1,
        labelColor: "var(--foreground)",
        labelBackground: "var(--popover)",
        labelSize: 11,
        formatTimeCallback: (seconds) => formatTime(seconds, 2),
      }),
    ],
    [regions],
  );
  const peaks = useMemo(() => [preview.peaks], [preview]);
  const { wavesurfer, isReady, isPlaying, currentTime } = useWavesurfer({
    container,
    url: backend.audioUrl(preview.audio),
    peaks,
    duration,
    height: 100,
    normalize: true,
    ...firstColors,
    cursorColor: "var(--foreground)",
    cursorWidth: 1,
    barWidth: 2,
    barGap: 1,
    barRadius: 1,
    dragToSeek: false,
    plugins,
  });

  // Another theme repaints the waveform while it plays on.
  useEffect(() => {
    wavesurfer?.setOptions(waveColors());
  }, [wavesurfer, theme]);

  // The waveform fills what the timeline and any scrollbar leave free.
  useEffect(() => {
    const box = container.current;
    if (!box || !wavesurfer) return;
    const fill = () => {
      const scrollbar = zoom > 0 ? 12 : 0;
      wavesurfer.setOptions({ height: Math.max(24, box.clientHeight - TIMELINE - scrollbar) });
    };
    const observer = new ResizeObserver(fill);
    observer.observe(box);
    return () => observer.disconnect();
  }, [wavesurfer, zoom]);

  // The trim belongs to the video. A finished file plays from end to end.
  const trim = isSource ? (live ?? item.trim) : null;
  const start = trim?.start ?? 0;
  const end = trim?.end ?? duration;

  useEffect(() => {
    wavesurfer?.setVolume(volume / 100);
    wavesurfer?.setMuted(muted);
  }, [wavesurfer, volume, muted]);

  useEffect(() => {
    if (!wavesurfer) return;
    if (wavesurfer.getMediaElement()?.error) onUnplayable();
    return wavesurfer.on("error", onUnplayable);
  }, [wavesurfer, onUnplayable]);

  // Playing stops at the end of the trim, or goes back to its start.
  const section = useRef({ start, end, loop });
  useEffect(() => {
    section.current = { start, end, loop };
  }, [start, end, loop]);
  useEffect(() => {
    if (!wavesurfer) return;
    let last = 0;
    const stops = [
      wavesurfer.on("timeupdate", (now) => {
        const { start, end, loop } = section.current;
        // Jumping past the end is allowed. Only playing up to it counts.
        const jumped = wavesurfer.getMediaElement()?.seeking;
        const reached = last < end && now >= end && !jumped && wavesurfer.isPlaying();
        last = now;
        if (!reached) return;
        if (!loop) wavesurfer.pause();
        wavesurfer.setTime(loop ? start : end);
      }),
      wavesurfer.on("finish", () => {
        if (!section.current.loop) return;
        wavesurfer.setTime(section.current.start);
        wavesurfer.play().catch((err) => console.error("playback", err));
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [wavesurfer]);

  useEffect(() => {
    if (!wavesurfer || !isReady || !isSource) return;
    const made = regions.addRegion({
      id: "trim",
      start: 0,
      end: duration,
      drag: false,
      resize: true,
      minLength: SHORTEST,
      color: "transparent",
    });
    const stops = [
      regions.on("region-update", (r) => setLive({ start: r.start, end: r.end, toEnd: false })),
      regions.on("region-updated", (r) => {
        setLive(null);
        setTrim(id, trimOf(r.start, r.end, duration));
      }),
    ];
    setRegion(made);
    return () => {
      for (const stop of stops) stop();
      made.remove();
      setRegion(null);
    };
  }, [wavesurfer, isReady, isSource, regions, duration, id]);

  // Typed times, shortcuts and Reset move the handles too.
  useEffect(() => {
    region?.setOptions({
      start: item.trim?.start ?? 0,
      end: item.trim?.end ?? duration,
      resize: !locked,
    });
  }, [region, item.trim, duration, locked]);

  const fit = (container.current?.clientWidth ?? 800) / duration;
  const closest = Math.max(fit, Math.min(400, (preview.peaks.length / duration) * 3));
  useEffect(() => {
    if (!wavesurfer || !isReady) return;
    wavesurfer.zoom(zoom === 0 ? 0 : fit * (closest / fit) ** (zoom / 100));
  }, [wavesurfer, isReady, zoom, fit, closest]);

  const toggle = useCallback(() => {
    if (!wavesurfer) return;
    if (wavesurfer.isPlaying()) {
      wavesurfer.pause();
      return;
    }
    const now = wavesurfer.getCurrentTime();
    if (now < start || now >= end - SHORTEST) wavesurfer.setTime(start);
    wavesurfer.play().catch((err) => console.error("playback", err));
  }, [wavesurfer, start, end]);

  useEffect(() => {
    if (!wavesurfer || !isReady) return;
    const mark = (from: number, to: number) => {
      if (isSource && !locked && to - from >= SHORTEST) setTrim(id, trimOf(from, to, duration));
    };
    player.current = {
      toggle,
      skip: (seconds) => {
        const to = wavesurfer.getCurrentTime() + seconds;
        wavesurfer.setTime(Math.min(duration, Math.max(0, to)));
      },
      toggleLoop,
      toggleMute,
      place: () => ({
        id,
        seconds: wavesurfer.getCurrentTime() + offset,
        playing: wavesurfer.isPlaying(),
      }),
      markStart: () => mark(wavesurfer.getCurrentTime(), end),
      markEnd: () => mark(start, wavesurfer.getCurrentTime()),
      isResult: !isSource,
    };
    return () => {
      player.current = null;
    };
  }, [wavesurfer, isReady, isSource, toggle, locked, id, duration, start, end, offset]);

  // The row in the list shows that it's playing.
  useEffect(() => {
    if (!isPlaying || isSource) return;
    usePlayback.setState({ playing: id });
    return () => usePlayback.setState({ playing: null });
  }, [isPlaying, isSource, id]);

  // Picks up where the other side left off.
  useEffect(() => {
    if (!wavesurfer || !isReady) return;
    const { resume } = usePlayback.getState();
    usePlayback.setState({ resume: null });
    if (resume?.id !== id) return;
    const at = resume.seconds - offset;
    wavesurfer.setTime(at >= 0 && at < duration - SHORTEST ? at : 0);
    if (resume.playing) wavesurfer.play().catch((err) => console.error("playback", err));
  }, [wavesurfer, isReady, id, offset, duration]);

  const hint = !trim
    ? undefined
    : original
      ? "Original cuts at the nearest audio packet, usually within 0.03 seconds."
      : `Keeps ${formatTime(end - start, 1)}`;

  return (
    <>
      <Bar>
        <IconButton
          disabled={!isReady}
          keys="Space"
          label={isPlaying ? "Pause" : "Play"}
          onClick={toggle}
          size="icon"
          variant="secondary"
        >
          {isPlaying ? <Pause className="fill-current" /> : <Play className="fill-current" />}
        </IconButton>
        <Volume />
        <IconButton
          aria-pressed={loop}
          className={loop ? undefined : "text-muted-foreground"}
          keys="L"
          label={item.trim && isSource ? "Loop the trimmed part" : "Loop"}
          onClick={toggleLoop}
          variant={loop ? "secondary" : "ghost"}
        >
          <Repeat />
        </IconButton>
        <span className="font-mono text-xs whitespace-nowrap tabular-nums">
          {formatTime(currentTime, 1)}
          <span className="hidden text-muted-foreground @min-[1080px]:inline">
            {" "}
            / {formatTime(duration, 1)}
          </span>
        </span>
        <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
        {picker}
        {isSource ? (
          <>
            <TimeField
              check={(s) => (s > end - SHORTEST ? "The start has to come before the end" : null)}
              disabled={locked}
              label="Start"
              onChange={(s) => setTrim(id, trimOf(s, end, duration))}
              value={start}
            />
            <TimeField
              check={(s) =>
                s > duration + SNAP
                  ? `This video ends at ${formatTime(duration)}`
                  : s < start + SHORTEST
                    ? "The end has to come after the start"
                    : null
              }
              disabled={locked}
              label="End"
              onChange={(s) => setTrim(id, trimOf(start, s, duration))}
              value={end}
            />
            {item.trim ? (
              <Button disabled={locked} onClick={() => setTrim(id, null)} size="sm" variant="ghost">
                <RotateCcw /> Reset
              </Button>
            ) : null}
          </>
        ) : null}
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={hint}>
          <span className="hidden @min-[1010px]:inline">{hint}</span>
        </p>
        <div className="flex w-24 shrink-0 @min-[1180px]:w-36 items-center gap-2">
          <ZoomIn aria-hidden className="size-4 text-muted-foreground" />
          <Slider
            aria-label="Zoom"
            max={100}
            min={0}
            onValueChange={(value) => setZoom(Number(value))}
            value={zoom}
          />
        </div>
        {hearing}
      </Bar>
      <div className="min-h-0 flex-1 px-4 pt-1.5 pb-3">
        <div className="wave h-full overflow-hidden" ref={container} />
      </div>
    </>
  );
}

function Message({ children }: { children: ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center px-6 text-center text-muted-foreground">
      {children}
    </div>
  );
}

type Loaded =
  | { state: "loading"; seconds: number }
  | { state: "ready"; preview: Preview }
  | { state: "failed"; message: string };

/** What to play: one track of the video, or one finished file. */
type Sound = { path: string; stream: number | null; duration: number };

function Loader({ item, sound, offset, picker, hearing }: Sides & { item: Item; sound: Sound }) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading", seconds: 0 });
  const { id } = item;
  const { path, stream, duration } = sound;
  const [convert, setConvert] = useState(() => stream === null && !canPlay(path));
  const onUnplayable = useCallback(() => {
    if (stream === null) setConvert(true);
  }, [stream]);
  useEffect(() => {
    let current = true;
    setLoaded({ state: "loading", seconds: 0 });
    const onSeconds = (seconds: number) => {
      if (current) setLoaded((l) => (l.state === "loading" ? { state: "loading", seconds } : l));
    };
    // Moving quickly down the list shouldn't start work for every row passed.
    const delay = usePlayback.getState().resume?.id === id ? 0 : 150;
    const wait = setTimeout(() => {
      const making =
        stream === null
          ? backend.result(path, convert, onSeconds)
          : backend.preview(path, stream, onSeconds);
      making
        .then((preview) => {
          if (current) setLoaded({ state: "ready", preview });
        })
        .catch((err) => {
          if (current) setLoaded({ state: "failed", message: toFailure(err).message });
        });
    }, delay);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [id, path, stream, convert]);

  if (loaded.state === "ready") {
    return (
      <Waveform
        hearing={hearing}
        item={item}
        offset={offset}
        onUnplayable={onUnplayable}
        picker={picker}
        preview={loaded.preview}
      />
    );
  }
  const seconds = loaded.state === "loading" ? loaded.seconds : 0;
  const percent = duration > 0 ? Math.min(99, (seconds / duration) * 100) : null;
  return (
    <>
      {hearing ? (
        <Bar>
          {picker}
          <span className="flex-1" />
          {hearing}
        </Bar>
      ) : null}
      <Message>
        {loaded.state === "failed" ? (
          <>The preview couldn't be made. {loaded.message}</>
        ) : (
          // One that was made earlier opens at once, and shouldn't flash this first.
          <div className="flex w-64 animate-in flex-col gap-3 fade-in-0 delay-300 fill-mode-backwards">
            <span>Drawing the waveform</span>
            <HaloProgress aria-label="Drawing the waveform" value={percent} />
          </div>
        )}
      </Message>
    </>
  );
}

export function Dock() {
  const item = useQueue((s) => s.items.find((i) => i.id === s.selectedId));
  const hearing = usePlayback((s) => s.hearing);
  const [picked, setPicked] = useState<string | null>(null);
  let body: ReactNode;
  if (!item) {
    body = <Message>Select a video to hear it and trim it.</Message>;
  } else if (item.phase === "probing") {
    body = <Message>Reading the file</Message>;
  } else if (item.phase === "noAudio") {
    body = <Message>There is no audio in this video.</Message>;
  } else {
    const track = chosenTracks(item)[0];
    const outputs = item.phase === "done" ? item.outputs : [];
    const output = outputs.find((o) => o.path === picked) ?? outputs[0];
    // Without its video, there is only the finished file to hear.
    const switcher = output && hasVideo(item) ? <HearingSwitch /> : null;
    if (output && (hearing === "result" || !hasVideo(item))) {
      body = (
        <Loader
          hearing={switcher}
          item={item}
          key={`result:${output.path}`}
          offset={output.start}
          picker={<ResultPicker onPick={setPicked} output={output} outputs={outputs} />}
          sound={{ path: output.path, stream: null, duration: output.duration }}
        />
      );
    } else if (track) {
      body = (
        <Loader
          hearing={switcher}
          item={item}
          key={`${item.id}:${track.streamIndex}`}
          offset={0}
          picker={null}
          sound={{
            path: item.path,
            stream: track.streamIndex,
            duration: track.duration ?? item.info?.duration ?? 0,
          }}
        />
      );
    } else {
      body = <Message>This file can't be previewed.</Message>;
    }
  }
  return (
    <section aria-label="Waveform" className="flex h-full flex-col bg-card">
      {body}
    </section>
  );
}
