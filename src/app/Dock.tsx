import { Pause, Play, RotateCcw, ZoomIn } from "lucide-react";
import { useWavesurfer } from "@wavesurfer/react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Hover from "wavesurfer.js/dist/plugins/hover.esm.js";
import Regions, { type Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import Timeline from "wavesurfer.js/dist/plugins/timeline.esm.js";
import { Button } from "@/components/ui/button";
import { HaloProgress } from "@/components/ui/halo-progress";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { backend, type Preview, toFailure, type Trim } from "@/lib/backend";
import { formatTime, parseTime } from "@/lib/display";
import { chosenTracks, isBusy, type Item, setTrim, useQueue } from "@/lib/queue";
import { useSettings } from "@/lib/settings";
import { IconButton } from "./IconButton";

/** The shortest piece that can be kept, in seconds. */
const SHORTEST = 0.05;
/** Closer to an end than this counts as the end. */
const SNAP = 0.01;

/** Lets the app's keyboard shortcuts reach whichever waveform is open. */
export const player: {
  current: { toggle: () => void; markStart: () => void; markEnd: () => void } | null;
} = { current: null };

function trimOf(start: number, end: number, duration: number): Trim | null {
  const from = start <= SNAP ? 0 : start;
  const to = end >= duration - SNAP ? duration : end;
  return from === 0 && to === duration ? null : { start: from, end: to };
}

/** A canvas can't read CSS variables, so the theme's colours are looked up here. */
function token(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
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
          className="absolute bottom-full left-0 z-10 mb-1 rounded-sm border bg-popover px-2 py-1 text-xs whitespace-nowrap text-destructive"
          id={`${id}-problem`}
          role="alert"
        >
          {problem}
        </span>
      ) : null}
    </div>
  );
}

function Waveform({ item, preview }: { item: Item; preview: Preview }) {
  const container = useRef<HTMLDivElement>(null);
  const [regions] = useState(() => Regions.create());
  const [region, setRegion] = useState<Region | null>(null);
  const [zoom, setZoom] = useState(0);
  const [live, setLive] = useState<Trim | null>(null);
  const original = useSettings((s) => s.kind === "original");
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
        style: { fontFamily: "JetBrains Mono Variable", fontSize: "10px", color: token("--muted-foreground") },
      }),
      Hover.create({
        lineColor: token("--foreground"),
        lineWidth: 1,
        labelColor: token("--foreground"),
        labelBackground: token("--popover"),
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
    waveColor: token("--wave"),
    progressColor: token("--primary"),
    cursorColor: token("--foreground"),
    cursorWidth: 1,
    barWidth: 2,
    barGap: 1,
    barRadius: 1,
    dragToSeek: false,
    plugins,
  });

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

  const start = live?.start ?? item.trim?.start ?? 0;
  const end = live?.end ?? item.trim?.end ?? duration;

  useEffect(() => {
    if (!wavesurfer || !isReady) return;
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
      regions.on("region-update", (r) => setLive({ start: r.start, end: r.end })),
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
  }, [wavesurfer, isReady, regions, duration, id]);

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
    const inside = now >= start && now < end - SHORTEST;
    wavesurfer.play(inside ? now : start, end).catch((err) => console.error("playback", err));
  }, [wavesurfer, start, end]);

  useEffect(() => {
    if (!wavesurfer || !isReady) return;
    const mark = (from: number, to: number) => {
      if (!locked && to - from >= SHORTEST) setTrim(id, trimOf(from, to, duration));
    };
    player.current = {
      toggle,
      markStart: () => mark(wavesurfer.getCurrentTime(), end),
      markEnd: () => mark(start, wavesurfer.getCurrentTime()),
    };
    return () => {
      player.current = null;
    };
  }, [wavesurfer, isReady, toggle, locked, id, duration, start, end]);

  return (
    <>
      <div className="gunmetal flex h-12 shrink-0 items-center gap-4 border-b px-4">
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
        <span className="font-mono text-xs whitespace-nowrap tabular-nums">
          {formatTime(currentTime, 1)}
          <span className="text-muted-foreground"> / {formatTime(duration, 1)}</span>
        </span>
        <span aria-hidden className="h-5 w-px bg-border" />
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
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {item.trim
            ? original
              ? "Original cuts at the nearest audio packet, usually within 0.03 seconds."
              : `Keeps ${formatTime(end - start, 1)}`
            : null}
        </p>
        <div className="flex w-36 shrink-0 items-center gap-2">
          <ZoomIn aria-hidden className="size-4 text-muted-foreground" />
          <Slider
            aria-label="Zoom"
            max={100}
            min={0}
            onValueChange={(value) => setZoom(Number(value))}
            value={zoom}
          />
        </div>
      </div>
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

function Loader({ item, stream, duration }: { item: Item; stream: number; duration: number }) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading", seconds: 0 });
  const { path } = item;
  useEffect(() => {
    let current = true;
    // Moving quickly down the list shouldn't start work for every row passed.
    const wait = setTimeout(() => {
      backend
        .preview(path, stream, (seconds) => {
          if (current) setLoaded((l) => (l.state === "loading" ? { state: "loading", seconds } : l));
        })
        .then((preview) => {
          if (current) setLoaded({ state: "ready", preview });
        })
        .catch((err) => {
          if (current) setLoaded({ state: "failed", message: toFailure(err).message });
        });
    }, 150);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [path, stream]);

  if (loaded.state === "ready") return <Waveform item={item} preview={loaded.preview} />;
  if (loaded.state === "failed") {
    return <Message>The preview couldn't be made. {loaded.message}</Message>;
  }
  const percent = duration > 0 ? Math.min(99, (loaded.seconds / duration) * 100) : null;
  return (
    <Message>
      <div className="flex w-64 flex-col gap-3">
        <span>Drawing the waveform</span>
        <HaloProgress aria-label="Drawing the waveform" value={percent} />
      </div>
    </Message>
  );
}

export function Dock() {
  const item = useQueue((s) => s.items.find((i) => i.id === s.selectedId));
  let body: ReactNode;
  if (!item) {
    body = <Message>Select a video to hear it and trim it.</Message>;
  } else if (item.phase === "probing") {
    body = <Message>Reading the file</Message>;
  } else if (item.phase === "noAudio") {
    body = <Message>There is no audio in this video.</Message>;
  } else {
    const track = chosenTracks(item)[0];
    body = track ? (
      <Loader
        duration={track.duration ?? item.info?.duration ?? 0}
        item={item}
        key={`${item.id}:${track.streamIndex}`}
        stream={track.streamIndex}
      />
    ) : (
      <Message>This file can't be previewed.</Message>
    );
  }
  return (
    <section aria-label="Waveform" className="flex h-full flex-col bg-card">
      {body}
    </section>
  );
}
