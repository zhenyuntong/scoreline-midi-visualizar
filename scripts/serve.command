#!/bin/sh
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
exec python3 scripts/scoreline_local.py --page app/template.html
