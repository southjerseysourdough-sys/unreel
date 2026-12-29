import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { version } from "../../package.json";
import { Logo } from "./Logo";

type Licenses = typeof import("@/generated/licenses.json");

function License({ name, license, text }: { name: string; license: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="group border-b last:border-b-0" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex items-center gap-2 rounded-sm py-2 focus-mark [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
        />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="max-w-52 truncate font-mono text-[11px] text-muted-foreground">{license}</span>
      </summary>
      {open ? (
        <pre
          className="mb-3 ml-5.5 rounded-sm bg-muted p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
          data-selectable
        >
          {text}
        </pre>
      ) : null}
    </details>
  );
}

export function About({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [licenses, setLicenses] = useState<Licenses | null>(null);
  useEffect(() => {
    if (open) void import("@/generated/licenses.json").then((m) => setLicenses(m.default as Licenses));
  }, [open]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex h-[min(680px,85vh)] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-6 py-5">
          <div className="flex items-center gap-3">
            <Logo className="h-7 text-primary" />
            <DialogTitle className="font-display text-3xl leading-none font-extrabold tracking-wide uppercase">
              Unreel
            </DialogTitle>
            <span className="mt-1.5 font-mono text-xs text-muted-foreground">{version}</span>
          </div>
          <DialogDescription>Pull the audio out of any video.</DialogDescription>
        </DialogHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-7 px-6 py-5">
            <section className="flex flex-col gap-2">
              <h3 className="font-display text-base font-bold tracking-wide">Your responsibility</h3>
              <p className="leading-relaxed">
                Only extract audio you have the right to use. You are responsible for how you use
                Unreel. Its authors and contributors are not responsible for how anyone uses it or
                for anything made with it.
              </p>
              <p className="leading-relaxed text-muted-foreground">
                Unreel comes with no warranty. It works entirely on this computer, and never
                changes your videos or sends anything anywhere.
              </p>
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="font-display text-base font-bold tracking-wide">
                Open source licenses
              </h3>
              <p className="leading-relaxed text-muted-foreground">
                Unreel uses FFmpeg, licensed under the LGPL 3.0. It runs as a separate program next
                to the app, and you can replace it with your own build.
              </p>
              {licenses ? (
                <div>
                  {licenses.featured.map((entry) => (
                    <License key={entry.name} {...entry} />
                  ))}
                  {licenses.others.map((entry) => (
                    <License
                      key={`${entry.packages[0]}:${entry.text.length}`}
                      license={entry.license}
                      name={entry.packages.join(", ")}
                      text={`${entry.packages.join("\n")}\n\n${entry.text}`}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-3 py-2">
                  {[0, 1, 2, 3].map((n) => (
                    <Skeleton className="h-5" key={n} />
                  ))}
                </div>
              )}
            </section>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
