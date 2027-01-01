import { type CSSProperties, useMemo } from "react";
import { Marquee } from "@/components/ui/marquee";
import { ScrollingWaveform } from "@/components/ui/scrolling-waveform";
import { filmLoop } from "@/lib/film-art";

/** Pixels a second, for the film and the sound alike, so one seems to turn into the other. */
const SPEED = 64;

/** A video being extracted: its film runs into a gate and comes out as sound. */
export function FilmRun({ height, seed }: { height: number; seed: number }) {
  const film = useMemo(() => filmLoop(height, seed), [height, seed]);
  return (
    <div aria-hidden className="absolute inset-0">
      <ScrollingWaveform
        barGap={2}
        barHeight={2}
        barRadius={0}
        barWidth={1.5}
        className="absolute inset-y-0 left-0 w-1/2 mask-[linear-gradient(to_right,transparent,#000_40%)]"
        speed={SPEED}
      />
      <Marquee
        className="absolute inset-y-0 right-0 w-1/2 rounded-r-[3px]"
        repeat={2}
        style={{ "--duration": `${film.length / SPEED}s` } as CSSProperties}
      >
        <img
          alt=""
          className="-mr-1 max-w-none shrink-0"
          draggable={false}
          height={height}
          src={film.src}
          width={film.length + 4}
        />
      </Marquee>
      <div className="metal absolute -inset-y-0.5 left-1/2 w-1 -translate-x-1/2 rounded-sm" />
    </div>
  );
}
