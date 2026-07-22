#!/usr/bin/env python3
"""Bundle scoreline into one self-contained HTML file.

ES modules and fetch() are both blocked on file:// origins, so the modular
source can only run behind a web server. This flattens the modules into a
single classic script and embeds the piano bank as base64 MP3, producing a
file that runs by double-clicking it.

    python3 scripts/build.py  # writes scoreline.html

Requires assets/samples/mp3/ (see the sample encoding step in the README).
"""

import base64
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MP3 = ROOT / "assets" / "samples" / "mp3"
SFZ = ROOT / "assets" / "piano" / "UprightPianoKW-20220221.sfz"
DEFAULT_MUSICXML = ROOT / "assets" / "scores" / "sergei-rachmaninoff-moment-musicaux-op16-no4-in-e-minor.mxl"
OUT = ROOT / "scoreline.html"

# Concatenation order matters: definitions must precede use at load time.
MODULES = [
    "app/scripts/sfz.js", "app/scripts/midi.js", "app/scripts/musicxml.js", "app/scripts/render.js",
    "app/scripts/engraving.js", "app/scripts/audio.js", "app/scripts/webm.js", "app/scripts/main.js",
]

IMPORT_RE = re.compile(r"^\s*import\s.+?;\s*$", re.M)
EXPORT_RE = re.compile(r"^export\s+", re.M)
TOP_LEVEL_DECLARATION_RE = re.compile(
    r"^(?:const|let|class|function)\s+([A-Za-z_$][\w$]*)", re.M
)


def flatten_modules() -> str:
    parts = []
    declarations = {}
    for name in MODULES:
        src = (ROOT / name).read_text()
        for identifier in TOP_LEVEL_DECLARATION_RE.findall(src):
            previous = declarations.get(identifier)
            if previous:
                sys.exit(
                    f"duplicate top-level declaration {identifier!r} in {previous} and {name}; "
                    "rename one before creating the standalone bundle"
                )
            declarations[identifier] = name
        src = IMPORT_RE.sub("", src)
        src = EXPORT_RE.sub("", src)
        parts.append(f"/* ---- {name} ---- */\n{src.strip()}\n")
    return "\n".join(parts)


def build_bank() -> dict:
    if not MP3.is_dir():
        sys.exit("missing assets/samples/mp3 — run the encode step first (see README)")

    samples = {}
    for mp3 in sorted(MP3.glob("*.mp3")):
        # Key by the path the SFZ mapping refers to.
        key = f"samples/{mp3.stem}.wav"
        samples[key] = base64.b64encode(mp3.read_bytes()).decode("ascii")

    if not samples:
        sys.exit("no mp3 files found in assets/samples/mp3")

    bank = {"sfz": SFZ.read_text(), "samples": samples}

    # The default MusicXML score rides along too — fetch() can't reach it on file://.
    if DEFAULT_MUSICXML.exists():
        bank["musicxml"] = base64.b64encode(DEFAULT_MUSICXML.read_bytes()).decode("ascii")
        bank["musicxmlName"] = DEFAULT_MUSICXML.name
    else:
        print(f"warning: {DEFAULT_MUSICXML.name} not found; build will start empty")

    return bank


def main() -> None:
    html = (ROOT / "app" / "template.html").read_text()
    css = (ROOT / "app" / "styles" / "style.css").read_text()
    fflate = (ROOT / "assets" / "vendor" / "fflate.min.js").read_text().replace("</script", "<\\/script")
    osmd = (ROOT / "assets" / "vendor" / "opensheetmusicdisplay.min.js").read_text().replace("</script", "<\\/script")
    bank = build_bank()

    payload = json.dumps(bank, separators=(",", ":"))
    # A literal </script> inside the payload would close the tag early.
    payload = payload.replace("</", "<\\/")

    html = html.replace(
        '<link rel="stylesheet" href="app/styles/style.css" />',
        f"<style>\n{css}\n</style>",
    )
    html = html.replace('<base href="../" />\n', '')
    html = html.replace('<script src="assets/vendor/fflate.min.js"></script>', f'<script>{fflate}</script>')
    html = html.replace('<script src="assets/vendor/opensheetmusicdisplay.min.js"></script>', f'<script>{osmd}</script>')
    html = html.replace(
        '<script type="module" src="app/scripts/main.js"></script>',
        f"<script>window.SCORELINE_BANK={payload};</script>\n"
        f"<script>\n(function(){{\n{flatten_modules()}\n}})();\n</script>",
    )

    OUT.write_text(html)
    mb = OUT.stat().st_size / 1e6
    print(f"wrote {OUT.name}  ({mb:.1f} MB, {len(bank['samples'])} samples)")


if __name__ == "__main__":
    main()
