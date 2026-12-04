# Sourced by the scripts that test inside a real Total Commander. Prepares
#
#   build/tcplugin   a copy of the built plugin (dist/TCViewer), optionally renamed
#   build/tc         a throwaway configuration for a Total Commander instance of our own
#
# The configuration is a copy of the user's (wincmd.ini and the files next to it), so that
# the instance looks exactly like theirs: colours, fonts, layout, view modes. Changed in the copy:
#   - the built plugin is the only lister plugin, and its detect string is asked for anew
#   - QuickViewUnzipReadMe=0, as the README recommends: on an archive, Quick View then asks the
#     plugin about the archive instead of unpacking a file from it
#   - no saved tabs, and every reference into the real configuration folder points to the copy
#     (wincmd.ini can redirect sections to other files, e.g. the directory history)
# Not copied: the licence key, FTP and cloud settings. The real configuration is only read; the
# script refuses to go on if the copy still mentions the real folder.
#
# Sets R (repository root, Windows path), TC (the executable) and TC_ARGS (ini parameters).
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
R="$(pwd -W | tr / '\\')"
TC="${COMMANDER_PATH:-C:\\Program Files\\totalcmd}\\TOTALCMD64.EXE"
PLUGIN="${TCV_PLUGIN_FILE:-tcviewer.wlx64}"   # to see what TC shows for another plugin file name
USER_CONFIG="$(cygpath -u "${APPDATA}")/GHISLER"

rm -rf build/tc build/tcplugin
mkdir -p build/tc
cp -r dist/TCViewer build/tcplugin
[ "$PLUGIN" = tcviewer.wlx64 ] || mv build/tcplugin/tcviewer.wlx64 "build/tcplugin/$PLUGIN"

if [ -f "$USER_CONFIG/wincmd.ini" ]; then
    for f in "$USER_CONFIG"/*.ini "$USER_CONFIG"/*.bar "$USER_CONFIG"/*.br2; do
        case "${f##*/}" in wincmd.ini | wcx_ftp.ini | tccloud.ini) ;; *) [ -f "$f" ] && cp "$f" build/tc/ ;; esac
    done
    # The paths go in through the environment: awk -v would treat their backslashes as escapes.
    TCV_PLUGIN_PATH="$R\\build\\tcplugin\\$PLUGIN" TCV_HERE="$R\\build\\tc" TCV_THERE="$(cygpath -w "$USER_CONFIG")" \
    TCV_DARK="${TCV_DARKMODE:-}" TCV_DETECT_STRING="${TCV_DETECT:-}" LC_ALL=C awk '
        BEGIN { ORS = "\r\n"; plugin = ENVIRON["TCV_PLUGIN_PATH"]; here = ENVIRON["TCV_HERE"]
                there = tolower(ENVIRON["TCV_THERE"]); dark = ENVIRON["TCV_DARK"]; detect = ENVIRON["TCV_DETECT_STRING"] }
        { sub(/\r$/, "") }
        /^\[/ {
            section = $0
            skip = (section == "[ListerPlugins]" || section == "[ListerPlugins64]" || section == "[lefttabs]" || section == "[righttabs]")
            if (section == "[ListerPlugins]") {
                print; print "0=" plugin
                if (detect != "") print "0_detect=\"" detect "\""   # TCV_DETECT: a detect string to try instead of the one the plugin gives
            }
        }
        skip { next }
        /^ThumbsLocation=/ { next }
        /^QuickViewUnzipReadMe=/ { next }   # set below: Quick View is to show an archive itself, not a file out of it
        dark != "" && section == "[Configuration]" && /^DarkMode=/ { print "DarkMode=" dark; next }
        {   # references to files in the real configuration folder now mean the copies
            while ((at = index(tolower($0), there)) > 0) $0 = substr($0, 1, at - 1) here substr($0, at + length(there))
            print
            if ($0 == "[Configuration]") print "QuickViewUnzipReadMe=0"
        }' "$USER_CONFIG/wincmd.ini" > build/tc/wincmd.ini
    if grep -qaiF "$(cygpath -w "$USER_CONFIG")" build/tc/wincmd.ini || ! grep -qaF "0=$R\\build\\tcplugin\\$PLUGIN" build/tc/wincmd.ini; then
        echo "tc-config.sh: the copied wincmd.ini is not safe to use (it still refers to the real configuration folder, or lacks the plugin). Not starting Total Commander." >&2
        exit 1
    fi
else
    printf '[Configuration]\r\nDarkMode=%s\r\nonlyonce=0\r\n[ListerPlugins]\r\n0=%s\r\n' "${TCV_DARKMODE:-2}" "$R\\build\\tcplugin\\$PLUGIN" > build/tc/wincmd.ini
fi
# TCV_ASSOCIATIONS: a file of lines for the [Associations] section of the copy (to try out file
# icons, see tools/file-icons.sh), added after the ones that are there.
if [ -n "${TCV_ASSOCIATIONS:-}" ] && [ -f "$TCV_ASSOCIATIONS" ]; then
    bash tools/file-icons.sh remove build/tc/wincmd.ini > /dev/null   # the user's own installed icons would be in the way
    rm -f build/tc/wincmd.ini.before-file-icons
    grep -qa '^\[Associations\]' build/tc/wincmd.ini || printf '[Associations]\r\n' >> build/tc/wincmd.ini
    LC_ALL=C awk -v extra="$TCV_ASSOCIATIONS" 'BEGIN { ORS = "\r\n" } { sub(/\r$/, "") }
        /^\[/ { if (inside) { while ((getline line < extra) > 0) { sub(/\r$/, "", line); print line } } inside = ($0 == "[Associations]") }
        { print }
        END { if (inside) while ((getline line < extra) > 0) { sub(/\r$/, "", line); print line } }' build/tc/wincmd.ini > build/tc/wincmd.new && mv build/tc/wincmd.new build/tc/wincmd.ini
fi
TC_ARGS="/i=\"$R\\build\\tc\\wincmd.ini\" /F=\"$R\\build\\tc\\wcx_ftp.ini\""
export TCVIEWER_LOG="$R\\build\\tc\\plugin.log" TCVIEWER_DATA="$R\\build\\profile"
