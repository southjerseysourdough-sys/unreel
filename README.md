# Unreel

**Pull the audio out of any video.**

A desktop app for Windows and macOS that extracts audio from video files on your
own computer. Everything runs locally: no accounts, no telemetry, no uploads.

> **Status: in development.** There is no release to download yet.

Built with Tauri 2, Rust, React and a bundled FFmpeg.

## Build from source

You need Node 22 or newer, Rust 1.94 or newer, and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```sh
npm install
npm run ffmpeg      # fetches the pinned, checksum-verified FFmpeg build (Windows x64)
npm run tauri dev
```

## Disclaimer

**You are responsible for how you use Unreel.** The authors and contributors are
not responsible for how people use this app or for anything made with it. Only
extract audio from videos you own or have the right to use. Unreel is provided
"as is", with no warranty. Read the [full disclaimer](DISCLAIMER.md).

## License

Unreel's own code is [MIT](LICENSE).

Some files come from other projects and keep their own terms. In particular,
`StatusMark.tsx` and `StickerPeel.tsx` in `src/components` come from React Bits,
which is MIT **plus the Commons Clause**: you may use them inside an app, but you
may not sell or redistribute the components on their own or as a ported version.
If you fork Unreel, that restriction still applies to those two files.

- [COMPONENTS.md](COMPONENTS.md): each interface component, its source and our changes
- [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md): third-party software and notices
