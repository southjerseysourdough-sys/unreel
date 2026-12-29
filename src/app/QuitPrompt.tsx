import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { plural } from "@/lib/display";
import { isBusy, useQueue } from "@/lib/queue";

/** Asks before closing the window while files are still being extracted. */
export function QuitPrompt() {
  const [open, setOpen] = useState(false);
  const left = useQueue((s) => s.items.filter(isBusy).length);
  useEffect(() => {
    const stop = getCurrentWindow().onCloseRequested((event) => {
      if (useQueue.getState().items.some(isBusy)) {
        event.preventDefault();
        setOpen(true);
      }
    });
    return () => void stop.then((off) => off());
  }, []);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Quit before it's done?</DialogTitle>
          <DialogDescription>
            {left > 0
              ? `${plural(left, "video")} will be cancelled. Finished files are kept.`
              : "Everything has finished, so it's safe to quit."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => setOpen(false)} variant="outline">
            Keep going
          </Button>
          <Button onClick={() => void getCurrentWindow().destroy()}>Quit Unreel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
