// Downloads the pinned LGPL FFmpeg build, checks its SHA-256, and places the
// sidecars where Tauri expects them. Run with: npm run ffmpeg
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "src-tauri", "binaries");

const BUILDS = {
  "win32-x64": {
    triple: "x86_64-pc-windows-msvc",
    url: "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-28-13-27/ffmpeg-n8.1.4-54-gc9f829d653-win64-lgpl-shared-8.1.zip",
    sha256: "8f8d44699b566bdf60826ed4d30a14712f74eb28abce76cc8e7b2f7395f468f4",
  },
};

const key = `${process.platform}-${process.arch}`;
const build = BUILDS[key];
if (!build) {
  console.error(
    `No pinned FFmpeg build for ${key}. On macOS run scripts/build-ffmpeg-macos.sh instead (see README).`,
  );
  process.exit(1);
}

const localZip = process.argv[2];
const work = fs.mkdtempSync(path.join(os.tmpdir(), "unreel-ffmpeg-"));
try {
  let bytes;
  if (localZip) {
    bytes = fs.readFileSync(localZip);
  } else {
    console.log(`Downloading ${build.url}`);
    const res = await fetch(build.url);
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== build.sha256) {
    throw new Error(`Checksum mismatch.\n  expected ${build.sha256}\n  got      ${digest}`);
  }
  const zip = path.join(work, "ffmpeg.zip");
  fs.writeFileSync(zip, bytes);
  // bsdtar ships with Windows 10+ and reads zip files.
  const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  execFileSync(tar, ["-xf", zip, "-C", work]);
  const dir = fs.readdirSync(work, { withFileTypes: true }).find((d) => d.isDirectory());
  if (!dir) throw new Error("The archive was empty.");
  const src = path.join(work, dir.name);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const name of fs.readdirSync(path.join(src, "bin"))) {
    const from = path.join(src, "bin", name);
    if (name === "ffmpeg.exe" || name === "ffprobe.exe") {
      const base = name.replace(".exe", "");
      fs.copyFileSync(from, path.join(out, `${base}-${build.triple}.exe`));
    } else if (name.endsWith(".dll")) {
      fs.copyFileSync(from, path.join(out, name));
    }
  }
  fs.copyFileSync(path.join(src, "LICENSE.txt"), path.join(out, "FFMPEG-LICENSE.txt"));
  console.log(`FFmpeg is ready in ${path.relative(root, out)}`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
