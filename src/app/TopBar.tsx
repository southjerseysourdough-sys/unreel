import { FilePlus, FolderPlus, Info, Square } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { HaloProgress } from "@/components/ui/halo-progress";
import { cancelAll, isBusy, useQueue } from "@/lib/queue";
import { IconButton } from "./IconButton";
import { Logo } from "./Logo";
import { MOD, pickFiles, pickFolder } from "./picking";
import { quick } from "./motion";

function Overall() {
  const items = useQueue((s) => s.items);
  const batch = useQueue((s) => s.batch);
  const run = items.filter((item) => batch.includes(item.id));
  const ended = run.filter((item) => !isBusy(item)).length;
  const done = run.reduce((sum, i) => sum + (isBusy(i) ? (i.progress ?? 0) : 1), 0);
  const percent = run.length > 0 ? (done / run.length) * 100 : 0;
  return (
    <AnimatePresence>
      {run.some(isBusy) ? (
        <motion.div
          animate={{ opacity: 1 }}
          className="flex items-center gap-3"
          exit={{ opacity: 0 }}
          initial={{ opacity: 0 }}
          transition={quick}
        >
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {ended} of {run.length}
          </span>
          <HaloProgress aria-label="Overall progress" className="w-56" value={percent} />
          <span className="w-9 text-right font-mono text-xs tabular-nums">
            {Math.floor(percent)}%
          </span>
          <Button onClick={cancelAll} size="sm" variant="outline">
            <Square className="size-3! fill-current" />
            Cancel all
          </Button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function TopBar({ empty, onAbout }: { empty: boolean; onAbout: () => void }) {
  return (
    <header className="relative z-10 flex h-12 shrink-0 items-center gap-2.5 border-b px-4">
      <Logo className="h-5 text-primary" />
      <h1 className="font-display text-[22px] leading-none font-extrabold tracking-wide uppercase">
        Unreel
      </h1>
      <div className="ml-auto flex items-center gap-1.5">
        <Overall />
        {empty ? null : (
          <>
            <span aria-hidden className="mx-1.5 h-5 w-px bg-border" />
            <IconButton keys={`${MOD}O`} label="Add videos" onClick={pickFiles}>
              <FilePlus />
            </IconButton>
            <IconButton keys={`${MOD}Shift+O`} label="Add a folder" onClick={pickFolder}>
              <FolderPlus />
            </IconButton>
          </>
        )}
        <IconButton label="About and licenses" onClick={onAbout}>
          <Info />
        </IconButton>
      </div>
    </header>
  );
}
