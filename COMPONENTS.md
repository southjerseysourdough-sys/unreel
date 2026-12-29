# Components

Interface pieces installed from other libraries, with source, license and changes.
Full license texts are in [`licenses/`](licenses).

All of them share the tokens in [`src/index.css`](src/index.css): one black and
metal palette, 2px and 4px corners, 1px borders, and one motion speed (160 ms).
`"use client"` lines and Next.js imports are gone everywhere.

| Piece | File | Source | License | What we changed |
| --- | --- | --- | --- | --- |
| Button, Select, Switch, Slider, Tooltip, Dialog, Scroll Area, Context Menu, Resizable, Skeleton, Sonner, Input | `src/components/ui/` | [shadcn/ui](https://ui.shadcn.com), Base UI version (`base-nova`) | MIT | Token colours, corners, borders and speed. The main button and slider thumb are brushed steel. No press shift and no backdrop blur. A slider with one value has one thumb, and the thumb carries its name. Sonner no longer needs `next-themes`. |
| HaloDropzone | `src/components/ui/halo-dropzone.tsx` | [Cult UI](https://www.cult-ui.com/r/halo-dropzone.json) | MIT | Kept the moving rim, border trail and crossfade. Removed its file input, drop handling, file type icons and progress. Props drive the idle, dragging and success states, because Tauri supplies the real file paths. Colours are steel. |
| HaloProgress | `src/components/ui/halo-progress.tsx` | [Cult UI](https://www.cult-ui.com/r/halo-progress.json) | MIT | Removed the rainbow glow and frosted track. Uses our tokens. |
| StatusMark | `src/components/StatusMark.tsx` | [React Bits](https://reactbits.dev/r/StatusMark-TS-TW.json) | MIT + Commons Clause | Token colours, and labels in our wording. |
| StickerPeel, as FilmPeel | `src/components/FilmPeel.tsx` | [React Bits](https://reactbits.dev/r/StickerPeel-TS-TW.json) | MIT + Commons Clause | Kept the WebGL renderer, curl shader and soft shadow. Replaced hover, drag and springs with one timed 0.9 second peel. The curl keeps turning, so the film winds into a roll. Removed the glossy and holographic finishes. Gives its WebGL context back when it ends. |
| BorderBeam | `src/components/ui/border-beam.tsx` | [Magic UI](https://magicui.design/r/border-beam) | MIT | Token colours and corner size. Only on rows being extracted. |
| NoiseTexture | `src/components/ui/noise-texture.tsx` | [Magic UI](https://magicui.design/r/noise-texture) | MIT | Much fainter. Accepts two frequencies, which gives the top bar its brushed metal streaks. |

## Libraries used as they are

| Piece | Source | License | Used for |
| --- | --- | --- | --- |
| wavesurfer.js with Regions, Timeline and Hover | [wavesurfer.xyz](https://wavesurfer.xyz) | BSD-3-Clause | The one waveform for playback and trimming. Rust supplies the peaks. |
| @wavesurfer/react | [GitHub](https://github.com/katspaugh/wavesurfer-react) | BSD-3-Clause | The React hook for it |
| Motion | [motion.dev](https://motion.dev) | MIT | List and layout animation (`AnimatePresence`, `layout`) |
| Lucide | [lucide.dev](https://lucide.dev) | ISC | Every icon except Unreel's own |
| Zustand | [GitHub](https://github.com/pmndrs/zustand) | MIT | Queue and settings state |

## Made for Unreel

- The film strip art (`src/lib/film-art.ts`) and the icon (`assets/icon.svg`).
- The small waveform in each row, a single SVG path. wavesurfer.js draws the large
  one, but a full player in every row would be wasteful.

## Swaps from the original plan

- **Amber and brown theme:** replaced with black and metal at the owner's request.
- **Label** from shadcn/ui: installed, then removed because nothing used it.
- **tweakcn:** not used. The shadcn CSS variables were edited directly.
