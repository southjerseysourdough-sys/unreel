import {
  Check,
  FolderOpen,
  ListX,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  TriangleAlert,
  VolumeX,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { memo, type MouseEvent, useMemo, useState } from "react";
import { FilmPeel } from "@/components/FilmPeel";
import { FilmRun } from "@/components/FilmRun";
import StatusMark, { type StatusMarkStatus } from "@/components/StatusMark";
import { BorderBeam } from "@/components/ui/border-beam";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { HaloProgress } from "@/components/ui/halo-progress";
import { Skeleton } from "@/components/ui/skeleton";
import { BIN, formatSize, formatTime, plural, trackDetails } from "@/lib/display";
import { filmStrip } from "@/lib/film-art";
import {
  cancelItem,
  canExtract,
  chosenTracks,
  deleteVideos,
  extractItems,
  hasVideo,
  isAsking,
  isBusy,
  type Item,
  keepVideos,
  type Phase,
  peelFinished,
  removeItems,
  retry,
  select,
  showInFolder,
} from "@/lib/queue";
import { cn } from "@/lib/utils";
import { playResult, usePlayback } from "./Dock";
import { IconButton } from "./IconButton";
import { quick } from "./motion";

const STRIP_HEIGHT = 44;

const STATUS: Record<Phase, StatusMarkStatus> = {
  probing: "running",
  ready: "pending",
  queued: "pending",
  working: "running",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
  noAudio: "cancelled",
};

function Waveform({ peaks }: { peaks: number[] }) {
  const loudest = Math.max(...peaks, 0.05);
  const middle = STRIP_HEIGHT / 2;
  const path = peaks
    .map((peak, i) => {
      const half = Math.max(0.6, (peak / loudest) * (middle - 5));
      return `M${i + 0.5} ${(middle - half).toFixed(1)}V${(middle + half).toFixed(1)}`;
    })
    .join("");
  return (
    <svg
      aria-hidden="true"
      className="absolute inset-0 size-full text-foreground/80"
      preserveAspectRatio="none"
      viewBox={`0 0 ${peaks.length} ${STRIP_HEIGHT}`}
    >
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** The picture side of a row: film, which runs while the audio comes out, then its waveform. */
function Strip({ item, width }: { item: Item; width: number }) {
  const [peeling, setPeeling] = useState(false);
  const running = !useReducedMotion() && item.phase === "working";
  const art = useMemo(() => filmStrip(width, STRIP_HEIGHT, Number(item.id)), [width, item.id]);
  const box = "relative shrink-0";
  const size = { width, height: STRIP_HEIGHT };

  if (item.phase === "probing") return <Skeleton className={box} style={size} />;
  if (item.phase === "noAudio" || (item.phase === "failed" && !item.info)) {
    return (
      <div
        className={cn(box, "grid place-items-center rounded-sm border border-dashed")}
        style={size}
      >
        <VolumeX aria-hidden className="size-4 text-muted-foreground" />
      </div>
    );
  }
  const uncovered = item.reveal === "shown" || item.reveal === "fade";
  const stripHidden = running || uncovered || (item.reveal === "peel" && peeling);
  return (
    <div className={box} style={size}>
      {item.peaks && item.reveal !== "strip" ? <Waveform peaks={item.peaks} /> : null}
      <img
        alt=""
        className={cn(
          "absolute inset-0 size-full",
          // Swapping to the peel has to be instant. Only the calm version fades.
          item.reveal === "peel" ? "transition-none" : "transition-opacity duration-300",
          stripHidden && "opacity-0",
          !stripHidden && (item.phase === "ready" || item.phase === "queued") && "opacity-75",
          !stripHidden && item.phase === "cancelled" && "opacity-35 grayscale",
          !stripHidden && item.phase === "failed" && "opacity-35 grayscale",
        )}
        draggable={false}
        height={STRIP_HEIGHT}
        src={art}
        width={width}
      />
      <AnimatePresence>
        {running ? (
          <motion.div
            animate={{ opacity: 1 }}
            className="absolute inset-0"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            transition={quick}
          >
            <FilmRun height={STRIP_HEIGHT} seed={Number(item.id)} />
          </motion.div>
        ) : null}
      </AnimatePresence>
      {item.reveal === "peel" ? (
        <FilmPeel
          image={art}
          onDone={() => {
            setPeeling(false);
            peelFinished(item.id);
          }}
          onStart={() => setPeeling(true)}
          onUnavailable={() => peelFinished(item.id, "fade")}
        />
      ) : null}
    </div>
  );
}

/** Shows that clicking plays the audio. The row's own button does the work. */
function PlayBadge({ playing }: { playing: boolean }) {
  const Icon = playing ? Pause : Play;
  return (
    <span
      aria-hidden
      className={cn(
        "absolute inset-0 grid place-items-center transition-opacity",
        playing ? "opacity-100" : "opacity-0 group-hover:opacity-100",
      )}
    >
      <span className="grid size-8 place-items-center rounded-full border bg-popover text-foreground">
        <Icon className="size-3.5 fill-current" />
      </span>
    </span>
  );
}

/** Keep the video or not, asked in its row once the audio is out. */
function OriginalChoice({ item }: { item: Item }) {
  const answer = (act: (ids: string[]) => unknown) => (event: MouseEvent<HTMLElement>) => {
    // The buttons are about to go, so the keyboard needs somewhere to be.
    if (event.detail === 0) {
      event.currentTarget.closest("li")?.querySelector<HTMLElement>("[data-row]")?.focus();
    }
    void act([item.id]);
  };
  // Words when there is room for them, and icons when there isn't.
  return (
    <div className="relative flex shrink-0 gap-1">
      <IconButton label="Keep video" onClick={answer(keepVideos)} size="sm" variant="secondary">
        <Check className="@min-[740px]:hidden" />
        <span className="hidden @min-[740px]:inline">Keep video</span>
      </IconButton>
      <IconButton
        label={`Delete video (moves it to the ${BIN})`}
        onClick={answer(deleteVideos)}
        size="sm"
      >
        <Trash2 className="@min-[740px]:hidden" />
        <span className="hidden @min-[740px]:inline">Delete video</span>
      </IconButton>
    </div>
  );
}

function Dots({ parts }: { parts: (string | null)[] }) {
  return (
    <span className="flex min-w-0 gap-x-3 truncate font-mono text-[11px] text-muted-foreground tabular-nums">
      {parts.filter(Boolean).map((part) => (
        <span key={part}>{part}</span>
      ))}
    </span>
  );
}

function Details({ item, playing }: { item: Item; playing: boolean }) {
  const { info, phase, outputs } = item;
  if (phase === "probing") {
    return (
      <span className="flex h-5 items-center">
        <Skeleton className="h-3 w-56" />
        <span className="sr-only">Reading the file</span>
      </span>
    );
  }
  if (phase === "working") {
    const percent = Math.floor((item.progress ?? 0) * 100);
    return (
      <span className="flex h-5 items-center gap-3">
        <HaloProgress
          aria-label={`Extracting ${item.name}`}
          className="max-w-72 flex-1"
          value={item.progress === null ? null : percent}
        />
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
          {item.progress === null ? null : <span className="text-foreground">{percent}%</span>}
          {item.stage === "measuring" ? "  Measuring loudness" : "  Extracting"}
        </span>
      </span>
    );
  }
  if (phase === "failed") {
    return (
      <span className="block truncate text-xs leading-5 text-destructive" title={item.failure?.message}>
        {item.failure?.message}
      </span>
    );
  }
  if (phase === "noAudio") {
    return (
      <span className="block truncate text-xs leading-5 text-muted-foreground">
        This video has no audio track.
      </span>
    );
  }
  if (phase === "done") {
    const warning = outputs.find((o) => o.warning)?.warning;
    const name = outputs[0]?.path.split(/[\\/]/).at(-1) ?? "";
    const size = formatSize(outputs.reduce((sum, o) => sum + o.sizeBytes, 0));
    if (warning) {
      return (
        <span className="flex items-center gap-1.5 text-xs leading-5 text-primary" title={warning}>
          <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{warning}</span>
        </span>
      );
    }
    const Icon = playing ? Pause : Play;
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <Icon
          aria-hidden
          className={cn(
            "size-2.5 shrink-0 fill-current",
            playing ? "text-primary" : "text-muted-foreground",
          )}
        />
        <Dots
          parts={[
            outputs.length > 1 ? plural(outputs.length, "file") : name,
            size,
            item.original === "deleting" ? "Deleting video" : null,
            item.original === "deleted" ? "Video deleted" : null,
          ]}
        />
      </span>
    );
  }
  if (!info) return null;
  const tracks = chosenTracks(item);
  const only = tracks.length === 1 ? tracks[0] : undefined;
  return (
    <Dots
      parts={[
        phase === "cancelled" ? "Cancelled" : phase === "queued" ? "Up next" : null,
        formatTime(info.duration, 0),
        formatSize(info.sizeBytes),
        ...(only ? trackDetails(only) : [plural(tracks.length, "track")]),
        only && info.tracks.length > 1 ? `Track ${only.number} of ${info.tracks.length}` : null,
        item.trim ? "Trimmed" : null,
      ]}
    />
  );
}

export const Row = memo(function Row({
  item,
  selected,
  stripWidth,
}: {
  item: Item;
  selected: boolean;
  stripWidth: number;
}) {
  const first = item.outputs[0];
  const playable = item.phase === "done" && first !== undefined;
  const playing = usePlayback((s) => s.playing === item.id) && playable;
  const retryable = item.phase === "failed" || item.phase === "cancelled";
  return (
    <motion.li
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -16 }}
      initial={{ opacity: 0, y: 8 }}
      layout="position"
      // A finished row sits above its neighbours, so the roll isn't cut off.
      style={{ position: "relative", zIndex: item.reveal === "peel" ? 2 : 0 }}
      transition={quick}
    >
      <ContextMenu>
        <ContextMenuTrigger
          className={cn(
            "group relative flex h-[68px] items-center gap-3.5 rounded-lg border pr-3 pl-3.5 transition-colors",
            selected ? "border-input bg-popover" : "border-transparent hover:bg-card",
          )}
        >
          {/* The whole row selects, while its other buttons stay separate and reachable. */}
          <button
            aria-current={selected || undefined}
            aria-label={
              playable ? `${playing ? "Pause" : "Play"} the audio from ${item.name}` : item.name
            }
            className="absolute inset-0 rounded-[inherit] focus-mark focus-visible:ring-offset-0"
            data-row={item.id}
            onClick={(event) => {
              if (!playable) select(item.id);
              // The second half of a double click would pause it again.
              else if (event.detail < 2) playResult(item);
            }}
            onFocus={() => select(item.id)}
            type="button"
          />
          <StatusMark
            className="pointer-events-none"
            color={
              item.phase === "working" || item.phase === "probing"
                ? "var(--primary)"
                : "var(--muted-foreground)"
            }
            progress={item.phase === "working" ? (item.progress ?? undefined) : undefined}
            status={STATUS[item.phase]}
          />
          <div className="pointer-events-none relative min-w-0 flex-1">
            <div className="truncate font-medium" title={item.path}>
              {item.name}
            </div>
            <Details item={item} playing={playing} />
          </div>
          {isAsking(item) ? <OriginalChoice item={item} /> : null}
          <div className="relative flex w-[60px] shrink-0 justify-end gap-0.5">
            {item.phase === "done" && first ? (
              <IconButton label="Open folder" onClick={() => showInFolder(first.path)}>
                <FolderOpen />
              </IconButton>
            ) : null}
            {retryable ? (
              <IconButton label="Try again" onClick={() => retry([item.id])}>
                <RotateCcw />
              </IconButton>
            ) : null}
            {isBusy(item) ? (
              <IconButton label="Cancel" onClick={() => cancelItem(item.id)}>
                <X />
              </IconButton>
            ) : (
              <IconButton
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                label="Remove from list"
                onClick={() => removeItems([item.id])}
              >
                <X />
              </IconButton>
            )}
          </div>
          <div className="pointer-events-none relative">
            <Strip item={item} width={stripWidth} />
            {playable && item.reveal !== "peel" ? <PlayBadge playing={playing} /> : null}
          </div>
          {item.phase === "working" ? <BorderBeam duration={5} size={90} /> : null}
        </ContextMenuTrigger>
        <ContextMenuContent>
          {isBusy(item) ? (
            <ContextMenuItem onClick={() => cancelItem(item.id)}>
              <X /> Cancel
            </ContextMenuItem>
          ) : (
            <ContextMenuItem
              disabled={!canExtract(item)}
              onClick={() => extractItems([item.id])}
            >
              <Play /> {item.phase === "done" ? "Extract again" : "Extract only this"}
            </ContextMenuItem>
          )}
          {first ? (
            <ContextMenuItem onClick={() => showInFolder(first.path)}>
              <FolderOpen /> Open folder
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem disabled={!hasVideo(item)} onClick={() => showInFolder(item.path)}>
            <FolderOpen /> Show the video
          </ContextMenuItem>
          {playable ? (
            <ContextMenuItem disabled={!hasVideo(item)} onClick={() => void deleteVideos([item.id])}>
              <Trash2 /> Delete the video
            </ContextMenuItem>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => removeItems([item.id])}>
            <ListX /> Remove from list
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </motion.li>
  );
});
