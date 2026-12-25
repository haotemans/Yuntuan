#!/bin/sh
# Linux x86_64: the CLI and the matching web component share one distribution.
set -eu
version=v0.11.0
dest=${1:?Pass an installation directory}
mkdir -p "$dest"
temp=$(mktemp -d)
trap 'rm -f "$temp"/nsh-*.tar.gz; rmdir "$temp"' EXIT
install_component() {
  archive=nsh-$1.tar.gz
  curl -fsSL --retry 3 "https://github.com/longbridge/nsh/releases/download/$version/$archive" -o "$temp/$archive"
  echo "$2  $temp/$archive" | sha256sum -c -
  tar -xzf "$temp/$archive" -C "$dest" --strip-components=1
}
install_component linux-x86_64 518c8536ce9c4bbcf47b5827af70404027a2bb7d287c05f1537d0dbbdd4dc287
install_component web f40b0face8d8f6cbe5e2f0a1a9aa76c3906d915b2d586dafd8b25ce10572b10d
"$dest/bin/nsh" --version
