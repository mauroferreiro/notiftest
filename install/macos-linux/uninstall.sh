#!/bin/sh
# macOS / Linux: removes the 'notiftest' symlink created by install.sh (only if it points to this kit).
root=$(cd "$(dirname "$0")/../.." && pwd)
target="$root/sources/tools/notiftest.py"
link="${1:-$HOME/.local/bin}/notiftest"

if [ -L "$link" ] && [ "$(readlink "$link")" = "$target" ]; then
  rm "$link"
  echo "Removed $link"
elif [ -e "$link" ] || [ -L "$link" ]; then
  echo "Not removing $link: it was not created by this kit."
else
  echo "Nothing to remove: $link does not exist."
fi
