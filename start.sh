#!/usr/bin/env bash
# Starts Resumax on http://127.0.0.1:8765 (macOS / Linux). Less tested than Windows.
set -e
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  echo "First run: installing Resumax's parts..."
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi

if ! command -v tectonic >/dev/null && ! command -v pdflatex >/dev/null; then
  echo "Resumax needs Tectonic to make PDFs. Install it, then run this again:"
  echo "  macOS:  brew install tectonic"
  echo "  Linux:  https://tectonic-typesetting.github.io/install.html"
  exit 1
fi

[ -f .env ] || cp .env.example .env
exec .venv/bin/python server/app.py --open
