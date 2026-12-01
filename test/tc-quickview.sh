#!/usr/bin/env bash
# Opens the Quick View panel in a Total Commander instance of its own and runs tcdrive
# actions against it (build first: ./build.sh test).
#
#     test/tc-quickview.sh [action...]      default: screenshot to build/tc-quickview.png
#     test/tc-quickview.sh walk             step through all sample files and check which ones
#                                           the plugin showed
#
# The instance uses a throwaway configuration (build/tc) with dark mode, panel colours and a
# layout like the ones this plugin is developed against, the built plugin as its only lister
# plugin, and a copy of the sample files (build/tc/files). It is started without taking the
# focus and closed at the end.
# In the actions, @B stands for the build folder. Your own configuration is not touched.
set -u
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
R="$(pwd -W | tr / '\\')"
TC="${COMMANDER_PATH:-C:\\Program Files\\totalcmd}\\TOTALCMD64.EXE"

rm -rf build/tc build/tcplugin
mkdir -p build/tc/files
cp -r dist/TCViewer build/tcplugin
PLUGIN="${TCV_PLUGIN_FILE:-tcviewer.wlx64}"   # to see what TC shows for another plugin file name
[ "$PLUGIN" = tcviewer.wlx64 ] || mv build/tcplugin/tcviewer.wlx64 "build/tcplugin/$PLUGIN"
cp test/preview_samples/text/* test/preview_samples/code/* build/tc/files/
cat > build/tc/wincmd.ini <<EOF
[Configuration]
DarkMode=${TCV_DARKMODE:-2}
UseNewDefFont=1
onlyonce=0
[ColorsDark]
BackColor=2304296
BackColor2=2304296
ForeColor=15265518
MarkColor=8388863
CursorColor=-1
CursorText=-1
InverseCursor=0
ThemedCursor=1
InverseSelection=0
[Layout]
ButtonBar=0
DriveBar1=0
DriveBar2=0
DriveBarFlat=1
InterfaceFlat=1
DriveCombo=0
DirectoryTabs=1
XPthemeBg=1
CurDir=1
TabHeader=1
StatusBar=1
CmdLine=0
KeyButtons=0
HistoryHotlistButtons=1
BreadCrumbBar=1
[ListerPlugins]
0=$R\\build\\tcplugin\\$PLUGIN
EOF
export TCVIEWER_LOG="$R\\build\\tc\\plugin.log" TCVIEWER_DATA="$R\\build\\profile"

args=()
for a in "$@"; do args+=("${a//@B/$R\\build}"); done
[ ${#args[@]} -gt 0 ] || args=("wait:3000" "shot:$R\\build\\tc-quickview.png")
if [ "${1:-}" = walk ]; then
    # Move the cursor over every file, as when browsing with Quick View open (2055 = cm_GoToNext).
    args=("wait:2500")
    for _ in build/tc/files/*; do args+=("cmd:2055" "wait:400"); done
fi

# 2050 = cm_GoToFirstFile, 304 = cm_SrcQuickView
build/tcdrive.exe "$TC" "/i=\"$R\\build\\tc\\wincmd.ini\" /F=\"$R\\build\\tc\\wcx_ftp.ini\" /N /L=\"$R\\build\\tc\\files\" /R=\"$R\\build\\tc\\files\"" \
    "size:1500,900" "wait:500" "cmd:2050" "cmd:304" "${args[@]}"
status=$?
if [ "${1:-}" = walk ]; then
    # The plugin must have shown exactly the files whose extension is in its detect string
    # (as cached by TC in the ini); TC shows the others itself.
    detect=$(grep '^0_detect=' build/tc/wincmd.ini)
    for f in build/tc/files/*; do
        name="${f##*/}"
        ext=""; case "$name" in *.*) ext="${name##*.}" ;; esac
        expect=no; echo "$detect" | grep -qi "EXT=\"$ext\"" && expect=yes
        shown=no; grep -qF " $name shown" build/tc/plugin.log 2>/dev/null && shown=yes
        [ $expect = $shown ] && result=ok || { result=FAIL; status=1; }
        printf '%-4s %-22s %s\n' "$result" "$name" "$([ $shown = yes ] && echo "shown by the plugin" || echo "left to Total Commander")"
    done
    [ $status = 0 ] && echo "PASS" || echo "FAIL"
    exit $status
fi
echo "--- plugin log ---"
cat build/tc/plugin.log 2>/dev/null
exit $status
