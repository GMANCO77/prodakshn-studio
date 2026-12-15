#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
cd "$(dirname "$0")"

version=$(node -p "require('./ffprobe-lock.json').version")
source_hash=$(node -p "require('./ffprobe-lock.json').sourceSha256")
signer=$(node -p "require('./ffprobe-lock.json').signer")
recipe="$PWD"
destination=${1:?Give the absolute path to a new ffprobe directory}
binary=ffprobe
converter=ffmpeg
platform_flags=()
case "$(uname -s):$(uname -m)" in
  Darwin:arm64)
    platform=darwin-arm64
    compiler=clang
    platform_flags=(--target-os=darwin)
    export MACOSX_DEPLOYMENT_TARGET=12.0
    ;;
  MINGW64*:x86_64 | UCRT64*:x86_64)
    platform=win32-x64
    compiler=gcc
    binary=ffprobe.exe
    converter=ffmpeg.exe
    destination=$(cygpath -u "$destination")
    platform_flags=(--disable-pthreads --extra-ldflags=-static)
    ;;
  *) echo 'FFprobe staging supports Windows x64 and macOS arm64.' >&2; exit 1 ;;
esac
[[ "$destination" = /* && "${destination##*/}" = ffprobe && ! -e "$destination" ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"

archive="ffmpeg-$version.tar.xz"
fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --location --silent --show-error --retry 3 --output "$1" "$2"
}
fetch "$archive" "https://ffmpeg.org/releases/$archive"
fetch "$archive.asc" "https://ffmpeg.org/releases/$archive.asc"
fetch signing-key.asc https://ffmpeg.org/ffmpeg-devel.asc
if command -v sha256sum >/dev/null; then
  hash() { sha256sum "$1" | cut -d ' ' -f1; }
else
  hash() { shasum -a 256 "$1" | cut -d ' ' -f1; }
fi
[[ "$(hash "$archive")" == "$source_hash" ]]

(umask 077; mkdir gnupg)
gpg --batch --homedir "$PWD/gnupg" --import signing-key.asc
gpg --batch --homedir "$PWD/gnupg" --status-fd 1 --verify "$archive.asc" "$archive" > signature.txt
awk -v signer="$signer" '$1 == "[GNUPG:]" && $2 == "VALIDSIG" && $3 == signer { verified=1 } END { exit !verified }' signature.txt
tar -xf "$archive"
cd "ffmpeg-$version"

# Build standalone executables using the upstream LGPL configuration and no optional external libraries.
./configure --cc="$compiler" --disable-autodetect --disable-network --disable-doc --disable-programs --enable-ffprobe --enable-ffmpeg \
  --disable-avdevice --disable-x86asm --enable-static --disable-shared "${platform_flags[@]}"
make -j "${STUDIO_FFPROBE_BUILD_JOBS:-3}" > "$work/build.log" 2>&1 || { tail -n 80 "$work/build.log"; exit 1; }
for tool in "$binary" "$converter"; do
  ./"$tool" -L > "$work/$tool-license.txt" 2>&1
  grep -qi 'Lesser General Public License' "$work/$tool-license.txt"
  if [[ "$platform" == win32-x64 ]]; then
    objdump -f "$tool" > "$work/architecture.txt"
    grep -q 'i386:x86-64' "$work/architecture.txt"
    objdump -p "$tool" | awk '/DLL Name:/ { print $3 }' > "$work/$tool-dependencies.txt"
    if grep -Eiq '^(lib|msys-)' "$work/$tool-dependencies.txt"; then
      cat "$work/$tool-dependencies.txt" >&2
      exit 1
    fi
  else
    [[ "$(lipo -archs "$tool")" == arm64 ]]
    otool -L "$tool" | tail -n +2 | awk '{ print $1 }' > "$work/$tool-dependencies.txt"
    if grep -Ev '^(/usr/lib/|/System/Library/)' "$work/$tool-dependencies.txt"; then exit 1; fi
  fi
done

mkdir -p "$destination/source"
cp "$binary" "$converter" "$destination/"
cp COPYING.LGPLv2.1 "$destination/"
cp "$work/$archive" "$work/$archive.asc" "$work/signing-key.asc" "$destination/source/"
cp "$recipe/stage-ffprobe.sh" "$recipe/ffprobe-lock.json" "$destination/source/"
cp "$work/$binary-dependencies.txt" "$work/$converter-dependencies.txt" "$destination/"
{
  printf 'FFmpeg and FFprobe %s from the FFmpeg project\nhttps://ffmpeg.org/\n' "$version"
  printf 'Copyright the FFmpeg developers. Licensed under LGPL version 2.1 or later.\n'
  printf 'The license is in COPYING.LGPLv2.1. The exact source, signature and build recipe are in source/.\n'
  printf 'Продакшн Студио invokes FFmpeg and FFprobe as separate executables.\n'
} > "$destination/NOTICE.txt"
printf '%s\n' "$platform" > "$destination/target.txt"
printf '%s  %s\n' "$(hash "$destination/$binary")" "$binary" \
  "$(hash "$destination/$converter")" "$converter" > "$destination/SHA256SUMS"
{
  ./"$binary" -version
  ./"$converter" -version
  "$compiler" --version
  uname -a
  printf 'Runner image: %s %s\n' "${ImageOS:-local}" "${ImageVersion:-}"
} > "$destination/build-info.txt"
cat "$destination/SHA256SUMS"
