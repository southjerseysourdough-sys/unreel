import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useState } from "react";
import { About } from "@/app/About";
import { Dock, player } from "@/app/Dock";
import { Empty } from "@/app/Empty";
import { Inspector } from "@/app/Inspector";
import { panel, quick } from "@/app/motion";
import { pickFiles, pickFolder } from "@/app/picking";
import { Queue } from "@/app/Queue";
import { QuitPrompt } from "@/app/QuitPrompt";
import { Themes } from "@/app/Themes";
import { TopBar } from "@/app/TopBar";
import { NoiseTexture } from "@/components/ui/noise-texture";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { backend } from "@/lib/backend";
import { addPaths, extractReady, useQueue } from "@/lib/queue";

/** Files dropped on the window, opened with the app, or sent by a second launch. */
function useIncomingFiles() {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const drop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") setDragging(true);
      if (payload.type === "leave" || payload.type === "drop") setDragging(false);
      if (payload.type === "drop") void addPaths(payload.paths);
    });
    const opened = listen<string[]>("files-opened", (event) => void addPaths(event.payload));
    void backend.takeOpenedPaths().then(addPaths);
    return () => {
      void drop.then((off) => off());
      void opened.then((off) => off());
    };
  }, []);
  return dragging;
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      // Dialogs, menus and open lists handle their own keys.
      if (event.defaultPrevented || target.closest("[role=dialog],[role=menu],[role=listbox]")) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (key === "o") {
          event.preventDefault();
          void (event.shiftKey ? pickFolder() : pickFiles());
        } else if (key === "enter") {
          event.preventDefault();
          extractReady();
        }
        return;
      }
      // Typing in a box, or in a closed list, which picks a choice by its first letter.
      const onSlider = target.matches("input[type=range]");
      if (event.altKey || (target.closest("input,textarea,[role=combobox]") && !onSlider)) return;
      const onRow = target.matches("[data-row]");
      const arrow = { arrowleft: -1, arrowright: 1 }[key];
      if (arrow) {
        // Sliders and the bars between panels use the arrow keys themselves.
        if (onSlider || target.closest("[role=separator]")) return;
        event.preventDefault();
        player.current?.skip(arrow * (event.shiftKey ? 1 : 5));
      } else if (key === " " && (onRow || onSlider || !target.closest("button,summary,[role]"))) {
        event.preventDefault();
        if (!event.repeat) player.current?.toggle();
      } else if (event.repeat) {
        // Holding a letter down shouldn't flick a setting on and off.
      } else if (key === "m") {
        player.current?.toggleMute();
      } else if (key === "l") {
        player.current?.toggleLoop();
      } else if (key === "i") {
        player.current?.markStart();
      } else if (key === "o") {
        player.current?.markEnd();
      }
    };
    // A row is a button, which would also click when Space is let go.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " " && (event.target as HTMLElement).matches("[data-row]")) {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);
}

function Workspace({ dragging }: { dragging: boolean }) {
  return (
    <ResizablePanelGroup orientation="vertical">
      <ResizablePanel minSize={220} style={{ overflow: "hidden" }}>
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel minSize={520} style={{ overflow: "hidden" }}>
            <div className="relative h-full">
              {/* The drop area shrinks into this. */}
              <motion.div
                className="absolute inset-0 bg-background"
                layoutId="stage"
                style={{ borderRadius: 0 }}
                transition={panel}
              />
              <motion.div
                animate={{ opacity: 1 }}
                className="relative h-full"
                initial={{ opacity: 0 }}
                transition={{ ...quick, delay: 0.12 }}
              >
                <Queue dragging={dragging} />
              </motion.div>
            </div>
          </ResizablePanel>
          <ResizableHandle aria-label="Resize the settings" />
          <ResizablePanel
            defaultSize={320}
            groupResizeBehavior="preserve-pixel-size"
            maxSize={440}
            minSize={290}
            style={{ overflow: "hidden" }}
          >
            <motion.div
              animate={{ opacity: 1, x: 0 }}
              className="h-full"
              initial={{ opacity: 0, x: 48 }}
              transition={panel}
            >
              <Inspector />
            </motion.div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </ResizablePanel>
      <ResizableHandle aria-label="Resize the waveform" />
      <ResizablePanel
        defaultSize={210}
        groupResizeBehavior="preserve-pixel-size"
        maxSize={420}
        minSize={150}
        style={{ overflow: "hidden" }}
      >
        <motion.div
          animate={{ opacity: 1, y: 0 }}
          className="h-full"
          initial={{ opacity: 0, y: 48 }}
          transition={panel}
        >
          <Dock />
        </motion.div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

export default function App() {
  const empty = useQueue((s) => s.items.length === 0);
  const [about, setAbout] = useState(false);
  const [themes, setThemes] = useState(false);
  const dragging = useIncomingFiles();
  useShortcuts();
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delay={400}>
        <div className="relative flex h-full flex-col">
          <TopBar empty={empty} onAbout={() => setAbout(true)} onThemes={() => setThemes(true)} />
          <main className="relative min-h-0 flex-1 overflow-hidden">
            <AnimatePresence initial={false}>
              {empty ? (
                <motion.div
                  animate={{ opacity: 1 }}
                  className="absolute inset-0 p-5"
                  exit={{ opacity: 0 }}
                  initial={{ opacity: 0 }}
                  key="empty"
                  transition={quick}
                >
                  <motion.div
                    className="absolute inset-5 bg-card"
                    layoutId="stage"
                    style={{ borderRadius: 4 }}
                    transition={panel}
                  />
                  <Empty dragging={dragging} />
                </motion.div>
              ) : (
                <motion.div
                  className="absolute inset-0"
                  exit={{ opacity: 0 }}
                  key="workspace"
                  transition={quick}
                >
                  <Workspace dragging={dragging} />
                </motion.div>
              )}
            </AnimatePresence>
          </main>
          <NoiseTexture className="z-30" />
        </div>
        <About onOpenChange={setAbout} open={about} />
        <Themes onOpenChange={setThemes} open={themes} />
        <QuitPrompt />
        <Toaster offset={{ top: 58 }} position="top-center" />
      </TooltipProvider>
    </MotionConfig>
  );
}
