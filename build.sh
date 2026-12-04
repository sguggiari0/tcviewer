#!/usr/bin/env bash
# Builds the plugin with MinGW-w64 g++ (MSYS2 UCRT64) and assembles it in dist/.
#
#     ./build.sh            plugin + installable zip
#     ./build.sh test       additionally builds the test harness
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/c/msys64/ucrt64/bin:$PATH"

OUT=dist/TCViewer
rm -rf "$OUT" dist/TCViewer.zip
mkdir -p "$OUT" build

g++ -std=c++20 -O2 -Wall -Wextra -Wno-unknown-pragmas -Wno-missing-field-initializers -DUNICODE -D_UNICODE -Ithird_party/webview2 \
    -shared -static -s -o "$OUT/tcviewer.wlx64" src/tcviewer.cpp \
    -lole32 -lshlwapi -lshell32 -lgdi32 -lwindowscodecs -lpropsys -lversion -luuid

cp third_party/webview2/WebView2Loader.dll pluginst.inf tcviewer.ini "$OUT/"
cp third_party/webview2/LICENSE.txt "$OUT/WebView2Loader-LICENSE.txt"
cp -r app "$OUT/app"
cp -r icons "$OUT/icons"   # the icons of kinds of file for the file lists, and the script that sets them up
cp tools/file-icons.sh "$OUT/"

# Total Commander offers to install the plugin when this zip is opened in it.
(cd "$OUT" && "$(cygpath -S)/tar.exe" -a -cf ../TCViewer.zip *)   # Windows bsdtar: GNU tar cannot write zip

if [ "${1:-}" = test ]; then
    for tool in harness tcdrive; do
        g++ -std=c++20 -O2 -Wall -Wextra -Wno-unknown-pragmas -Wno-missing-field-initializers -DUNICODE -D_UNICODE -municode -static -s \
            -o build/$tool.exe test/$tool.cpp -lgdiplus -lgdi32
    done
fi
echo "built $OUT ($(du -sh "$OUT" | cut -f1)), dist/TCViewer.zip"
