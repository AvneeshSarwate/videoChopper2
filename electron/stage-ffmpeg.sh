#!/usr/bin/env bash
# Resolve ffmpeg/ffprobe via PATH, copy them and every non-system dylib they
# transitively depend on. The Rust helper sets the library search path
# for its bundled FFmpeg subprocesses.

set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STAGE="$SCRIPT_DIR/../.ffmpeg-stage"

rm -rf "$STAGE"
mkdir -p "$STAGE"

is_system_lib() {
  case "$1" in
    /usr/lib/*|/System/*) return 0 ;;
    *) return 1 ;;
  esac
}

# Print the embedded LC_RPATH entries of a binary, one per line.
rpaths_of() {
  otool -l "$1" | awk '
    /cmd LC_RPATH/ { in_cmd=1; next }
    in_cmd && $1=="path" { print $2; in_cmd=0 }
  '
}

# Resolve a dependency string (as printed by `otool -L`) into an absolute
# path on disk. Handles plain paths and @rpath/-prefixed entries.
resolve_dep() {
  local dep="$1" referrer="$2"
  case "$dep" in
    @rpath/*)
      local libname="${dep#@rpath/}"
      while IFS= read -r rp; do
        if [[ -f "$rp/$libname" ]]; then
          echo "$rp/$libname"
          return 0
        fi
      done < <(rpaths_of "$referrer")
      # Fallback: well-known Homebrew prefixes.
      for prefix in /opt/homebrew/lib /usr/local/lib; do
        if [[ -f "$prefix/$libname" ]]; then
          echo "$prefix/$libname"
          return 0
        fi
      done
      echo "error: could not resolve $dep referenced by $(basename "$referrer")" >&2
      return 1
      ;;
    @loader_path/*|@executable_path/*)
      local libname="${dep##*/}"
      local dir
      dir=$(dirname "$referrer")
      if [[ -f "$dir/$libname" ]]; then
        echo "$dir/$libname"
        return 0
      fi
      echo "error: could not resolve $dep" >&2
      return 1
      ;;
    *)
      echo "$dep"
      ;;
  esac
}

copy_one() {
  local src="$1" dest_name="$2"
  if [[ -f "$STAGE/$dest_name" ]]; then
    return
  fi
  local real
  real=$(realpath "$src")
  cp "$real" "$STAGE/$dest_name"
  chmod u+w "$STAGE/$dest_name"
}

walk_deps() {
  local file="$1"
  local self
  self=$(basename "$file")
  while IFS= read -r dep; do
    if is_system_lib "$dep"; then
      continue
    fi
    local base
    base=$(basename "$dep")
    if [[ "$base" == "$self" ]]; then
      continue
    fi
    if [[ -f "$STAGE/$base" ]]; then
      continue
    fi
    local resolved
    resolved=$(resolve_dep "$dep" "$file") || return 1
    copy_one "$resolved" "$base"
    walk_deps "$STAGE/$base"
  done < <(otool -L "$file" | awk 'NR>1 {print $1}')
}

for tool in ffmpeg ffprobe; do
  bin=$(command -v "$tool" 2>/dev/null) || {
    echo "error: $tool not found on PATH" >&2
    exit 1
  }
  copy_one "$bin" "$tool"
done

walk_deps "$STAGE/ffmpeg"
walk_deps "$STAGE/ffprobe"

count=$(ls "$STAGE" | wc -l | tr -d ' ')
size=$(du -sh "$STAGE" | awk '{print $1}')
echo "Staged $count files ($size) in $STAGE"
