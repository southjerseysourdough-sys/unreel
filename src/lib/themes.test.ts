import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { THEMES } from "./settings.ts";

const css = readFileSync(new URL("../themes.css", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const block = (theme: string) => css.split(`[data-theme="${theme}"] {`)[1]?.split("\n}")[0] ?? "";

/** Everything a theme's block sets. */
const names = (theme: string) => [...block(theme).matchAll(/^  --([\w-]+):/gm)].map((m) => m[1]).sort();

/** The plain colors in a theme's block. */
const colors = (theme: string): Record<string, string> =>
  Object.fromEntries([...block(theme).matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));

/** The colors that a gradient goes through. */
const stops = (theme: string, name: string) =>
  [...(block(theme).split(`--${name}:`)[1]?.split(";")[0] ?? "").matchAll(/#[0-9a-f]{6}/g)].map((m) => m[0]);

function light(color: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const v = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const PANELS = ["background", "card", "popover"];
const SHINE = ["shine-1", "shine-2", "shine-3", "shine-4"];
/** What's drawn, what it's drawn on, and the least contrast: 4.5 to read it, 3 to see it. */
const PAIRS: [string[], string[], number][] = [
  [["foreground", "muted-foreground"], [...PANELS, "muted", "secondary", "plate"], 4.5],
  // A warning about a finished file is written in the main color.
  [["destructive", "primary"], PANELS, 4.5],
  [["primary-foreground"], ["metal"], 4.5],
  [["input", "ring"], PANELS, 3],
  [["wave"], ["background", "card"], 3],
  [["primary"], ["muted"], 3],
  [SHINE, ["card", "plate"], 3],
  [["handle"], ["card"], 3],
];

for (const theme of THEMES) {
  test(`${theme} can be read`, () => {
    const all = colors(theme);
    assert.ok(all.background, "it has a block in themes.css");
    // One that's left out would come from the theme around it, which shows in the picker.
    assert.deepEqual(names(theme), names(THEMES[0]));
    const shades = (name: string) => {
      const found = [all[name] ?? stops(theme, name)].flat();
      assert.ok(found.length > 0, `${name} has a color`);
      return found;
    };
    const weak = PAIRS.flatMap(([inks, papers, least]) =>
      inks.flatMap((ink) =>
        papers.flatMap((paper) => {
          const found = Math.min(...shades(ink).flatMap((a) => shades(paper).map((b) => contrast(a, b))));
          return found >= least ? [] : [`${ink} on ${paper} is ${found.toFixed(2)}, not ${least}`];
        }),
      ),
    );
    assert.deepEqual(weak, []);
  });
}
