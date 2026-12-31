# Unreel

**Pull the audio out of any video.**

A desktop app that extracts audio from video files on your own computer.
Everything runs locally: no accounts, no telemetry, no uploads.

![Unreel with a list of finished videos](docs/unreel.png)

## Download

[**Get Unreel for Windows**](https://github.com/southjerseysourdough-sys/unreel/releases/latest) (Windows 11, 64-bit)

The installer isn't code signed yet, so Windows SmartScreen may warn about it.
There is no macOS version yet.

## What it does

- Takes MP4, MOV, MKV, WebM, AVI, M4V, WMV, FLV, MPG and TS files, by drag and drop, file picker or folder.
- **Original** copies the audio exactly as it is, with no quality lost. You can also save WAV, FLAC, MP3 or M4A.
- Picks one audio track, or saves them all.
- Trims on the waveform or by typing times.
- Loops the part you trimmed, and can soften the cut edges with a 10 ms fade.
- Evens out loudness in two passes, to −16 LUFS.
- Switches between the video and the finished file at the same moment, so you can hear the difference.
- Works through a list with several files at once, and lets you cancel or retry any of them.
- Extracts a finished list again with new settings, in one click.
- Plays the finished audio when you click it in the list.
- Comes in six themes, four dark and two light. The palette button at the top changes them.
- Asks whether to keep each video or delete it once its audio is out. Deleted videos go to the Recycle Bin. One that it can't take is kept.
- Never touches a video unless you choose to delete it, and never overwrites a file. It adds a number to the name instead.

### Keyboard

| Keys | Action |
| --- | --- |
| Ctrl+O, Ctrl+Shift+O | Add videos, add a folder |
| Ctrl+Enter | Extract everything that's ready |
| Up, Down, Home, End | Move through the list |
| Enter | Play or pause the finished audio |
| Delete | Remove the video from the list |
| Space | Play or pause |
| Left, Right | Skip 5 seconds |
| Shift+Left, Shift+Right | Skip 1 second |
| L | Turn the loop on or off |
| M | Mute or unmute |
| I, O | Start or end the trim at the playhead |

Sliders, text boxes, menus and the bars between panels keep the arrow keys for themselves.

On macOS, use ⌘ in place of Ctrl.

## Status

| System | State |
| --- | --- |
| Windows 11, x64 | Built and tested |
| macOS 13 or newer | **Not built or tested yet** |

The code is written to run on macOS too. These steps remain, and need a Mac:

1. Run `scripts/build-ffmpeg-macos.sh`, which is untested, to build FFmpeg.
2. Run the tests, then `npm run tauri build`, and check the window, drag and drop, and playback.
3. Check that FFmpeg stops if Unreel crashes. On Windows a job object guarantees it. macOS has no equivalent, so only a normal quit is covered.
4. Sign and notarize the app with an Apple Developer account.

### Known limits

- A trim in Original lands on the nearest audio packet, usually within 0.03 seconds.
- Original is an exact copy, so it can't have its loudness evened out or its edges softened.
- You hear a video through a 256 kbps copy. A finished file plays as it is, unless it's over 500 MB or in a format the app can't play. Then you hear a 256 kbps copy of that too. The saved file is never changed.
- Those copies take about 115 MB for each hour of sound. They are deleted when you close Unreel, and the oldest go first if they pass 2 GB.
- If the computer loses power or Unreel is ended by force, a hidden `.unreel-…` file can stay in the output folder. It is safe to delete.
- The waveform of a very long video takes a while to draw. You can extract without waiting for it.

## Build from source

You need Node 22 or newer, Rust 1.94 or newer, and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
npm install
npm run ffmpeg      # fetches the pinned, checksum-verified FFmpeg build (Windows x64)
npm run tauri dev   # run it
npm run tauri build # make the installer
```

Checks:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm test
npm run build
```

`npm run licenses` updates the in-app license list after a dependency changes.

The extraction code is its own library in [`crates/unreel-core`](crates/unreel-core),
the Tauri shell is in [`src-tauri`](src-tauri), and the interface is in [`src`](src).

## Disclaimer

**You are responsible for how you use Unreel.** The authors and contributors are
not responsible for how people use this app or for anything made with it. Only
extract audio from videos you own or have the right to use. Unreel is provided
"as is", with no warranty. Read the [full disclaimer](DISCLAIMER.md).

## License

Unreel's own code is [MIT](LICENSE).

Some files come from other projects and keep their own terms. In particular,
`StatusMark.tsx` and `FilmPeel.tsx` in `src/components` come from React Bits,
which is MIT **plus the Commons Clause**: you may use them inside an app, but you
may not sell or redistribute the components on their own or as a ported version.
If you fork Unreel, that restriction still applies to those two files.

- [COMPONENTS.md](COMPONENTS.md): each interface component, its source and our changes
- [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md): third-party software and notices
