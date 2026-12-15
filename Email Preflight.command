#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "Press Ctrl+C in this window to stop Email Preflight."
exec python3 -m email_preflight serve --open --port 8765
