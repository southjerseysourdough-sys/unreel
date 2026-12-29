import { FolderOpen } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  codecName,
  folderName,
  formatSize,
  formatTime,
  originalExtension,
  plural,
  trackDetails,
  trackLabel,
} from "@/lib/display";
import {
  canExtract,
  chosenTracks,
  extractFinished,
  extractItems,
  extractReady,
  hasVideo,
  isBusy,
  type Item,
  setTrack,
  useQueue,
} from "@/lib/queue";
import { type FormatKind, MAX_JOBS, useSettings } from "@/lib/settings";
import type { WavDepth } from "@/lib/backend";
import { MOD, pickDestination } from "./picking";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 border-b px-5 py-3.5 last:border-b-0">
      <h2 className="font-display text-base leading-none font-bold tracking-wide">{title}</h2>
      {children}
    </section>
  );
}

type Choice<T> = { value: T; label: string; note?: string };

function Pick<T extends string | number | null>({
  label,
  value,
  choices,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  choices: Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-muted-foreground" id={id}>
        {label}
      </span>
      <Select
        disabled={disabled}
        items={choices}
        onValueChange={(next) => onChange(next as T)}
        value={value}
      >
        <SelectTrigger aria-labelledby={id} className="w-full min-w-0 data-placeholder:text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end" alignItemWithTrigger={false} className="w-max max-w-96 min-w-(--anchor-width)">
          {choices.map((choice) => (
            <SelectItem key={String(choice.value)} value={choice.value}>
              <span className="flex flex-col">
                <span>{choice.label}</span>
                {choice.note ? (
                  <span className="text-xs text-muted-foreground">{choice.note}</span>
                ) : null}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Toggle({
  label,
  note,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  note: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <label className="flex flex-col" htmlFor={id}>
        <span>{label}</span>
        <span className="text-xs text-muted-foreground" id={`${id}-note`}>
          {note}
        </span>
      </label>
      <Switch
        aria-describedby={`${id}-note`}
        checked={checked}
        className="mt-0.5"
        disabled={disabled}
        id={id}
        onCheckedChange={onChange}
      />
    </div>
  );
}

const FORMATS: Choice<FormatKind>[] = [
  { value: "original", label: "Original", note: "An exact copy, with no quality lost" },
  { value: "wav", label: "WAV", note: "Uncompressed, for editing" },
  { value: "flac", label: "FLAC", note: "Lossless, about half the size of WAV" },
  { value: "mp3", label: "MP3", note: "Small, and plays anywhere" },
  { value: "m4a", label: "M4A (AAC)", note: "Small, and sounds better than MP3" },
];
const DEPTHS: Choice<WavDepth>[] = [
  { value: "int16", label: "16 bit" },
  { value: "int24", label: "24 bit" },
  { value: "float32", label: "32 bit float" },
];
const kbps = (...rates: number[]) => rates.map((value) => ({ value, label: `${value} kbps` }));
const MP3 = kbps(128, 192, 256, 320);
const M4A = kbps(128, 192, 256);
const RATES: Choice<number | null>[] = [
  { value: null, label: "Same as source" },
  { value: 44100, label: "44.1 kHz" },
  { value: 48000, label: "48 kHz" },
];

function FileSection({ item }: { item: Item }) {
  const info = item.info;
  if (!info) return null;
  const tracks = chosenTracks(item);
  const only = tracks.length === 1 ? tracks[0] : undefined;
  const facts: [string, string[]][] = [
    ["File", [formatTime(info.duration, 0), formatSize(info.sizeBytes)]],
    ...(only ? ([["Audio", trackDetails(only)]] as [string, string[]][]) : []),
  ];
  return (
    <Section title="This video">
      <dl className="grid grid-cols-[84px_1fr] gap-x-2 gap-y-1">
        {facts.map(([name, value]) => (
          <div className="contents" key={name}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="flex flex-wrap gap-x-3 font-mono text-xs leading-5 tabular-nums">
              {value.map((part) => (
                <span key={part}>{part}</span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      {info.tracks.length > 1 ? (
        <Pick<number | "all">
          choices={[
            ...info.tracks.map((track) => ({
              value: track.streamIndex,
              label: `${track.number}. ${trackLabel(track) ?? codecName(track)}`,
              note: trackDetails(track).join("  "),
            })),
            { value: "all" as const, label: `All ${info.tracks.length} tracks`, note: "One file for each" },
          ]}
          disabled={!canExtract(item)}
          label="Track"
          onChange={(track) => setTrack(item.id, track)}
          value={item.track}
        />
      ) : null}
    </Section>
  );
}

function OutputSection({ item }: { item: Item | undefined }) {
  const s = useSettings();
  const original = s.kind === "original";
  const extensions = item ? [...new Set(chosenTracks(item).map(originalExtension))] : [];
  return (
    <Section title="Save as">
      <Pick choices={FORMATS} label="Format" onChange={(kind) => s.change({ kind })} value={s.kind} />
      {s.kind === "wav" ? (
        <Pick
          choices={DEPTHS}
          label="Bit depth"
          onChange={(wavDepth) => s.change({ wavDepth })}
          value={s.wavDepth}
        />
      ) : null}
      {s.kind === "mp3" ? (
        <Pick
          choices={MP3}
          label="Bitrate"
          onChange={(mp3Bitrate) => s.change({ mp3Bitrate })}
          value={s.mp3Bitrate}
        />
      ) : null}
      {s.kind === "m4a" ? (
        <Pick
          choices={M4A}
          label="Bitrate"
          onChange={(m4aBitrate) => s.change({ m4aBitrate })}
          value={s.m4aBitrate}
        />
      ) : null}
      {original ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Copies the audio exactly as it is.
          {extensions.length > 0 ? ` This video gives you .${extensions.join(" and .")}.` : ""}
        </p>
      ) : (
        <Pick
          choices={RATES}
          label="Sample rate"
          onChange={(sampleRate) => s.change({ sampleRate })}
          value={s.sampleRate}
        />
      )}
      <Toggle
        checked={!original && s.normalize}
        disabled={original}
        label="Even out loudness"
        note={original ? "Needs a format other than Original" : "Two passes, to −16 LUFS"}
        onChange={(normalize) => s.change({ normalize })}
      />
      <Toggle
        checked={!original && s.soften}
        disabled={original}
        label="Soften cut edges"
        note={original ? "Original is a copy, so it can't be faded" : "A 10 ms fade where you trimmed"}
        onChange={(soften) => s.change({ soften })}
      />
    </Section>
  );
}

function PlaceSection() {
  const s = useSettings();
  return (
    <Section title="Save to">
      <Pick
        choices={[
          { value: "beside" as const, label: "Beside each video" },
          { value: "folder" as const, label: "A folder I choose" },
        ]}
        label="Place"
        onChange={(saveTo) =>
          saveTo === "folder" && !s.folder ? void pickDestination() : s.change({ saveTo })
        }
        value={s.saveTo}
      />
      {s.saveTo === "folder" && s.folder ? (
        <Button
          className="w-full justify-start"
          onClick={pickDestination}
          title={s.folder}
          variant="outline"
        >
          <FolderOpen />
          <span className="truncate">{folderName(s.folder)}</span>
          <span className="ml-auto text-xs text-muted-foreground">Change</span>
        </Button>
      ) : null}
      <div className="grid grid-cols-[84px_1fr] items-center gap-2">
        <span className="text-muted-foreground">At once</span>
        <div className="flex items-center gap-3">
          <Slider
            aria-label="Videos to extract at once"
            max={MAX_JOBS}
            min={1}
            onValueChange={(jobs) => s.change({ jobs: Number(jobs) })}
            step={1}
            value={s.jobs}
          />
          <span className="w-3 text-right font-mono text-xs tabular-nums">{s.jobs}</span>
        </div>
      </div>
    </Section>
  );
}

export function Inspector() {
  const items = useQueue((s) => s.items);
  const selected = useQueue((s) => s.items.find((item) => item.id === s.selectedId));
  const ready = items.filter((item) => item.phase === "ready").length;
  const finished = items.filter((item) => item.phase === "done" && hasVideo(item)).length;
  const busy = items.some(isBusy);
  // With one finished video, the button for the selected video already does this.
  const redoAll = ready === 0 && finished > 1 && !busy;
  return (
    <aside aria-label="Output settings" className="flex h-full flex-col bg-card">
      <ScrollArea className="min-h-0 flex-1">
        {selected ? <FileSection item={selected} /> : null}
        <OutputSection item={selected} />
        <PlaceSection />
      </ScrollArea>
      <div className="flex flex-col gap-2 border-t p-4">
        {redoAll ? (
          <Button className="h-10 w-full text-sm font-semibold" onClick={extractFinished}>
            Extract all {finished} again
          </Button>
        ) : null}
        {ready > 0 ? (
          <Button className="h-10 w-full text-sm font-semibold" onClick={extractReady}>
            {busy ? `Add ${plural(ready, "video")} to the run` : `Extract ${plural(ready, "video")}`}
            <kbd className="font-mono text-[10px] font-medium opacity-65">{MOD}Enter</kbd>
          </Button>
        ) : (
          <Button
            className="h-10 w-full text-sm font-semibold"
            disabled={!selected || !canExtract(selected)}
            onClick={() => selected && extractItems([selected.id])}
            variant="outline"
          >
            {selected && isBusy(selected)
              ? "Extracting"
              : selected && !hasVideo(selected)
                ? "The original video is deleted"
              : redoAll
                ? "Extract only this one again"
                : "Extract this video again"}
          </Button>
        )}
      </div>
    </aside>
  );
}
