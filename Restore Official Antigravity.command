#!/bin/bash
cd "$(dirname "$0")"

# Modifying /Applications needs administrator rights; re-run through sudo when not root.
if [ "$EUID" -ne 0 ]; then
    echo "======================================================"
    echo " macOS needs administrator rights to change /Applications."
    echo " Enter your login password below (it will not be shown) and press Return:"
    echo "======================================================"
    exec sudo bash "$0" "$@"
fi

echo "====== Restoring the official Antigravity files on macOS ======"
node localization_engine.js --huifu --install-dir /Applications/Antigravity.app "$@"

if [ $? -ne 0 ]; then
    echo ""
    echo "Restore failed. See the messages above."
    read -n 1 -s
    exit 1
fi

echo ""
echo "Done. This window closes in 5 seconds (or press any key)..."
read -t 5 -n 1 -s
