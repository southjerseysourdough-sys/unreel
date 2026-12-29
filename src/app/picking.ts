import { open } from "@tauri-apps/plugin-dialog";
import { addPaths } from "@/lib/queue";
import { useSettings } from "@/lib/settings";

const EXTENSIONS = ["mp4", "mov", "mkv", "webm", "avi", "m4v", "wmv", "flv", "mpg", "ts"];
export const MOD = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl+";

export async function pickFiles() {
  const paths = await open({
    title: "Add videos",
    multiple: true,
    filters: [{ name: "Videos", extensions: EXTENSIONS }],
  });
  if (paths) await addPaths(paths);
}

export async function pickFolder() {
  const path = await open({ title: "Add a folder of videos", directory: true });
  if (path) await addPaths([path]);
}

export async function pickDestination() {
  const { folder, change } = useSettings.getState();
  const path = await open({
    title: "Save audio to",
    directory: true,
    defaultPath: folder ?? undefined,
  });
  if (path) change({ saveTo: "folder", folder: path });
}
