# Third-party licenses

Full texts are in [`licenses/`](licenses).

## FFmpeg and FFprobe

- **Used as:** separate programs that Unreel runs. They are not stored in this repository; `npm run ffmpeg` fetches them.
- **Version:** n8.1.4-54-gc9f829d653 (build of 2026-12-28), shared libraries, Windows x64
- **Binary source:** <https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-28-13-27>
- **Source code:** <https://github.com/FFmpeg/FFmpeg/commit/c9f829d653>
- **SHA-256 of the archive:** `8f8d44699b566bdf60826ed4d30a14712f74eb28abce76cc8e7b2f7395f468f4`
- **License:** LGPL version 3 or later (built with `--enable-version3`, without `--enable-gpl` or `--enable-nonfree`). It includes libmp3lame.
- **Texts:** [LGPL 3.0](licenses/ffmpeg-lgpl-3.0.txt), [GPL 3.0](licenses/gpl-3.0.txt) (which LGPL 3.0 refers to)

The libraries are DLLs next to the app, so you can replace them with your own build.

## Interface components copied into this repository

| Project | License | Text |
| --- | --- | --- |
| shadcn/ui | MIT | [licenses/shadcn-ui.txt](licenses/shadcn-ui.txt) |
| Cult UI | MIT | [licenses/cult-ui.txt](licenses/cult-ui.txt) |
| Magic UI | MIT | [licenses/magicui.txt](licenses/magicui.txt) |
| ElevenLabs UI | MIT | [licenses/elevenlabs-ui.txt](licenses/elevenlabs-ui.txt) |
| React Bits | MIT + Commons Clause | [licenses/react-bits.txt](licenses/react-bits.txt) |

## Fonts

Big Shoulders, Instrument Sans and JetBrains Mono are under the SIL Open Font
License 1.1 and are installed from Fontsource.

## Everything else

The npm packages and Rust crates in the app are listed with their full license
texts on its **About and licenses** screen, from
[`src/generated/licenses.json`](src/generated/licenses.json). `npm run licenses`
rebuilds that list from the lock files. A few crates are under the MPL 2.0. They
are used unmodified, and their source is on [crates.io](https://crates.io).

## macOS

`scripts/build-ffmpeg-macos.sh` builds FFmpeg n8.1.4 and LAME 3.100 from source.
That build is under the LGPL 2.1 or later. Before shipping a macOS app, add its
license text and exact versions here.
