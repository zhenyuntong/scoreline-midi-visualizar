#!/bin/sh
# Compress the SFZ library's WAVs to MP3 for embedding in the single-file build.
# 86 MB of 24-bit stereo WAV -> ~2.4 MB, small enough to inline as base64.
set -e
cd "$(dirname "$0")/.."
mkdir -p assets/samples/mp3
n=0
for f in assets/piano/samples/*.wav; do
  b=$(basename "$f" .wav)
  ffmpeg -nostdin -loglevel error -y -i "$f" -codec:a libmp3lame -q:a 5 "assets/samples/mp3/$b.mp3"
  n=$((n + 1))
done
echo "encoded $n samples -> assets/samples/mp3"
