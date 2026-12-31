// The themes, and putting one on the window. Their colors are in src/themes.css.
import { backend } from "./backend";
import { type Theme, useSettings } from "./settings";

export const LOOKS: Record<Theme, { name: string; light: boolean }> = {
  steel: { name: "Steel", light: false },
  oxblood: { name: "Oxblood", light: false },
  midnight: { name: "Midnight", light: false },
  phosphor: { name: "Phosphor", light: false },
  studio: { name: "Studio", light: true },
  crust: { name: "Crust", light: true },
};

function wear(theme: Theme) {
  const root = document.documentElement;
  const dark = !LOOKS[theme].light;
  root.dataset.theme = theme;
  // shadcn/ui's `dark:` styles look for this.
  root.classList.toggle("dark", dark);
  // The title bar, and what shows behind the page while the window is resized.
  const background = getComputedStyle(root).getPropertyValue("--background").trim();
  backend.dressWindow(dark, background).catch((err) => console.error("could not color the window", err));
}

/** Call once, before anything is drawn. It hears of a change before React does, so whatever
 * draws on a canvas finds the new colors already there. */
export function followTheme() {
  wear(useSettings.getState().theme);
  useSettings.subscribe((now, before) => {
    if (now.theme !== before.theme) wear(now.theme);
  });
}
