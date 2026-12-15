#!/usr/bin/env bash
# Runs the test harness against the built plugin (build it first: ./build.sh test).
#
#     test/run.sh <action>...        see harness.cpp for the actions
#
# In the actions, @S stands for the samples folder and @B for the build folder.
# The plugin log is printed at the end. Uses its own WebView2 profile (build/profile).
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
R="$(pwd -W | tr / '\\')"
export TCVIEWER_LOG="$R\\build\\tcviewer.log" TCVIEWER_DATA="$R\\build\\profile"
# What Total Commander would provide: its ini file, here with the panel colour the plugin is
# developed against (the plugin takes its background from it).
mkdir -p build
cat > build/harness-wincmd.ini <<'EOF'
[ColorsDark]
DarkBackground=1975076
DarkForeground=8421504
BackColor=2304296
EOF
export COMMANDER_INI="$R\\build\\harness-wincmd.ini"
rm -f build/tcviewer.log
args=()
for a in "$@"; do
    a="${a//@S/$R\\test\\samples}"
    args+=("${a//@B/$R\\build}")
done
timeout 180 build/harness.exe "$R\\dist\\TCViewer\\tcviewer.wlx64" "${args[@]}" 2>&1 | grep --line-buffered -v "Failed to unregister class"   # line by line: a test may wait for a line
echo "--- plugin log ---"
cat build/tcviewer.log 2>/dev/null
