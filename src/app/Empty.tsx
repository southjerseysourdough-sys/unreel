import { FilePlus, FolderPlus } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { HaloDropzone } from "@/components/ui/halo-dropzone";
import { filmStrip } from "@/lib/film-art";
import { MOD, pickFiles, pickFolder } from "./picking";

export function Empty({ dragging }: { dragging: boolean }) {
  const art = useMemo(() => filmStrip(520, 76, 3), []);
  return (
    <HaloDropzone
      className="h-full"
      hint={dragging ? null : "Drop videos or folders anywhere in this window. Everything stays on your computer."}
      icon={<img alt="" draggable={false} height={76} src={art} width={520} />}
      onActivate={pickFiles}
      state={dragging ? "dragging" : "idle"}
      title={dragging ? "Let go to add them" : "Pull the audio out of any video"}
    >
      {/* Kept in place while dragging, so nothing jumps. */}
      <div className={dragging ? "invisible flex gap-2" : "flex gap-2"}>
        <Button onClick={pickFiles} size="lg" title={`${MOD}O`}>
          <FilePlus /> Choose videos
        </Button>
        <Button onClick={pickFolder} size="lg" title={`${MOD}Shift+O`} variant="outline">
          <FolderPlus /> Choose a folder
        </Button>
      </div>
    </HaloDropzone>
  );
}
