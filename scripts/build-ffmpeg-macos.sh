#!/usr/bin/env bash
# Builds FFmpeg and FFprobe for macOS from pinned sources, under the LGPL, with
# libmp3lame, into src-tauri/binaries.
#
# NOT TESTED YET: it was written on Windows. Please report what happens on a Mac.
#
# Needs the Xcode command line tools, plus `brew install nasm` on Intel Macs.
set -euo pipefail

FFMPEG_TAG="n8.1.4"
FFMPEG_COMMIT="b591b1fc0f69af869a2462963b96ef8aeeb456b6"
LAME_URL="https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz"
LAME_SHA256="ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e"
export MACOSX_DEPLOYMENT_TARGET="13.0"

[ "$(uname -s)" = "Darwin" ] || { echo "This script is for macOS." >&2; exit 1; }
root="$(cd "$(dirname "$0")/.." && pwd)"
target="$(rustc -vV | sed -n 's/^host: //p')"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
jobs="$(sysctl -n hw.ncpu)"
cd "$work"

curl -fL -o lame.tar.gz "$LAME_URL"
echo "$LAME_SHA256  lame.tar.gz" | shasum -a 256 -c -
tar xf lame.tar.gz
# This symbol was removed from LAME, but is still listed for export.
sed -i '' '/lame_init_old/d' lame-3.100/include/libmp3lame.sym
(cd lame-3.100 && ./configure --prefix="$work/out" --disable-shared --enable-static --disable-frontend && make -j"$jobs" && make install)

git clone --depth 1 --branch "$FFMPEG_TAG" https://github.com/FFmpeg/FFmpeg.git ffmpeg
[ "$(git -C ffmpeg rev-parse HEAD)" = "$FFMPEG_COMMIT" ] || { echo "Unexpected FFmpeg source." >&2; exit 1; }
(
  cd ffmpeg
  # No --enable-gpl or --enable-nonfree, so the result stays under the LGPL.
  ./configure --prefix="$work/out" --disable-autodetect --enable-zlib --disable-network \
    --disable-doc --disable-ffplay --disable-debug --enable-libmp3lame \
    --extra-cflags="-I$work/out/include" --extra-ldflags="-L$work/out/lib"
  make -j"$jobs" && make install
)

mkdir -p "$root/src-tauri/binaries"
for tool in ffmpeg ffprobe; do
  cp "$work/out/bin/$tool" "$root/src-tauri/binaries/$tool-$target"
done
cp ffmpeg/COPYING.LGPLv2.1 "$root/src-tauri/binaries/FFMPEG-LICENSE.txt"
"$root/src-tauri/binaries/ffmpeg-$target" -hide_banner -encoders | grep libmp3lame
echo "FFmpeg $FFMPEG_TAG is ready for $target."
