#!/usr/bin/env bash
# Smoke test inside the real Total Commander (build the plugin first: ./build.sh).
#
# Opens files in TC's standalone Lister with a throwaway configuration (build/tc) and a copy
# of the plugin (build/tcplugin) whose page presses Esc two seconds after a file is shown.
# A file passes if the plugin log shows it and Lister then closes by itself, i.e. TC routed
# the file to the plugin, the WebView2 works inside TC, and forwarded keys reach TC.
#
#   1. a sample, with a fresh configuration: TC asks the plugin for its detect string
#   2. a file with an extension nobody knows, with the detect string now read back from TC's
#      ini: shows that TC cached the string and asks the plugin for any file
#
# Your own Total Commander configuration is not touched.
set -u
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
R="$(pwd -W | tr / '\\')"
TC="${COMMANDER_PATH:-C:\\Program Files\\totalcmd}\\TOTALCMD64.EXE"

rm -rf build/tc build/tcplugin
mkdir -p build/tc
cp -r dist/TCViewer build/tcplugin
cat >> build/tcplugin/app/app.js <<'EOF'

// TEST ONLY: once a file is shown, press Esc, which Lister takes as "close".
(function poll() {
    if (window.tcv && tcv.state.loadedId) setTimeout(() => chrome.webview.postMessage('key:27'), 2000);
    else setTimeout(poll, 100);
})();
EOF
cat > build/tc/wincmd.ini <<EOF
[ListerPlugins]
0=$R\\build\\tcplugin\\tcviewer.wlx64
EOF
export TCVIEWER_LOG="$R\\build\\tc\\plugin.log" TCVIEWER_DATA="$R\\build\\profile"
failed=0

view() {   # view <windows path>
    local name="${1##*\\}" closed=no
    "$TC" "/i=$R\\build\\tc\\wincmd.ini" "/F=$R\\build\\tc\\wcx_ftp.ini" /S=L "$1" 2>/dev/null &
    local pid=$!
    for _ in $(seq 1 30); do
        sleep 1
        kill -0 $pid 2>/dev/null || { closed=yes; break; }
    done
    if grep -qF "$name shown" build/tc/plugin.log 2>/dev/null && [ $closed = yes ]; then
        echo "PASS  $name: shown by the plugin, Lister closed on the forwarded Esc"
    else
        echo "FAIL  $name: shown=$(grep -cF "$name shown" build/tc/plugin.log 2>/dev/null), lister closed=$closed (close the Lister window by hand)"
        failed=1
    fi
}

view "$R\test\samples\code\inventory.py"

detect=$(grep '^0_detect=' build/tc/wincmd.ini)
echo "detect string cached by TC: ${detect#0_detect=}"
if [ "${detect#0_detect=}" = '"MULTIMEDIA"' ]; then
    echo "a text file with an extension of its own" > build/tc/notes.someext
    view "$R\build\tc\notes.someext"
else
    failed=1
fi

echo "--- plugin log ---"
cat build/tc/plugin.log 2>/dev/null
exit $failed
