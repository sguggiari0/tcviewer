#!/usr/bin/env bash
# Gives Total Commander's file lists the icons of TCViewer: a sheet of paper with the sign of
# the kind of file on it (Python, JSON, Markdown, video, archive, ...), in place of the icons of
# whatever programs happen to open such files. They are the icons the plugin's thumbnails show.
#
# Total Commander takes an icon for a kind of file from its "internal associations" (wincmd.ini,
# section [Associations]: FilterN=<mask> and FilterN.icon=<icon file>). An entry with an icon
# alone changes the icon and nothing else: what opens the file stays as it is.
#
#     file-icons.sh install [<wincmd.ini>]                add the icons (those in the installed plugin's folder)
#     file-icons.sh remove [<wincmd.ini>]                 take them out again
#     file-icons.sh lines <icons folder> [<wincmd.ini>]   only print the entries (numbered after those in the ini)
#
# Run it in Git Bash (it comes with Git for Windows), with Total Commander closed. Without a
# path, the ini is %APPDATA%\GHISLER\wincmd.ini. The ini is copied to <ini>.before-file-icons
# before it is changed. Kinds of file that have an internal association already are left alone.
#
# The script is in the plugin's folder (next to tcviewer.wlx64) and, in the source tree, in tools/.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/icons/kinds.txt" ] && kinds="$here/icons/kinds.txt" || kinds="$here/../icons/kinds.txt"
[ -f "$kinds" ] || { echo "icons/kinds.txt is missing next to this script"; exit 1; }
export MSYS_NO_PATHCONV=1
action="${1:-}"
if [ "$action" = lines ]; then folder="${2:?the icons folder (a Windows path)}"; ini="${3:-}"; else ini="${2:-$(cygpath -u "${APPDATA:-}")/GHISLER/wincmd.ini}"; fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The entries: one per kind of file (Total Commander takes the icon of an entry with a single mask only).
#   $1 the icons folder as Total Commander is to read it, $2 the ini to number after (may be empty)
entries() {
    ICONS="$1" LC_ALL=C awk '
        BEGIN { ORS = "\r\n"; icons = ENVIRON["ICONS"] }
        FNR == 1 { file++ }
        { sub(/\r$/, "") }
        file == 1 { if (NF == 2) { mask[++kinds] = $1; sign[kinds] = $2 } next }   # kinds.txt: "<mask> <sign>"
        {   # the ini: the masks that have an entry already, and the highest number in use
            if ($0 ~ /^\[/) { inside = (tolower($0) == "[associations]"); next }
            if (!inside || $0 !~ /^Filter[0-9]+=/) next
            number = substr($0, 7, index($0, "=") - 7) + 0
            if (number > last) last = number
            list = tolower(substr($0, index($0, "=") + 1))
            gsub(/[ \t]/, "", list)
            total = split(list, part, /[,;]/)
            for (i = 1; i <= total; i++) taken[part[i]] = 1
        }
        END {
            for (k = 1; k <= kinds; k++) {
                if (tolower(mask[k]) in taken) continue
                print "Filter" ++last "=" mask[k]
                print "Filter" last ".icon=" icons "\\" sign[k] ".ico"
            }
        }' "$kinds" ${2:+"$2"}
}

# The ini without the plugin's entries: out go those whose icon is one of the plugin's (FilterN
# and every FilterN.* and FilterN_* line).   $1 the ini, $2 where to write
without() {
    LC_ALL=C awk 'BEGIN { ORS = "\r\n" } { sub(/\r$/, "") }
        NR == FNR { low = tolower($0); if (low ~ /^filter[0-9]+\.icon=.*\\icons\\[a-z0-9_-]+.ico$/ && low ~ /tcviewer|tcplugin/) ours[substr($0, 1, index($0, ".") - 1)] = 1; next }
        { key = $0; sub(/[=._].*$/, "", key); if (key in ours && $0 ~ /^Filter[0-9]+[=._]/) next; print }' "$1" "$1" > "$2"
    [ -s "$2" ]
}

# Whether the ini can be changed here: plain bytes (ANSI or UTF-8), not UTF-16.
plain() { case "$(head -c 2 "$1" | od -An -tx1 | tr -d ' \n')" in fffe | feff) return 1 ;; esac; }
ready() {
    [ -f "$ini" ] || { echo "no such file: $ini"; exit 1; }
    plain "$ini" || { echo "$ini is stored as UTF-16, which this script does not rewrite"; exit 1; }
}

case "$action" in
lines)
    entries "$folder" "$ini"
    ;;
install)
    ready
    # The installed plugin: the folder of tcviewer.wlx64 as the ini names it, with its icons.
    plugin="$(tr -d '\r' < "$ini" | grep -ai '^[0-9]*=.*tcviewer\.wlx64$' | head -1 | sed 's/^[0-9]*=//; s/\\[^\\]*$//')"
    [ -n "$plugin" ] || { echo "the plugin is not installed in $ini (no tcviewer.wlx64 among the lister plugins)"; exit 1; }
    cp "$ini" "$ini.before-file-icons"
    without "$ini" "$work/old" || { echo "nothing was written"; exit 1; }   # entries of an earlier version are replaced
    entries "$plugin\\icons" "$work/old" > "$work/lines"
    grep -qai '^\[Associations\]' "$work/old" || printf '[Associations]\r\n' >> "$work/old"
    LINES_FILE="$work/lines" LC_ALL=C awk 'BEGIN { ORS = "\r\n"; lines = ENVIRON["LINES_FILE"] } { sub(/\r$/, "") }
        function add(   line) { while ((getline line < lines) > 0) { sub(/\r$/, "", line); print line } }
        /^\[/ { if (inside) add(); inside = (tolower($0) == "[associations]") }
        { print }
        END { if (inside) add() }' "$work/old" > "$work/new"
    [ "$(wc -c < "$work/new")" -gt "$(wc -c < "$work/old")" ] || { echo "nothing was added"; exit 1; }
    cp "$work/new" "$ini"
    echo "added $(grep -c '\.icon=' "$work/lines") icons to $ini (the ini as it was: $ini.before-file-icons)"
    ;;
remove)
    ready
    cp "$ini" "$ini.before-file-icons"
    without "$ini.before-file-icons" "$work/new" || { echo "nothing was written"; exit 1; }
    cp "$work/new" "$ini"
    echo "removed $(( ($(wc -l < "$ini.before-file-icons") - $(wc -l < "$ini")) / 2 )) icons from $ini (the ini as it was: $ini.before-file-icons)"
    ;;
*)
    sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
    ;;
esac
