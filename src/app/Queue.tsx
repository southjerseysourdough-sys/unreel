import { AnimatePresence, motion } from "motion/react";
import { type KeyboardEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { HaloDropzone } from "@/components/ui/halo-dropzone";
import { ScrollArea } from "@/components/ui/scroll-area";
import { plural } from "@/lib/display";
import { clearFinished, removeItems, retryCancelled, retryFailed, useQueue } from "@/lib/queue";
import { quick } from "./motion";
import { Row } from "./Row";

function useWide() {
  const query = "(min-width: 1600px)";
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => setWide(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return wide;
}

function onListKey(event: KeyboardEvent<HTMLUListElement>) {
  const row = (event.target as HTMLElement).closest<HTMLElement>("[data-row]");
  if (!row) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-row]")];
  const at = rows.indexOf(row);
  const to = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: rows.length - 1,
  }[event.key];
  if (to !== undefined) {
    event.preventDefault();
    rows[Math.min(rows.length - 1, Math.max(0, to))]?.focus();
  } else if ((event.key === "Delete" || event.key === "Backspace") && row.dataset.row) {
    event.preventDefault();
    (rows[at + 1] ?? rows[at - 1])?.focus();
    removeItems([row.dataset.row]);
  }
}

export function Queue({ dragging }: { dragging: boolean }) {
  const items = useQueue((s) => s.items);
  const selectedId = useQueue((s) => s.selectedId);
  const wide = useWide();
  const failed = items.filter((item) => item.phase === "failed").length;
  const cancelled = items.filter((item) => item.phase === "cancelled").length;
  const done = items.filter((item) => item.phase === "done").length;
  return (
    <section aria-label="Videos" className="relative flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 pr-3 pl-5">
        <h2 className="font-medium">{plural(items.length, "video")}</h2>
        <div className="ml-auto flex gap-1">
          {failed > 0 ? (
            <Button onClick={retryFailed} size="sm" variant="ghost">
              Retry {failed} failed
            </Button>
          ) : null}
          {cancelled > 0 ? (
            <Button onClick={retryCancelled} size="sm" variant="ghost">
              Retry {cancelled} cancelled
            </Button>
          ) : null}
          {done > 0 ? (
            <Button onClick={clearFinished} size="sm" variant="ghost">
              Clear finished
            </Button>
          ) : null}
        </div>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <ul className="flex flex-col gap-0.5 px-2 pb-3" onKeyDown={onListKey}>
          <AnimatePresence initial={false}>
            {items.map((item) => (
              <Row
                item={item}
                key={item.id}
                selected={item.id === selectedId}
                stripWidth={wide ? 560 : 300}
              />
            ))}
          </AnimatePresence>
        </ul>
      </ScrollArea>
      <AnimatePresence>
        {dragging ? (
          <motion.div
            animate={{ opacity: 1 }}
            className="absolute inset-0 z-20 bg-background p-3"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            transition={quick}
          >
            <HaloDropzone className="h-full" state="dragging" title="Drop to add" />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
