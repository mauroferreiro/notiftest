#!/bin/sh
# macOS / Linux: installs the 'notiftest' command as a symlink in ~/.local/bin (or $1).
# Remove it with uninstall.sh (same folder as this script).
set -e
root=$(cd "$(dirname "$0")/../.." && pwd)
target="$root/sources/tools/notiftest.py"
bindir="${1:-$HOME/.local/bin}"
link="$bindir/notiftest"

command -v python3 >/dev/null 2>&1 || { echo "Python 3 not found. Install it and try again." >&2; exit 1; }
if [ -e "$link" ] || [ -L "$link" ]; then
  if [ "$(readlink "$link")" != "$target" ]; then
    echo "$link already exists and was not created by this installer. Pass another folder: install/macos-linux/install.sh <dir>" >&2
    exit 1
  fi
fi

chmod +x "$target"
mkdir -p "$bindir"
ln -sf "$target" "$link"
echo "Created $link -> $target"
case ":$PATH:" in
  *":$bindir:"*) ;;
  *) echo "Add $bindir to your PATH (for example in ~/.profile), then open a new terminal." ;;
esac
echo "Done. Run:  notiftest start"
