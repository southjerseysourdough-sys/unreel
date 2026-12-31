import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { THEMES, useSettings } from "@/lib/settings";
import { LOOKS } from "@/lib/themes";
import { cn } from "@/lib/utils";

const BARS = [30, 55, 85, 60, 100, 70, 40, 75, 95, 50, 65, 35, 80, 45, 25];
const PLAYED = 6;

/** Each choice wears its own theme, so what it shows is what the window will look like. */
export function Themes({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const theme = useSettings((s) => s.theme);
  const change = useSettings((s) => s.change);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="gap-5 p-6 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl leading-none font-extrabold tracking-wide">Theme</DialogTitle>
          <DialogDescription className="sr-only">Choose the colors of the window.</DialogDescription>
        </DialogHeader>
        <div aria-label="Theme" className="grid grid-cols-3 gap-3" role="radiogroup">
          {THEMES.map((name) => (
            <label className="group relative block" key={name}>
              <input
                checked={theme === name}
                className="peer absolute inset-0 opacity-0"
                name="theme"
                onChange={() => change({ theme: name })}
                type="radio"
                value={name}
              />
              {/* The focus outline is out here, in the window's own colors. */}
              <span aria-hidden className="block rounded-lg outline-offset-2 outline-ring peer-focus-visible:outline-2">
                <span className="block overflow-hidden rounded-lg border bg-background" data-theme={name}>
                  <span className="plate flex h-5 items-center justify-between border-b px-2">
                    <span className="h-1 w-7 rounded-full bg-foreground" />
                    <span className="metal h-2.5 w-5 rounded-sm" />
                  </span>
                  <span className="flex h-12 items-center gap-[3px] px-2 py-2">
                    {BARS.map((height, i) => (
                      <span
                        className={cn("flex-1 rounded-full", i < PLAYED ? "bg-primary" : "bg-wave")}
                        key={i}
                        style={{ height: `${height}%` }}
                      />
                    ))}
                  </span>
                </span>
              </span>
              <span className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground group-hover:text-foreground peer-checked:text-foreground">
                <span
                  aria-hidden
                  className={cn(
                    "size-3 rounded-full border border-input",
                    theme === name && "border-[3.5px] border-foreground",
                  )}
                />
                {LOOKS[name].name}
              </span>
            </label>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
