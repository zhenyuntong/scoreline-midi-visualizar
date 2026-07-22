<img width="1352" height="768" alt="Screenshot 2026-07-22 at 1 51 51 PM" src="https://github.com/user-attachments/assets/837f198b-7301-4ec1-a63d-3be5bf274a77" />
<img width="1349" height="748" alt="Screenshot 2026-07-22 at 1 52 19 PM" src="https://github.com/user-attachments/assets/8cf348c7-0bcf-4a78-9dc6-ebbbb717382a" />
<img width="1352" height="759" alt="Screenshot 2026-07-22 at 1 51 20 PM" src="https://github.com/user-attachments/assets/fd20242d-f8a1-4d99-ad83-04bdb18ce999" />

# Scoreline

Scoreline turns a MIDI or MusicXML performance into a minimal, animated piano visualization you can watch or export as a video. Everything runs in the browser, and imported music never leaves your machine.

There are two views:

- **MIDI view** — glowing notes travel along a curved grand staff and merge where they overlap.
- **Score view** — a full MusicXML engraving scrolls horizontally and lights up notes as they sound, keeping articulations, pedals, and repeats intact.

> Heavily inspired by [orbitone](https://github.com/itsjaydesu/orbitone) — huge thanks for showing how good motion-driven music visuals can look.

## Getting started

Double-click `Scoreline.command`. This is the recommended way to run it: the app opens in your browser, binds only to `127.0.0.1`, and lets the exporter write straight to this project's `exports/` folder. Nothing touches the internet.

`scoreline.html` is a portable single-file build. It works on its own, but without the local companion running, saving files means picking a folder or using a normal browser download.

To hack on the code, start the dev server and open `http://localhost:8777/app/template.html`:

```sh
./scripts/serve.command
```

## Importing and playback

Drop a `.mid`, `.midi`, `.xml`, `.musicxml`, or `.mxl` file anywhere in the window, or use the import button. MusicXML files unlock both views; MIDI files use MIDI view only.

A Rachmaninoff score loads by default. A Chopin Sonata No. 3 fixture is included for testing dense scores.

MusicXML tempos are converted to quarter-note BPM before playback. When a numeric tempo conflicts with a written Italian marking, Scoreline trusts the marking and clamps the number to its range:

| Marking | BPM | Marking | BPM |
| --- | ---: | --- | ---: |
| Larghissimo | 20–24 | Andante | 73–86 |
| Grave | 25–44 | Andantino | 87–92 |
| Largo | 45–50 | Moderato | 93–108 |
| Lento | 51–54 | Allegretto | 109–119 |
| Adagio | 55–65 | Allegro | 120–156 |
| Adagietto | 66–72 | Vivace | 157–176 |
| Presto | 177–200 | Prestissimo | 201–240 |

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| Left / Right | Seek five seconds |
| Up / Down | Move the camera |
| `[` / `]` | Change the visible time window |
| `+` / `-` | Zoom |
| `?` | Open the guide |

## Exporting video

Export renders whichever view is currently on screen. Before rendering, the panel shows everything that affects the result — mode, appearance, palette, tempo, duration, resolution, frame rate, destination, and format — so there are no surprises.

Options:

- **Landscape** (1920 × 1080) for YouTube and monitors, or **portrait** (1080 × 1920) for stories and reels.
- **30 fps** (default, faster) or **60 fps** (smoother, slower to render, larger files).

Under the hood, MIDI view encodes canvas frames directly. Score view rasterizes the engraved SVG into reusable tiles and composites notation and highlights onto each frame, building static backgrounds, titles, and pedal gradients once instead of per frame.

When launched via `Scoreline.command`, the companion streams frame batches to your local FFmpeg. On macOS it uses VideoToolbox hardware acceleration to produce an MP4 (H.264 video, AAC audio, fast-start metadata) that plays cleanly in editors, on YouTube and social platforms, in QuickTime, and on Apple devices. Files are written to a temporary path and renamed only after they pass validation, so a cancelled export never leaves a half-finished video behind, and repeat filenames get a numeric suffix instead of overwriting.

Running `scoreline.html` on its own, you pick a parent folder and Scoreline creates an `exports` folder inside it. Browsers without local-folder access fall back to downloads.

A few details worth knowing:

- Audio is synthesized in parallel ten-second chunks and combined with the video by the local renderer. The piece doesn't play aloud while rendering.
- No screen capture, microphone, tab sharing, or uploads are involved. The direct local workflow needs Python 3 and FFmpeg; the standalone file falls back to a WebCodecs/WebM download.
- While rendering, playback and most controls are locked. The floating indicator and Escape stay available to cancel, which cleans up any unfinished job. Progress shows elapsed and estimated remaining time.

## Project layout

- `scoreline.html` — standalone single-file build.
- `Scoreline.command` — launches the local app and direct exporter.
- `app/template.html` — development entry point.
- `app/styles/style.css` — interface and presentation.
- `app/scripts/main.js` — app state, controls, scheduling, and export.
- `app/scripts/render.js` — MIDI grand-staff canvas renderer.
- `app/scripts/engraving.js` — moving MusicXML/OSMD score renderer.
- `app/scripts/musicxml.js` — MusicXML/MXL parsing and repeat playback map.
- `app/scripts/midi.js` — Standard MIDI File parser.
- `app/scripts/audio.js` — Web Audio piano sampler.
- `app/scripts/sfz.js` — SFZ region parser.
- `assets/scores/` — bundled MusicXML fixtures.
- `assets/samples/mp3/` — compressed samples embedded in the build.
- `assets/piano` — symlink to the local Upright Piano KW library.
- `assets/vendor/` — OSMD, fflate, and their licenses.
- `scripts/build.py` — creates `scoreline.html`.
- `scripts/scoreline_local.py` — local-only server and atomic export writer.
- `scripts/serve.command` — launches the editable development app.
- `scripts/encode-samples.sh` — prepares MP3 samples from the SFZ library.
- `exports/` — default local destination for rendered videos.
- `tests/export-smoke.html` — local MIDI/Score export and cancellation test.
- `tests/fixtures/` — MIDI and MusicXML regression fixtures.
- `tests/musicxml-diagnostics.html` — parser, repeat, timing, and dense-score checks.

There's no `index.html` on purpose: `app/template.html` is the editable dev page, and `scoreline.html` is the single-file release.

## Building

After changing source files, regenerate the standalone build:

```sh
python3 scripts/build.py
```

This flattens the ES modules, inlines the CSS and vendored libraries, embeds the default score, and packages the compressed piano samples. Commit the regenerated `scoreline.html` alongside your source changes.

To rebuild the sample bank, install `ffmpeg` and run:

```sh
./scripts/encode-samples.sh
```

`assets/piano` must point to an Upright Piano KW SFZ installation.

No package manager or build framework is needed for development.

## Diagnostics

With the dev server running, open `http://localhost:8777/tests/musicxml-diagnostics.html`. It checks the bundled scores, MusicXML timing and repeat expansion, note ordering, pedal data, and timewise-score normalization.

For visual QA, test both views in bright and dark themes, seek into a dense passage, and check both export aspect ratios.

## Dependencies

- **Python 3** — runs the local server and direct exporter (`Scoreline.command`, `scripts/*`).
- **FFmpeg** — encodes exported MP4s and rebuilds the sample bank. Without it, the standalone build falls back to a WebCodecs/WebM download.
- **A modern browser** — Chrome, Edge, or Safari with Web Audio and canvas support. Local-folder exports need the File System Access API; other browsers fall back to normal downloads.
- **Upright Piano KW (FreePats, CC0)** — SFZ sample library that `assets/piano` must point to.
- Bundled and vendored: **OSMD** (score engraving) and **fflate** (MXL decompression) live in `assets/vendor/`. No package manager or build framework is required.

## Credits

Inspired by [orbitone](https://github.com/itsjaydesu/orbitone).

The bundled piano samples are **Upright Piano KW** by FreePats, released under CC0.
