#!/usr/bin/env bash
# Each match type (family) has its own kit, drawn by Tim: brand/families/<id>/
#   background.png  2560×1440, behind the intro / outro / Shorts frame
#   logo.png        the mark in the family colour
#   template.png    the 16:9 thumbnail (tag, frame, logo); the bands are drawn on top
#   example.png     reference only
# This writes what the HyperFrames templates load, sized for video:
#   brand/video/assets/<id>/{background.jpg (1920×1080), portrait-bg.jpg (1080×1920, the jumping player), logo.png}
# Run after changing a kit: bash brand/families/build.sh
set -euo pipefail
cd "$(dirname "$0")"
for dir in */; do
  id=${dir%/}
  out=../video/assets/$id
  mkdir -p "$out"
  src=$id/background.png
  read -r w h < <(magick identify -format '%w %h\n' "$src")
  magick "$src" -alpha off -resize '1920x1080^' -gravity center -extent 1920x1080 -quality 88 "$out/background.jpg"
  # The player on the left: a 9:16 slice starting at 12.6% of the width.
  magick "$src" -alpha off -crop "$((h * 9 / 16))x${h}+$((w * 126 / 1000))+0" +repage -resize '1080x1920!' -quality 88 "$out/portrait-bg.jpg"
  magick "$id/logo.png" -trim +repage -resize 550x550 -background none -gravity center -extent 550x550 "$out/logo.png"
  echo "$id ok"
done
