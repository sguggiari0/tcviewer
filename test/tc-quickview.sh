#!/usr/bin/env bash
# Opens the Quick View panel in a Total Commander instance of its own and runs tcdrive
# actions against it (build first: ./build.sh test).
#
#     test/tc-quickview.sh [action...]      default: screenshot to build/tc-quickview.png
#     test/tc-quickview.sh walk             step through all sample files and check which ones
#                                           the plugin showed
#
# The instance uses a throwaway copy of your Total Commander configuration (see tc-config.sh),
# so it looks like yours, with the built plugin as its only lister plugin, and shows a copy of
# sample files (build/tc/files; TCV_FILES selects others). It is started without taking the
# focus and closed at the end. In the actions, @B stands for the build folder. Your own
# configuration is not touched.
set -u
cd "$(dirname "$0")/.."
. test/tc-config.sh
mkdir -p build/tc/files
cp ${TCV_FILES:-test/preview_samples/text/* test/preview_samples/code/* test/preview_samples/images/* test/preview_samples/audio/* test/preview_samples/video/* test/preview_samples/documents/*} build/tc/files/
# Not the AVI: the plugin leaves it to Total Commander's own player, which would play it aloud.
# (The plugin's player never starts by itself, so the other audio and video files stay silent.)
rm -f build/tc/files/sample.avi
# Folders to look at: one with content, and two whose names look like they had an extension.
mkdir -p build/tc/files/folder/nested build/tc/files/folder.v2 build/tc/files/.dotfolder
cp test/samples/*.md test/samples/*.py build/tc/files/folder/
cp test/samples/*.txt build/tc/files/folder/nested/

args=()
for a in "$@"; do args+=("${a//@B/$R\\build}"); done
[ ${#args[@]} -gt 0 ] || args=("wait:3000" "shot:$R\\build\\tc-quickview.png")
if [ "${1:-}" = walk ]; then
    # Move the cursor over every entry, as when browsing with Quick View open: from the first one
    # (2049 = cm_GoToFirstEntry, the ".."), down over the folders and the files (2055 = cm_GoToNext).
    args=("wait:2500" "cmd:2049" "wait:500")
    # 800 ms each: the first Photoshop file needs most of that, to load its reader library.
    for _ in build/tc/files/* build/tc/files/.[!.]*; do args+=("cmd:2055" "wait:800"); done
fi

# 2050 = cm_GoToFirstFile, 304 = cm_SrcQuickView
build/tcdrive.exe "$TC" "$TC_ARGS /N /L=\"$R\\build\\tc\\files\" /R=\"$R\\build\\tc\\files\"" \
    "size:${TCV_SIZE:-1500,900}" "wait:500" "cmd:2050" "cmd:304" "${args[@]}"
status=$?
if [ "${1:-}" = walk ]; then
    # The plugin must have shown exactly the files whose extension is in its detect string
    # (as cached by TC in the ini); TC shows the others itself.
    detect=$(grep -a '^0_detect=' build/tc/wincmd.ini)
    for f in build/tc/files/*; do
        name="${f##*/}"
        ext=""; case "$name" in *.*) ext="${name##*.}" ;; esac
        [ -d "$f" ] && ext=""   # for Total Commander a folder has no extension, whatever its name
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
