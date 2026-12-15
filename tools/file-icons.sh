#!/usr/bin/env bash
# Gives Total Commander's file lists the icons of TCViewer: a sheet of paper with the sign of
# the kind of file on it for text and code (Python, JSON, Markdown, ...), and a shape of their
# own for images, video, audio, fonts, 3D models and PDF, in place of the icons of whatever
# programs happen to open such files. They are the icons the plugin's thumbnails show.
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
# before it is changed. An internal association of your own that has no icon gets the icon of
# its kind too (one line, FilterN.icon=...; nothing else of it is touched, and "remove" takes
# only that line out again): the first entry that fits a file is the one Total Commander uses.
#
# icons/empty.ico, a blank sheet that is faded, stands for no kind: it is there for entries of
# your own (FilterN=*.bak and FilterN.icon=<plugin folder>\icons\empty.ico, say, for files
# that are to stand back). Such an entry is yours: neither "install" nor "remove" touches it.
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

# The lines to add: an icon for each entry of the ini that has none and is for a kind there is
# one for, and then one entry per kind of file (Total Commander takes the icon of an entry with
# a single mask only).   $1 the icons folder as Total Commander is to read it, $2 the ini (may be empty)
entries() {
    ICONS="$1" LC_ALL=C awk '
        BEGIN { ORS = "\r\n"; icons = ENVIRON["ICONS"] }
        FNR == 1 { file++ }
        { sub(/\r$/, "") }
        file == 1 { if (NF == 2) { mask[++kinds] = $1; sign[kinds] = $2; known[tolower($1)] = $2 } next }   # kinds.txt: "<mask> <sign>"
        {   # the ini: its entries, which of them have an icon, and the highest number in use
            if ($0 ~ /^\[/) { inside = (tolower($0) == "[associations]"); next }
            if (!inside || $0 !~ /^Filter[0-9]+[=._]/) next
            number = $0; sub(/^Filter/, "", number); sub(/[=._].*$/, "", number); number += 0
            if (number > last) last = number
            if ($0 ~ /^Filter[0-9]+\.icon=/) { iconed[number] = 1; next }
            if ($0 !~ /^Filter[0-9]+=/) next
            list = tolower(substr($0, index($0, "=") + 1))
            gsub(/[ \t]/, "", list)
            total = split(list, part, /[,;]/)
            for (i = 1; i <= total && !(number in theirs); i++) if (part[i] in known) { theirs[number] = known[part[i]]; order[++found] = number }
        }
        END {
            for (i = 1; i <= found; i++) if (!(order[i] in iconed)) print "Filter" order[i] ".icon=" icons "\\" theirs[order[i]] ".ico"
            for (k = 1; k <= kinds; k++) {
                print "Filter" ++last "=" mask[k]
                print "Filter" last ".icon=" icons "\\" sign[k] ".ico"
            }
        }' "$kinds" ${2:+"$2"}
}

# The ini without the plugin's icons: an entry whose icon is one of the plugin's goes (FilterN
# and its FilterN.icon); if it holds more than that, it is an entry of the user's that was
# given an icon, and only the icon goes.   $1 the ini, $2 where to write
without() {
    LC_ALL=C awk 'BEGIN { ORS = "\r\n" } { sub(/\r$/, "") }
        function entry(line) { sub(/[=._].*$/, "", line); return line }
        NR == FNR {
            if ($0 !~ /^Filter[0-9]+[=._]/) next
            low = tolower($0)
            if (low ~ /^filter[0-9]+\.icon=.*\\icons\\[a-z0-9_-]+\.ico$/ && low ~ /tcviewer|tcplugin/ && low !~ /\\empty\.ico$/) ours[entry($0)] = 1
            else if ($0 !~ /^Filter[0-9]+=/) more[entry($0)] = 1   # an action, say
            next
        }
        $0 ~ /^Filter[0-9]+[=._]/ && (entry($0) in ours) && (!(entry($0) in more) || $0 ~ /^Filter[0-9]+\.icon=/) { next }
        { print }' "$1" "$1" > "$2"
    [ -s "$2" ]
}

# Whether the ini can be changed here: plain bytes (ANSI or UTF-8), not UTF-16.
plain() { case "$(head -c 2 "$1" | od -An -tx1 | tr -d ' \n')" in fffe | feff) return 1 ;; esac; }
ready() {
    [ -f "$ini" ] || { echo "no such file: $ini"; exit 1; }
    plain "$ini" || { echo "$ini is stored as UTF-16, which this script does not rewrite"; exit 1; }
}
icons_in() { grep -ac '^Filter[0-9]*\.icon=' "$1" || true; }

case "$action" in
lines)
    if [ -n "$ini" ]; then without "$ini" "$work/old"; entries "$folder" "$work/old"; else entries "$folder" ""; fi
    ;;
install)
    ready
    # The installed plugin: the folder of tcviewer.wlx64 as the ini names it, with its icons.
    plugin="$(tr -d '\r' < "$ini" | grep -ai '^[0-9]*=.*tcviewer\.wlx64$' | head -1 | sed 's/^[0-9]*=//; s/\\[^\\]*$//')"
    [ -n "$plugin" ] || { echo "the plugin is not installed in $ini (no tcviewer.wlx64 among the lister plugins)"; exit 1; }
    cp "$ini" "$ini.before-file-icons"
    without "$ini" "$work/old" || { echo "nothing was written"; exit 1; }   # the icons of an earlier version are replaced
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
    echo "removed $(( $(icons_in "$ini.before-file-icons") - $(icons_in "$ini") )) icons from $ini (the ini as it was: $ini.before-file-icons)"
    ;;
*)
    sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
    ;;
esac
